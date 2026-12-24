"""The best model from the first results, trees and network together, as one reusable object.

    python -m blundersense.judge --train data/rows/2026-10.parquet --net models/net.pt \
        --out models/judge
"""

from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

import lightgbm as lgb
import numpy as np
import polars as pl

from blundersense import columns
from blundersense.baselines import Trees
from blundersense.data import load, split_by_game
from blundersense.evaluate import blend
from blundersense.net import BlunderNet, predict
from blundersense.train import restore


def log_odds(p: np.ndarray) -> np.ndarray:
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return np.log(p / (1 - p))


class Judge:
    """Chance that a typical player of this rating, with this much time, blunders here."""

    def __init__(self, trees: Trees, net: BlunderNet, shift: float, weights: list[float]):
        self.trees, self.net, self.shift, self.weights = trees, net, shift, weights

    @classmethod
    def fit(cls, train: pl.DataFrame, valid: pl.DataFrame, net_path: Path) -> Judge:
        trees = Trees(columns.features()).fit(train, valid)
        net, shift = restore(net_path)
        both = blend(trees.predict(valid), predict(net, valid, shift), valid["blunder"].to_numpy())
        # The blend is linear in log odds, so three numbers describe it completely.
        half, high = np.array([0.5]), np.array([1 / (1 + np.exp(-1.0))])
        start = float(log_odds(both(half, half))[0])
        slopes = [float(log_odds(both(*pair))[0]) - start for pair in [(high, half), (half, high)]]
        return cls(trees, net, shift, [start, *slopes])

    def parts(self, frame: pl.DataFrame) -> dict[str, np.ndarray]:
        """Every model's answer, for comparing them."""
        trees, net = self.trees.predict(frame), predict(self.net, frame, self.shift)
        start, a, b = self.weights
        z = start + a * log_odds(trees) + b * log_odds(net)
        return {"trees": trees, "network": net, "together": 1 / (1 + np.exp(-z))}

    def predict(self, frame: pl.DataFrame) -> np.ndarray:
        return self.parts(frame)["together"]

    def save(self, folder: Path, net_path: Path) -> None:
        folder.mkdir(parents=True, exist_ok=True)
        self.trees.model.save_model(folder / "trees.txt")
        shutil.copy(net_path, folder / "net.pt")
        (folder / "blend.json").write_text(json.dumps(self.weights) + "\n")

    @classmethod
    def load(cls, folder: Path) -> Judge:
        trees = Trees(columns.features())
        trees.model = lgb.Booster(model_file=folder / "trees.txt")
        net, shift = restore(folder / "net.pt")
        return cls(trees, net, shift, json.loads((folder / "blend.json").read_text()))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--train", type=Path, required=True)
    parser.add_argument("--net", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    train, valid = split_by_game(load(args.train), 0.05)
    judge = Judge.fit(train, valid, args.net)
    judge.save(args.out, args.net)
    print(f"blend weights {judge.weights}, saved to {args.out}")


if __name__ == "__main__":
    main()
