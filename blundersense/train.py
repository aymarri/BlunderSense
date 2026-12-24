"""Trains the network.

python -m blundersense.train --train data/rows/2026-10.parquet --out models/net.pt
"""

from __future__ import annotations

import argparse
import copy
import time
from pathlib import Path

import numpy as np
import polars as pl
import torch
from torch.nn import functional as F

from blundersense import metrics
from blundersense.data import load, split_by_game
from blundersense.net import BlunderNet, predict, tensors, thin_negatives


def fit(
    train: pl.DataFrame,
    valid: pl.DataFrame,
    *,
    width: int = 64,
    blocks: int = 5,
    epochs: int = 3,
    batch: int = 1024,
    rate: float = 3e-3,
    keep_negatives: float = 0.25,
    minutes: float | None = None,
    seed: int = 0,
) -> tuple[BlunderNet, float]:
    """Returns the best model by validation log loss, and the shift its log odds need."""
    torch.manual_seed(seed)
    train, shift = thin_negatives(train, keep_negatives, seed)
    boards, context, label = tensors(train)
    model = BlunderNet(width, blocks).to(memory_format=torch.channels_last)
    # Start from the average rate, so early steps are not spent learning that blunders are rare.
    share = label.mean()
    model.head[-1].bias.data.fill_(torch.log(share / (1 - share)).item())

    steps = epochs * (len(label) // batch)
    optimiser = torch.optim.AdamW(model.parameters(), lr=rate, weight_decay=0.02)
    schedule = torch.optim.lr_scheduler.OneCycleLR(
        optimiser, rate, total_steps=steps, pct_start=0.1
    )
    check_every = max(1, steps // 8)
    rng = np.random.default_rng(seed)
    y = valid["blunder"].to_numpy()
    best, best_loss = copy.deepcopy(model), float("inf")
    started = time.time()
    step = 0
    for _ in range(epochs):
        order = torch.from_numpy(rng.permutation(len(label)))
        for i in range(0, len(order) - batch + 1, batch):
            model.train()
            rows = order[i : i + batch]
            loss = F.binary_cross_entropy_with_logits(
                model(boards[rows], context[rows]), label[rows]
            )
            optimiser.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimiser.step()
            schedule.step()
            step += 1
            out_of_time = minutes is not None and time.time() - started > 60 * minutes
            if step % check_every == 0 or step == steps or out_of_time:
                result = metrics.score(y, predict(model, valid, shift))
                print(
                    f"step {step}/{steps}  {(time.time() - started) / 60:.1f} min  "
                    f"log loss {result.log_loss:.4f}  auc {result.auc:.4f}",
                    flush=True,
                )
                if result.log_loss < best_loss:
                    best, best_loss = copy.deepcopy(model), result.log_loss
            if out_of_time:
                return best, shift
    return best, shift


def save(model: BlunderNet, shift: float, threshold: float, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    shape = {"width": model.squares.shape[1], "blocks": len(model.blocks)}
    torch.save(
        {"weights": model.state_dict(), "shape": shape, "shift": shift, "threshold": threshold},
        path,
    )


def restore(path: Path) -> tuple[BlunderNet, float]:
    saved = torch.load(path, weights_only=True)
    model = BlunderNet(**saved["shape"])
    model.load_state_dict(saved["weights"])
    return model.eval(), saved["shift"]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--train", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--threshold", type=float, default=0.20)
    parser.add_argument("--epochs", type=int, default=3)
    parser.add_argument("--minutes", type=float, help="stop after this long")
    parser.add_argument("--width", type=int, default=64)
    parser.add_argument("--blocks", type=int, default=5)
    args = parser.parse_args()

    train, valid = split_by_game(load(args.train, threshold=args.threshold), 0.05)
    print(f"{len(train):,} training positions, {len(valid):,} for validation", flush=True)
    model, shift = fit(
        train,
        valid,
        width=args.width,
        blocks=args.blocks,
        epochs=args.epochs,
        minutes=args.minutes,
    )
    save(model, shift, args.threshold, args.out)


if __name__ == "__main__":
    main()
