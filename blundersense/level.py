"""Is the app's range for a player's general level honest?

The app says "between 5% less and 12% more often than typical" and claims to be right 9 times out of
10. This checks that on real players: work out the range from half of someone's games, then see
whether the other half agrees with it.

    python -m blundersense.level --rows data/study/level.parquet --out reports/app

`estimate` is the same calculation as app/src/level.ts. A test holds the two together.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import polars as pl

from blundersense.data import load
from blundersense.judge import Judge
from blundersense.persistence import halves, log_odds, probability

# How much players of one rating really differ, in log odds.
SPREAD = 0.27
# Blunders come in clusters, so a game says less than independent moves would.
CLUSTER = 1.14
# How far the model itself is off for a whole group of players, in log odds. Measured in
# reports/better-model.
DOUBT = 0.0
NINETY = 1.645


def estimate(
    z: np.ndarray,
    blunder: np.ndarray,
    who: np.ndarray,
    size: int,
    spread: float = SPREAD,
    cluster: float = CLUSTER,
) -> np.ndarray:
    """Shift and its standard deviation for every player, in log odds. `z` is the typical player."""
    actual = np.bincount(who, blunder, minlength=size)
    shift = np.zeros(size)
    prior = 1 / spread**2
    for step in range(31):
        p = probability(z + shift[who])
        information = np.bincount(who, p * (1 - p), minlength=size) / cluster
        if step == 30:
            break
        slope = (actual - np.bincount(who, p, minlength=size)) / cluster - shift * prior
        shift += np.clip(slope / (information + prior), -1, 1)
    return np.stack([shift, 1 / np.sqrt(information + prior)])


def own_part(
    z: np.ndarray, blunder: np.ndarray, who: np.ndarray, size: int, doubt: float = DOUBT
) -> np.ndarray:
    """The same, after taking out what may be the model's error and not the player."""
    both = SPREAD**2 + doubt**2
    shift, error = estimate(z, blunder, who, size, np.sqrt(both))
    share = SPREAD**2 / both
    return np.stack([share * shift, np.sqrt((share * error) ** 2 + share * doubt**2)])


def summary(chance: np.ndarray, blunder: np.ndarray, doubt: float = DOUBT) -> dict[str, float]:
    """What the app shows for one player."""
    z, everything = log_odds(chance), np.zeros(len(chance), int)
    shift, error = own_part(z, blunder, everything, 1, doubt)[:, 0]
    expected = chance.sum()
    names = {"ratio": 0.0, "low": -NINETY, "high": NINETY}
    return {
        "expected": float(expected),
        **{n: float(probability(z + shift + w * error).sum() / expected) for n, w in names.items()},
    }


def without_shared(z: np.ndarray, blunder: np.ndarray, rating: np.ndarray) -> np.ndarray:
    """Removes what all these players have in common.

    The model knows players of 2026, and these games are from 2017. Ratings meant something slightly
    different then. That would shift everybody, so it says nothing about single players.
    """
    r = (rating - 1600) / 400
    shared = np.column_stack([np.ones(len(z)), r, r * r, z + 3])
    weights = np.zeros(shared.shape[1])
    for _ in range(8):
        p = probability(z + shared @ weights)
        curve = (shared * (p * (1 - p))[:, None]).T @ shared
        weights += np.linalg.solve(curve, shared.T @ (blunder - p))
    return z + shared @ weights


def covered(
    z: np.ndarray,
    blunder: np.ndarray,
    who: np.ndarray,
    second: np.ndarray,
    spread: float = SPREAD,
    cluster: float = CLUSTER,
) -> np.ndarray:
    """For every player: how far the second half is from what the first half said, in deviations."""
    size = int(who.max()) + 1
    shift, error = estimate(z[~second], blunder[~second], who[~second], size, spread, cluster)
    p = probability(z[second] + shift[who[second]])
    surprise = np.bincount(who[second], blunder[second] - p, minlength=size)
    information = np.bincount(who[second], p * (1 - p), minlength=size)
    # Two kinds of doubt: luck in the second half, and the range from the first.
    return surprise / np.sqrt(cluster * information + (information * error) ** 2 + 1e-12)


def check(rows: pl.DataFrame) -> dict:
    rows = rows.with_columns(pl.struct("mover_id", "game_id").rank("dense").alias("sitting"))
    out: dict = {"decisions": len(rows)}
    for name, in_time_order in (("dealt", False), ("later", True)):
        cut = halves(rows, in_time_order)
        y = cut["blunder"].to_numpy().astype(float)
        z = without_shared(log_odds(cut["expected"].to_numpy()), y, cut["mover_rating"].to_numpy())
        who = cut["mover_id"].rank("dense").to_numpy().astype(int) - 1
        size = int(who.max()) + 1
        second = cut["half"].to_numpy() == 1
        far = np.abs(covered(z, y, who, second))
        games = cut.group_by("mover_id").agg(pl.col("game_id").n_unique()).sort("mover_id")
        games = games["game_id"].to_numpy()
        groups = {"all": games > 0, "up to 25 games": games <= 25, "over 60 games": games > 60}
        out[name] = {g: float((far[k] < NINETY).mean()) for g, k in groups.items() if k.any()}
        if in_time_order:
            continue
        out["players"] = size
        # The two numbers at the top of this file, measured again on these players.
        p = probability(z)
        slot = who + size * second
        surprise, information = (
            np.bincount(slot, values, minlength=2 * size).reshape(2, size)
            for values in (y - p, p * (1 - p))
        )
        spread = (surprise[0] * surprise[1]).sum() / (information[0] * information[1]).sum()
        out["spread"] = float(np.sqrt(max(0, spread)))
        own = probability(z + estimate(z, y, who, size)[0][who])
        sitting = cut["sitting"].to_numpy().astype(int) - 1
        each = np.bincount(sitting, y - own)
        out["cluster"] = float((each**2).sum() / (own * (1 - own)).sum())
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--rows", type=Path, nargs="+", required=True)
    parser.add_argument("--judge", type=Path, default=Path("models/judge"))
    parser.add_argument("--min-games", type=int, default=16)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    games = pl.scan_parquet(args.rows).group_by("mover_id").agg(pl.col("game_id").n_unique())
    busy = games.filter(pl.col("game_id") >= args.min_games).collect()["mover_id"]
    rows = load(args.rows, movers=busy)
    # The trees alone are nearly as good as the whole model here, and far quicker.
    rows = rows.with_columns(pl.Series("expected", Judge.load(args.judge).trees.predict(rows)))
    found = check(rows)
    print(json.dumps(found, indent=2))
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "level.json").write_text(json.dumps(found, indent=2) + "\n")


if __name__ == "__main__":
    main()
