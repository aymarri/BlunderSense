"""Looks at the training positions again with a much deeper search, and lists the doubtful ones.

They were picked at depth 18. A longer look can find that a "right" move is wrong, that another
move is just as good, or that nothing is at stake. The app leaves the doubtful ones out.

    python scripts/check_positions.py reports/trainable-positions
"""

import argparse
import json
from collections import defaultdict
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


def listing(doubtful: list[dict], report: dict) -> str:
    """The doubtful positions as a page to click through."""
    lines = [
        "# The doubtful training positions",
        "",
        f"The {report['checked']} [training positions](positions.md) were picked with Stockfish at "
        f"depth 18. Here it looked again, up to depth {report['depth']} or {report['seconds']:.0f} "
        f"seconds per search. **{len(doubtful)} of them no longer hold up**, and the app leaves "
        "those out. The rest passed.",
        "",
        "The numbers are winning chances. A right answer should be within 5 points of the best "
        "move, every other move should not, and the best of those should be at least 10 points "
        "worse.",
        "",
        "| Rating | No. | Position | What is wrong |",
        "|---|---|---|---|",
    ]
    for d in doubtful:
        side = "White" if " w " in d["fen"] else "Black"
        link = "https://lichess.org/analysis/standard/" + d["fen"].replace(" ", "_")
        link = f"[{side} to move]({link}?color={side.lower()})"
        lines.append(f"| {d['level']} | {d['number']} | {link} | {'. '.join(d['doubts'])} |")
    return "\n".join([*lines, ""])


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("folder", type=Path, help="where positions.json is, and the results go")
    parser.add_argument("--engine", default="stockfish")
    parser.add_argument("--depth", type=int, default=28)
    parser.add_argument("--seconds", type=float, default=60, help="most time for one search")
    parser.add_argument("--workers", type=int, default=4)
    args = parser.parse_args()
    positions = json.loads((args.folder / "positions.json").read_text())["positions"]
    limit = chess.engine.Limit(depth=args.depth, time=args.seconds)

    def work(share: list[dict]) -> list[dict]:
        with chess.engine.SimpleEngine.popen_uci(args.engine) as engine:
            engine.configure({"Hash": 256})
            return [look(engine, p, limit) for p in share]

    with ThreadPoolExecutor(args.workers) as pool:
        shares = list(pool.map(work, [positions[i :: args.workers] for i in range(args.workers)]))
    numbers = defaultdict(int)
    doubtful = []
    for i, p in enumerate(positions):
        numbers[p["level"]] += 1
        result = shares[i % args.workers][i // args.workers]
        if found := doubts(p, result["moves"]):
            moves = {san: round(100 * chance, 1) for san, chance in result["moves"].items()}
            place = {"level": p["level"], "number": numbers[p["level"]], "fen": p["fen"]}
            doubtful.append(place | {"depth": result["depth"], "chances": moves, "doubts": found})
    report = {"checked": len(positions), "depth": args.depth, "seconds": args.seconds}
    text = json.dumps(report | {"doubtful": doubtful}, indent=1) + "\n"
    (args.folder / "deeper-check.json").write_text(text)
    (args.folder / "deeper-check.md").write_text(listing(doubtful, report))
    print(f"{len(doubtful)} of {len(positions)} are doubtful")


if __name__ == "__main__":
    main()
