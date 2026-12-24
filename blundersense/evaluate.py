"""Compares every model on a later month it has never seen.

    python -m blundersense.evaluate --train data/rows/2026-10.parquet \
        --test data/rows/2026-11.parquet --net models/net.pt --out reports/first-results
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import polars as pl

from blundersense import columns, metrics
from blundersense.baselines import Constant, Logistic, Trees
from blundersense.data import load, split_by_game

RATING_BANDS = [1000, 1300, 1600, 1900, 2200]
CLOCK_BANDS = [5, 10, 20, 40, 90, 180]


def band(column: str, edges: list[int]) -> pl.Expr:
    """Labels such as '<1000', '1000-1299' and '2200+', in order."""
    value = pl.col(column)
    out = pl.when(value < edges[0]).then(pl.lit(f"0:<{edges[0]}"))
    for i, (low, high) in enumerate(zip(edges, edges[1:], strict=False), start=1):
        out = out.when(value < high).then(pl.lit(f"{i}:{low}-{high - 1}"))
    return out.otherwise(pl.lit(f"{len(edges)}:{edges[-1]}+"))


def models() -> dict[str, object]:
    everything = columns.features()
    return {
        "always the average": Constant(),
        "rating": Logistic(columns.features("skill")),
        "rating + clock": Logistic(columns.features("skill", "clock")),
        "rating + clock, trees": Trees(columns.features("skill", "clock")),
        "position, trees": Trees(columns.features("eval", "position")),
        "everything, trees": Trees(everything),
        "everything except clock, trees": Trees([c for c in everything if c not in columns.CLOCK]),
        "everything except rating, trees": Trees([c for c in everything if c not in columns.SKILL]),
    }


def slices(test: pl.DataFrame, p: np.ndarray) -> dict[str, list[dict]]:
    """Observed and predicted blunder rate, and ranking quality, inside each kind of game."""
    table = test.with_columns(
        band("mover_rating", RATING_BANDS).alias("rating_band"),
        band("clock_s", CLOCK_BANDS).alias("clock_band"),
        pl.Series("p", p),
    )
    out = {}
    for column in ["rating_band", "clock_band", "speed"]:
        rows = []
        for (name,), group in sorted(table.group_by(column), key=lambda item: item[0]):
            result = metrics.score(group["blunder"].to_numpy(), group["p"].to_numpy())
            rows.append(
                {
                    "group": name.split(":")[-1],
                    "n": result.n,
                    "observed": result.rate,
                    "predicted": float(group["p"].mean()),
                    "auc": result.auc,
                }
            )
        out[column] = rows
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--train", type=Path, required=True)
    parser.add_argument("--test", type=Path, required=True)
    parser.add_argument("--net", type=Path)
    parser.add_argument("--threshold", type=float, default=0.20)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()

    train, valid = split_by_game(load(args.train, threshold=args.threshold), 0.05)
    test = load(args.test, threshold=args.threshold)
    y = test["blunder"].to_numpy()
    games = test["game_id"].to_numpy()
    known = pl.concat([train["mover_id"], valid["mover_id"]]).unique()
    new_player = (~test["mover_id"].is_in(known.implode())).to_numpy()
    print(f"train {len(train):,}  valid {len(valid):,}  test {len(test):,}", flush=True)

    predictions: dict[str, np.ndarray] = {}
    importance = {}
    for name, model in models().items():
        predictions[name] = model.fit(train, valid).predict(test)
        if name == "everything, trees":
            importance = model.importance()
            trees_valid = model.predict(valid)
    if args.net:
        from blundersense.net import predict
        from blundersense.train import restore

        net, shift = restore(args.net)
        predictions["board network"] = predict(net, test, shift)
        both = blend(trees_valid, predict(net, valid, shift), valid["blunder"].to_numpy())
        predictions["network + trees"] = both(
            predictions["everything, trees"], predictions["board network"]
        )

    results = {}
    for name, p in predictions.items():
        result = metrics.score(y, p).as_dict()
        result["balanced_accuracy"] = metrics.balanced_accuracy(y, p, float(y.mean()))
        result["auc_new_players"] = metrics.score(y[new_player], p[new_player]).auc
        results[name] = result
        print(
            f"{name:34s} log loss {result['log_loss']:.4f}  skill {result['skill']:.3f}  "
            f"auc {result['auc']:.4f}  ap {result['average_precision']:.3f}  "
            f"cal {result['calibration_error']:.4f}  bal {result['balanced_accuracy']:.3f}",
            flush=True,
        )

    best = min(results, key=lambda name: results[name]["log_loss"])

    def gain(rows: np.ndarray) -> float:
        return metrics.log_loss(y[rows], predictions["rating + clock, trees"][rows]) - (
            metrics.log_loss(y[rows], predictions[best][rows])
        )

    report = {
        "threshold": args.threshold,
        "train_rows": len(train),
        "train_games": train["game_id"].n_unique(),
        "test_rows": len(test),
        "test_games": test["game_id"].n_unique(),
        "test_share_new_players": float(new_player.mean()),
        "models": results,
        "best": best,
        "best_log_loss_gain_over_rating_and_clock_95": metrics.bootstrap_by_game(
            games, gain, rounds=100
        ),
        "importance": importance,
        "slices": slices(test, predictions[best]),
    }
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "results.json").write_text(json.dumps(report, indent=2) + "\n")
    test.select("game_id", "ply").with_columns(
        *[pl.Series(name, p.astype(np.float32)) for name, p in predictions.items()]
    ).write_parquet(args.test.with_suffix(".predictions.parquet"))


def blend(first: np.ndarray, second: np.ndarray, y: np.ndarray):
    """Combines two models with weights fitted on validation data only."""
    from sklearn.linear_model import LogisticRegression

    def log_odds(*ps: np.ndarray) -> np.ndarray:
        clipped = [np.clip(p, 1e-6, 1 - 1e-6) for p in ps]
        return np.column_stack([np.log(p / (1 - p)) for p in clipped])

    fitted = LogisticRegression().fit(log_odds(first, second), y)
    return lambda a, b: fitted.predict_proba(log_odds(a, b))[:, 1]


if __name__ == "__main__":
    main()
