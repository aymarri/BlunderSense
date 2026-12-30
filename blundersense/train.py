"""Trains the trees and the network of the model in the app.

    python -m blundersense.train trees --rows data/model/2026-0*.parquet --out models/next
    python -m blundersense.train net --rows data/model/2026-0*.parquet --out models/next

The rows come from the extractor, one file for each month. The network needs the trees first: they
say which decisions are too easy to spend time on.
"""

from __future__ import annotations

import argparse
import copy
import time
from collections.abc import Sequence
from pathlib import Path

import lightgbm as lgb
import numpy as np
import polars as pl
import torch
from torch.nn import functional as F

from blundersense import columns, metrics
from blundersense.baselines import Trees, matrix
from blundersense.data import load, split_by_game
from blundersense.net import BlunderNet, Seen, predict, seen_in, thin

# Of the decisions without a blunder, the trees see one in four.
TREES_KEEP = 0.25
# From this many decisions on, a step of 200 in rating has enough of a month. Players from 1200 to
# 2000 would otherwise be most of what there is to learn from.
PLENTY = 250_000
NEEDED = {"game_id", "board", "attacks", "last_from", "last_to", "blunder", *columns.everything()}


def level_out(rows: pl.DataFrame, plenty: int = PLENTY, seed: int = 0) -> pl.DataFrame:
    """Leaves out some decisions at the most common ratings. That bends nothing, because the rating
    is an input."""
    rows = rows.filter(pl.col("mover_rating").is_between(600, 2599))
    size = pl.len().over(pl.col("mover_rating") // 200)
    luck = pl.Series("luck", np.random.default_rng(seed).random(len(rows)))
    return rows.with_columns(luck).filter(pl.col("luck") * size < plenty).drop("luck")


def month(path: Path) -> tuple[pl.DataFrame, pl.DataFrame]:
    """Decisions to learn from, and the same few games held out every time."""
    rows = load(path)
    train, held = split_by_game(rows.select(c for c in rows.columns if c in NEEDED), 0.04)
    return level_out(train), level_out(held, PLENTY // 25)


def fit_trees(
    train: pl.DataFrame,
    valid: pl.DataFrame,
    names: list[str],
    offset: float = 0.0,
    leaves: int = 63,
    rate: float = 0.06,
    rounds: int = 2000,
) -> Trees:
    """`offset` is what leaving out decisions added to the log odds of those that stayed."""
    params = {
        "objective": "binary",
        "learning_rate": rate,
        "num_leaves": leaves,
        "min_data_in_leaf": 500,
        "feature_fraction": 0.6,
        "bagging_fraction": 0.7,
        "bagging_freq": 1,
        "lambda_l2": 5.0,
        "verbosity": -1,
        "seed": 0,
    }
    seen = lgb.Dataset(
        matrix(train, names),
        train["blunder"].to_numpy(),
        init_score=np.full(len(train), offset),
        feature_name=names,
    )
    held = seen.create_valid(matrix(valid, names), valid["blunder"].to_numpy())
    trees = Trees(names)
    trees.model = lgb.train(
        params,
        seen,
        num_boost_round=rounds,
        valid_sets=[held],
        callbacks=[lgb.early_stopping(40, verbose=False), lgb.log_evaluation(200)],
    )
    return trees


def fit(
    seen: Seen,
    offset: torch.Tensor,
    label: torch.Tensor,
    valid: pl.DataFrame,
    *,
    width: int = 64,
    blocks: int = 5,
    epochs: float = 3,
    batch: int = 1024,
    rate: float = 3e-3,
    start: BlunderNet | None = None,
    seed: int = 0,
    checks: int = 8,
) -> BlunderNet:
    """Returns the best model by log loss on the games held out."""
    torch.manual_seed(seed)
    model = start or BlunderNet(width, blocks)
    model = model.to(memory_format=torch.channels_last)
    if start is None:
        model.fit_scale(seen.context[:500_000])
        # Start from the average rate, so early steps are not spent learning that blunders are rare.
        model.head[-1].bias.data.fill_(float(torch.logit(label.mean()) - offset.mean()))
    steps = int(epochs * (len(label) // batch))
    optimiser = torch.optim.AdamW(model.parameters(), lr=rate, weight_decay=0.02)
    schedule = torch.optim.lr_scheduler.OneCycleLR(
        optimiser, rate, total_steps=steps, pct_start=0.1
    )
    rng = np.random.default_rng(seed)
    y = valid["blunder"].to_numpy()
    best, best_loss = copy.deepcopy(model), float("inf")
    started = time.time()
    order = torch.empty(0, dtype=torch.long)
    for step in range(1, steps + 1):
        if len(order) < batch:
            order = torch.from_numpy(rng.permutation(len(label)))
        rows, order = order[:batch], order[batch:]
        model.train()
        loss = F.binary_cross_entropy_with_logits(
            model(seen.take(rows)) + offset[rows], label[rows]
        )
        optimiser.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        optimiser.step()
        schedule.step()
        if step % max(1, steps // checks) == 0 or step == steps:
            result = metrics.score(y, predict(model, valid))
            print(
                f"step {step}/{steps}  {(time.time() - started) / 60:.1f} min  "
                f"log loss {result.log_loss:.5f}  auc {result.auc:.4f}",
                flush=True,
            )
            if result.log_loss < best_loss:
                best, best_loss = copy.deepcopy(model), result.log_loss
    return best.eval()


def save(model: BlunderNet, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    shape = {"width": model.squares.shape[1], "blocks": len(model.blocks)}
    torch.save({"weights": model.state_dict(), "shape": shape}, path)


def restore(path: Path) -> BlunderNet:
    saved = torch.load(path, weights_only=True)
    model = BlunderNet(**saved["shape"])
    model.load_state_dict(saved["weights"])
    return model.eval()


def read_trees(path: Path) -> Trees:
    model = lgb.Booster(model_file=path)
    trees = Trees(model.feature_name())
    trees.model = model
    return trees


def for_trees(paths: Sequence[Path]) -> tuple[pl.DataFrame, pl.DataFrame]:
    train, held = [], []
    for path in paths:
        rows, valid = month(path)
        rng = np.random.default_rng(len(train))
        mask = rows["blunder"].to_numpy() | (rng.random(len(rows)) < TREES_KEEP)
        small = [c for c in rows.columns if c not in ("board", "attacks")]
        train.append(rows.select(small).filter(pl.Series(mask)))
        held.append(valid)
    return pl.concat(train), pl.concat(held)


def for_net(paths: Sequence[Path], trees: Trees) -> tuple[Seen, torch.Tensor, torch.Tensor]:
    """Turned into numbers month by month, because the tables take far more memory."""
    parts, offsets, labels = [], [], []
    for path in paths:
        rows, _ = month(path)
        rows, offset = thin(rows, trees.predict(rows), seed=len(parts))
        parts.append(seen_in(rows))
        offsets.append(torch.from_numpy(offset))
        labels.append(torch.from_numpy(rows["blunder"].to_numpy().astype(np.float32)))
    seen = Seen(*(torch.cat(list(part)) for part in zip(*parts, strict=True)))
    return seen, torch.cat(offsets), torch.cat(labels)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("step", choices=["trees", "net"])
    parser.add_argument("--rows", type=Path, nargs="+", required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--old", action="store_true", help="trees: only the inputs of before")
    parser.add_argument("--leaves", type=int, default=63)
    parser.add_argument("--rate", type=float, default=0.06)
    parser.add_argument("--rounds", type=int, default=2000)
    parser.add_argument("--epochs", type=float, default=3)
    parser.add_argument("--width", type=int, default=64)
    parser.add_argument("--blocks", type=int, default=5)
    parser.add_argument("--start", type=Path, help="net: go on with this one")
    parser.add_argument("--speed", type=float, default=3e-3, help="net: learning rate")
    parser.add_argument("--name", help="file name, when there are several to compare")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    if args.step == "trees":
        train, valid = for_trees(args.rows)
        print(f"{len(train):,} decisions to learn from, {len(valid):,} held out", flush=True)
        offset = -float(np.log(TREES_KEEP))
        names = columns.features() if args.old else columns.everything()
        trees = fit_trees(train, valid, names, offset, args.leaves, args.rate, args.rounds)
        trees.model.save_model(args.out / f"{args.name or 'trees'}.txt")
        result = metrics.score(valid["blunder"].to_numpy(), trees.predict(valid))
        print(f"log loss {result.log_loss:.5f}  auc {result.auc:.4f}")
        return
    trees = read_trees(args.out / "trees.txt")
    seen, offset, label = for_net(args.rows, trees)
    valid = pl.concat([month(path)[1] for path in args.rows])
    print(f"{len(label):,} decisions to learn from, {len(valid):,} held out", flush=True)
    model = fit(
        seen,
        offset,
        label,
        valid,
        width=args.width,
        blocks=args.blocks,
        epochs=args.epochs,
        rate=args.speed,
        start=restore(args.start) if args.start else None,
    )
    save(model, args.out / f"{args.name or 'net'}.pt")


if __name__ == "__main__":
    main()
