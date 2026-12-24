"""Why does rating help more in some positions than in others?

Tries one explanation after another, all at once so that they cannot stand in for each other: how
hard the position is, how much time is left, checks, captures, loose pieces and so on.

    python -m blundersense.reasons --scored data/scored/2026-11.parquet \
        data/scored/2026-10-valid.parquet --out reports/trainable-positions/reasons.json
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import polars as pl

from blundersense.dial import logistic, raw_pairs, views

REASONS: dict[str, pl.Expr] = {
    "time left": pl.col("clock_s").cast(pl.Float64).log1p(),
    "winning or losing": pl.col("win_before"),
    "far from level": (pl.col("win_before") - 0.5).abs(),
    "forced mate": pl.col("eval_is_mate"),
    "opponent just slipped": pl.col("prev_opp_drop"),
    "own last move was bad": pl.col("prev_own_drop"),
    "in check": pl.col("in_check"),
    "number of legal moves": pl.col("legal_moves"),
    "captures available": pl.col("legal_captures"),
    "checks available": pl.col("legal_checks"),
    "pieces left": pl.col("pieces_left"),
    "own loose pieces": pl.col("own_hanging").clip(0, 9),
    "enemy loose pieces": pl.col("opp_hanging").clip(0, 9),
    "mate in one available": pl.col("has_mate_in_1"),
    "mate in one threatened": pl.col("faces_mate_in_1"),
}


def explain(scored: pl.DataFrame, reasons: dict[str, pl.Expr] = REASONS) -> dict[str, dict]:
    """Change in what 200 points are worth, in log odds, for a typical step in each reason.

    `worth` compares one standard deviation above average with the average. `sureness` is that
    change divided by its error: with this many reasons, only values beyond 3 deserve attention.
    """
    pairs = raw_pairs(scored)
    middle, shift = views(pairs)
    facts = scored.select(
        "game_id", "ply", *[e.cast(pl.Float64).alias(n) for n, e in reasons.items()]
    )
    facts = pairs.select("game_id", "ply").join(
        facts, on=["game_id", "ply"], how="left", maintain_order="left"
    )
    group = pairs["pair"].to_numpy()
    level = [(group == pair).astype(float) for pair in np.unique(group)]
    extra = shift - sum(inside * shift[inside > 0].mean() for inside in level)
    names = ["how hard it is", "the network's own guess", *reasons]
    values = [middle, extra, *[facts[name].to_numpy() for name in reasons]]
    values = [(v - v.mean()) / v.std() for v in values]
    side = np.where(pairs["stronger"].to_numpy(), -0.5, 0.5)
    y = pairs["blunder"].to_numpy().astype(float)
    # Every reason may also change how often people blunder at any rating. That is not the question.
    x = np.column_stack([side * v for v in values + level] + values + level)
    beta = logistic(x, y, middle, steps=8)
    p = 1 / (1 + np.exp(-(middle + x @ beta)))
    error = np.sqrt(np.diag(np.linalg.inv((x * (p * (1 - p))[:, None]).T @ x)))
    found = {
        name: {
            "worth": float(beta[i]),
            "error": float(error[i]),
            "sureness": float(beta[i] / error[i]),
        }
        for i, name in enumerate(names)
    }
    return dict(sorted(found.items(), key=lambda item: -abs(item[1]["sureness"])))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--scored", type=Path, nargs="+", required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    found = explain(pl.read_parquet(args.scored))
    args.out.write_text(json.dumps(found, indent=2) + "\n")
    for name, f in found.items():
        print(f"{name:26s} {f['worth']:+.3f} +- {f['error']:.3f}   sureness {f['sureness']:+.1f}")


if __name__ == "__main__":
    main()
