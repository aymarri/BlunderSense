"""Rating as a dial: where would a player 200 points higher have done better?

The same position is shown to the model twice, once at a player's rating and once 200 points
higher. The difference is the predicted gap, and positions with a big gap are worth training.

A prediction like that is easy to make and hard to check, because every position is played only
once. This module checks it on real players in three ways:

1. `matched_gap` compares real players at both ratings, but only on decisions the model finds
   equally hard. Stronger players reach different positions, so a plain comparison is unfair.
2. `same_board` compares players of different ratings who reached exactly the same board.
3. `sharpness` asks whether the model knows *where* rating matters, or only which positions are
   hard for everyone.

Taken at its word, the model promises too much in the hardest positions. So `tune` first learns how
far to trust it, from games the model was not trained on. The final check then needs new games.

    python -m blundersense.dial score --judge models/judge --rows data/rows/2026-10.parquet \
        --held-out 0.05 --out data/scored/2026-10-valid.parquet
    python -m blundersense.dial score --judge models/judge --rows data/rows/2026-11.parquet \
        --out data/scored/2026-11.parquet
    python -m blundersense.dial tune --out models/dial.json \
        --scored data/scored/2026-11.parquet data/scored/2026-10-valid.parquet
    python -m blundersense.dial score --judge models/judge --rows data/rows/2026-11-fresh.parquet \
        --exclude data/rows/2026-11.parquet --out data/scored/2026-11-fresh.parquet
    python -m blundersense.dial check --scored data/scored/2026-11-fresh.parquet \
        --dial models/dial.json --judge models/judge --out reports/trainable-positions
"""

from __future__ import annotations

import argparse
import json
from collections.abc import Callable
from pathlib import Path

import numpy as np
import polars as pl

from blundersense.data import load, split_by_game
from blundersense.judge import Judge, log_odds
from blundersense.metrics import bootstrap_by_game

STEP = 200
# Below 900 and above 2300 there are too few analysed games to check anything.
LEVELS = list(range(1000, 2201, STEP))
# The network's dial taken at its word: no toning down.
NETWORK_ALONE = {
    "size": 1.0,
    "where": 1.0,
    "harder": 0.0,
    "centre": 0.0,
    "average": {str(p): 0.0 for p in LEVELS[:-1]},
}
SAME = ["board", "castling", "ep_file"]


def at_rating(frame: pl.DataFrame, rating: int | pl.Expr) -> pl.DataFrame:
    """The same decisions as if the mover had this rating.

    The opponent moves too, keeping the difference between them. Lichess pairs people with their
    equals, so a 1700 facing the 1500's opponent would be an unusual game, not a typical one.
    """
    rating = pl.lit(rating) if isinstance(rating, int) else rating
    mover, opponent = pl.col("mover_rating").cast(pl.Int32), pl.col("opp_rating").cast(pl.Int32)
    return frame.with_columns(
        rating.cast(pl.UInt16).alias("mover_rating"),
        (rating.cast(pl.Int32) + opponent - mover)
        .clip(400, 4000)
        .cast(pl.UInt16)
        .alias("opp_rating"),
    )


def level_of(rating: np.ndarray) -> np.ndarray:
    """Nearest level, or 0 when outside the range that can be checked."""
    level = (rating.astype(int) + STEP // 2) // STEP * STEP
    return np.where((level >= LEVELS[0]) & (level <= LEVELS[-1]), level, 0)


def score_levels(
    frame: pl.DataFrame, ask: Callable[[pl.DataFrame], dict[str, np.ndarray]]
) -> pl.DataFrame:
    """Adds the blunder chance at the mover's level, one step below it and one step above.

    `ask` returns one array per model, so that several can be compared.
    """
    level = level_of(frame["mover_rating"].to_numpy())
    frame = frame.with_columns(pl.Series("level", level, pl.Int32)).filter(pl.col("level") > 0)
    answers = []
    for place, move in [("below", -STEP), ("here", 0), ("above", STEP)]:
        for model, p in ask(at_rating(frame, pl.col("level") + move)).items():
            answers.append(pl.Series(f"{place}:{model}", p.astype(np.float32)))
        print(f"asked about {len(frame):,} decisions ({place})", flush=True)
    return frame.with_columns(answers)


def pair_up(scored: pl.DataFrame, tuning: dict | None = None) -> pl.DataFrame:
    """One row per decision and comparison.

    A 1600 is the weaker side when compared with 1800 and the stronger side when compared with
    1400. `low` and `high` are the predictions at the two ratings being compared, so they describe
    the position and not the person who played it.

    With `tuning`, how hard the position is comes from both models together, and how much rating
    matters starts from the network, whose dial was the more honest one, and is then corrected.
    """
    pairs = raw_pairs(scored)
    if tuning is None:
        low, high = pairs["low:together"].to_numpy(), pairs["high:together"].to_numpy()
    else:
        low, high = _tuned(pairs, tuning)
    return pairs.select(
        ~pl.selectors.contains(":"), pl.Series("low", low), pl.Series("high", high)
    ).with_columns((pl.col("low") - pl.col("high")).alias("gap"))


def raw_pairs(scored: pl.DataFrame) -> pl.DataFrame:
    def side(rows: pl.Expr, pair: pl.Expr, stronger: bool, low: str, high: str) -> pl.DataFrame:
        return scored.filter(rows).select(
            "game_id",
            "ply",
            "blunder",
            "mover_rating",
            pair.alias("pair"),
            pl.lit(stronger).alias("stronger"),
            *[
                pl.col(f"{place}:{model}").cast(pl.Float64).alias(f"{name}:{model}")
                for name, place in [("low", low), ("high", high)]
                for model in ["together", "network"]
            ],
        )

    level = pl.col("level")
    return pl.concat(
        [
            side(level < LEVELS[-1], level, False, "here", "above"),
            side(level > LEVELS[0], level - STEP, True, "below", "here"),
        ]
    )


def views(pairs: pl.DataFrame) -> tuple[np.ndarray, np.ndarray]:
    """In log odds: how hard each position is, and how much the network says rating matters."""
    z = {name: log_odds(pairs[name].to_numpy()) for name in pairs.columns if ":" in name}
    middle = (z["low:together"] + z["high:together"]) / 2
    return middle, z["low:network"] - z["high:network"]


def _tuned(pairs: pl.DataFrame, tuning: dict) -> tuple[np.ndarray, np.ndarray]:
    middle, shift = views(pairs)
    average = np.array([tuning["average"][str(p)] for p in LEVELS[:-1]])
    average = average[np.searchsorted(LEVELS[:-1], pairs["pair"].to_numpy())]
    shift = tuning["size"] * average + tuning["where"] * (shift - average)
    shift += tuning["harder"] * (middle - tuning["centre"])
    return tuple(1 / (1 + np.exp(-(middle + half * shift))) for half in (0.5, -0.5))


def cells(pairs: pl.DataFrame, bins: int = 20) -> np.ndarray:
    """Groups of decisions that are equally hard at both ratings, within one comparison.

    Fixing the difficulty at the lower rating and the gap fixes it at the higher rating too.
    """
    table = pairs.with_columns(
        pl.col("low").rank("ordinal").over("pair").alias("a"),
        pl.len().over("pair").alias("n"),
    ).with_columns(((pl.col("a") - 1) * bins // pl.col("n")).alias("a"))
    table = table.with_columns(
        pl.col("gap").rank("ordinal").over("pair", "a").alias("b"),
        pl.len().over("pair", "a").alias("n"),
    ).with_columns(((pl.col("b") - 1) * bins // pl.col("n")).alias("b"))
    return table.select(pl.struct("pair", "a", "b").rank("dense"))["pair"].to_numpy() - 1


def _gap(
    y: np.ndarray, gap: np.ndarray, stronger: np.ndarray, cell: np.ndarray, size: int
) -> tuple[float, float]:
    """Real and predicted gap, comparing the two groups only inside cells."""

    def means(value: np.ndarray, rows: np.ndarray, count: np.ndarray) -> np.ndarray:
        return np.bincount(cell[rows], value[rows], minlength=size) / np.maximum(count, 1)

    n0 = np.bincount(cell[~stronger], minlength=size).astype(float)
    n1 = np.bincount(cell[stronger], minlength=size).astype(float)
    weight = np.divide(n0 * n1, n0 + n1, out=np.zeros(size), where=(n0 > 0) & (n1 > 0))
    weight /= weight.sum()
    real = means(y, ~stronger, n0) - means(y, stronger, n1)
    predicted = (means(gap, ~stronger, n0) + means(gap, stronger, n1)) / 2
    return float((weight * real).sum()), float((weight * predicted).sum())


def matched_gap(pairs: pl.DataFrame, cell: np.ndarray, rounds: int = 100) -> dict[str, float]:
    """Real against predicted gap in points, with a 95% interval on the real one."""
    y = pairs["blunder"].to_numpy().astype(float)
    gap, stronger = pairs["gap"].to_numpy(), pairs["stronger"].to_numpy()
    _, cell = np.unique(cell, return_inverse=True)
    size = int(cell.max()) + 1
    real, predicted = _gap(y, gap, stronger, cell, size)

    def again(rows: np.ndarray) -> float:
        return _gap(y[rows], gap[rows], stronger[rows], cell[rows], size)[0]

    error = _game_draws(pairs["game_id"].to_numpy(), again, rounds, 0).std(ddof=1)
    return {
        "decisions": len(pairs),
        "blunder_rate": 100 * float(y.mean()),
        "predicted": 100 * predicted,
        "real": 100 * real,
        "low": 100 * (real - 1.96 * error),
        "high": 100 * (real + 1.96 * error),
    }


def better_picks(
    pairs: pl.DataFrame, cell: np.ndarray, first: np.ndarray, second: np.ndarray, rounds: int = 100
) -> dict[str, float]:
    """How much bigger the real gap is in one selection than in another, with a 95% interval.

    Both are measured on the same redrawn games, since the two selections overlap.
    """
    y = pairs["blunder"].to_numpy().astype(float)
    gap, stronger = pairs["gap"].to_numpy(), pairs["stronger"].to_numpy()
    either = np.flatnonzero(first | second)
    _, cell = np.unique(cell[either], return_inverse=True)
    size = int(cell.max()) + 1

    def difference(rows: np.ndarray) -> float:
        real = []
        for chosen in (first, second):
            inside = rows[chosen[either[rows]]]
            at = either[inside]
            real.append(_gap(y[at], gap[at], stronger[at], cell[inside], size)[0])
        return real[0] - real[1]

    value = difference(np.arange(len(either)))
    error = _game_draws(pairs["game_id"].to_numpy()[either], difference, rounds, 0).std(ddof=1)
    low, high = value - 1.96 * error, value + 1.96 * error
    return {"real": 100 * value, "low": 100 * low, "high": 100 * high}


def logistic(x: np.ndarray, y: np.ndarray, offset: np.ndarray, steps: int = 12) -> np.ndarray:
    """Plain logistic regression with a fixed starting point for every row."""
    beta = np.zeros(x.shape[1])
    for _ in range(steps):
        p = 1 / (1 + np.exp(-(offset + x @ beta)))
        curve = (x * (p * (1 - p))[:, None]).T @ x
        step = np.linalg.solve(curve, x.T @ (y - p))
        beta += step
        if np.abs(step).max() < 1e-8:
            break
    return beta


def _slopes(
    pairs: pl.DataFrame, middle: np.ndarray, shift: np.ndarray, harder: bool, rounds: int
) -> tuple[np.ndarray, np.ndarray]:
    """How much of the average shift, of the extra shift and of difficulty shows up in reality.

    Works in log odds, on both sides of every comparison at once. Returns values and errors.
    """
    y = pairs["blunder"].to_numpy().astype(float)
    side = np.where(pairs["stronger"].to_numpy(), -0.5, 0.5)
    group = pairs["pair"].to_numpy()
    average = np.zeros(len(shift))
    for pair in np.unique(group):
        average[group == pair] = shift[group == pair].mean()
    extra, spread = shift - average, middle - middle.mean()
    wanted = [side * average, side * extra] + ([side * spread] if harder else [])
    # The other columns absorb plain miscalibration, so that it cannot pass for skill.
    level = [(group == pair).astype(float) for pair in np.unique(group)]
    x = np.column_stack([*wanted, extra, spread, *level])

    def refit(rows: np.ndarray) -> np.ndarray:
        return logistic(x[rows], y[rows], middle[rows], steps=5)[: len(wanted)]

    draws = _game_draws(pairs["game_id"].to_numpy(), refit, rounds, 0)
    return logistic(x, y, middle)[: len(wanted)], draws.std(0, ddof=1)


def sharpness(pairs: pl.DataFrame, rounds: int = 40) -> dict[str, dict[str, float]]:
    """Is the dial the right size, and does it know where rating matters more?

    `size` is how much of the predicted average shift really happens. `where` is how much of the
    *extra* shift, in positions the dial singles out, really happens. A dial that only knew which
    positions are hard would score 1 and 0. A perfect one scores 1 and 1.
    """
    low, high = log_odds(pairs["low"].to_numpy()), log_odds(pairs["high"].to_numpy())
    values, errors = _slopes(pairs, (low + high) / 2, low - high, False, rounds)
    return {
        name: {"value": float(v), "low": float(v - 1.96 * e), "high": float(v + 1.96 * e)}
        for name, v, e in zip(["size", "where"], values, errors, strict=True)
    }


def tune(scored: pl.DataFrame, rounds: int = 20) -> dict:
    """Learns three numbers: how far to trust the network's dial, and what it leaves out.

    `harder` is what the network leaves out. In harder positions rating helps less than it thinks.
    """
    raw = raw_pairs(scored)
    middle, shift = views(raw)
    values, errors = _slopes(raw, middle, shift, True, rounds)
    group = raw["pair"].to_numpy()
    names = ["size", "where", "harder"]
    return {
        **dict(zip(names, values.tolist(), strict=True)),
        "errors": dict(zip(names, errors.tolist(), strict=True)),
        "centre": float(middle.mean()),
        "average": {str(p): float(shift[group == p].mean()) for p in LEVELS[:-1]},
    }


def _game_draws(
    games: np.ndarray, statistic: Callable[[np.ndarray], np.ndarray], rounds: int, seed: int
) -> np.ndarray:
    """Values of a statistic when whole games are drawn again with replacement."""
    values: list[np.ndarray] = []

    def record(rows: np.ndarray) -> float:
        values.append(statistic(rows))
        return 0.0

    bootstrap_by_game(games, record, rounds, seed)
    return np.array(values)


def same_board(
    frame: pl.DataFrame, p: np.ndarray, least: int = 100, most: int = 400, rounds: int = 400
) -> dict[str, float]:
    """Compares players of different ratings who had exactly the same board in front of them.

    No matching is needed, so nothing about the position can be unfair. It only works where games
    still repeat each other, which means the opening. Every pair of decisions on one board, by
    players `least` to `most` points apart, counts once. Boards seen often are weighted down so that
    a few famous openings do not decide the answer.
    """
    table = frame.select(
        "mover_rating", "blunder", pl.struct(SAME).rank("dense").alias("key")
    ).with_columns(pl.Series("p", p))
    table = table.with_columns(pl.col("mover_rating").cast(pl.Int32)).filter(
        pl.int_range(pl.len()).shuffle(seed=0).over("key") < 300
    )
    pairs = table.join(table, on="key", suffix="_b").filter(
        (pl.col("mover_rating_b") - pl.col("mover_rating")).is_between(least, most)
    )
    boards = pairs.group_by("key").agg(
        pl.len().alias("pairs"),
        (pl.col("blunder").cast(int) - pl.col("blunder_b").cast(int)).mean().alias("real"),
        (pl.col("p") - pl.col("p_b")).mean().alias("predicted"),
        (pl.col("mover_rating_b") - pl.col("mover_rating")).mean().alias("apart"),
    )
    size = dict(table.group_by("key").len().iter_rows())
    weight = np.array([size[key] for key in boards["key"]], dtype=float)
    real, predicted = boards["real"].to_numpy(), boards["predicted"].to_numpy()
    picks = np.random.default_rng(0).integers(0, len(boards), (rounds, len(boards)))
    draws = [np.average(real[i] - predicted[i], weights=weight[i]) for i in picks]
    error = float(np.std(draws))
    value = float(np.average(real, weights=weight))
    return {
        "boards": len(boards),
        "decisions": int(weight.sum()),
        "points_apart": float(np.average(boards["apart"].to_numpy(), weights=weight)),
        "predicted": 100 * float(np.average(predicted, weights=weight)),
        "real": 100 * value,
        "low": 100 * (value - 1.96 * error),
        "high": 100 * (value + 1.96 * error),
    }


def top_share(values: np.ndarray, group: np.ndarray, share: float) -> np.ndarray:
    """Marks the highest `share` of values inside every group."""
    chosen = np.zeros(len(values), bool)
    for name in np.unique(group):
        inside = np.flatnonzero(group == name)
        count = max(1, round(share * len(inside)))
        chosen[inside[np.argpartition(-values[inside], count - 1)[:count]]] = True
    return chosen


def study(pairs: pl.DataFrame, rounds: int = 100) -> dict:
    cell = cells(pairs)
    gap, low = pairs["gap"].to_numpy(), pairs["low"].to_numpy()
    group = pairs["pair"].to_numpy()

    def on(rows: np.ndarray) -> dict[str, float]:
        return matched_gap(pairs.filter(pl.Series(rows)), cell[rows], rounds)

    # Ten equal groups from the smallest predicted gap to the largest, within each comparison.
    tenth = (
        pairs.select((pl.col("gap").rank("ordinal").over("pair") - 1) * 10 // pl.len().over("pair"))
        .to_series()
        .to_numpy()
    )
    picked = {}
    for percent in [1, 5]:
        ours, hardest = (top_share(value, group, percent / 100) for value in (gap, low))
        picked[f"top {percent}%"] = {
            "biggest gap": on(ours),
            "most blunders": on(hardest),
            "advantage": better_picks(pairs, cell, ours, hardest, rounds),
        }
    return {
        "decisions": len(pairs),
        "all": on(np.ones(len(pairs), bool)),
        "by_tenth": [on(tenth == i) for i in range(10)],
        "by_pair": {str(p): on(group == p) for p in np.unique(group)},
        "picked": picked,
        "sharpness": sharpness(pairs),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    steps = parser.add_subparsers(dest="step", required=True)
    score = steps.add_parser("score", help="ask the model about every decision at three ratings")
    score.add_argument("--judge", type=Path, required=True)
    score.add_argument("--rows", type=Path, nargs="+", required=True)
    score.add_argument("--held-out", type=float, help="only this share of games, as in training")
    score.add_argument("--exclude", type=Path, help="leave out the games in this table")
    score.add_argument("--out", type=Path, required=True)
    learn = steps.add_parser("tune", help="learn how far to trust the dial")
    learn.add_argument("--scored", type=Path, nargs="+", required=True)
    learn.add_argument("--out", type=Path, required=True)
    check = steps.add_parser("check", help="compare the predicted gaps with real players")
    check.add_argument("--scored", type=Path, required=True)
    check.add_argument("--dial", type=Path, help="made by the tune step")
    check.add_argument("--judge", type=Path, help="also compare people who had the same board")
    check.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    args.out.parent.mkdir(parents=True, exist_ok=True)

    if args.step == "score":
        rows = load(args.rows)
        if args.held_out:
            rows = split_by_game(rows, args.held_out)[1]
        if args.exclude:
            used = pl.scan_parquet(args.exclude).select("game_id").unique().collect()
            rows = rows.join(used, on="game_id", how="anti")
        score_levels(rows, Judge.load(args.judge).parts).write_parquet(args.out)
        return
    scored = pl.read_parquet(args.scored)
    if args.step == "tune":
        tuning = tune(scored)
        args.out.write_text(json.dumps(tuning, indent=2) + "\n")
        print(json.dumps(tuning, indent=2))
        return
    tuning = json.loads(args.dial.read_text()) if args.dial else None
    pairs = pair_up(scored, tuning)
    results = {"tuning": tuning} | study(pairs)
    results["untuned"] = study(pair_up(scored))
    if args.judge:
        repeated = scored.filter(pl.struct(SAME).is_duplicated())
        results["same_board"] = same_board(repeated, Judge.load(args.judge).predict(repeated))
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "results.json").write_text(json.dumps(results, indent=2) + "\n")
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
