"""Do narrow themes last? Missed forks, weak back ranks, pieces left hanging and so on.

The rules were fixed first, in reports/narrow-themes/PROTOCOL.md. This file only carries them out.

    B=extractor/target/release/blundersense-extractor
    $B data/raw/2017-06 data/raw/2017-07 --count-players --out data/study/counts.csv
    python -m blundersense.narrow pick --counts data/study/counts.csv --out data/study/players.txt
    $B data/raw/2017-06 data/raw/2017-07 --themes --players data/study/players.txt --others 0.08 \
        --out data/study/rows.parquet
    python -m blundersense.narrow expect --rows data/study/rows.parquet --out data/study
    python -m blundersense.narrow simulate --data data/study --out reports/narrow-themes
    python -m blundersense.narrow study --data data/study --out reports/narrow-themes
"""

from __future__ import annotations

import argparse
import json
from collections.abc import Callable
from pathlib import Path

import lightgbm as lgb
import numpy as np
import polars as pl

from blundersense import columns
from blundersense.baselines import matrix
from blundersense.data import boards_of, load, split_by_game, unpack_boards
from blundersense.persistence import halves, log_odds, probability

# The same order as in extractor/src/themes.rs, where they are worked out.
SITUATIONS = [
    "free material",
    "knight fork to find",
    "other fork to find",
    "knight fork against you",
    "piece under attack",
    "pinned piece",
    "weak back rank",
    "after a trade",
    "time to take back",
    "rook endgame",
    "pawn endgame",
    "minor piece endgame",
    "queen endgame",
    "dangerous passed pawn",
    "opposite castling",
    "king in the centre",
]
WAYS = [
    "bad square",
    "ignored threat",
    "uncovered piece",
    "walked into a knight fork",
    "walked into another fork",
    "walked into mate",
    "walked into a back rank mate",
    "wrong capture",
]
THEMES = SITUATIONS + WAYS

# Everything below was fixed in the protocol before any result was seen.
MIN_GAMES = 200
MIN_DECISIONS = 50
MIN_PLAYERS = 300
PASS_MARK = 1 / 3
LEVEL = 1 - 0.05 / len(THEMES)
SPLITS = ["alternating", "in time order"]
LUCK_ROUNDS = 8

PIECES = [f"{side}_{piece}" for side in ("own", "opp") for piece in "pnbrq"]
FLAGS = [f"s{i}" for i in range(len(SITUATIONS))]
FEATURES = [*columns.features(), *PIECES, *FLAGS]


def with_details(rows: pl.DataFrame) -> pl.DataFrame:
    """Adds piece counts and one column per situation, all known before the move."""
    boards = unpack_boards(boards_of(rows))
    codes = [1, 2, 3, 4, 5, 7, 8, 9, 10, 11]
    counts = {
        name: (boards == code).sum(1).astype(np.uint8)
        for name, code in zip(PIECES, codes, strict=True)
    }
    has = [pl.col("situations") // 2**i % 2 for i in range(len(FLAGS))]
    flags = [bit.cast(pl.UInt8).alias(name) for bit, name in zip(has, FLAGS, strict=True)]
    return rows.drop("board").with_columns(*[pl.Series(k, v) for k, v in counts.items()], *flags)


def fit(
    rows: pl.DataFrame,
    label: np.ndarray,
    leaves: int,
    smallest: int,
    columns: list[str] = FEATURES,
) -> lgb.Booster:
    """Boosted trees that stop when a tenth of the games says they should."""
    rows = rows.with_columns(pl.Series("label", label))
    train, valid = split_by_game(rows, 0.1)
    params = {
        "objective": "binary",
        "learning_rate": 0.08,
        "num_leaves": leaves,
        "min_data_in_leaf": smallest,
        "feature_fraction": 0.8,
        "bagging_fraction": 0.8,
        "bagging_freq": 1,
        "verbosity": -1,
        "seed": 0,
    }
    train_set = lgb.Dataset(matrix(train, columns), train["label"].to_numpy())
    valid_set = train_set.create_valid(matrix(valid, columns), valid["label"].to_numpy())
    stop = lgb.early_stopping(30, verbose=False)
    return lgb.train(params, train_set, 500, valid_sets=[valid_set], callbacks=[stop])


def predict(
    model: lgb.Booster,
    rows: pl.DataFrame,
    batch: int = 2_000_000,
    columns: list[str] = FEATURES,
) -> np.ndarray:
    parts = [
        model.predict(matrix(rows[i : i + batch], columns)) for i in range(0, len(rows), batch)
    ]
    return np.concatenate(parts).astype(np.float32)


def expect(path: Path, out: Path) -> None:
    """Learns the typical player and writes what they would have done in the studied games."""
    seen = pl.scan_parquet(path).filter(pl.col("win_before") >= 0.2)
    games = seen.group_by("mover_id").agg(pl.col("game_id").n_unique().alias("games")).collect()
    chosen = set((out / "players.txt").read_text().split())
    studied = games.filter(
        pl.col("games") >= MIN_GAMES, pl.col("mover_id").cast(pl.String).is_in(list(chosen))
    )["mover_id"]
    rows = load(path)
    busy = pl.Series([int(x) for x in chosen], dtype=pl.UInt64).implode()
    ours = pl.col("mover_id").is_in(studied.implode()) | pl.col("opp_id").is_in(studied.implode())
    # Nobody on the list is a typical player, even if they fell just short of enough games.
    listed = pl.col("mover_id").is_in(busy) | pl.col("opp_id").is_in(busy)
    crowd, rows = with_details(rows.filter(~listed)), rows.filter(ours)
    print(f"{len(studied):,} players, {rows['game_id'].n_unique():,} games", flush=True)
    print(f"typical player learned from {len(crowd):,} decisions", flush=True)

    general = fit(crowd, crowd["blunder"].to_numpy(), 63, 500)
    slips = crowd.filter("blunder")
    kinds = [
        fit(slips, (slips["after_ways"].to_numpy() >> i & 1).astype(bool), 15, 200)
        for i in range(len(WAYS))
    ]
    keep = ["game_id", "date", "mover_id", "opp_id", "blunder", "situations", "after_ways"]
    parts = []
    for chunk in rows.iter_slices(2_000_000):
        chunk = with_details(chunk)
        blundered = chunk["blunder"].to_numpy()
        slips = chunk.filter("blunder")
        extra = {"expected": predict(general, chunk)}
        for i, model in enumerate(kinds):
            # Only blunders have a way of going wrong. Everything else stays empty.
            share = np.full(len(chunk), np.nan, np.float32)
            share[blundered] = predict(model, slips)
            extra[f"w{i}"] = share
        parts.append(chunk.select(keep).with_columns(**{k: pl.Series(v) for k, v in extra.items()}))
    pl.concat(parts).write_parquet(out / "expected.parquet")
    studied.to_frame().write_parquet(out / "studied.parquet")


def two_sided(rows: pl.DataFrame, studied: pl.Series) -> pl.DataFrame:
    """Every decision once per studied player in the game. Side 0 is their own decisions."""
    ids = studied.implode()
    sides = [("mover_id", "opp_id"), ("opp_id", "mover_id")]
    return pl.concat(
        rows.filter(pl.col(owner).is_in(ids))
        .drop(other)
        .rename({owner: "owner"})
        .select(pl.exclude("owner"), "owner", pl.lit(side).alias("side"))
        for side, (owner, other) in enumerate(sides)
    )


class Sides:
    """Decisions grouped by studied player, half, and who made them: the player or an opponent."""

    def __init__(self, rows: pl.DataFrame, studied: pl.Series, in_time_order: bool):
        both = rows if "side" in rows.columns else two_sided(rows, studied)
        # `halves` splits by mover_id, and here both sides of a game follow its owner. Splitting a
        # list of games instead of every decision gives the same halves for far less memory.
        games = both.select(pl.col("owner").alias("mover_id"), "game_id", "date").unique()
        order = pl.DataFrame({"mover_id": studied.sort()}).with_row_index("who")
        games = halves(games, in_time_order).join(order, on="mover_id").drop("part", "date")
        keys = both.select(pl.col("owner").alias("mover_id"), "game_id")
        found = keys.join(games, on=["mover_id", "game_id"], how="left", maintain_order="left")
        self.rows = both.drop("owner", "date").with_columns(found["who"], found["half"])
        self.players = len(order)
        r = self.rows
        slot = r["half"] + 2 * r["side"]
        self.group = (r["who"].cast(pl.Int64) + self.players * slot).to_numpy()

    def total(self, values: np.ndarray, where: np.ndarray) -> np.ndarray:
        """Sums per side, half and player."""
        sums = np.bincount(self.group[where], values[where], 4 * self.players)
        return sums.reshape(2, 2, self.players)

    def count(self, where: np.ndarray) -> np.ndarray:
        return np.bincount(self.group[where], minlength=4 * self.players).reshape(2, 2, -1)

    def level(self, y: np.ndarray, z: np.ndarray, where: np.ndarray, steps: int = 5) -> np.ndarray:
        """Each group's general level on the chosen decisions, as a shift in log odds."""
        y, z, group = y[where], z[where], self.group[where]
        size = 4 * self.players
        actual, shift = np.bincount(group, y, size), np.zeros(size)
        for _ in range(steps):
            p = probability(z + shift[group])
            information = np.bincount(group, p * (1 - p), size) + 1e-9
            shift += np.clip((actual - np.bincount(group, p, size)) / information, -1, 1)
            shift = np.clip(shift, -3, 3)
        return shift.reshape(2, 2, self.players)


def deviation(sides: Sides, y: np.ndarray, p: np.ndarray, where: np.ndarray) -> np.ndarray:
    """Actual minus expected in log odds, which is one step of a logistic fit."""
    information = sides.total(p * (1 - p), where)
    with np.errstate(divide="ignore", invalid="ignore"):
        return sides.total(y - p, where) / information


def unshared(values: np.ndarray, general: np.ndarray, known: np.ndarray) -> np.ndarray:
    """Removes what the whole group shares, and whatever goes with a player's general level."""
    out = np.full_like(values, np.nan)
    for side in range(2):
        for half in range(2):
            x = np.column_stack([np.ones(known.sum()), general[side, half][known]])
            v = values[side, half][known]
            out[side, half][known] = v - x @ np.linalg.lstsq(x, v, rcond=None)[0]
    return out


def _r(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    a, b = a - a.mean(-1, keepdims=True), b - b.mean(-1, keepdims=True)
    size = np.sqrt((a * a).sum(-1) * (b * b).sum(-1))
    return (a * b).sum(-1) / np.maximum(size, 1e-12)


def agreement(values: np.ndarray, level: float, rounds: int = 10_000, seed: int = 0) -> dict:
    """Agreement between a player's halves, less what their opponents share, with an interval."""

    def measure(v: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        (first, second), (other_first, other_second) = v
        return _r(first, second), (_r(first, other_second) + _r(second, other_first)) / 2

    own, shared = measure(values)
    rng = np.random.default_rng(seed)
    draws = []
    for _ in range(rounds // 500):
        picks = rng.integers(0, values.shape[-1], (500, values.shape[-1]))
        a, b = measure(values[:, :, picks])
        draws.append(a - np.maximum(b, 0))
    low, high = np.percentile(np.concatenate(draws), [50 * (1 - level), 50 * (1 + level)])
    # Half the product of the two halves is luck free, so it gives the size of the real differences.
    spread = float(np.sqrt(max(0.0, np.mean(values[0, 0] * values[0, 1]))))
    return {
        "both_halves": float(own),
        "opponents": float(shared),
        "own_agreement": float(own - max(shared, 0)),
        "low": float(low),
        "high": float(high),
        "true_spread": spread,
    }


Outcomes = Callable[[Sides], tuple[np.ndarray, np.ndarray]]


def recorded(sides: Sides) -> tuple[np.ndarray, np.ndarray]:
    """What really happened: who blundered, and in which ways."""
    return sides.rows["blunder"].to_numpy().astype(float), sides.rows["after_ways"].to_numpy()


def measure(
    sides: Sides, outcomes: Outcomes, rounds: int = 10_000, level: float = LEVEL
) -> dict[str, dict]:
    y, how = outcomes(sides)
    z = log_odds(sides.rows["expected"].to_numpy().astype(float))
    everything = np.ones(len(y), bool)
    general = sides.level(y, z, everything)
    situations = sides.rows["situations"].to_numpy()
    results = {
        "general level": {
            "players": sides.players,
            **agreement(general - general.mean(-1, keepdims=True), 0.95, rounds),
        }
    }
    for index, theme in enumerate(THEMES):
        if index < len(SITUATIONS):
            inside = (situations >> index & 1).astype(bool)
            elsewhere = sides.level(y, z, ~inside)
            p = probability(z + elsewhere.reshape(-1)[sides.group])
            values = deviation(sides, y, p, inside)
        else:
            way = index - len(SITUATIONS)
            share = sides.rows[f"w{way}"].to_numpy().astype(float)
            inside = np.isfinite(share)
            p = np.where(inside, share, 0.5)
            values = deviation(sides, (how >> way & 1).astype(float), p, inside)
            elsewhere = general
        known = (sides.count(inside) >= MIN_DECISIONS).all((0, 1))
        found = {"players": int(known.sum())}
        if known.sum() >= 20:
            own = sides.count(inside)[0][:, known]
            found["median_decisions_per_half"] = float(np.median(own))
            values = unshared(values, elsewhere, known)[:, :, known]
            found |= agreement(values, level, rounds)
        results[theme] = found
    return results


def verdict(by_split: dict[str, dict], by_luck: dict[str, float] | None = None) -> str:
    """The pass mark from the protocol, applied to one theme."""
    found, by_luck = list(by_split.values()), by_luck or {}
    if any(f["players"] < MIN_PLAYERS for f in found):
        return "too rare"
    if not all(f["low"] > 0 for f in found):
        return "not shown"
    if not all(f["own_agreement"] > by_luck.get(split, 0) for split, f in by_split.items()):
        return "not shown"
    return "passes" if all(f["own_agreement"] >= PASS_MARK for f in found) else "too faint"


def highest_by_luck(runs: list[dict[str, dict]]) -> dict[str, float]:
    """The highest agreement each theme reached in worlds where nobody has a special weakness."""
    return {name: max(run[name].get("own_agreement", 0.0) for run in runs) for name in THEMES}


def summarise(measured: dict[str, dict], by_luck: dict[str, dict] | None = None) -> dict:
    names = ["general level", *THEMES]
    themes = {name: {split: measured[split][name] for split in measured} for name in names}
    by_luck = by_luck or {}
    luck = {name: {split: by_luck[split][name] for split in by_luck} for name in THEMES}
    return {
        name: {
            "verdict": verdict(splits, luck[name]) if name in THEMES else "not a theme",
            **splits,
        }
        for name, splits in themes.items()
    }


def pretend(planted: dict[str, float], seed: int) -> Outcomes:
    """Simulated results on real positions.

    Players differ in general level. That level weighs less where positions are hard, and some games
    are chaotic for both players. `planted` gives chosen themes a real difference between players.
    """

    def outcomes(sides: Sides) -> tuple[np.ndarray, np.ndarray]:
        rng = np.random.default_rng(seed)
        rows, size = sides.rows, sides.players
        who, mine = rows["who"].to_numpy(), rows["side"].to_numpy() == 0
        z = log_odds(rows["expected"].to_numpy().astype(float))
        game = rows["game_id"].rank("dense").to_numpy().astype(int) - 1
        chaos = rng.normal(0, 0.5, game.max() + 1)[game]
        weight = np.clip(1 - 0.2 * (z - z.mean()), 0.3, 1.7)
        shift = chaos + mine * weight * rng.normal(0, 0.3, size)[who]
        situations = rows["situations"].to_numpy()
        for name, sd in planted.items():
            if name in SITUATIONS:
                inside = situations >> SITUATIONS.index(name) & 1
                shift += mine * inside * rng.normal(0, sd, size)[who]
        y = (rng.random(len(z)) < probability(z + shift)).astype(float)
        how = np.zeros(len(z), np.uint32)
        for way, name in enumerate(WAYS):
            share = rows[f"w{way}"].to_numpy().astype(float)
            real = np.isfinite(share)
            own = rng.normal(0, planted.get(name, 0.0), size)[who] * mine
            tilt = log_odds(np.where(real, share, 0.5)) + own + chaos
            how |= ((rng.random(len(z)) < probability(tilt)) & real).astype(np.uint32) << way
        return y, how

    return outcomes


def pick(counts: Path, out: Path) -> None:
    table = pl.read_csv(counts, schema={"player": pl.UInt64, "games": pl.UInt32})
    chosen = table.filter(pl.col("games") >= MIN_GAMES)["player"].sort()
    out.write_text("".join(f"{player}\n" for player in chosen))
    print(f"{len(chosen):,} of {len(table):,} players have {MIN_GAMES}+ analysed games")


def show(results: dict) -> None:
    for name, found in results.items():
        cells = [f"{name:30s} {found['verdict']:12s} {found[SPLITS[0]]['players']:5d}"]
        for split in SPLITS:
            f = found[split]
            if "own_agreement" in f:
                cells.append(f"{f['own_agreement']:+.2f} [{f['low']:+.2f}, {f['high']:+.2f}]")
        print("  ".join(cells), flush=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("step", choices=["pick", "expect", "simulate", "study"])
    parser.add_argument("--counts", type=Path)
    parser.add_argument("--rows", type=Path)
    parser.add_argument("--data", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.step == "pick":
        return pick(args.counts, args.out)
    if args.step == "expect":
        return expect(args.rows, args.out)

    # Numbers in the same order as the game ids, to save memory.
    game = pl.col("game_id").rank("dense")
    rows = pl.read_parquet(args.data / "expected.parquet").with_columns(game)
    studied = pl.read_parquet(args.data / "studied.parquet")["mover_id"]
    args.out.mkdir(parents=True, exist_ok=True)
    if args.step == "simulate":
        # Knight forks may turn out too rare to pass whatever happens, hence the other forks.
        planted = {"knight fork to find": 0.6, "other fork to find": 0.6, "ignored threat": 0.6}
        plans = {"no special weakness": {}, "planted": planted}
        measured, by_luck = {name: {} for name in plans}, {}
        for split in SPLITS:  # one at a time, because each takes several GB
            sides = Sides(rows, studied, split != SPLITS[0])
            for name, plan in plans.items():
                measured[name][split] = measure(sides, pretend(plan, 1), 2000)
            more = [measure(sides, pretend({}, 2 + i), 500) for i in range(LUCK_ROUNDS - 1)]
            by_luck[split] = highest_by_luck([measured["no special weakness"][split], *more])
            del sides
        report = {name: summarise(found) for name, found in measured.items()}
        for name in plans:
            print(name)
            show(report[name])
        report["highest by luck"] = by_luck
        (args.out / "simulated.json").write_text(json.dumps(report, indent=2) + "\n")
        return None
    # Made by the step before. Without it there is nothing to compare small agreements with.
    by_luck = json.loads((args.out / "simulated.json").read_text())["highest by luck"]
    results = {
        "players": len(studied),
        "games": rows["game_id"].n_unique(),
        "decisions": len(rows),
        "median_games": float(
            rows.filter(pl.col("mover_id").is_in(studied.implode()))
            .group_by("mover_id")
            .agg(pl.col("game_id").n_unique())["game_id"]
            .median()
        ),
        "themes": summarise(
            {s: measure(Sides(rows, studied, s != SPLITS[0]), recorded) for s in SPLITS}, by_luck
        ),
    }
    show(results["themes"])
    (args.out / "results.json").write_text(json.dumps(results, indent=2) + "\n")
    return None


if __name__ == "__main__":
    main()
