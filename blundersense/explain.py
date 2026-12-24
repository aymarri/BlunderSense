"""Measures how often the plain English explanations are right.

The explanations themselves come from extractor/src/explain.rs, which the browser app uses too.
This takes random blunders from real games, asks for an explanation using a quick engine search, as
the app does, and then checks every claim twice:

- on the board: python-chess, an unrelated library, confirms each stated fact
- in play: a much deeper search confirms that the line really wins what was said

    python -m blundersense.explain measure --games data/raw/2017-06 --out reports/explanations \
        --details data/explained.json
    python -m blundersense.explain page --details data/explained.json --out explained
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import random
import re
import shlex
import subprocess
from collections import Counter, defaultdict
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import chess
import chess.engine
import chess.pgn
import chess.svg
import numpy as np
import zstandard

from blundersense.data import BLUNDER
from blundersense.picks import win_chance

PROGRAM = Path("extractor/target/release/blundersense-explain")
# Roughly what a phone manages in under a second per move.
QUICK = 14
DEEP = 20
SKIP_STEP = 10_000_000
VALUE = {1: 1, 2: 3, 3: 3, 4: 5, 5: 9, 6: 0}
NAMES = {name: number for number, name in enumerate(chess.PIECE_NAMES) if name}


def games_in(archive: Path, skip: int = 0) -> Iterator[str]:
    """Analysed games from a folder of archives, after skipping some text."""
    for path in sorted(archive.glob("*.pgn.zst")):
        with path.open("rb") as file:
            stream = zstandard.ZstdDecompressor().stream_reader(file, read_across_frames=True)
            text = io.TextIOWrapper(stream, encoding="utf-8", errors="replace")
            for _ in range(skip // SKIP_STEP):
                text.read(SKIP_STEP)
            game: list[str] = []
            try:
                for line in text:
                    if line.startswith("[Event ") and game:
                        whole = "".join(game)
                        if "%eval" in whole and whole.startswith("[Event "):
                            yield whole
                        game = []
                    game.append(line)
            except zstandard.ZstdError:
                continue  # an archive that is still being downloaded stops early


def blunders_in(text: str) -> list[dict]:
    """Every blunder of a game, by the same rule as the rest of the project."""
    game = chess.pgn.read_game(io.StringIO(text))
    found, before = [], None
    for ply, node in enumerate(game.mainline()):
        score, side = node.eval(), not node.turn()
        if score is None and not node.board().is_checkmate():
            break
        if before is not None and score is not None and ply >= 10:
            chance, left = win_chance(before, side), win_chance(score, side)
            if chance - left >= BLUNDER:
                headers = game.headers
                found.append(
                    {
                        "fen": node.parent.board().fen(),
                        "played": node.move.uci(),
                        "before": round(chance, 3),
                        "after": round(left, 3),
                        "rating": int(headers["WhiteElo" if side else "BlackElo"]),
                    }
                )
        before = score
    return found


def sample(archive: Path, count: int, seed: int, skip: int) -> list[dict]:
    """One random blunder from each of many games."""
    rng = random.Random(seed)
    out = []
    for text in games_in(archive, skip):
        if rng.random() < 0.3 and (found := blunders_in(text)):
            out.append(rng.choice(found))
            if len(out) == count:
                break
    return out


def share_out(items: list, engine_path: str, workers: int, work) -> list:
    """Runs `work(engine, item)` on every item, with one engine per worker, keeping the order."""

    def run(part: list) -> list:
        with chess.engine.SimpleEngine.popen_uci(shlex.split(engine_path)) as engine:
            engine.configure({"Hash": 64})
            return [work(engine, item) for item in part]

    out = [None] * len(items)
    with ThreadPoolExecutor(workers) as pool:
        for i, part in enumerate(pool.map(run, [items[i::workers] for i in range(workers)])):
            out[i::workers] = part
    return out


def search(engine, board: chess.Board, depth: int, only: chess.Move | None = None) -> dict:
    # `game` is new each time, so that nothing is remembered from an earlier search.
    limit, moves = chess.engine.Limit(depth=depth), [only] if only else None
    return engine.analyse(board, limit, game=object(), root_moves=moves)


def quick_lines(engine, item: dict) -> dict:
    """What the app's own engine sees. The archive's scores are replaced by its scores."""
    board = chess.Board(item["fen"])
    us = board.turn
    best = search(engine, board, QUICK)
    out = {**item, "best": [m.uci() for m in best.get("pv", [])], "reply": []}
    board.push_uci(item["played"])
    if not board.is_game_over():
        reply = search(engine, board, QUICK)
        out["reply"] = [m.uci() for m in reply.get("pv", [])]
        out["before"] = win_chance(best["score"], us)
        out["after"] = win_chance(reply["score"], us)
    return out


def answers(questions: list[dict]) -> list[dict]:
    """Asks the Rust explainer, all at once."""
    text = "\n".join(json.dumps(q) for q in questions)
    run = subprocess.run([PROGRAM], input=text, capture_output=True, text=True, check=True)
    return [json.loads(line) for line in run.stdout.splitlines()]


def material(board: chess.Board, side: bool) -> int:
    worth = [
        VALUE[p.piece_type] * (1 if p.color == side else -1) for p in board.piece_map().values()
    ]
    return sum(worth)


def facts(board: chess.Board, played: chess.Move, claim: dict, side: str) -> list[str]:
    """Statements in the text that are not true on the board. Empty when all is well."""
    text, wrong = claim["text"], []
    if claim["kind"] == "stalemate":
        end = board.copy(stack=False)
        end.push(played)
        return [] if end.is_stalemate() else ["not stalemate"]
    us = board.turn
    start = board.copy(stack=False)
    if side == "wrong":
        start.push(played)
    victim = us if side == "wrong" else not us
    first = start.parse_san(claim["line"][0])
    after = start.copy(stack=False)
    after.push(first)

    def check(name: str, true: bool) -> None:
        if not true:
            wrong.append(name)

    for kind, square in re.findall(r"(?:your|the) (\w+) on ([a-h][1-8])", text):
        if kind in NAMES:
            piece = start.piece_at(chess.parse_square(square))
            pawn = "become a " in text
            owner = (not victim) if pawn else victim
            check(f"no {kind} on {square}", piece == chess.Piece(NAMES[kind], owner))
    if "a fork" in text:
        hit = after.attacks(first.to_square)
        named = [chess.parse_square(s) for s in re.findall(r"on ([a-h][1-8])", text)]
        if " king" in text:
            named.append(after.king(victim))
        check("the fork misses", len(named) >= 2 and all(s in hit for s in named))
    if "Nothing protects it" in text or "Nothing was protecting it" in text:
        check("it is protected", not after.attackers(victim, first.to_square))
    if "is worth less" in text or "attacked more often" in text:
        piece, taker = start.piece_at(first.to_square), start.piece_at(first.from_square)
        check("not protected", bool(after.attackers(victim, first.to_square)))
        cheaper = VALUE[taker.piece_type] < VALUE[piece.piece_type]
        check("wrong about the worth", cheaper == ("is worth less" in text))
    if "already under attack" in text:
        check("not attacked before", bool(board.attackers(not us, first.to_square)))
    if re.search(r"^The \w+ was protecting your", text):
        check("was not protecting", played.from_square in board.attackers(us, first.to_square))
        check("still protecting", played.to_square not in start.attackers(us, first.to_square))
    if "opened the way" in text:
        between = chess.SquareSet.between(first.from_square, first.to_square)
        check("nothing was opened", played.from_square in between)
    if " pins " in text:
        target = chess.parse_square(re.search(r"on ([a-h][1-8]) to", text).group(1))
        check("not pinned", after.is_pinned(victim, target))
    if "is pinned" in text or "was pinned" in text:
        check("it can take back", all(m.to_square != first.to_square for m in after.legal_moves))
    if "uncovers" in text:
        target = chess.parse_square(re.search(r"on ([a-h][1-8])", text).group(1))
        fresh = after.attackers(not victim, target) - start.attackers(not victim, target)
        check("nothing uncovered", bool(fresh - chess.SquareSet([first.to_square])))
    if "forces" in text:
        check("no check", after.is_check())
    if "that was protecting your" in text or "that was protecting the" in text:
        target = chess.parse_square(re.findall(r"on ([a-h][1-8])", text)[-1])
        check("did not guard it", first.to_square in start.attackers(victim, target))
        check("still guarded", not after.attackers(victim, target) - {first.to_square})
    if "now stands between" in text:
        target, guards = first.to_square, board.attackers(us, first.to_square)
        lost = guards - start.attackers(us, target) - chess.SquareSet([played.from_square])
        blocked = any(played.to_square in chess.SquareSet.between(g, target) for g in lost)
        check("cuts nothing off", blocked)
    for san in claim["line"]:
        start.push_san(san)
    if "checkmate" in text:
        check("no checkmate", start.is_checkmate())
        in_moves = re.search(r"in (\d+) moves", text)
        count = int(in_moves.group(1)) if in_moves else 1
        check("wrong count", len(claim["line"]) == 2 * count - 1)
    return wrong


def holds_up(engine, board: chess.Board, played: chess.Move, claim: dict, side: str) -> list[str]:
    """What a deep search has against a claim. Empty when it agrees."""
    us = board.turn
    if claim["kind"] == "stalemate":
        return []  # nothing to search, the game is over
    start = board.copy(stack=False)
    if side == "wrong":
        start.push(played)
    winner = start.turn
    move = start.parse_san(claim["line"][0])
    best = search(engine, start, DEEP)
    named = best if best["pv"][0] == move else search(engine, start, DEEP, move)
    against = []
    if win_chance(best["score"], winner) - win_chance(named["score"], winner) > 0.05:
        against.append("there is something clearly better")
    if "checkmate" in claim["text"]:
        mate = named["score"].pov(winner).mate()
        if mate is None or mate <= 0:
            against.append("no forced mate")
        return against
    # Follow the deep line and see what is left once nothing is hanging any more.
    end = start.copy(stack=False)
    swings = []
    for m in named["pv"][:16]:
        end.push(m)
        swings.append(material(end, winner))
    gained = float(np.median(swings[-4:])) - material(board, winner)
    if gained < 1.5:
        against.append(f"wins {gained:g} points")
    if side == "wrong":
        kept = win_chance(search(engine, board, DEEP)["score"], us)
        left = 1 - win_chance(named["score"], winner)
        if kept - left < BLUNDER / 2:
            against.append("the move was not that bad")
    return against


def measure(args: argparse.Namespace) -> None:
    items = sample(args.games, args.count, args.seed, args.skip)
    print(f"{len(items)} random blunders", flush=True)
    asked = share_out(items, args.quick_engine or args.engine, args.workers, quick_lines)
    told = answers(asked)
    claims = [
        (question, side, answer[side])
        for question, answer in zip(asked, told, strict=True)
        for side in ("wrong", "missed")
        if answer[side]
    ]

    def judge(engine, entry) -> dict:
        question, side, claim = entry
        board, played = chess.Board(question["fen"]), chess.Move.from_uci(question["played"])
        return {
            "side": side,
            "board": facts(board, played, claim, side),
            "play": holds_up(engine, board, played, claim, side),
        }

    judged = share_out(claims, args.engine, args.workers, judge)
    table: dict[str, Counter] = defaultdict(Counter)
    failures = []
    for (question, side, claim), verdict in zip(claims, judged, strict=True):
        good = not verdict["board"] and not verdict["play"]
        for name in ("all", side, claim["kind"]):
            table[name]["claims"] += 1
            table[name]["right"] += good
        if not good:
            keep = {k: question[k] for k in ("fen", "played", "best", "reply")}
            failures.append({**keep, "text": claim["text"], **verdict})
    spoken = sum(bool(a["wrong"] or a["missed"]) for a in told)
    result = {
        "blunders": len(items),
        "explained": spoken,
        "claims": {
            name: {**c, "percent": round(100 * c["right"] / c["claims"], 1)}
            for name, c in sorted(table.items(), key=lambda x: -x[1]["claims"])
        },
    }
    print(json.dumps(result, indent=2))
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / f"{args.name}.json").write_text(json.dumps(result, indent=2) + "\n")
    if args.details:
        rows = [
            {**q, "wrong": a["wrong"], "missed": a["missed"], "best_san": a["best"]}
            for q, a in zip(asked, told, strict=True)
        ]
        args.details.write_text(json.dumps({"failures": failures, "all": rows}, indent=1))


def steps_of(board: chess.Board, line: list[str]) -> list[dict]:
    """The position after every move of a line, for a page that lets you step through it."""
    out, now = [], board.copy(stack=False)
    for san in line:
        move = now.push_san(san)
        out.append({"san": san, "move": move.uci(), "fen": now.board_fen()})
    return out


def example(row: dict) -> dict:
    """Everything the judging page shows about one blunder."""
    board = chess.Board(row["fen"])
    move = chess.Move.from_uci(row["played"])
    after = board.copy(stack=False)
    after.push(move)
    claims = [
        {"title": title, "text": claim["text"], "steps": steps_of(start, claim["line"])}
        for title, claim, start in (
            ("What went wrong", row["wrong"], after),
            ("What was missed", row["missed"], board),
        )
        if claim
    ]
    return {
        "fen": row["fen"],
        "played": row["played"],
        "san": board.san(move),
        "best": row["best_san"],
        "rating": row["rating"],
        "before": round(100 * row["before"]),
        "after": round(100 * row["after"]),
        "claims": claims,
    }


def choose(rows: list[dict], count: int, seed: int) -> list[dict]:
    """Random examples, dealt round the kinds of claim so that the rare ones are seen too."""
    rng = random.Random(seed)
    piles: dict[str, list[dict]] = defaultdict(list)
    for row in rng.sample(rows, len(rows)):
        if claim := row["wrong"] or row["missed"]:
            piles[claim["kind"]].append(row)
    chosen: list[dict] = []
    while len(chosen) < count and any(piles.values()):
        for pile in piles.values():
            if pile and len(chosen) < count:
                chosen.append(pile.pop())
    return rng.sample(chosen, len(chosen))


def page(args: argparse.Namespace) -> None:
    rows = json.loads(args.details.read_text())["all"]
    examples = [example(row) for row in choose(rows, args.examples, args.seed)]
    text = json.dumps(examples, separators=(",", ":"))
    content = {
        "id": hashlib.sha256(text.encode()).hexdigest()[:8],
        "examples": examples,
        "pieces": {symbol: chess.svg.PIECES[symbol] for symbol in "PNBRQKpnbrqk"},
    }
    whole = json.dumps(content, separators=(",", ":")).replace("</", "<\\/")
    template = (args.out / "template.html").read_text()
    (args.out / "index.html").write_text(template.replace("/*EXAMPLES*/null", whole))
    print(f"{len(examples)} examples written to {args.out / 'index.html'}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("step", choices=["measure", "page"])
    parser.add_argument("--games", type=Path)
    parser.add_argument("--examples", type=int, default=40)
    parser.add_argument("--count", type=int, default=1000)
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--skip", type=int, default=0, help="characters of the archive to skip")
    parser.add_argument("--engine", default="stockfish")
    parser.add_argument("--quick-engine", help="engine for the first look, if it is another one")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--name", default="results")
    parser.add_argument("--details", type=Path, help="also save every explanation and failure")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.step == "measure":
        measure(args)
    else:
        page(args)


if __name__ == "__main__":
    main()
