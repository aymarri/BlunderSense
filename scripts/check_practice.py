"""Tries many wrong moves in practice mode and checks what the app would say about each.

The app searches the position and the move with its small engine. Then it shows a claim or, without
one, how far the winning chances fall. Here every such answer is held against a deep search.
Copy the app's engine out of app/ first, because Node takes every script in there for a module.

    python scripts/check_practice.py --engine-app "node engine/stockfish-19-lite-single.js" \
        --games data/raw/2017-06 --out practice.json
"""

import argparse
import json
import random
from collections import Counter
from pathlib import Path

import chess

from blundersense import explain
from blundersense.picks import RIGHT, win_chance


def wrong_moves(p: dict, count: int, rng: random.Random) -> list[str]:
    """Random legal moves that are not known to be right."""
    board = chess.Board(p["fen"])
    moves = [m.uci() for m in board.legal_moves if board.san(m) not in p.get("right", [])]
    return rng.sample(moves, min(count, len(moves)))


def app_view(engine, group: list[dict]) -> list[dict]:
    """What the app's engine sees for several moves in one position."""
    board = chess.Board(group[0]["fen"])
    best = explain.search(engine, board, explain.QUICK)
    out = []
    for item in group:
        after = board.copy(stack=False)
        after.push_uci(item["played"])
        view = {**item, "best": [m.uci() for m in best["pv"]], "reply": []}
        view["before"] = win_chance(best["score"], board.turn)
        if after.is_game_over():
            view["after"] = 1.0 if after.is_checkmate() else 0.5
        else:
            reply = explain.search(engine, after, explain.QUICK)
            view["reply"] = [m.uci() for m in reply["pv"]]
            view["after"] = win_chance(reply["score"], board.turn)
        out.append(view)
    return out


def truth(engine, view: dict) -> dict:
    """The deep view: what the move costs, and whether the claim holds."""
    board, move = chess.Board(view["fen"]), chess.Move.from_uci(view["played"])
    best = explain.search(engine, board, explain.DEEP)
    this = explain.search(engine, board, explain.DEEP, move)
    cost = win_chance(best["score"], board.turn) - win_chance(this["score"], board.turn)
    out = {"cost": round(cost, 3), "against": []}
    if claim := view["claim"]:
        out["against"] = explain.facts(board, move, claim, "wrong")
        out["against"] += explain.holds_up(engine, board, move, claim, "wrong")
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--positions", type=Path)
    parser.add_argument("--games", type=Path)
    parser.add_argument("--count", type=int, default=200, help="own blunders to try")
    parser.add_argument("--skip", type=int, default=0)
    parser.add_argument("--moves", type=int, default=4, help="wrong moves per position")
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--engine-app", required=True)
    parser.add_argument("--engine", default="stockfish")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--out", type=Path, required=True, help="every move and answer")
    parser.add_argument("--summary", type=Path, help="only the counts")
    args = parser.parse_args()
    rng = random.Random(args.seed)
    groups = []
    if args.positions:
        for p in json.loads(args.positions.read_text())["positions"]:
            moves = wrong_moves(p, args.moves, rng)
            groups.append([{"fen": p["fen"], "played": m, "set": True} for m in moves])
    if args.games:
        for b in explain.sample(args.games, args.count, args.seed, args.skip):
            others = [m for m in wrong_moves(b, args.moves, rng) if m != b["played"]]
            first = {"fen": b["fen"], "played": b["played"], "set": False, "real": True}
            groups.append([first] + [{"fen": b["fen"], "played": m, "set": False} for m in others])
    groups = [g for g in groups if g]
    seen = explain.share_out(groups, args.engine_app, args.workers, app_view)
    views = [v for group in seen for v in group]
    for view, answer in zip(views, explain.answers(views), strict=True):
        view["claim"] = answer["wrong"]
    checked = explain.share_out(views, args.engine, args.workers, truth)
    table: dict[str, Counter] = {"set": Counter(), "own": Counter()}
    for view, found in zip(views, checked, strict=True):
        view |= found
        here = table["set" if view["set"] else "own"]
        here["moves"] += 1
        small = view["before"] - view["after"] <= RIGHT
        if small and not view["set"]:
            here["accepted"] += 1
            here["accepted, but a blunder"] += view["cost"] >= explain.BLUNDER
            here["real blunder accepted"] += bool(view.get("real"))
        elif view["claim"]:
            here["claims"] += 1
            here["claims right"] += not view["against"]
        else:
            here["only a number"] += 1
            here["number says nothing is lost"] += small
        if not small and not view["set"]:
            here["refused, but fine"] += view["cost"] <= RIGHT
    print(json.dumps(table, indent=2))
    if args.summary:
        args.summary.write_text(json.dumps(table, indent=2) + "\n")
    args.out.write_text(json.dumps(views, indent=1) + "\n")


if __name__ == "__main__":
    main()
