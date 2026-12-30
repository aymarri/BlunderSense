"""A small network that looks at the board and the situation together."""

from __future__ import annotations

from typing import NamedTuple

import numpy as np
import polars as pl
import torch
from torch import nn
from torch.nn import functional as F

from blundersense import columns
from blundersense.data import boards_of, unpack_boards

PIECE_CODES = 13  # empty, six own pieces, six enemy pieces
ATTACK_CODES = 16  # up to three own attackers of a square, and four times up to three enemy ones
MARKS = 3  # nothing, or where the last move came from, or where it went
NOWHERE = 64
# Going from 5 to 10 seconds matters far more than 300 to 305.
LOGGED = {"clock_s", "opp_clock_s", "base_s", "inc_s", "opp_last_spent_s", "own_last_spent_s"}
CONTEXT = len(columns.everything()) + 4


class Seen(NamedTuple):
    """Everything the network looks at, one row for each decision."""

    boards: torch.Tensor
    attacks: torch.Tensor
    marks: torch.Tensor
    context: torch.Tensor

    def take(self, rows) -> Seen:
        return Seen(*(part[rows] for part in self))


def context_of(frame: pl.DataFrame) -> np.ndarray:
    """The inputs of the trees, with seconds on a log scale, and the four castling rights."""
    number = [
        pl.col(name).cast(pl.Float32).log1p() if name in LOGGED else pl.col(name).cast(pl.Float32)
        for name in columns.everything()
    ]
    castling = pl.col("castling").cast(pl.Int32)
    rights = [((castling // 2**bit) % 2).cast(pl.Float32).alias(f"right{bit}") for bit in range(4)]
    return np.ascontiguousarray(frame.select(*number, *rights).to_numpy(), dtype=np.float32)


def marks_of(frame: pl.DataFrame) -> np.ndarray:
    marks = np.zeros((len(frame), 65), dtype=np.uint8)
    rows = np.arange(len(frame))
    marks[rows, frame["last_from"].to_numpy()] = 1
    marks[rows, frame["last_to"].to_numpy()] = 2
    return marks[:, :NOWHERE].copy()


def seen_in(frame: pl.DataFrame) -> Seen:
    return Seen(
        torch.from_numpy(unpack_boards(boards_of(frame))),
        torch.from_numpy(unpack_boards(boards_of(frame, "attacks"))),
        torch.from_numpy(marks_of(frame)),
        torch.from_numpy(context_of(frame)),
    )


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
        self.register_buffer("middle", torch.zeros(CONTEXT))
        self.register_buffer("scale", torch.ones(CONTEXT))
        self.pieces = nn.Embedding(PIECE_CODES, width)
        self.attacks = nn.Embedding(ATTACK_CODES, width)
        self.marks = nn.Embedding(MARKS, width)
        self.squares = nn.Parameter(torch.zeros(1, width, 8, 8))
        self.situation = nn.Sequential(
            nn.Linear(CONTEXT, width), nn.ReLU(), nn.Linear(width, width), nn.ReLU()
        )
        self.blocks = nn.ModuleList(Block(width) for _ in range(blocks))
        self.head = nn.Sequential(nn.Linear(3 * width, width), nn.ReLU(), nn.Linear(width, 1))

    def fit_scale(self, context: torch.Tensor) -> None:
        """Brings every input to about the same size."""
        self.middle.copy_(context.mean(0))
        self.scale.copy_(1 / context.std(0).clamp(min=1e-3))

    def forward(self, seen: Seen) -> torch.Tensor:
        x = self.pieces(seen.boards.int())
        x = x + self.attacks(seen.attacks.int()) + self.marks(seen.marks.int())
        x = x.transpose(1, 2).reshape(len(seen.boards), -1, 8, 8)
        x = (x + self.squares).contiguous(memory_format=torch.channels_last)
        situation = self.situation(((seen.context - self.middle) * self.scale).clamp(-5, 5))
        for block in self.blocks:
            x = block(x, situation)
        pooled = torch.cat([x.mean((2, 3)), x.amax((2, 3)), situation], dim=1)
        return self.head(pooled).squeeze(1)


def thin(frame: pl.DataFrame, chance: np.ndarray, seed: int = 0) -> tuple[pl.DataFrame, np.ndarray]:
    """Drops most of the easy decisions where nothing went wrong, to save compute.

    `chance` is what a simpler model says. Every decision without a blunder stays with a probability
    of six times that, but at least a tenth. Also returns what this adds to the log odds of each
    row that stays. A model trained with that added gives honest chances without it.
    """
    keep = np.clip(6 * chance, 0.1, 1)
    rng = np.random.default_rng(seed)
    mask = frame["blunder"].to_numpy() | (rng.random(len(frame)) < keep)
    return frame.filter(pl.Series(mask)), -np.log(keep[mask]).astype(np.float32)


@torch.no_grad()
def predict(model: BlunderNet, frame: pl.DataFrame, batch: int = 8192) -> np.ndarray:
    model.eval()
    out = []
    for part in frame.iter_slices(1_000_000):
        seen = seen_in(part)
        for i in range(0, len(part), batch):
            out.append(torch.sigmoid(model(seen.take(slice(i, i + batch)))))
    return torch.cat(out).double().numpy()
