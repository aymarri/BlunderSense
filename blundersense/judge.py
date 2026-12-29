"""The model in the app: trees and network together, as one reusable object.

    python -m blundersense.judge --folder models/next --rows data/model/2026-10.parquet

fits the three numbers of the blend on games that neither of the two has seen.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
import polars as pl
from sklearn.linear_model import LogisticRegression

from blundersense import columns
from blundersense.baselines import Trees
from blundersense.data import load
from blundersense.net import BlunderNet, predict
from blundersense.train import restore


def log_odds(p: np.ndarray) -> np.ndarray:
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return np.log(p / (1 - p))


def weigh(trees: np.ndarray, net: np.ndarray, y: np.ndarray) -> list[float]:
    """Start, weight of the trees, weight of the network, all in log odds."""
    both = np.column_stack([log_odds(trees), log_odds(net)])
    fitted = LogisticRegression(C=1e6).fit(both, y)
    return [float(fitted.intercept_[0]), *fitted.coef_[0].tolist()]


def mix(trees: np.ndarray, net: np.ndarray, weights: list[float]) -> np.ndarray:
    start, a, b = weights
    return 1 / (1 + np.exp(-(start + a * log_odds(trees) + b * log_odds(net))))


class Judge:
    """Chance that a typical player of this rating, with this much time, blunders here."""

    def __init__(self, trees: Trees, net: BlunderNet, weights: list[float]):
        self.trees, self.net, self.weights = trees, net, weights

    def parts(self, frame: pl.DataFrame) -> dict[str, np.ndarray]:
        """Every model's answer, for comparing them."""
        trees, net = self.trees.predict(frame), predict(self.net, frame)
        return {"trees": trees, "network": net, "together": mix(trees, net, self.weights)}

    def predict(self, frame: pl.DataFrame) -> np.ndarray:
        return self.parts(frame)["together"]

    @classmethod
    def load(cls, folder: Path) -> Judge:
        trees = Trees(columns.everything())
        trees.model = lgb.Booster(model_file=folder / "trees.txt")
        weights = json.loads((folder / "blend.json").read_text())
        return cls(trees, restore(folder / "net.pt"), weights)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--folder", type=Path, required=True)
    parser.add_argument("--rows", type=Path, required=True)
    args = parser.parse_args()
    (args.folder / "blend.json").write_text("[0, 1, 0]\n")
    judge = Judge.load(args.folder)
    rows = load(args.rows)
    parts = judge.parts(rows)
    weights = weigh(parts["trees"], parts["network"], rows["blunder"].to_numpy())
    (args.folder / "blend.json").write_text(json.dumps(weights) + "\n")
    print(f"start {weights[0]:+.3f}, trees {weights[1]:.3f}, network {weights[2]:.3f}")


if __name__ == "__main__":
    main()
