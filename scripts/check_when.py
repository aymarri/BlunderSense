"""Looks for innocent explanations of the theme that passed the second study.

python scripts/check_when.py --data data/when --out reports/when
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import polars as pl

from blundersense import level
from blundersense.data import load
from blundersense.gifts import NONE, NOW, of_the_study, read, unshared
from blundersense.habits import HABITS, expected, fit, went
from blundersense.persistence import halves, log_odds, probability

ENOUGH = 50


def circumstances(rows: pl.DataFrame, size: int) -> np.ndarray:
    """Who somebody is and plays, for each half: rating, the gap to the opponents, and speeds."""
    rating, other = (pl.col(f"{who}_rating").cast(pl.Float64) for who in ("mover", "opp"))
    gap = other - rating
    parts = [
        rating.mean().alias("rating"),
        (rating**2).mean().alias("square"),
        gap.mean().alias("gap"),
        gap.abs().mean().alias("size of the gap"),
        *[(pl.col("speed") == s).mean().alias(s) for s in ("bullet", "blitz")],
    ]
    out = np.full((2, size, len(parts)), np.nan)
    for who, half, *values in rows.group_by("who", "half").agg(parts).iter_rows():
        out[half, who] = values
    return out


def surprise(rows: pl.DataFrame, size: int, known: np.ndarray | None = None) -> np.ndarray:
    """What comes on top of the general level after a mistake of the opponent, for each half.
    `known` is what else may explain it, and gets taken out."""
    z, y, gift = unshared(rows), rows["blunder"].to_numpy().astype(float), rows["gift"].to_numpy()
    who, half = rows["who"].to_numpy(), rows["half"].to_numpy()
    out = []
    for h in (0, 1):
        k = (half == h) & (gift == NONE)
        usual = level.estimate(z[k], y[k], who[k], size)[0]
        k = (half == h) & (gift == NOW)
        p = probability(z[k] + usual[who[k]])
        up, information = (np.bincount(who[k], v, size) for v in (y[k] - p, p * (1 - p)))
        count = np.bincount(who[k], minlength=size)
        with np.errstate(divide="ignore", invalid="ignore"):
            found = np.where(count >= ENOUGH, up / information, np.nan)
        there = np.isfinite(found)
        x = np.column_stack([np.ones(size), usual, *([] if known is None else known[h].T)])[there]
        x[:, 1:] = (x[:, 1:] - x[:, 1:].mean(0)) / x[:, 1:].std(0)
        found[there] -= x @ np.linalg.lstsq(x, found[there], rcond=None)[0]
        out.append(found)
    return np.stack(out)


def habit(rows: pl.DataFrame, chance: np.ndarray, name: str, size: int) -> np.ndarray:
    """How much more often somebody's blunders are of this kind, for each half."""
    y, z = went(rows, name).astype(float), log_odds(chance)
    z = level.without_shared(z, y, rows["mover_rating"].to_numpy())
    p = probability(z)
    slot = rows["who"].to_numpy() + size * rows["half"].to_numpy()
    up, information = (np.bincount(slot, v, 2 * size) for v in (y - p, p * (1 - p)))
    with np.errstate(divide="ignore", invalid="ignore"):
        return (up / information).reshape(2, size)


def match(a: np.ndarray, b: np.ndarray) -> dict[str, float]:
    known = np.isfinite(a) & np.isfinite(b)
    return {"players": int(known.sum()), "agreement": float(np.corrcoef(a[known], b[known])[0, 1])}


def crossed(a: np.ndarray, b: np.ndarray) -> dict[str, float]:
    """One thing in one half with another thing in the other half, both ways."""
    found = match(a[0], b[1]), match(a[1], b[0])
    return {
        "players": found[0]["players"],
        "agreement": (found[0]["agreement"] + found[1]["agreement"]) / 2,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--data", type=Path, required=True, help="the folder of the study")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    studied = pl.read_parquet(args.data / "studied.parquet")["mover_id"]
    table = args.data / "rows.parquet"
    rows, known = read(table, studied), of_the_study(args.data)
    # Both hold the same decisions in the same order, and only one of them has the expected chance.
    for name in ("game_id", "blunder", "gift"):
        assert (rows[name] == known[name]).all(), name
    rows = halves(rows.with_columns(known["typical"]))
    del known
    # What a typical blunder is like comes from everybody else.
    others = load(table).filter("blunder", ~pl.col("mover_id").is_in(studied.implode()))
    typical = {name: fit(others, name) for name in HABITS}
    rows = rows.with_columns((pl.col("mover_id").rank("dense") - 1).cast(pl.Int64).alias("who"))
    size = int(rows["who"].max()) + 1
    as_it_is = surprise(rows, size)
    win = pl.col("win_before")
    found = {
        "as it is": match(*as_it_is),
        "without rating, the gap to the opponents, and speed": match(
            *surprise(rows, size, circumstances(rows, size))
        ),
        "only when neither side is winning, 35% to 85%": match(
            *surprise(rows.filter(win.is_between(0.35, 0.85)), size)
        ),
        "only from 85% on": match(
            *surprise(rows.filter((win >= 0.85) | (pl.col("gift") == NONE)), size)
        ),
    }
    for speed in ("bullet", "blitz", "rapid"):
        found[f"only {speed}"] = match(*surprise(rows.filter(pl.col("speed") == speed), size))
    slips = rows.filter("blunder")
    chances = expected(typical, slips)
    for name, title in HABITS.items():
        found[f"with the habit {title!r}"] = crossed(
            as_it_is, habit(slips, chances[name], name, size)
        )
    after = slips.filter(pl.col("gift") == NOW)
    found["what these blunders are"] = {
        "blunders": len(after),
        "of all blunders": len(after) / len(slips),
        "of all decisions": float((rows["gift"] == NOW).mean()),
        "back to where it was before the gift, or worse": float(
            (after["after_drop"] >= after["prev_opp_drop"]).mean()
        ),
        "blunders in 100 decisions, after a gift": 100
        * float(rows.filter(pl.col("gift") == NOW)["blunder"].mean()),
        "blunders in 100 decisions, at other times": 100
        * float(rows.filter(pl.col("gift") == NONE)["blunder"].mean()),
    }
    print(json.dumps(found, indent=2))
    (args.out / "innocent.json").write_text(json.dumps(found, indent=2) + "\n")


if __name__ == "__main__":
    main()
