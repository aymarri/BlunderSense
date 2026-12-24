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

Asking the model is slow and checking is quick, so they are separate steps:

    python -m blundersense.dial score --judge models/judge --rows data/rows/2026-11.parquet \
        --out data/scored/2026-11.parquet
    python -m blundersense.dial check --scored data/scored/2026-11.parquet \
        --out reports/trainable-positions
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
    """Adds the blunder chance at four ratings: the mover's own, their level, and a step each way.

    `ask` returns one array per model, so that several can be compared.
    """
    level = level_of(frame["mover_rating"].to_numpy())
    frame = frame.with_columns(pl.Series("level", level, pl.Int32)).filter(pl.col("level") > 0)
    settings = {"own": frame} | {
        name: at_rating(frame, pl.col("level") + move)
        for name, move in [("below", -STEP), ("here", 0), ("above", STEP)]
    }
    answers = []
    for place, setting in settings.items():
        for model, p in ask(setting).items():
            answers.append(pl.Series(f"{place}:{model}", p.astype(np.float32)))
        print(f"asked about {len(frame):,} decisions ({place})", flush=True)
    return frame.with_columns(answers)


def pair_up(scored: pl.DataFrame, model: str = "together") -> pl.DataFrame:
    """One row per decision and comparison.

    A 1600 is the weaker side when compared with 1800 and the stronger side when compared with
    1400. `low` and `high` are the predictions at the two ratings being compared, so they describe
    the position and not the person who played it.
    """

    def answer(place: str) -> pl.Expr:
        return pl.col(f"{place}:{model}").cast(pl.Float64)

    keep = ["game_id", "ply", "blunder", answer("own").alias("own")]
    top, bottom = LEVELS[-1], LEVELS[0]
    weaker = scored.filter(pl.col("level") < top).select(
        *keep,
        pl.col("level").alias("pair"),
        pl.lit(False).alias("stronger"),
        answer("here").alias("low"),
        answer("above").alias("high"),
    )
    stronger = scored.filter(pl.col("level") > bottom).select(
        *keep,
        (pl.col("level") - STEP).alias("pair"),
        pl.lit(True).alias("stronger"),
        answer("below").alias("low"),
        answer("here").alias("high"),
    )
    return pl.concat([weaker, stronger]).with_columns((pl.col("low") - pl.col("high")).alias("gap"))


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
    y: np.ndarray, p: np.ndarray, stronger: np.ndarray, cell: np.ndarray, size: int
) -> tuple[float, float]:
    """Real and predicted gap, comparing the two groups only inside cells."""
    n1 = np.bincount(cell[stronger], minlength=size).astype(float)
    n0 = np.bincount(cell[~stronger], minlength=size).astype(float)
    weight = np.divide(n0 * n1, n0 + n1, out=np.zeros(size), where=(n0 > 0) & (n1 > 0))
    out = []
    for value in (y, p):
        weaker = np.bincount(cell[~stronger], value[~stronger], minlength=size) / np.maximum(n0, 1)
        better = np.bincount(cell[stronger], value[stronger], minlength=size) / np.maximum(n1, 1)
        out.append(float((weight * (weaker - better)).sum() / weight.sum()))
    return out[0], out[1]


def matched_gap(pairs: pl.DataFrame, cell: np.ndarray, rounds: int = 200) -> dict[str, float]:
    """Real against predicted gap in points, with a 95% interval on the real one."""
    y = pairs["blunder"].to_numpy().astype(float)
    p = pairs["own"].to_numpy()
    stronger = pairs["stronger"].to_numpy()
    _, cell = np.unique(cell, return_inverse=True)
    size = int(cell.max()) + 1
    real, predicted = _gap(y, p, stronger, cell, size)
    low, high = bootstrap_by_game(
        pairs["game_id"].to_numpy(),
        lambda rows: _gap(y[rows], p[rows], stronger[rows], cell[rows], size)[0],
        rounds,
    )
    return {
        "decisions": len(pairs),
        "blunder_rate": 100 * float(y.mean()),
        "predicted": 100 * predicted,
        "real": 100 * real,
        "low": 100 * low,
        "high": 100 * high,
    }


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


def sharpness(pairs: pl.DataFrame, rounds: int = 40, seed: int = 0) -> dict[str, dict[str, float]]:
    """Is the dial the right size, and does it know where rating matters more?

    Works in log odds. `size` is how much of the predicted average shift really happens. `where` is
    how much of the *extra* shift, in positions the model singles out, really happens. A dial that
    only knew which positions are hard would score 1 and 0. A perfect one scores 1 and 1.
    """
    low, high = log_odds(pairs["low"].to_numpy()), log_odds(pairs["high"].to_numpy())
    y = pairs["blunder"].to_numpy().astype(float)
    side = np.where(pairs["stronger"].to_numpy(), -0.5, 0.5)
    shift = low - high
    group = pairs["pair"].to_numpy()
    average = np.zeros(len(shift))
    for pair in np.unique(group):
        average[group == pair] = shift[group == pair].mean()
    middle = (low + high) / 2
    extra = shift - average
    names = np.unique(group)
    # The columns after the first two absorb plain miscalibration, so it cannot pass for skill.
    x = np.column_stack(
        [side * average, side * extra, extra, middle - middle.mean()]
        + [(group == pair).astype(float) for pair in names]
    )
    beta = logistic(x, y, middle)

    def refit(rows: np.ndarray) -> np.ndarray:
        return logistic(x[rows], y[rows], middle[rows], steps=5)[:2]

    draws = _game_draws(pairs["game_id"].to_numpy(), refit, rounds, seed)
    error = draws.std(0, ddof=1)
    return {
        name: {
            "value": float(beta[i]),
            "low": float(beta[i] - 1.96 * error[i]),
            "high": float(beta[i] + 1.96 * error[i]),
        }
        for i, name in enumerate(["size", "where"])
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
        "game_id", "mover_rating", "blunder", pl.struct("board", "castling", "ep_file").alias("key")
    ).with_columns(pl.Series("p", p))
    table = table.filter(pl.len().over("key") > 1).with_columns(
        pl.col("key").rank("dense").alias("key")
    )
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


def study(pairs: pl.DataFrame, rounds: int = 200) -> dict:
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
    return {
        "decisions": len(pairs),
        "all": on(np.ones(len(pairs), bool)),
        "by_tenth": [on(tenth == i) for i in range(10)],
        "by_pair": {str(p): on(group == p) for p in np.unique(group)},
        "picked": {
            "biggest gap, top 1%": on(top_share(gap, group, 0.01)),
            "most blunders, top 1%": on(top_share(low, group, 0.01)),
        },
        "sharpness": sharpness(pairs),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    steps = parser.add_subparsers(dest="step", required=True)
    score = steps.add_parser("score", help="ask the model about every decision at four ratings")
    score.add_argument("--judge", type=Path, required=True)
    score.add_argument("--rows", type=Path, nargs="+", required=True)
    score.add_argument("--held-out", type=float, help="only this share of games, as in training")
    score.add_argument("--out", type=Path, required=True)
    check = steps.add_parser("check", help="compare the predicted gaps with real players")
    check.add_argument("--scored", type=Path, required=True)
    check.add_argument("--model", default="together", choices=["together", "trees", "network"])
    check.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    args.out.parent.mkdir(parents=True, exist_ok=True)

    if args.step == "score":
        rows = load(args.rows)
        if args.held_out:
            rows = split_by_game(rows, args.held_out)[1]
        score_levels(rows, Judge.load(args.judge).parts).write_parquet(args.out)
        return
    scored = pl.read_parquet(args.scored)
    results = {"model": args.model} | study(pair_up(scored, args.model))
    results["same_board"] = same_board(scored, scored[f"own:{args.model}"].to_numpy())
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "results.json").write_text(json.dumps(results, indent=2) + "\n")
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
