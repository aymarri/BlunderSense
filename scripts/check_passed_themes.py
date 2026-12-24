"""Looks for innocent explanations of the two themes that passed stage 5.

    python scripts/check_passed_themes.py --data data/study --out reports/narrow-themes

This was written after the result was known. It can weaken what may be said about a theme, but it
cannot change a verdict. Three questions:

1. Are the two themes one and the same?
2. Do they only follow from a player's rating or usual speed?
3. Does "wrong capture" only mean that some players capture more often in general?
"""

import argparse
import json
from pathlib import Path

import numpy as np
import polars as pl

from blundersense import narrow
from blundersense.data import boards_of, load, unpack_boards
from blundersense.persistence import halves, log_odds, probability

PASSED = ["bad square", "wrong capture"]
SHARE = 0.12  # of the decisions that were not blunders


def captured(rows: pl.DataFrame) -> np.ndarray:
    """Whether the move took something. A pawn that changes file onto an empty square did too."""
    boards = unpack_boards(boards_of(rows))
    start, end = rows["played_from"].to_numpy(), rows["played_to"].to_numpy()
    each = np.arange(len(rows))
    takes = (boards[each, end] >= 7) & (boards[each, end] <= 12)
    return takes | ((boards[each, start] == 1) & (start % 8 != end % 8))


def agree(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.corrcoef(a, b)[0, 1])


def without(values: np.ndarray, *known: np.ndarray) -> np.ndarray:
    x = np.column_stack([np.ones(len(values)), *known])
    return values - x @ np.linalg.lstsq(x, values, rcond=None)[0]


def habit(path: Path, players: pl.Series, half_of: pl.DataFrame) -> np.ndarray:
    """How much more often each player captures than typical, outside blunders, per half."""
    ids = set(players)
    kept = load(path).filter(~pl.col("blunder"))
    kept = kept.filter(pl.int_range(pl.len()).hash(1) % 1000 < 1000 * SHARE)
    listed = pl.Series(list(ids), dtype=pl.UInt64).implode()
    ours = kept.filter(pl.col("mover_id").is_in(listed))
    crowd = kept.filter(~pl.col("mover_id").is_in(listed) & ~pl.col("opp_id").is_in(listed))
    del kept
    took, typical_took = captured(ours), captured(crowd)
    model = narrow.fit(narrow.with_details(crowd), typical_took, 63, 500)
    chance = narrow.predict(model, narrow.with_details(ours)).astype(float)
    where = ours.select("mover_id", "game_id").join(
        half_of, on=["mover_id", "game_id"], how="left", maintain_order="left"
    )
    known = where["half"].is_not_null().to_numpy()
    slot = (where["who"] + len(players) * where["half"].cast(pl.Int64)).to_numpy()[known]
    slot = slot.astype(int)
    size = 2 * len(players)
    more = np.bincount(slot, took[known] - chance[known], size)
    information = np.bincount(slot, (chance * (1 - chance))[known], size)
    return (more / np.maximum(information, 1e-9)).reshape(2, -1)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    rows = pl.read_parquet(args.data / "expected.parquet")
    studied = pl.read_parquet(args.data / "studied.parquet")["mover_id"].sort()
    mine = rows.filter(pl.col("mover_id").is_in(studied.implode()))
    order = pl.DataFrame({"mover_id": studied}).with_row_index("who")
    both_sides = pl.concat(
        [
            rows.select("game_id", "date", pl.col(c).alias("mover_id"))
            for c in ("mover_id", "opp_id")
        ]
    ).unique()
    half_of = halves(both_sides.join(order, on="mover_id"))
    del rows, both_sides
    mine = mine.join(
        half_of.select("mover_id", "game_id", "who", "half"), on=["mover_id", "game_id"]
    )
    slips = mine.filter("blunder")
    size = len(studied)
    slot = (slips["who"].cast(pl.Int64) + size * slips["half"]).to_numpy()
    enough = (np.bincount(slot, minlength=2 * size).reshape(2, -1) >= narrow.MIN_DECISIONS).all(0)

    # As in the study, whatever goes with a player's general level is taken off first.
    group = (mine["who"].cast(pl.Int64) + size * mine["half"]).to_numpy()
    p = probability(log_odds(mine["expected"].to_numpy().astype(float)))
    more = np.bincount(group, mine["blunder"].to_numpy() - p, 2 * size)
    general = (more / np.bincount(group, p * (1 - p), 2 * size)).reshape(2, -1)[:, enough]

    values = {}
    for theme in PASSED:
        way = narrow.WAYS.index(theme)
        p = slips[f"w{way}"].to_numpy().astype(float)
        y = (slips["after_ways"].to_numpy() >> way & 1).astype(float)
        information = np.maximum(np.bincount(slot, p * (1 - p), 2 * size), 1e-9)
        off = (np.bincount(slot, y - p, 2 * size) / information).reshape(2, -1)[:, enough]
        values[theme] = np.stack([without(off[h], general[h]) for h in (0, 1)])
    del mine

    raw = load(args.data / "rows.parquet").filter(pl.col("mover_id").is_in(studied.implode()))
    about = raw.group_by("mover_id").agg(
        pl.col("mover_rating").mean(), (pl.col("base_s") + 40 * pl.col("inc_s")).log().mean()
    )
    del raw
    about = order.join(about, on="mover_id", how="left", maintain_order="left")
    rating, pace = (about[c].to_numpy()[enough] for c in ("mover_rating", "base_s"))
    captures = habit(args.data / "rows.parquet", studied, half_of)[:, enough]

    a, b = (values[t] for t in PASSED)
    found = {
        "players": int(enough.sum()),
        "between the two themes, across halves": (agree(a[0], b[1]) + agree(a[1], b[0])) / 2,
        "capture habit, between halves": agree(*captures),
    }
    for theme, (first, second) in values.items():
        found[theme] = {
            "agreement": agree(first, second),
            "without rating and speed": agree(
                without(first, rating, pace, rating**2, pace**2),
                without(second, rating, pace, rating**2, pace**2),
            ),
            "with rating": agree((first + second) / 2, rating),
            "with speed": agree((first + second) / 2, pace),
            "with capture habit in the other half": (
                agree(first, captures[1]) + agree(second, captures[0])
            )
            / 2,
            "without capture habit": agree(without(first, *captures), without(second, *captures)),
        }
    print(json.dumps(found, indent=2))
    (args.out / "innocent.json").write_text(json.dumps(found, indent=2) + "\n")


if __name__ == "__main__":
    main()
