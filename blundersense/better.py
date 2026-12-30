"""Is another model better than the one in the app? Rules in reports/better-model/PROTOCOL.md.

    python -m blundersense.better choose --rows october.parquet --folder models/next \\
        --nets net big --out reports/better-model
    python -m blundersense.better test --rows november.parquet --now now.parquet \\
        --folder models/next --out reports/better-model
    python -m blundersense.better range --now now.parquet --out reports/better-model

`now.parquet` holds the same games from an extractor that was given the present model, so that its
chances are in the column `typical`. For the range of a new model, `--rows` are the games to learn
from and `--test` the ones to test on, both from an extractor that was given the new model.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import polars as pl

from blundersense import metrics
from blundersense.data import load
from blundersense.judge import Judge, mix, weigh
from blundersense.level import NINETY, estimate, own_part
from blundersense.net import predict
from blundersense.persistence import log_odds
from blundersense.train import read_trees, restore

RATINGS = [600, 800, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2400, 2600]
CLOCKS = [0, 5, 10, 20, 40, 90, 180, 65_536]
# With fewer decisions, luck alone could move a band by a point.
ENOUGH = 10_000
POINTS = 1.0
TRIES = 2000
# Of the ranges for made-up players, at least this share has to hold. They promise 90%.
HOLDS = 0.87


def losses(y: np.ndarray, p: np.ndarray) -> np.ndarray:
    p = np.clip(p, 1e-7, 1 - 1e-7)
    return -np.where(y, np.log(p), np.log1p(-p))


def gain(rows: pl.DataFrame, new: np.ndarray, old: np.ndarray, seed: int = 0) -> dict[str, float]:
    """How much lower the log loss of `new` is, with a 95% interval over games."""
    y = rows["blunder"].to_numpy()
    game = rows["game_id"].rank("dense").to_numpy().astype(int) - 1
    size = int(game.max()) + 1
    better = np.bincount(game, losses(y, old) - losses(y, new), minlength=size)
    count = np.bincount(game, minlength=size)
    rng = np.random.default_rng(seed)
    drawn = []
    for _ in range(TRIES):
        times = rng.multinomial(size, np.full(size, 1 / size))
        drawn.append(times @ better / (times @ count))
    low, high = np.percentile(drawn, [2.5, 97.5])
    return {"gain": float(better.sum() / count.sum()), "low": float(low), "high": float(high)}


def groups(values: np.ndarray, edges: list[int]) -> list[tuple[str, np.ndarray]]:
    """Bands between the edges. One that is too small joins its neighbour."""
    found: list[tuple[int, int]] = []
    start = edges[0]
    for end in edges[1:]:
        if ((values >= start) & (values < end)).sum() >= ENOUGH:
            found.append((start, end))
            start = end
    if start != edges[-1]:
        found = [*found[:-1], (found[-1][0] if found else edges[0], edges[-1])]
    return [(f"{a} to {b - 1}", (values >= a) & (values < b)) for a, b in found]


def bands(rows: pl.DataFrame) -> dict[str, list[tuple[str, np.ndarray]]]:
    speed = rows["speed"].to_numpy()
    return {
        "rating": groups(rows["mover_rating"].to_numpy(), RATINGS),
        "seconds left": groups(rows["clock_s"].to_numpy(), CLOCKS),
        "speed": [(name, speed == name) for name in ("bullet", "blitz", "rapid")],
    }


def honest(rows: pl.DataFrame, chance: np.ndarray) -> dict[str, list[dict]]:
    """Expected and real blunders in every band, in points."""
    y = rows["blunder"].to_numpy()
    return {
        kind: [
            {
                "band": name,
                "decisions": int(mask.sum()),
                "expected": 100 * float(chance[mask].mean()),
                "happened": 100 * float(y[mask].mean()),
                "points off": 100 * float(y[mask].mean() - chance[mask].mean()),
            }
            for name, mask in found
        ]
        for kind, found in bands(rows).items()
    }


def between(rows: pl.DataFrame) -> pl.DataFrame:
    return rows.filter(pl.col("mover_rating").is_between(RATINGS[0], RATINGS[-1] - 1))


def choose(args: argparse.Namespace) -> dict:
    """Every candidate on the same games. The weights of a blend come from half of them."""
    rows = between(load(args.rows))
    fits = (rows["game_id"].hash(seed=6) % 2 == 0).to_numpy()
    rest, y = rows.filter(~pl.Series(fits)), rows["blunder"].to_numpy()
    chances = {n: read_trees(args.folder / f"{n}.txt").predict(rows) for n in args.trees}
    best = min(chances, key=lambda name: metrics.log_loss(y, chances[name]))
    blends = {}
    for name in args.nets:
        chances[name] = predict(restore(args.folder / f"{name}.pt"), rows)
        both = f"{best} and {name}"
        blends[both] = weigh(chances[best][fits], chances[name][fits], y[fits])
        chances[both] = mix(chances[best], chances[name], blends[both])
    chances = {name: p[~fits] for name, p in chances.items()}
    y = y[~fits]
    order = sorted(chances, key=lambda name: metrics.log_loss(y, chances[name]))
    first = order[0]
    return {
        "decisions": len(rest),
        "candidates": {
            name: {
                "log loss": metrics.log_loss(y, chances[name]),
                "auc": metrics.score(y, chances[name]).auc,
                "best one is better by": gain(rest, chances[first], chances[name]),
            }
            for name in order
        },
        "weights": blends,
    }


def test(args: argparse.Namespace) -> dict:
    """The chosen model against the present one, once."""
    now = load(args.now).select("game_id", "ply", "typical")
    rows = between(load(args.rows)).join(now, on=["game_id", "ply"], how="inner")
    y, old = rows["blunder"].to_numpy(), rows["typical"].to_numpy()
    new = Judge.load(args.folder).predict(rows)
    if args.keep:
        kept = rows.with_columns(pl.Series("typical", new)).drop("speed", "clock_share", "blunder")
        kept.write_parquet(args.keep)
    better, bands_new = gain(rows, new, old), honest(rows, new)
    off = [abs(one["points off"]) for kind in bands_new.values() for one in kind]
    return {
        "decisions": len(rows),
        "games": rows["game_id"].n_unique(),
        "present model": metrics.score(y, old).as_dict(),
        "new model": metrics.score(y, new).as_dict(),
        "log loss lower by": better,
        "bands, new": bands_new,
        "bands, present": honest(rows, old),
        "clearly better": better["low"] > 0,
        "right in every band": max(off) <= POINTS,
        "most points off": max(off),
    }


def model_error(rows: pl.DataFrame) -> dict:
    """How far the model is off for whole groups of players, in log odds, beyond luck.

    A group is a step of 200 in rating at one speed. Each counts the same.
    """
    group = pl.struct(pl.col("mover_rating") // 200, "speed")
    rows = rows.filter(pl.len().over(group) >= ENOUGH)
    who = rows.select(group.rank("dense")).to_series().to_numpy().astype(int) - 1
    z, y = log_odds(rows["typical"].to_numpy()), rows["blunder"].to_numpy().astype(float)
    # With next to no opinion beforehand, this is just what was seen, and how much of it is luck.
    shift, luck = estimate(z, y, who, int(who.max()) + 1, spread=10)
    return {
        "groups": len(shift),
        "decisions": len(rows),
        "shared shift": float(shift.mean()),
        "model error": float(np.sqrt(max(0, (shift**2 - luck**2).mean()))),
    }


def made_up(rows: pl.DataFrame, doubt: float, games: int, count: int = 200, seed: int = 0) -> dict:
    """Players mixed from random games of one step of ratings are typical. Does the range say so?"""
    rng = np.random.default_rng(seed)
    found = {}
    for low in RATINGS[:-1]:
        some = rows.filter(pl.col("mover_rating").is_between(low, low + 199))
        some = some.sort("game_id", "mover_id")
        size = some.group_by("game_id", "mover_id", maintain_order=True).len()["len"]
        size = size.to_numpy().astype(int)
        if len(size) < 2 * games:
            continue
        z, y = log_odds(some["typical"].to_numpy()), some["blunder"].to_numpy().astype(float)
        end = size.cumsum()
        holds = np.zeros(2)
        for _ in range(count):
            chosen = rng.choice(len(size), games, replace=False)
            mine = np.concatenate([np.arange(end[g] - size[g], end[g]) for g in chosen])
            who = np.zeros(len(mine), int)
            for i, more in enumerate((0.0, doubt)):
                shift, error = own_part(z[mine], y[mine], who, 1, more)[:, 0]
                holds[i] += abs(shift) < NINETY * error
        found[f"{low} to {low + 199}"] = (holds / count).tolist()
    old, new = np.mean(list(found.values()), axis=0)
    return {"old range holds": old, "new range holds": new, "by rating, old and new": found}


def honest_range(args: argparse.Namespace) -> dict:
    rows = between(load(args.now or args.rows))
    if args.now:
        half = pl.col("game_id").hash(seed=8) % 2 == 0
        learn, rest = rows.filter(half), rows.filter(~half)
    else:
        learn, rest = rows, between(load(args.test))
    error = model_error(learn)
    tests = {f"{n} games": made_up(rest, error["model error"], n) for n in (300, 1000)}
    passes = all(one["new range holds"] >= HOLDS for one in tests.values())
    return {**error, "passes": bool(passes), **tests}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("step", choices=["choose", "test", "range"])
    parser.add_argument("--rows", type=Path)
    parser.add_argument("--now", type=Path)
    parser.add_argument("--test", type=Path, help="range: other games to test it on")
    parser.add_argument("--keep", type=Path, help="test: where to keep the new model's chances")
    parser.add_argument("--folder", type=Path)
    parser.add_argument("--trees", nargs="+", default=["trees"], help="choose: names of the trees")
    parser.add_argument("--nets", nargs="*", default=["net"], help="choose: names of the networks")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    text = json.dumps(
        {"choose": choose, "test": test, "range": honest_range}[args.step](args), indent=2
    )
    print(text)
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / f"{args.step}.json").write_text(text + "\n")


if __name__ == "__main__":
    main()
