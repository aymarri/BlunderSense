"""A small network that looks at the board and the situation together."""

from __future__ import annotations

import numpy as np
import polars as pl
import torch
from torch import nn
from torch.nn import functional as F

from blundersense.data import boards_of, unpack_boards

PIECE_CODES = 13  # empty, six own pieces, six enemy pieces
CONTEXT = 15


def context_of(frame: pl.DataFrame) -> np.ndarray:
    """Situation inputs scaled to a range a network is comfortable with.

    Clocks use a log scale: going from 5 to 10 seconds matters far more than 300 to 305.
    """

    def log_seconds(name: str) -> pl.Expr:
        return pl.col(name).cast(pl.Float32).log1p() / 4 - 1

    castling = pl.col("castling").cast(pl.Int32)
    columns = [
        (pl.col("mover_rating").cast(pl.Float32) - 1600) / 400,
        (pl.col("opp_rating").cast(pl.Float32) - pl.col("mover_rating").cast(pl.Float32)) / 200,
        log_seconds("clock_s"),
        log_seconds("opp_clock_s"),
        log_seconds("base_s"),
        pl.col("inc_s").cast(pl.Float32).log1p() / 2,
        pl.col("clock_share").clip(0, 2) - 0.5,
        pl.col("win_before") * 2 - 1,
        pl.col("prev_opp_drop") * 4,
        pl.col("prev_own_drop") * 4,
        pl.col("ply").cast(pl.Float32) / 60 - 1,
        *[(castling // 2**bit) % 2 for bit in range(4)],
    ]
    named = [c.cast(pl.Float32).alias(f"c{i}") for i, c in enumerate(columns)]
    return np.ascontiguousarray(frame.select(named).to_numpy(), dtype=np.float32)


class Block(nn.Module):
    """Residual block whose channels are scaled and shifted by the player's situation."""

    def __init__(self, width: int):
        super().__init__()
        self.first = nn.Conv2d(width, width, 3, padding=1, bias=False)
        self.first_norm = nn.BatchNorm2d(width)
        self.second = nn.Conv2d(width, width, 3, padding=1, bias=False)
        self.second_norm = nn.BatchNorm2d(width)
        self.adapt = nn.Linear(width, 2 * width)
        nn.init.zeros_(self.adapt.weight)
        nn.init.zeros_(self.adapt.bias)

    def forward(self, x: torch.Tensor, situation: torch.Tensor) -> torch.Tensor:
        scale, shift = self.adapt(situation)[:, :, None, None].chunk(2, dim=1)
        out = F.relu(self.first_norm(self.first(x)))
        out = self.second_norm(self.second(out)) * (1 + scale) + shift
        return F.relu(x + out)


class BlunderNet(nn.Module):
    """Returns the log odds of a blunder.

    The same position is a different problem for a 1000 with five seconds and a 2200 with five
    minutes, so rating and clock steer every block instead of being added at the end.
    """

    def __init__(self, width: int = 64, blocks: int = 5):
        super().__init__()
        self.pieces = nn.Embedding(PIECE_CODES, width)
        self.squares = nn.Parameter(torch.zeros(1, width, 8, 8))
        self.situation = nn.Sequential(
            nn.Linear(CONTEXT, width), nn.ReLU(), nn.Linear(width, width), nn.ReLU()
        )
        self.blocks = nn.ModuleList(Block(width) for _ in range(blocks))
        self.head = nn.Sequential(nn.Linear(3 * width, width), nn.ReLU(), nn.Linear(width, 1))

    def forward(self, boards: torch.Tensor, context: torch.Tensor) -> torch.Tensor:
        x = self.pieces(boards.long()).transpose(1, 2).reshape(len(boards), -1, 8, 8)
        x = (x + self.squares).contiguous(memory_format=torch.channels_last)
        situation = self.situation(context)
        for block in self.blocks:
            x = block(x, situation)
        pooled = torch.cat([x.mean((2, 3)), x.amax((2, 3)), situation], dim=1)
        return self.head(pooled).squeeze(1)


def tensors(frame: pl.DataFrame) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
    boards = torch.from_numpy(unpack_boards(boards_of(frame)))
    context = torch.from_numpy(context_of(frame))
    label = torch.from_numpy(frame["blunder"].to_numpy().astype(np.float32))
    return boards, context, label


def thin_negatives(frame: pl.DataFrame, keep: float, seed: int = 0) -> tuple[pl.DataFrame, float]:
    """Drops most of the easy majority class to save compute.

    Returns the smaller table and the amount to add to predicted log odds to undo the change.
    For a model trained with log loss this correction is exact, so probabilities stay honest.
    """
    rng = np.random.default_rng(seed)
    mask = frame["blunder"].to_numpy() | (rng.random(len(frame)) < keep)
    return frame.filter(pl.Series(mask)), float(np.log(keep))


@torch.no_grad()
def predict(
    model: BlunderNet, frame: pl.DataFrame, shift: float = 0.0, batch: int = 8192
) -> np.ndarray:
    model.eval()
    boards, context, _ = tensors(frame)
    out = [
        torch.sigmoid(model(boards[i : i + batch], context[i : i + batch]) + shift)
        for i in range(0, len(boards), batch)
    ]
    return torch.cat(out).double().numpy()
