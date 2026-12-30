"""Are scores from the app's own small engine good enough for the report?

The rules and pass marks are in reports/own-scores/PROTOCOL.md, written before any result.

`pick` chooses the test games. The other steps read tables from the extractor, made with
`--model app/public/model.bin` so that they have the chance of a typical player in the column
`typical`:

    python -m blundersense.own pick  --games g.pgn --players p.txt --out data/own/test
    python -m blundersense.own learn --lichess l.parquet --own o.parquet --out reports/own-scores
    python -m blundersense.own test  --lichess l.parquet --own o.parquet --out reports/own-scores
    python -m blundersense.own unasked --learn u.parquet --own new.parquet --out reports/own-scores
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

import numpy as np
import polars as pl

from blundersense.data import BLUNDER, load
from blundersense.level import CLUSTER, NINETY, SPREAD, covered, estimate
from blundersense.persistence import log_odds, player_id, probability

RATINGS = [0, 1200, 1600, 2000, 4000]
CLOCKS = [0, 10, 30, 60, 180, 65_535]
# A band with fewer blunders than this says more about luck than about the engine.
ENOUGH = 300
TRIES = 1000


# What to add to the log odds z of the model:
# `a + b * z + c * (rating - 1500) / 400 + d * bullet + e * max(0, 1 - seconds left / 30)`.
Change = tuple[float, float, float, float, float]
NONE: Change = (0.0, 0.0, 0.0, 0.0, 0.0)


def inputs(rows: pl.DataFrame, change: Change = NONE) -> np.ndarray:
    """One, the log odds after this change, the rating, whether it is bullet, and the hurry."""
    z = log_odds(rows["typical"].to_numpy())
    rating = (rows["mover_rating"].to_numpy().astype(float) - 1500) / 400
    bullet = (rows["speed"] == "bullet").to_numpy().astype(float)
    hurry = np.maximum(0, 1 - rows["clock_s"].to_numpy().astype(float) / 30)
    parts = np.column_stack([np.ones(len(z)), z, rating, bullet, hurry])
    parts[:, 1] = z + parts @ change
    return parts


def fit(rows: pl.DataFrame, change: Change = NONE) -> Change:
    """The change, on top of the one given, that explains the blunders in these rows best."""
    x, y = inputs(rows, change), rows["blunder"].to_numpy().astype(float)
    weights = np.array([0.0, 1.0, 0.0, 0.0, 0.0])
    for _ in range(25):
        p = probability(x @ weights)
        # Without any bullet games there is nothing to learn about them, and that part stays zero.
        weights += np.linalg.lstsq((x * (p * (1 - p))[:, None]).T @ x, x.T @ (y - p), rcond=None)[0]
    a, b, *rest = weights.tolist()
    return a, b - 1, *rest


def hurry_alone(rows: pl.DataFrame, change: Change) -> Change:
    """The same change with the part for short time learned once more, on these rows."""
    x, y = inputs(rows, change), rows["blunder"].to_numpy().astype(float)
    more = 0.0
    for _ in range(25):
        p = probability(x[:, 1] + more * x[:, 4])
        more += ((y - p) @ x[:, 4]) / ((p * (1 - p)) @ x[:, 4] ** 2)
    return *change[:4], change[4] + float(more)


def correct(rows: pl.DataFrame, change: Change) -> np.ndarray:
    return probability(inputs(rows, change)[:, 1])


def bands(rows: pl.DataFrame) -> dict[str, pl.Series]:
    """Every group of decisions that has to be right on its own."""
    rating, clock = rows["mover_rating"], rows["clock_s"]
    found = {"all": pl.Series([True] * len(rows))}
    for name in rows["speed"].unique().sort():
        found[name] = rows["speed"] == name
    for low, high in zip(RATINGS, RATINGS[1:], strict=False):
        found[f"rating {low} to {high}"] = (rating >= low) & (rating < high)
    for low, high in zip(CLOCKS, CLOCKS[1:], strict=False):
        found[f"clock {low} to {high}"] = (clock >= low) & (clock < high)
    return found


def looked_at(rows: pl.DataFrame, sides: pl.DataFrame) -> pl.DataFrame:
    """Leaves out the opponent in games where only one side got the engine's second look."""
    other = sides.with_columns(~pl.col("white_to_move"))
    return rows.join(other, on=["game_id", "white_to_move"], how="anti")


def held_by_games(rows: pl.DataFrame, values: dict[str, np.ndarray], count=TRIES, seed=0):
    """Sums of every column for games drawn again and again, so that luck shows."""
    game = rows["game_id"].rank("dense").to_numpy().astype(int) - 1
    size = int(game.max()) + 1
    sums = np.column_stack([np.bincount(game, v, minlength=size) for v in values.values()])
    rng = np.random.default_rng(seed)
    draws = np.stack([rng.multinomial(size, np.full(size, 1 / size)) @ sums for _ in range(count)])
    return dict(zip(values, draws.T, strict=True))


def ratio(rows: pl.DataFrame, chance: np.ndarray) -> dict[str, float]:
    """Blunders divided by expected blunders, with a 95% interval over games."""
    y = rows["blunder"].to_numpy().astype(float)
    drawn = held_by_games(rows, {"y": y, "p": chance})
    low, high = np.percentile(drawn["y"] / drawn["p"], [2.5, 97.5])
    return {"ratio": float(y.sum() / chance.sum()), "low": float(low), "high": float(high)}


def same_moves(lichess: pl.DataFrame, own: pl.DataFrame) -> dict[str, float]:
    """How single blunders compare. Both tables hold every move, also in lost positions."""
    keys = ["game_id", "ply"]
    side = pl.col("win_before") >= BLUNDER
    pairs = lichess.select(*keys, pl.col("after_drop").alias("theirs"), side.alias("a")).join(
        own.select(*keys, pl.col("after_drop").alias("ours"), side.alias("b")), on=keys
    )
    pairs = pairs.filter(pl.col("a") | pl.col("b"))
    theirs, ours = pairs["theirs"].to_numpy(), pairs["ours"].to_numpy()
    lost_by_us = theirs[ours >= BLUNDER]
    both = ((theirs >= BLUNDER) & (ours >= BLUNDER)).sum()
    return {
        "moves": len(pairs),
        "blunders by Lichess": int((theirs >= BLUNDER).sum()),
        "blunders by the app": int((ours >= BLUNDER).sum()),
        "the same": int(both),
        "ours that lose 10 points or more by Lichess": float((lost_by_us >= 0.1).mean()),
        "Lichess losses of 30 points or more that we call a blunder": float(
            (ours[theirs >= 0.3] >= BLUNDER).mean()
        ),
    }


def shifts(lichess: pl.DataFrame, own: pl.DataFrame, change: Change) -> dict[str, dict[str, float]]:
    """Blunders over expected, the app's engine against Lichess, in every band."""
    out = {}
    left, right = bands(lichess), bands(own)
    for name in left:
        if name.startswith("clock"):
            continue
        a, b = lichess.filter(left[name]), own.filter(right[name])
        theirs = a["blunder"].sum() / a["typical"].sum()
        ours = b["blunder"].sum() / correct(b, change).sum()
        out[name] = {
            "blunders": int(a["blunder"].sum()),
            "lichess": float(theirs),
            "own": float(ours),
            "own against lichess": float(ours / theirs),
        }
    return out


def players(
    lichess: pl.DataFrame,
    own: pl.DataFrame,
    change: Change,
    spread: float = SPREAD,
    cluster: float = CLUSTER,
) -> dict:
    """What single players would be told. `own` holds one half of their games, `lichess` both."""
    mine = own.select("mover_id", "game_id").unique()
    first = lichess.join(mine, on=["mover_id", "game_id"], how="semi")
    second = lichess.join(mine, on=["mover_id", "game_id"], how="anti")
    ids = np.unique(second["mover_id"].to_numpy())
    ids = np.intersect1d(ids, own["mover_id"].to_numpy())

    def columns(rows: pl.DataFrame, change=NONE):
        # As a series, because a plain list of numbers this large does not fit Python's default.
        rows = rows.filter(pl.col("mover_id").is_in(pl.Series(ids, dtype=pl.UInt64).implode()))
        z = inputs(rows, change)[:, 1]
        who = np.searchsorted(ids, rows["mover_id"].to_numpy())
        return z, rows["blunder"].to_numpy().astype(float), who

    a, b, c = columns(own, change), columns(first), columns(second)
    ours, error = estimate(*a, len(ids), spread, cluster)
    theirs, _ = estimate(*b, len(ids), spread, cluster)

    def holds(start) -> float:
        z, y, who = (np.concatenate(pair) for pair in zip(start, c, strict=True))
        half = np.arange(len(z)) >= len(start[0])
        return float((np.abs(covered(z, y, who, half, spread, cluster)) < NINETY).mean())

    return {
        "players": len(ids),
        "games scored by the app": own["game_id"].n_unique(),
        "levels closer than half the range": float(
            (np.abs(ours - theirs) < NINETY * error / 2).mean()
        ),
        "range holds, app then Lichess": holds(a),
        "range holds, Lichess then Lichess": holds(b),
        "average level, app": float(ours.mean()),
        "average level, Lichess": float(theirs.mean()),
    }


def calibration(rows: pl.DataFrame, chance: np.ndarray) -> dict[str, dict[str, float]]:
    """Every band: what was expected, what happened, and how far apart, in points."""
    out = {}
    y = rows["blunder"].to_numpy().astype(float)
    for name, mask in bands(rows).items():
        keep = mask.to_numpy()
        if keep.any():
            wanted, seen = 100 * chance[keep].mean(), 100 * y[keep].mean()
            out[name] = {
                "decisions": int(keep.sum()),
                "expected": float(wanted),
                "happened": float(seen),
                "points off": float(seen - wanted),
                **ratio(rows.filter(mask), chance[keep]),
            }
    return out


def unasked(learn: pl.DataFrame, test: pl.DataFrame, change: Change) -> dict:
    """Games that nobody had analysed: the last part of the change, then the test on new ones."""
    whole = hurry_alone(learn, change)
    return {
        "learned on": learn["game_id"].n_unique(),
        "games": test["game_id"].n_unique(),
        "change": whole,
        "without it": calibration(test, correct(test, change)),
        "test": calibration(test, correct(test, whole)),
    }


def pick(text: str, wanted: set[int], count: int, most: int) -> dict[str, list]:
    """At most `most` games for each of `count` players, dealt in turn into two halves.

    Games between two of the players are left out, so that every game belongs to one of them.
    """
    theirs: dict[int, list] = {}
    for game in ("\n" + text).split("\n[Event ")[1:]:
        tags = dict(re.findall(r'^\[(\w+) "(.*)"\]$', "[Event " + game, re.M))
        ids = [player_id(tags["White"]), player_id(tags["Black"])]
        mine = [side for side in (0, 1) if ids[side] in wanted]
        if len(mine) == 1:
            place = tags["Site"].rsplit("/", 1)[1]
            entry = (tags["UTCDate"], tags["UTCTime"], place, mine[0], "[Event " + game.strip())
            theirs.setdefault(ids[mine[0]], []).append(entry)
    rng = np.random.default_rng(10)
    enough = sorted(who for who, games in theirs.items() if len(games) >= most)
    chosen = rng.permutation(np.array(enough, dtype=np.uint64))[:count]
    out: dict[str, list] = {"all": [], "scored": [], "sides": []}
    for who in chosen.tolist():
        games = sorted(theirs[who])
        some = sorted(rng.permutation(len(games))[:most].tolist())
        for turn, at in enumerate(some):
            *_, place, side, game = games[at]
            out["all"].append(game)
            if turn % 2 == 0:
                out["scored"].append(game)
            out["sides"].append(f"{place} {('white', 'black')[side]}")
    return out


def everything(path: Path) -> pl.DataFrame:
    return pl.read_parquet(path, columns=["game_id", "ply", "win_before", "after_drop"])


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("step", choices=["pick", "learn", "test", "unasked"])
    parser.add_argument("--lichess", type=Path, nargs="+")
    parser.add_argument("--own", type=Path, nargs="+")
    parser.add_argument("--learn", type=Path, help="unasked: other games, to learn from")
    parser.add_argument("--games", type=Path, help="pick: games of many players")
    parser.add_argument("--players", type=Path, help="pick: numbers of the players to pick from")
    parser.add_argument("--count", type=int, default=400, help="pick: how many players")
    parser.add_argument("--sides", type=Path, help="whose moves count: lines of game and side")
    parser.add_argument("--name", help="name of the result, when it is not the step")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    if args.step == "pick":
        wanted = {int(line) for line in args.players.read_text().split()}
        for name, lines in pick(args.games.read_text(), wanted, args.count, 16).items():
            gap = "\n" if name == "sides" else "\n\n"
            (args.out / f"{name}.txt").write_text(gap.join(lines) + "\n")
            print(f"{len(lines)} {name}")
        return
    change_file = args.out / "change.json"
    own = load(args.own)
    if args.sides:
        sides = pl.read_csv(
            args.sides, separator=" ", has_header=False, new_columns=["game_id", "side"]
        ).select("game_id", white_to_move=pl.col("side") == "white")
    if args.step == "learn":
        lichess = load(args.lichess).join(own.select("game_id").unique(), on="game_id", how="semi")
        if args.sides:
            own, lichess = looked_at(own, sides), looked_at(lichess, sides)
        # The model is a little off in any month. Only the difference is the engine's.
        change = tuple(ours - theirs for ours, theirs in zip(fit(own), fit(lichess), strict=True))
        found = {
            "change": change,
            "games": own["game_id"].n_unique(),
            "single moves": same_moves(everything(args.lichess), everything(args.own)),
            "shift": shifts(lichess, own, change),
            "shift without the change": shifts(lichess, own, NONE),
        }
        change_file.write_text(json.dumps([round(part, 3) for part in change]) + "\n")
    elif args.step == "test":
        change = tuple(json.loads(change_file.read_text()))
        keys = ["game_id", "white_to_move"]
        own = own.join(sides, on=keys, how="semi")
        lichess = load(args.lichess)
        same = lichess.join(sides, on=keys, how="semi")
        half = same.join(own.select("game_id").unique(), on="game_id", how="semi")
        chosen = pl.scan_parquet(args.own).select("game_id", "ply").collect()
        white = chosen.with_columns((pl.col("ply") % 2 == 0).alias("white_to_move"))
        moves = white.join(sides, on=keys, how="semi").select("game_id", "ply")
        found = {
            "single moves": same_moves(
                everything(args.lichess).join(moves, on=["game_id", "ply"], how="semi"),
                everything(args.own),
            ),
            "shift": shifts(half, own, change),
            "players": players(same, own, change),
        }
    else:
        found = unasked(load(args.learn), own, tuple(json.loads(change_file.read_text())))
        change_file.write_text(json.dumps([round(part, 3) for part in found["change"]]) + "\n")
    text = json.dumps(found, indent=2)
    print(text)
    (args.out / f"{args.name or args.step}.json").write_text(text + "\n")


if __name__ == "__main__":
    main()
