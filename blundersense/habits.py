"""The two themes that passed stage 5, made ready for the app.

    B=extractor/target/release/blundersense-extractor
    $B data/raw/2026-10 --themes --out data/rows/2026-10-themes.parquet
    $B data/raw/2026-11 --themes --out data/rows/2026-11-themes.parquet
    python -m blundersense.habits --train data/rows/2026-10-themes.parquet \
        --test data/rows/2026-11-themes.parquet --players data/study --out reports/app

"Your blunders are captures more often than typical" needs a typical player. Two small models learn
how often a blunder in such a position is a bad square, and how often it is a capture. They learn
from 2026, because players of 2017 left pieces on bad squares about a quarter more often.

To make the numbers that the app's tests compare themselves with:

    $B app/public/example.pgn --themes --out data/ex.parquet
    python -m blundersense.habits --rows data/ex.parquet --expected app/tests/habits.json
"""

from __future__ import annotations

import argparse
import json
import struct
from pathlib import Path

import lightgbm as lgb
import numpy as np
import polars as pl

from blundersense import columns
from blundersense.baselines import matrix
from blundersense.data import load, split_by_game
from blundersense.export import tree_bytes
from blundersense.level import NINETY, covered, estimate, without_shared
from blundersense.narrow import WAYS
from blundersense.persistence import halves, log_odds, probability

HABITS = {"square": "bad square", "capture": "wrong capture"}
# How much players really differ, in log odds, and how much blunders in one game hang together.
# Both are measured by `check`, and app/src/habits.ts uses the same numbers.
SPREAD = {"square": 0.31, "capture": 0.21}
CLUSTER = {"square": 1.04, "capture": 1.04}
MODEL = Path("app/public/habits.bin")
TREES = Path("models/habits")


def went(rows: pl.DataFrame, habit: str) -> np.ndarray:
    return rows["after_ways"].to_numpy() >> WAYS.index(HABITS[habit]) & 1


def fit(slips: pl.DataFrame, habit: str) -> lgb.Booster:
    train, valid = split_by_game(slips, 0.1)
    names = columns.features()
    params = {
        "objective": "binary",
        "learning_rate": 0.08,
        "num_leaves": 15,
        "min_data_in_leaf": 200,
        "feature_fraction": 0.8,
        "bagging_fraction": 0.8,
        "bagging_freq": 1,
        "verbosity": -1,
        "seed": 0,
    }
    data = lgb.Dataset(matrix(train, names), went(train, habit), feature_name=names)
    held = data.create_valid(matrix(valid, names), went(valid, habit))
    stop = lgb.early_stopping(30, verbose=False)
    return lgb.train(params, data, 500, valid_sets=[held], callbacks=[stop])


def packed(models: dict[str, lgb.Booster]) -> bytes:
    """Read by `Habits` in extractor/src/judge.rs, in the order of HABITS."""
    out = b"BSH1"
    for habit in HABITS:
        text = models[habit].model_to_string(num_iteration=models[habit].best_iteration)
        trees = [tree_bytes(part) for part in text.split("\nTree=")[1:]]
        out += struct.pack("<I", len(trees)) + b"".join(trees)
    return out


def expected(models: dict[str, lgb.Booster], rows: pl.DataFrame) -> dict[str, np.ndarray]:
    seen = matrix(rows, columns.features())
    return {habit: model.predict(seen) for habit, model in models.items()}


def on_new_games(chance: np.ndarray, y: np.ndarray, rating: np.ndarray) -> dict:
    """Do the promised shares come true in a month the model has not seen?"""
    bands = {"up to 1200": rating < 1200, "1200 to 1600": (rating >= 1200) & (rating < 1600)}
    bands |= {"1600 to 2000": (rating >= 1600) & (rating < 2000), "2000 and up": rating >= 2000}
    groups = {"all": rating > 0, **bands}
    return {
        name: {
            "blunders": int(k.sum()),
            "expected": float(chance[k].mean()),
            "real": float(y[k].mean()),
        }
        for name, k in groups.items()
    }


def on_players(chance: np.ndarray, y: np.ndarray, rows: pl.DataFrame, habit: str) -> dict:
    """How much players differ, and whether the range from one half holds in the other."""
    out: dict = {}
    rows = rows.with_columns(chance=chance, went=y.astype(float))
    for name, in_time_order in (("dealt", False), ("later", True)):
        cut = halves(rows, in_time_order)
        hit = cut["went"].to_numpy()
        z = without_shared(log_odds(cut["chance"].to_numpy()), hit, cut["mover_rating"].to_numpy())
        who = cut["mover_id"].rank("dense").to_numpy().astype(int) - 1
        size, second = int(who.max()) + 1, cut["half"].to_numpy() == 1
        far = covered(z, hit, who, second, SPREAD[habit], CLUSTER[habit])
        out[name] = float((np.abs(far) < NINETY).mean())
        if in_time_order:
            continue
        p = probability(z)
        surprise, information = (
            np.bincount(who + size * second, v, minlength=2 * size).reshape(2, size)
            for v in (hit - p, p * (1 - p))
        )
        shared = (surprise[0] * surprise[1]).sum() / (information[0] * information[1]).sum()
        out["players"] = size
        out["spread"] = float(np.sqrt(max(0.0, shared)))
        own = probability(z + estimate(z, hit, who, size, SPREAD[habit], CLUSTER[habit])[0][who])
        game = cut.select(pl.struct("mover_id", "game_id").rank("dense")).to_series().to_numpy()
        each = np.bincount(game.astype(int), hit - own)
        out["cluster"] = float((each**2).sum() / (own * (1 - own)).sum())
    return out


def studied(folder: Path) -> pl.DataFrame:
    ids = pl.read_parquet(folder / "studied.parquet")["mover_id"]
    return load(folder / "rows.parquet", movers=ids).filter("blunder").drop("board")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--train", type=Path)
    parser.add_argument("--test", type=Path)
    parser.add_argument("--players", type=Path, help="the folder of the stage 5 study")
    parser.add_argument("--out", type=Path)
    parser.add_argument("--rows", type=Path, help="extracted games to judge for the app's tests")
    parser.add_argument("--expected", type=Path, help="where to write what this side says of them")
    args = parser.parse_args()
    if args.rows:
        models = {h: lgb.Booster(model_file=TREES / f"{h}.txt") for h in HABITS}
        rows = load(args.rows).filter("blunder")
        chance = expected(models, rows)
        found = {
            f"{game}/{ply}": [
                [round(float(chance[h][i]), 6), int(went(rows, h)[i])] for h in HABITS
            ]
            for i, (game, ply) in enumerate(rows.select("game_id", "ply").iter_rows())
        }
        args.expected.write_text(json.dumps(found, separators=(",", ":")) + "\n")
        return
    slips = load(args.train).filter("blunder").drop("board")
    models = {habit: fit(slips, habit) for habit in HABITS}
    TREES.mkdir(parents=True, exist_ok=True)
    for habit, model in models.items():
        model.save_model(TREES / f"{habit}.txt", num_iteration=model.best_iteration)
    MODEL.write_bytes(packed(models))
    new = load(args.test).filter("blunder").drop("board")
    players = studied(args.players)
    fresh, theirs = expected(models, new), expected(models, players)
    found = {"trained_on": len(slips), "bytes": MODEL.stat().st_size}
    for habit in HABITS:
        rating = new["mover_rating"].to_numpy()
        found[habit] = {
            "on_new_games": on_new_games(fresh[habit], went(new, habit), rating),
            "on_players": on_players(theirs[habit], went(players, habit), players, habit),
        }
    print(json.dumps(found, indent=2))
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "habits.json").write_text(json.dumps(found, indent=2) + "\n")


if __name__ == "__main__":
    main()
