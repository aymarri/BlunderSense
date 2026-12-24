"""Looks at the training positions again with a much deeper search, and lists the doubtful ones.

They were picked at depth 18. A longer look can find that a "right" move is wrong, that another
move is just as good, or that nothing is at stake.

    python scripts/check_positions.py reports/trainable-positions/positions.json --out deeper.json
"""

import argparse
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import chess
import chess.engine

from blundersense.data import BLUNDER
from blundersense.picks import MAX_RIGHT, RIGHT, win_chance


def look(engine: chess.engine.SimpleEngine, p: dict, limit: chess.engine.Limit) -> dict:
    """Winning chances after the best moves and after every move the set calls right."""
    board = chess.Board(p["fen"])
    top = engine.analyse(board, limit, multipv=MAX_RIGHT + 2)
    found = {board.san(i["pv"][0]): win_chance(i["score"], board.turn) for i in top}
    for san in p["right"]:
        if san not in found:
            move = board.parse_san(san)
            seen = engine.analyse(board, limit, root_moves=[move])
            found[san] = win_chance(seen["score"], board.turn)
    return {"depth": top[0]["depth"], "moves": found}


def doubts(p: dict, moves: dict[str, float]) -> list[str]:
    """What is wrong with a position, in words. Empty when it holds up."""
    best = max(moves.values())
    says = lambda san: f"{san} ({100 * moves[san]:.0f}%)"  # noqa: E731
    found = []
    for san in p["right"]:
        if best - moves[san] > RIGHT:
            better = max(moves, key=moves.get)
            found.append(f"{says(san)} counts as right, but {says(better)} is better")
    others = [san for san in moves if san not in p["right"]]
    found += [f"{says(san)} is as good too" for san in others if best - moves[san] <= RIGHT]
    rest = [moves[san] for san in others if best - moves[san] > RIGHT]
    if rest and best - max(rest) < BLUNDER / 2 and not found:
        near = max((san for san in others), key=moves.get)
        found.append(f"{says(near)} is nearly as good, so the answer is not clear cut")
    return found


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("positions", type=Path)
    parser.add_argument("--engine", default="stockfish")
    parser.add_argument("--depth", type=int, default=28)
    parser.add_argument("--seconds", type=float, default=60, help="most time for one search")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    positions = json.loads(args.positions.read_text())["positions"]
    limit = chess.engine.Limit(depth=args.depth, time=args.seconds)

    def work(share: list[dict]) -> list[dict]:
        with chess.engine.SimpleEngine.popen_uci(args.engine) as engine:
            engine.configure({"Hash": 256})
            return [look(engine, p, limit) for p in share]

    with ThreadPoolExecutor(args.workers) as pool:
        shares = list(pool.map(work, [positions[i :: args.workers] for i in range(args.workers)]))
    report = []
    seen: dict[int, int] = {}
    for i, p in enumerate(positions):
        number = seen[p["level"]] = seen.get(p["level"], 0) + 1
        result = shares[i % args.workers][i // args.workers]
        doubt = doubts(p, result["moves"])
        moves = {san: round(100 * chance, 1) for san, chance in result["moves"].items()}
        report.append(
            {"level": p["level"], "number": number, "fen": p["fen"], "right": p["right"]}
            | {"depth": result["depth"], "chances": moves, "doubts": doubt}
        )
        if doubt:
            print(f"{p['level']} no. {number}: {'; '.join(doubt)}")
    args.out.write_text(json.dumps(report, indent=1) + "\n")
    print(f"{sum(bool(r['doubts']) for r in report)} of {len(report)} are doubtful")


if __name__ == "__main__":
    main()
