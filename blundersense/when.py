"""When do people go wrong? After a mistake, after a loss, late in a session, by moving too fast.

The rules were fixed first, in reports/when/PROTOCOL.md. This file only carries them out.

    B=extractor/target/release/blundersense-extractor
    $B data/raw/2017-06 data/raw/2017-07 --count-players --out data/when/counts.csv
    python -m blundersense.narrow pick --counts data/when/counts.csv --out data/when/players.txt
    $B data/raw/2017-06 data/raw/2017-07 --players data/when/players.txt --others 0.08 --themes \
        --out data/when/rows.parquet
    $B data/raw/2017-06 data/raw/2017-07 --players data/when/players.txt --calendar \
        --out data/when/calendar.csv
    python -m blundersense.when expect --data data/when
    python -m blundersense.when simulate --data data/when --out reports/when
    python -m blundersense.when study --data data/when --out reports/when

The fresh months go through the same steps in a folder of their own. Then:

    python -m blundersense.when fresh --data data/when-fresh --out reports/when
    mkdir data/habits-fresh; cp data/when-fresh/players.txt data/habits-fresh/
    python -m blundersense.narrow expect --rows data/when-fresh/rows.parquet --out data/habits-fresh
    python -m blundersense.when habits --data data/habits-fresh --out reports/when
"""

from __future__ import annotations

import argparse
import json
from collections.abc import Callable
from pathlib import Path

import numpy as np
import polars as pl

from blundersense import narrow
from blundersense.data import load
from blundersense.narrow import (
    FEATURES,
    SPLITS,
    Sides,
    deviation,
    fit,
    predict,
    unshared,
    with_details,
)
from blundersense.persistence import log_odds, probability

# Themes about the decision itself. Each side of the board has its own.
IN_GAME = [
    "after your own mistake",
    "after the opponent's mistake",
    "when winning",
    "when losing",
    "little time",
    "late in a long game",
]
# Themes about the whole game. The opponent gets the flag of the studied player.
AROUND = [
    "the game after a loss",
    "late in a long session",
    "the first game",
    "late in your day",
    "against stronger players",
]
# How blunders happen.
PACE = ["too fast, with time left", "after a long think"]
SITUATIONS = IN_GAME + AROUND
THEMES = SITUATIONS + PACE

# Everything below was fixed in the protocol before any result was seen.
MIN_DECISIONS = 50
MIN_PLAYERS = 300
MIN_BOTH = 200
PASS_MARK = 1 / 3
LEVEL = 1 - 0.05 / len(THEMES)
# What the app shows since the first study.
HABITS = ["bad square", "wrong capture"]
LUCK_ROUNDS = 8
MISTAKE = 0.10
HOUR = 3600
SESSION_GAP = HOUR
DAY = 24

MORE = ["own_before", "opp_before"]
KNOWN = [*FEATURES, *MORE]
VERSIONS = "ab"


def sessions(calendar: pl.DataFrame, players: pl.Series) -> pl.DataFrame:
    """One line per player and game: what came before it, and which part of the day it was."""
    start = pl.concat_str(pl.col("date"), pl.lit(" 00:00:00")).str.to_datetime("%Y%m%d %H:%M:%S")
    games = calendar.unique("game_id").with_columns(
        start=start.dt.epoch("s") + pl.col("time").cast(pl.Int64)
    )
    sides = [
        games.select(
            "game_id",
            "start",
            pl.col(me).alias("owner"),
            (pl.col("result") == wins).alias("lost"),
        )
        for me, wins in [("white", "b"), ("black", "w")]
    ]
    rows = pl.concat(sides).filter(pl.col("owner").is_in(players.implode()))
    rows = rows.sort("owner", "start", "game_id")
    new = (pl.col("start") - pl.col("start").shift(1) > SESSION_GAP).fill_null(True)
    rows = rows.with_columns(session=new.cum_sum().over("owner"))
    keys = ["owner", "session"]
    rows = rows.with_columns(
        number=pl.int_range(pl.len()).over(keys) + 1,
        since=pl.col("start") - pl.col("start").min().over(keys),
        lost_1=pl.col("lost").shift(1).over(keys).fill_null(False),
        lost_2=pl.col("lost").shift(2).over(keys).fill_null(False),
        hour=pl.col("start") // HOUR % DAY,
    )
    return rows.join(quiet_hours(rows), on="owner").with_columns(
        # Whole hours until the quiet part of the day begins.
        left=(pl.col("quiet") - pl.col("hour") - 1) % DAY
    )


def quiet_hours(rows: pl.DataFrame) -> pl.DataFrame:
    """The hour at which each player's quietest 6 hours of the day begin."""
    counts = rows.group_by("owner").agg(
        *[(pl.col("hour") == hour).sum().alias(str(hour)) for hour in range(DAY)]
    )
    table = counts.select(str(hour) for hour in range(DAY)).to_numpy()
    windows = sum(np.roll(table, -shift, axis=1) for shift in range(6))
    # Several windows can be equally quiet, for instance empty. The middle one is the safest.
    best = windows == windows.min(axis=1, keepdims=True)
    return counts.select("owner", quiet=pl.Series([middle(row) for row in best], dtype=pl.Int64))


def middle(marked: np.ndarray) -> int:
    """The middle of the longest run of marked places on a circle."""
    size, longest, found = len(marked), 0, 0
    for begin in range(size):
        if marked[begin] and (not marked[begin - 1] or marked.all()):
            run = next((i for i in range(size) if not marked[(begin + i) % size]), size)
            if run > longest:
                longest, found = run, (begin + (run - 1) // 2) % size
    return found


def around(rows: pl.DataFrame, side: str, other: str) -> dict[str, tuple[pl.Expr, pl.Expr]]:
    """The themes about a whole game, as version A and B. Needs the columns of `sessions`."""
    late = pl.col("number") >= 6
    gap = pl.col(other).cast(pl.Int32) - pl.col(side).cast(pl.Int32)
    lost_1, lost_2 = pl.col("lost_1"), pl.col("lost_2")
    return {
        "the game after a loss": (lost_1, lost_2 & ~lost_1),
        "late in a long session": (late, ~late & (pl.col("since") >= 90 * 60)),
        "the first game": (pl.col("number") == 1, pl.col("number") == 2),
        "late in your day": (pl.col("left") < 3, pl.col("left").is_between(3, 5)),
        "against stronger players": (gap >= 100, gap.is_between(40, 99)),
    }


def in_game() -> dict[str, tuple[pl.Expr, pl.Expr]]:
    """The themes about one decision, as version A and B. All of them are known before the move."""
    own, opp = pl.col("prev_own_drop") >= MISTAKE, pl.col("prev_opp_drop") >= MISTAKE
    own_before = pl.col("own_before").fill_null(0) >= MISTAKE
    opp_before = pl.col("opp_before").fill_null(0) >= MISTAKE
    win, base = pl.col("win_before"), pl.col("base_s").cast(pl.Float32)
    ahead = pl.col("own_material").cast(pl.Int32) - pl.col("opp_material").cast(pl.Int32)
    clock, theirs = pl.col("clock_s").cast(pl.Float32), pl.col("opp_clock_s").cast(pl.Float32)
    short = clock <= 0.1 * base
    return {
        "after your own mistake": (own, own_before & ~own),
        "after the opponent's mistake": (opp, opp_before & ~opp),
        "when winning": (win >= 0.85, (win >= 0.6) & (win < 0.85) & (ahead >= 3)),
        "when losing": (win <= 0.35, (win > 0.35) & (win <= 0.6) & (ahead <= -2)),
        "little time": (short, ~short & (clock <= 0.4 * base) & (clock < theirs / 2)),
        "late in a long game": (pl.col("ply") >= 80, pl.col("ply").is_between(60, 79)),
    }


def pack(
    themes: dict[str, tuple[pl.Expr, pl.Expr]], names: list[str], offset: int
) -> list[pl.Expr]:
    """One number per version with a bit for every theme."""
    return [
        pl.sum_horizontal(
            themes[name][version].cast(pl.UInt32) * 2 ** (offset + i)
            for i, name in enumerate(names)
        )
        .cast(pl.UInt32)
        .alias(f"in_{letter}")
        for version, letter in enumerate(VERSIONS)
    ]


def stage() -> pl.Expr:
    """Moves 6 to 15, 16 to 25, 26 to 35, and later."""
    return ((pl.col("ply") - 10) // 20).clip(0, 3)


def with_pace(rows: pl.DataFrame) -> pl.DataFrame:
    """Marks fast moves and long thinks, and whether there was time for either. 255 is no time."""
    usual = pl.col("spent_s").median().over("mover_id", "speed", stage())
    usual = usual.clip(lower_bound=0).cast(pl.Float32)
    base = pl.col("base_s").cast(pl.Float32)
    clock, spent = pl.col("clock_s").cast(pl.Float32), pl.col("spent_s").cast(pl.Float32)
    enough, always = clock >= 0.5 * base, base > 0
    marks = {
        "p0_a": (enough & always, spent <= 0.01 * base),
        "p0_b": (enough & always, spent <= usual / 3),
        "p1_a": ((clock >= 0.08 * base) & always, spent >= 0.08 * base),
        # Somebody who usually needs no time at all has no long thinks to compare with.
        "p1_b": ((clock >= 3 * usual) & (usual > 0), spent >= 3 * usual),
    }
    return rows.with_columns(
        **{
            name: pl.when(possible).then(happened.cast(pl.UInt8)).otherwise(pl.lit(255, pl.UInt8))
            for name, (possible, happened) in marks.items()
        }
    )


PACES = ["p0_a", "p0_b", "p1_a", "p1_b"]


def with_history(rows: pl.DataFrame) -> pl.DataFrame:
    """Adds what both players lost one move earlier than the last."""
    before = rows.select(
        "game_id",
        (pl.col("ply") + 2).alias("ply"),
        pl.col("prev_own_drop").alias("own_before"),
        pl.col("prev_opp_drop").alias("opp_before"),
    )
    return rows.join(before, on=["game_id", "ply"], how="left", maintain_order="left")


def expect(data: Path) -> None:
    """Learns the typical player and writes what they would have done in the studied games."""
    path = data / "rows.parquet"
    seen = pl.scan_parquet(path).filter(pl.col("win_before") >= 0.2)
    games = seen.group_by("mover_id").agg(pl.col("game_id").n_unique().alias("games")).collect()
    listed = pl.Series(
        [int(x) for x in (data / "players.txt").read_text().split()], dtype=pl.UInt64
    )
    studied = games.filter(
        pl.col("games") >= narrow.MIN_GAMES, pl.col("mover_id").is_in(listed.implode())
    )["mover_id"]
    # The move before may be one that `load` drops, so this comes first.
    history = with_history(
        pl.scan_parquet(path).select("game_id", "ply", "prev_own_drop", "prev_opp_drop").collect()
    ).select("game_id", "ply", *MORE)
    rows = load(path).join(history, on=["game_id", "ply"], how="left", maintain_order="left")
    del history
    # Usual thinking times come from all of a player's moves, studied or not.
    rows = with_pace(rows)
    some = pl.col("mover_id").is_in(listed.implode()) | pl.col("opp_id").is_in(listed.implode())
    ours = pl.col("mover_id").is_in(studied.implode()) | pl.col("opp_id").is_in(studied.implode())
    crowd, rows = with_details(rows.filter(~some)), rows.filter(ours)
    print(f"{len(studied):,} players, {rows['game_id'].n_unique():,} games", flush=True)
    print(f"typical player learned from {len(crowd):,} decisions", flush=True)

    general = fit(crowd, crowd["blunder"].to_numpy(), 63, 500, KNOWN)
    models = {}
    for name in PACES:
        for when, leaves, smallest in [("bad", 15, 200), ("good", 31, 500)]:
            some = crowd.filter(pl.col("blunder") == (when == "bad"), pl.col(name) < 255)
            some = some.sample(min(len(some), 2_000_000), seed=0)
            models[name, when] = fit(some, some[name].to_numpy(), leaves, smallest, KNOWN)
    themes = in_game()
    keep = ["game_id", "date", "mover_id", "opp_id", "mover_rating", "opp_rating", "blunder"]
    parts = []
    for chunk in rows.iter_slices(2_000_000):
        chunk = with_details(chunk)
        bad = chunk["blunder"].to_numpy()
        extra = {"expected": predict(general, chunk, columns=KNOWN)}
        for name in PACES:
            share = np.full(len(chunk), np.nan, np.float32)
            possible = chunk[name].to_numpy() < 255
            for when, chosen in [("bad", bad & possible), ("good", ~bad & possible)]:
                if chosen.any():
                    share[chosen] = predict(models[name, when], chunk.filter(chosen), columns=KNOWN)
            extra[f"e_{name}"] = share
        parts.append(
            chunk.select(*keep, *PACES, *pack(themes, IN_GAME, 0)).with_columns(
                **{k: pl.Series(v) for k, v in extra.items()}
            )
        )
    pl.concat(parts).write_parquet(data / "expected.parquet")
    studied.to_frame().write_parquet(data / "studied.parquet")


def read_calendar(path: Path) -> pl.DataFrame:
    kinds = {"white": pl.UInt64, "black": pl.UInt64, "game_id": pl.String}
    return pl.read_csv(path, schema_overrides=kinds)


def two_sided(rows: pl.DataFrame, studied: pl.Series, days: pl.DataFrame) -> pl.DataFrame:
    """Every decision once per studied player in the game, with that player's flags for the game."""
    parts = []
    for owner, other in [("mover", "opp"), ("opp", "mover")]:
        mine = rows.filter(pl.col(f"{owner}_id").is_in(studied.implode()))
        mine = mine.join(
            days,
            left_on=["game_id", f"{owner}_id"],
            right_on=["game_id", "owner"],
            how="left",
            maintain_order="left",
        )
        flags = around(mine, f"{owner}_rating", f"{other}_rating")
        more = pack(
            {k: (a.fill_null(False), b.fill_null(False)) for k, (a, b) in flags.items()},
            AROUND,
            len(IN_GAME),
        )
        parts.append(
            mine.with_columns(m.alias(f"more_{m.meta.output_name()}") for m in more)
            .with_columns(
                (pl.col(f"in_{v}") | pl.col(f"more_in_{v}")).alias(f"in_{v}") for v in VERSIONS
            )
            .select(
                *[c for c in rows.columns if not c.endswith(("_rating", "_id")) or c == "game_id"],
                pl.col(f"{owner}_id").alias("owner"),
                pl.lit(0 if owner == "mover" else 1).alias("side"),
            )
        )
    return pl.concat(parts)


Outcomes = Callable[[Sides], tuple[np.ndarray, dict[str, np.ndarray]]]


def recorded(sides: Sides) -> tuple[np.ndarray, dict[str, np.ndarray]]:
    """What really happened: who blundered, and how fast the moves were."""
    return sides.rows["blunder"].to_numpy(), {name: sides.rows[name].to_numpy() for name in PACES}


def measured_pace(
    sides: Sides, bad: np.ndarray, pace: np.ndarray, name: str
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """How much more often blunders are fast (or slow) than the same player's good moves are.

    Gives the deviation, that player's pace on good moves, and which decisions counted.
    """
    share = sides.rows[f"e_{name}"].to_numpy().astype(float)
    possible = np.isfinite(share)
    z = log_odds(np.where(possible, share, 0.5))
    happened = (pace == 1).astype(float)
    usual = sides.level(happened, z, possible & ~bad)
    p = probability(z + usual.reshape(-1)[sides.group])
    inside = possible & bad
    return deviation(sides, happened, p, inside), usual, inside


def measure(
    sides: Sides, outcomes: Outcomes, rounds: int = 10_000, level: float = LEVEL
) -> dict[str, dict]:
    """Agreement between the halves for version A, and between A and B across the halves."""
    bad, paces = outcomes(sides)
    y, z = bad.astype(float), log_odds(sides.rows["expected"].to_numpy().astype(float))
    flags = {v: sides.rows[f"in_{v}"].to_numpy() for v in VERSIONS}
    results = {}
    for index, theme in enumerate(THEMES):
        values, basis, counts = {}, {}, {}
        if theme in PACE:
            for version in VERSIONS:
                name = f"p{index - len(SITUATIONS)}_{version}"
                values[version], basis[version], inside = measured_pace(
                    sides, bad, paces[name], name
                )
                counts[version] = sides.count(inside)
        else:
            chosen = {v: (flags[v] >> index & 1).astype(bool) for v in VERSIONS}
            # A player's own level at other times: neither version of the theme.
            usual = sides.level(y, z, ~(chosen["a"] | chosen["b"]))
            p = probability(z + usual.reshape(-1)[sides.group])
            for version in VERSIONS:
                values[version] = deviation(sides, y, p, chosen[version])
                basis[version], counts[version] = usual, sides.count(chosen[version])
        enough = {v: (counts[v] >= MIN_DECISIONS).all((0, 1)) for v in VERSIONS}
        both = enough["a"] & enough["b"]
        found = {"players": int(enough["a"].sum()), "players_both": int(both.sum())}
        if found["players"] >= 20:
            known = enough["a"]
            found["median_decisions_per_half"] = float(np.median(counts["a"][0][:, known]))
            clean = unshared(values["a"], basis["a"], known)[:, :, known]
            found |= narrow.agreement(clean, level, rounds)
        if found["players_both"] >= 20:
            pair = [unshared(values[v], basis[v], both)[:, :, both] for v in VERSIONS]
            found["second_version"] = across(*pair, level, rounds)
        results[theme] = found
    return results


def across(a: np.ndarray, b: np.ndarray, level: float, rounds: int, seed: int = 0) -> dict:
    """Does version A in one half go with version B in the other, more than for the opponents?"""

    def value(a: np.ndarray, b: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        r = narrow._r
        own = (r(a[0, 0], b[0, 1]) + r(a[0, 1], b[0, 0])) / 2
        shared = (r(a[0, 0], b[1, 1]) + r(a[0, 1], b[1, 0])) / 2
        return own, shared

    own, shared = value(a, b)
    rng, draws = np.random.default_rng(seed), []
    for _ in range(rounds // 500):
        picks = rng.integers(0, a.shape[-1], (500, a.shape[-1]))
        mine, theirs = value(a[:, :, picks], b[:, :, picks])
        draws.append(mine - np.maximum(theirs, 0))
    low, high = np.percentile(np.concatenate(draws), [50 * (1 - level), 50 * (1 + level)])
    return {
        "own_agreement": float(own - max(shared, 0)),
        "opponents": float(shared),
        "low": float(low),
        "high": float(high),
    }


def verdict(by_split: dict[str, dict], by_luck: dict[str, float]) -> str:
    """The pass mark from the protocol, applied to one theme."""
    found = list(by_split.values())
    if any(f["players"] < MIN_PLAYERS for f in found):
        return "too rare"
    beats_luck = all(f["own_agreement"] > by_luck.get(s, 0) for s, f in by_split.items())
    if not beats_luck or not all(f["low"] > 0 for f in found):
        return "not shown"
    if any(f["own_agreement"] < PASS_MARK for f in found):
        return "too faint"
    if any(f["players_both"] < MIN_BOTH for f in found):
        return "no second version"
    return (
        "passes" if all(f["second_version"]["low"] > 0 for f in found) else "second version fails"
    )


def holds_again(splits: dict[str, dict]) -> bool:
    """Marks 1 to 3, for the second time on fresh games."""
    return all(
        found["players"] >= MIN_PLAYERS and found["own_agreement"] >= PASS_MARK and found["low"] > 0
        for found in splits.values()
    )


def highest_by_luck(runs: list[dict[str, dict]]) -> dict[str, float]:
    return {name: max(run[name].get("own_agreement", 0.0) for run in runs) for name in THEMES}


def summarise(measured: dict[str, dict], by_luck: dict[str, dict] | None = None) -> dict:
    by_luck = by_luck or {}
    table = {}
    for name in THEMES:
        splits = {split: found[name] for split, found in measured.items()}
        luck = {split: by_luck[split][name] for split in by_luck}
        table[name] = {"verdict": verdict(splits, luck), **splits}
    return table


def pretend(planted: dict[str, float], seed: int, quick: float = 0.0) -> Outcomes:
    """Simulated results on real positions.

    Players differ in general level, which weighs less where positions are hard, and some games are
    chaotic for both players. `quick` is how much players differ in the pace of all their moves.
    `planted` gives chosen themes a real difference between players, in both versions.
    """

    def outcomes(sides: Sides) -> tuple[np.ndarray, dict[str, np.ndarray]]:
        rng = np.random.default_rng(seed)
        rows, size = sides.rows, sides.players
        who, mine = rows["who"].to_numpy(), rows["side"].to_numpy() == 0
        z = log_odds(rows["expected"].to_numpy().astype(float))
        game = rows["game_id"].to_numpy()
        chaos = rng.normal(0, 0.5, int(game.max()) + 1)[game]
        weight = np.clip(1 - 0.2 * (z - z.mean()), 0.3, 1.7)
        shift = chaos + mine * weight * rng.normal(0, 0.3, size)[who]
        both = rows["in_a"].to_numpy() | rows["in_b"].to_numpy()
        for name, sd in planted.items():
            if name in SITUATIONS:
                inside = both >> SITUATIONS.index(name) & 1
                shift += mine * inside * rng.normal(0, sd, size)[who]
        bad = rng.random(len(z)) < probability(z + shift)
        paces = {}
        for index, theme in enumerate(PACE):
            # Somebody who is quick rarely thinks for long.
            hurry = (1 if index == 0 else -1) * rng.normal(0, quick, size)[who]
            own = rng.normal(0, planted.get(theme, 0.0), size)[who]
            for version in VERSIONS:
                name = f"p{index}_{version}"
                share = rows[f"e_{name}"].to_numpy().astype(float)
                possible = np.isfinite(share)
                tilt = log_odds(np.where(possible, share, 0.5)) + mine * (hurry + own * bad)
                paces[name] = (possible & (rng.random(len(z)) < probability(tilt))).astype(np.uint8)
        return bad, paces

    return outcomes


PLANTED = {"after your own mistake": 0.5, "late in a long session": 0.5, PACE[0]: 0.5}
PLANS = {
    "no special weakness": pretend({}, 1),
    "some play everything fast": pretend({}, 2, quick=0.8),
    "planted": pretend(PLANTED, 3, quick=0.8),
}


def show(results: dict) -> None:
    for name, found in results.items():
        first = found[SPLITS[0]]
        cells = [
            f"{name:30s} {found['verdict']:21s} {first['players']:5d} {first['players_both']:5d}"
        ]
        for split in SPLITS:
            f = found[split]
            if "own_agreement" in f:
                cells.append(f"{f['own_agreement']:+.2f} [{f['low']:+.2f}, {f['high']:+.2f}]")
            if "second_version" in f:
                second = f["second_version"]
                cells.append(f"B {second['own_agreement']:+.2f} [{second['low']:+.2f}]")
        print("  ".join(cells), flush=True)


def every_side(data: Path) -> tuple[pl.DataFrame, pl.Series]:
    studied = pl.read_parquet(data / "studied.parquet")["mover_id"]
    days = sessions(read_calendar(data / "calendar.csv"), studied)
    days = days.select("owner", "game_id", "number", "since", "lost_1", "lost_2", "left")
    rows = two_sided(pl.read_parquet(data / "expected.parquet"), studied, days)
    # Numbers in the same order as the game ids, to save memory.
    return rows.with_columns((pl.col("game_id").rank("dense") - 1).cast(pl.UInt32)), studied


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("step", choices=["expect", "simulate", "study", "fresh", "habits"])
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    if args.step == "expect":
        return expect(args.data)

    args.out.mkdir(parents=True, exist_ok=True)
    if args.step == "habits":
        return habits_again(args.data, args.out)
    rows, studied = every_side(args.data)
    if args.step == "simulate":
        measured, by_luck = {name: {} for name in PLANS}, {}
        for split in SPLITS:
            sides = Sides(rows, studied, split != SPLITS[0])
            for name, plan in PLANS.items():
                measured[name][split] = measure(sides, plan, 2000)
            more = [measure(sides, pretend({}, 10 + i), 500) for i in range(LUCK_ROUNDS - 1)]
            by_luck[split] = highest_by_luck([measured["no special weakness"][split], *more])
            del sides
        report = {name: summarise(found) for name, found in measured.items()}
        for name in PLANS:
            print(name)
            show(report[name])
        report["highest by luck"] = by_luck
        (args.out / "simulated.json").write_text(json.dumps(report, indent=2) + "\n")
        return None

    about = {
        "players": len(studied),
        "games": rows["game_id"].n_unique(),
        "decisions": len(rows),
    }
    if args.step == "study":
        by_luck = json.loads((args.out / "simulated.json").read_text())["highest by luck"]
        found = {s: measure(Sides(rows, studied, s != SPLITS[0]), recorded) for s in SPLITS}
        results = about | {"themes": summarise(found, by_luck)}
        show(results["themes"])
        (args.out / "results.json").write_text(json.dumps(results, indent=2) + "\n")
        return None
    first = json.loads((args.out / "results.json").read_text())["themes"]
    left = [name for name, found in first.items() if found["verdict"] == "passes"]
    # Only the themes that got this far can fool anybody, so the interval is corrected for those.
    level = 1 - 0.05 / max(1, len(left))
    found = {
        s: measure(Sides(rows, studied, s != SPLITS[0]), recorded, level=level) for s in SPLITS
    }
    again(about, found, left, args.out / "fresh.json")
    return None


def again(about: dict, found: dict[str, dict], names: list[str], path: Path) -> None:
    """Says for each of these themes whether it holds on the fresh games, and keeps the numbers."""
    themes = {}
    for name in names:
        splits = {split: found[split][name] for split in SPLITS}
        themes[name] = {"holds": holds_again(splits), **splits}
        print(f"{name:30s} {'holds' if themes[name]['holds'] else 'does not hold'}", flush=True)
        for split in SPLITS:
            f = splits[split]
            if "own_agreement" in f:
                numbers = f"{f['own_agreement']:+.2f} [{f['low']:+.2f}, {f['high']:+.2f}]"
                print(f"  {split:15s} {f['players']:5d} players  {numbers}")
    path.write_text(json.dumps(about | {"themes": themes}, indent=2) + "\n")


def habits_again(data: Path, out: Path) -> None:
    """The two habits of the first study, measured exactly as they were then."""
    game = pl.col("game_id").rank("dense")
    rows = pl.read_parquet(data / "expected.parquet").with_columns(game)
    studied = pl.read_parquet(data / "studied.parquet")["mover_id"]
    found = {
        s: narrow.measure(narrow.Sides(rows, studied, s != SPLITS[0]), narrow.recorded, level=LEVEL)
        for s in SPLITS
    }
    about = {"players": len(studied), "games": rows["game_id"].n_unique(), "decisions": len(rows)}
    again(about, found, HABITS, out / "habits.json")


if __name__ == "__main__":
    main()
