"""Picks training positions: ones where 200 more rating points should help most.

A big gap is not enough to make a good exercise. It also needs time to think, or the answer is
just "be faster", and it needs a clear right answer. Stockfish checks the second part.

    python -m blundersense.picks --scored data/scored/2026-11-fresh.parquet \
        --dial models/dial.json --engine stockfish --out reports/trainable-positions
"""

from __future__ import annotations

import argparse
import json
from concurrent.futures import ThreadPoolExecutor
from itertools import zip_longest
from pathlib import Path

import chess
import chess.engine
import numpy as np
import polars as pl

from blundersense.boards import find_move, real_board, real_square
from blundersense.data import BLUNDER, boards_of, unpack_boards
from blundersense.dial import LEVELS, SAME, STEP, pair_up

MIN_CLOCK = 30
# A move is right if it keeps the winning chances within this much of the best move.
RIGHT = 0.05
MAX_RIGHT = 2


def candidates(scored: pl.DataFrame, each: int, tuning: dict | None = None) -> pl.DataFrame:
    """The biggest predicted gaps at every level, at most one per game and one per board."""
    gaps = pair_up(scored, tuning).filter(~pl.col("stronger"))
    return (
        scored.filter(pl.col("clock_s") >= MIN_CLOCK)
        .join(gaps.select("game_id", "ply", "low", "high", "gap"), on=["game_id", "ply"])
        .sort("gap", descending=True)
        .unique(["game_id"], keep="first", maintain_order=True)
        .unique(SAME, keep="first", maintain_order=True)
        .group_by("level", maintain_order=True)
        .head(each)
    )


def win_chance(score: chess.engine.PovScore, side: bool) -> float:
    """Same curve as the extractor, so engine and archive scores can be compared."""
    points = score.pov(side).score(mate_score=1000)
    return float(1 / (1 + np.exp(-0.00368208 * np.clip(points, -1000, 1000))))


def right_answers(lines: list[tuple[str, float]]) -> list[str]:
    """Moves as good as the best one, or nothing when the position has no clear answer.

    Clear means that one or two moves are right and every other move is a blunder or close to it.
    """
    best = lines[0][1]
    right = [move for move, chance in lines if best - chance <= RIGHT]
    rest = [chance for move, chance in lines if move not in right]
    clear = len(right) <= MAX_RIGHT and rest and best - max(rest) >= BLUNDER / 2
    return right if clear else []


def check(board: chess.Board, engine: chess.engine.SimpleEngine, depth: int) -> dict:
    """Stockfish's view: the best line and which moves are right."""
    found = engine.analyse(board, chess.engine.Limit(depth=depth), multipv=MAX_RIGHT + 1)
    lines = [(board.san(i["pv"][0]), win_chance(i["score"], board.turn)) for i in found]
    return {
        "right": right_answers(lines),
        "chance": lines[0][1],
        "line": board.variation_san(found[0]["pv"][:6]),
    }


def describe(row: dict, checked: dict, board: chess.Board) -> dict:
    white = row["white_to_move"]
    squares = [real_square(row[name], white) for name in ["played_from", "played_to"]]
    move = find_move(board, *squares)
    return {
        "level": row["level"],
        "fen": board.fen(),
        "chance_here": round(100 * row["low"], 1),
        "chance_above": round(100 * row["high"], 1),
        "right": checked["right"],
        "line": checked["line"],
        "played": board.san(move) if move else "?",
        "it_was_a_blunder": row["blunder"],
        "winning_chance": round(100 * checked["chance"]),
    }


def pick(
    scored: pl.DataFrame,
    engine_path: str,
    each: int,
    depth: int,
    workers: int,
    tuning: dict | None = None,
) -> tuple[list[dict], dict]:
    found = candidates(scored, each * 8, tuning)
    codes = unpack_boards(boards_of(found)).tolist()
    rows = list(zip(found.iter_rows(named=True), codes, strict=True))

    def work(share: list) -> list[tuple[dict, float]]:
        out = []
        with chess.engine.SimpleEngine.popen_uci(engine_path) as engine:
            for row, code in share:
                board = real_board(
                    code, row["castling"], row["ep_file"], row["white_to_move"], row["ply"]
                )
                checked = check(board, engine, depth)
                drift = abs(checked["chance"] - row["win_before"])
                out.append((describe(row, checked, board), drift))
        return out

    with ThreadPoolExecutor(workers) as pool:
        shares = pool.map(work, [rows[i::workers] for i in range(workers)])
        # Put the shares back in their original order, biggest gap first.
        done = [item for group in zip_longest(*shares) for item in group if item is not None]
    # A real answer has to hold up when a second engine run looks at it.
    steady = [(position, drift <= BLUNDER / 2) for position, drift in done]
    kept = [position for position, ok in steady if ok and position["right"]]
    chosen = []
    for level in LEVELS[:-1]:
        chosen += [p for p in kept if p["level"] == level][:each]
    return chosen, {
        "checked": len(done),
        "engines_disagree": sum(not ok for _, ok in steady),
        "no_clear_answer": sum(ok and not p["right"] for p, ok in steady),
        "usable": len(kept),
    }


def listing(positions: list[dict]) -> str:
    """The positions as a page to click through, with the answers folded away."""
    lines = ["# Training positions", ""]
    lines += [
        "Each link opens the position on Lichess. Find the best move, then open the answers.",
        "",
    ]
    for level in LEVELS[:-1]:
        lines += [f"## Rated about {level}", ""]
        answers = []
        for number, p in enumerate([p for p in positions if p["level"] == level], start=1):
            side = "White" if " w " in p["fen"] else "Black"
            link = "https://lichess.org/analysis/standard/" + p["fen"].replace(" ", "_")
            lines.append(
                f"{number}. [{side} to move]({link}?color={side.lower()}). {p['chance_here']:.0f}% "
                f"blunder at {level}, {p['chance_above']:.0f}% at {level + STEP}."
            )
            result = "a blunder" if p["it_was_a_blunder"] else "not a blunder"
            answers.append(
                f"{number}. **{' or '.join(p['right'])}**. In the game: {p['played']}, {result}. "
                f"Line: {p['line']}"
            )
        lines += ["", "<details><summary>Answers</summary>", "", *answers, "", "</details>", ""]
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--scored", type=Path, required=True)
    parser.add_argument("--engine", default="stockfish")
    parser.add_argument("--each", type=int, default=20, help="positions per level")
    parser.add_argument("--depth", type=int, default=18)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--dial", type=Path, help="made by blundersense.dial tune")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    tuning = json.loads(args.dial.read_text()) if args.dial else None
    scored = pl.read_parquet(args.scored)
    chosen, counts = pick(scored, args.engine, args.each, args.depth, args.workers, tuning)
    args.out.mkdir(parents=True, exist_ok=True)
    report = {"step": STEP, "min_clock_s": MIN_CLOCK, "counts": counts, "positions": chosen}
    (args.out / "positions.json").write_text(json.dumps(report, indent=1) + "\n")
    (args.out / "positions.md").write_text(listing(chosen))
    print(counts, {level: sum(p["level"] == level for p in chosen) for level in LEVELS[:-1]})


if __name__ == "__main__":
    main()
