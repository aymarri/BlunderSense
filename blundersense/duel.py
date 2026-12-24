"""Stage 4, "beat a 2250": who is better at spotting where a 1500 goes wrong?

Each pair holds two real positions, both played by someone rated about 1500. In one of them they
blundered. The human and the model each say which one, from the same information, and are scored
the same way.

    python -m blundersense.duel make --judge models/judge --rows data/rows/2026-11.parquet \
        --out duel
    python -m blundersense.duel score --duel duel --answers my-answers.json

To keep it fair:

- Positions come from a month the model never saw, and are drawn at random. The model has no say.
- The page shows everything the model is told, including the engine's view of the position.
- The model's answers are fixed first. `duel/fingerprint.txt` proves they were not changed later.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import math
from pathlib import Path

import chess
import chess.svg
import numpy as np
import polars as pl

from blundersense.boards import find_move, real_board, real_square
from blundersense.data import boards_of, load, unpack_boards
from blundersense.judge import Judge

LOW, HIGH = 1400, 1600
PAIRS = 240
# Finishing early is allowed from here. No score is shown before the end, so nobody can stop at a
# moment that suits them.
ENOUGH = 200


def eligible(rows: pl.DataFrame) -> pl.DataFrame:
    """Decisions by players around 1500 with a real choice to make."""
    return rows.filter(
        pl.col("mover_rating").is_between(LOW, HIGH, closed="left"),
        pl.col("speed").is_in(["blitz", "rapid"]),
        pl.col("legal_moves") >= 5,
        pl.col("ply") > 10,
    )


def draw_pairs(rows: pl.DataFrame, count: int, seed: int = 0) -> tuple[pl.DataFrame, pl.DataFrame]:
    """Random blunders and random other decisions, of the same speed, never two from one game."""
    shuffled = rows.sample(fraction=1, shuffle=True, seed=seed)
    single = shuffled.unique("game_id", keep="first", maintain_order=True)
    blunders = single.filter("blunder").head(count)
    # Other decisions come from other games, and follow the same mix of blitz and rapid.
    rest = single.filter(~pl.col("blunder"))
    number = pl.int_range(pl.len()).over("speed").alias("number")
    fine = blunders.select("speed", number).join(
        rest.with_columns(number), on=["speed", "number"], how="left", maintain_order="left"
    )
    if len(blunders) < count or fine["game_id"].null_count():
        raise ValueError(f"not enough games for {count} pairs")
    return blunders, fine.select(blunders.columns)


def show(row: dict, codes: list[int], before: tuple[dict, list[int]]) -> dict:
    """What a person needs to see. Nothing here is known only after the move."""
    white = row["white_to_move"]
    board = real_board(codes, row["castling"], row["ep_file"], white, row["ply"])
    last, last_codes = before
    previous = real_board(
        last_codes, last["castling"], last["ep_file"], last["white_to_move"], last["ply"]
    )
    squares = [
        real_square(last[name], last["white_to_move"]) for name in ["played_from", "played_to"]
    ]
    move = find_move(previous, *squares)
    return {
        "fen": board.board_fen(),
        "white": white,
        "last": [chess.square_name(s) for s in (move.from_square, move.to_square)],
        "castling": board.castling_xfen(),
        "rating": [row["mover_rating"], row["opp_rating"]],
        "clock": [row["clock_s"], row["opp_clock_s"]],
        "control": f"{row['base_s'] / 60:g}+{row['inc_s']}",
        "chance": round(100 * row["win_before"]),
        "mate": row["eval_is_mate"],
        "slips": [round(100 * row["prev_own_drop"]), round(100 * row["prev_opp_drop"])],
    }


def previous_rows(chosen: pl.DataFrame, paths: list[Path]) -> dict[tuple[str, int], tuple]:
    """The decision just before each chosen one, which tells us the opponent's last move."""
    wanted = chosen.select("game_id", (pl.col("ply") - 1).cast(pl.UInt16).alias("ply"))
    found = pl.scan_parquet(paths).join(wanted.lazy(), on=["game_id", "ply"], how="semi").collect()
    codes = unpack_boards(boards_of(found)).tolist()
    return {
        (row["game_id"], row["ply"]): (row, code)
        for row, code in zip(found.iter_rows(named=True), codes, strict=True)
    }


def make(rows: pl.DataFrame, paths: list[Path], judge: Judge, count: int, seed: int) -> tuple:
    blunders, fine = draw_pairs(eligible(rows), count, seed)
    both = pl.concat([blunders, fine])
    p = judge.predict(both)
    before = previous_rows(both, paths)
    codes = unpack_boards(boards_of(both)).tolist()
    seen = [
        show(row, code, before[row["game_id"], row["ply"] - 1])
        for row, code in zip(both.iter_rows(named=True), codes, strict=True)
    ]
    first = np.random.default_rng(seed + 1).random(count) < 0.5
    pairs, truth, model = [], [], []
    for i in range(count):
        order = [i, count + i] if first[i] else [count + i, i]
        pairs.append([seen[j] for j in order])
        truth.append(0 if first[i] else 1)
        model.append(int(p[order[1]] > p[order[0]]))
    return pairs, {"truth": truth, "model": model}


def fingerprint(pairs: list, key: dict) -> str:
    text = json.dumps([pairs, key], sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(text.encode()).hexdigest()


def seal(key: dict) -> str:
    """Keeps the answers out of sight, not safe from someone determined to look."""
    return base64.b64encode(json.dumps(key).encode()[::-1]).decode()


def unseal(text: str) -> dict:
    return json.loads(base64.b64decode(text)[::-1])


def score(answers: dict[str, int], key: dict) -> dict:
    """Human and model on the same pairs.

    `chance_of_luck` asks: if both were equally good, how often would the pairs they disagree on
    split at least this unevenly?
    """
    done = sorted(int(i) for i in answers)
    truth = np.array([key["truth"][i] for i in done])
    human = np.array([answers[str(i)] for i in done]) == truth
    model = np.array([key["model"][i] for i in done]) == truth
    only_human, only_model = int((human & ~model).sum()), int((model & ~human).sum())
    split, most = only_human + only_model, max(only_human, only_model)
    tail = sum(math.comb(split, k) for k in range(most, split + 1)) / 2**split
    return {
        "pairs": len(done),
        "human": int(human.sum()),
        "model": int(model.sum()),
        "only_human_right": only_human,
        "only_model_right": only_model,
        "chance_of_luck": min(1.0, 2 * tail),
    }


def expected_score(rows: pl.DataFrame, p: np.ndarray, count: int = 100_000) -> dict[str, float]:
    """What the model and two rules of thumb would score on many pairs drawn the same way."""
    rng = np.random.default_rng(0)
    table = rows.with_columns(pl.Series("p", p), pl.Series("tie", rng.random(len(rows))))
    out = {}
    speeds = [group for _, group in table.group_by("speed", maintain_order=True)]
    sizes = np.array([group["blunder"].sum() for group in speeds], dtype=float)
    for name, order in {
        "model": pl.col("p"),
        "opponent just slipped": pl.col("prev_opp_drop"),
        "less time left": -pl.col("clock_s").cast(pl.Int32),
    }.items():
        scores = []
        for group in speeds:
            value = group.select(order.alias("v"))["v"].to_numpy()
            wrong = group["blunder"].to_numpy()
            a = rng.choice(value[wrong], count)
            b = rng.choice(value[~wrong], count)
            scores.append(float((a > b).mean() + (a == b).mean() / 2))
        out[name] = float(np.average(scores, weights=sizes))
    return out


def page(pairs: list, key: dict, template: str) -> str:
    """One file that works offline, from a disk or a web server."""
    pieces = {
        symbol: chess.svg.PIECES[symbol] for symbol in ["P", "N", "B", "R", "Q", "K", *"pnbrqk"]
    }
    content = {
        "pairs": pairs,
        "sealed": seal(key),
        "enough": min(ENOUGH, len(pairs)),
        "fingerprint": fingerprint(pairs, key),
        "pieces": pieces,
    }
    text = json.dumps(content, separators=(",", ":")).replace("</", "<\\/")
    return template.replace("/*DUEL*/null", text)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    steps = parser.add_subparsers(dest="step", required=True)
    build = steps.add_parser("make", help="draw the pairs, fix the model's answers, write the page")
    build.add_argument("--judge", type=Path, required=True)
    build.add_argument("--rows", type=Path, nargs="+", required=True)
    build.add_argument("--pairs", type=int, default=PAIRS)
    build.add_argument("--seed", type=int, default=0)
    build.add_argument("--out", type=Path, default=Path("duel"))
    result = steps.add_parser("score", help="score a finished answer sheet")
    result.add_argument("--duel", type=Path, default=Path("duel"))
    result.add_argument("--answers", type=Path, required=True)
    args = parser.parse_args()

    if args.step == "make":
        rows = load(args.rows)
        judge = Judge.load(args.judge)
        pairs, key = make(rows, args.rows, judge, args.pairs, args.seed)
        pool = eligible(rows)
        args.out.mkdir(parents=True, exist_ok=True)
        (args.out / "pairs.json").write_text(json.dumps(pairs) + "\n")
        (args.out / "sealed.txt").write_text(seal(key) + "\n")
        (args.out / "fingerprint.txt").write_text(fingerprint(pairs, key) + "\n")
        template = (args.out / "template.html").read_text()
        (args.out / "index.html").write_text(page(pairs, key, template))
        expected = {"pool": len(pool)} | expected_score(pool, judge.predict(pool))
        (args.out / "expected.json").write_text(json.dumps(expected, indent=2) + "\n")
        print(f"{len(pairs)} pairs, fingerprint {fingerprint(pairs, key)[:16]}, {expected}")
        return
    pairs = json.loads((args.duel / "pairs.json").read_text())
    key = unseal((args.duel / "sealed.txt").read_text())
    if fingerprint(pairs, key) != (args.duel / "fingerprint.txt").read_text().strip():
        raise SystemExit("the pairs or the model's answers were changed after they were fixed")
    print(json.dumps(score(json.loads(args.answers.read_text()), key), indent=2))


if __name__ == "__main__":
    main()
