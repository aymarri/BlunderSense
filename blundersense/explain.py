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
import os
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
from blundersense.practice import exchange
from blundersense.scale import factor_on

PROGRAM = Path(
    os.environ.get("BLUNDERSENSE_EXPLAIN", "extractor/target/release/blundersense-explain")
)
# Roughly what a phone manages in under a second per move.
QUICK = 16
DEEP = 20
# Endings with only pawns are cheap to search, and need it.
PAWNS_DEEP = 26
# Points of material that a deep line has to win, where it is not the usual piece.
LEAST = {"pawn": 0.75, "later": 1.5, "threat": 1.5, "promotion": 4.5}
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


def resized(score: chess.engine.PovScore | None, factor: float) -> chess.engine.PovScore | None:
    """The same score on the scale that Lichess uses today."""
    if score is None or score.is_mate():
        return score
    return chess.engine.PovScore(
        chess.engine.Cp(round(score.relative.score() * factor)), score.turn
    )


def blunders_in(text: str) -> list[dict]:
    """Every blunder of a game, by the same rule as the rest of the project."""
    game = chess.pgn.read_game(io.StringIO(text))
    factor = factor_on(int(game.headers["UTCDate"].replace(".", "")))
    found, before = [], None
    for ply, node in enumerate(game.mainline()):
        score, side = resized(node.eval(), factor), not node.turn()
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


def second_look(engine, entry: tuple[dict, dict]) -> dict:
    """The lines from the positions that the explainer wants to be sure about."""
    question, wanted = entry
    proof = dict(question.get("proof") or {})
    for side, fen in wanted.items():
        if fen:
            found = search(engine, chess.Board(fen), QUICK)
            proof[side] = [m.uci() for m in found.get("pv", [])]
    return {**question, "proof": proof}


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


def only_pawns(board: chess.Board) -> bool:
    return board.occupied == board.pawns | board.kings


def said(claim: dict) -> str:
    return " ".join(filter(None, [claim["text"], claim.get("detail")]))


NUMBERS = {"a": 1, "two": 2, "three": 3}
# What a line wins in all: "wins a rook for a bishop and a pawn in 3 moves."
HAUL = re.compile(r"wins ((?:(?:a|two|three) \w+(?:, | and | for )?)+)(?: in (\d+) moves)?\.")


def haul_of(words: str) -> Counter:
    """Pieces won and, below zero, pieces given for them."""
    found = Counter()
    for sign, part in zip((1, -1), words.split(" for "), strict=False):
        for number, name in re.findall(r"(a|two|three) (\w+?)s?\b", part):
            found[NAMES[name]] += sign * NUMBERS[number]
    return found


def facts(board: chess.Board, played: chess.Move, claim: dict, side: str) -> list[str]:
    """Statements in the text that are not true on the board. Empty when all is well."""
    text, kind, wrong = said(claim), claim["kind"], []
    if kind == "stalemate":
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

    for name, square in re.findall(r"(?:your|the) (\w+) on ([a-h][1-8])", text):
        if name in NAMES:
            piece = start.piece_at(chess.parse_square(square))
            owner = (not victim) if kind == "promotion" else victim
            check(f"no {name} on {square}", piece == chess.Piece(NAMES[name], owner))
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
    if re.search(r"The \w+ was protecting your", text):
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
    if kind == "threat":
        # A null move, as if nobody did anything about it.
        after.push(chess.Move.null())
        try:
            next_move = after.parse_san(re.search(r"stopping (\S+) costs", text).group(1))
            capture = after.is_capture(next_move)
            after.push(next_move)
            check("threatens nothing", after.is_checkmate() if "#" in text else capture)
        except ValueError:
            check("the threat is not legal", False)

    ends_before, taken = only_pawns(board), start.piece_type_at(first.to_square)
    seen, checks = [start.board_fen() + str(start.turn)], []
    promoted = None
    for i, san in enumerate(claim["line"]):
        move = start.push_san(san)
        seen.append(start.board_fen() + str(start.turn))
        if i % 2 == 0:
            checks.append(start.is_check())
            promoted = move.promotion or promoted
    if "checkmate" in text:
        check("no checkmate", start.is_checkmate())
        in_moves = re.search(r"in (\d+) moves", text)
        count = int(in_moves.group(1)) if in_moves else 1
        check("wrong count", len(claim["line"]) == 2 * count - 1)
    if kind == "pawn":
        check("no pawn taken", taken == chess.PAWN)
    if kind in ("later", "threat") and (found := HAUL.search(text)):
        real = Counter()
        for piece in range(chess.PAWN, chess.KING):
            for color, sign in ((victim, 1), (not victim, -1)):
                gone = len(board.pieces(piece, color)) - len(start.pieces(piece, color))
                real[piece] += sign * gone
        for piece in range(chess.PAWN, chess.KING):
            check(
                f"wrong count of {chess.piece_name(piece)}s",
                haul_of(found[1])[piece] == real[piece],
            )
        check("wrong number of moves", (len(claim["line"]) + 1) // 2 == int(found[2] or 1))
    if kind == "perpetual":
        check("not all checks", len(checks) >= 3 and all(checks))
        check("nothing comes back", seen[-1] in seen[:-1])
    if kind == "pawn_ending":
        check("pieces are left", only_pawns(start))
        check("was one before", ends_before == ("leads to" not in text))
    if kind == "promotion":
        name = re.search(r"(?:become|into) a (queen|rook|bishop|knight)\.", text).group(1)
        check("no promotion", promoted == NAMES[name])
    return wrong


def holds_up(engine, board: chess.Board, played: chess.Move, claim: dict, side: str) -> list[str]:
    """What a deep search has against a claim. Empty when it agrees."""
    us, kind = board.turn, claim["kind"]
    if kind == "stalemate":
        return []  # nothing to search, the game is over
    start = board.copy(stack=False)
    if side == "wrong":
        start.push(played)
    winner = start.turn
    depth = PAWNS_DEEP if kind == "pawn_ending" else DEEP
    move = start.parse_san(claim["line"][0])
    best = search(engine, start, depth)
    named = best if best["pv"][0] == move else search(engine, start, depth, move)
    against = []
    chance = win_chance(named["score"], winner)
    if win_chance(best["score"], winner) - chance > 0.05:
        against.append("there is something clearly better")

    def other_way() -> float:
        """Winning chances of the same side, had this line been avoided."""
        if side == "wrong":
            return 1 - win_chance(search(engine, board, depth)["score"], us)
        after = board.copy(stack=False)
        after.push(played)
        return win_chance(search(engine, after, depth)["score"], us)

    if "checkmate" in claim["text"]:
        mate = named["score"].pov(winner).mate()
        if mate is None or mate <= 0:
            against.append("no forced mate")
        return against
    if kind == "perpetual":
        if abs(chance - 0.5) > 0.05:
            against.append(f"no draw: {chance:.2f}")
        return against
    if kind == "pawn_ending":
        before = other_way()
        if "won, and now it is not" in claim["text"] or "no longer won" in claim["text"]:
            if before > 0.10 or not 0.35 <= chance <= 0.65:
                against.append(f"not let go: {before:.2f} to {chance:.2f}")
        elif chance < 0.90 or before > 0.65:
            against.append(f"not lost by this: {before:.2f} to {chance:.2f}")
        return against
    # Follow the deep line and see what is left once nothing is hanging any more.
    end = start.copy(stack=False)
    swings = []
    for m in named["pv"][:16]:
        end.push(m)
        swings.append(material(end, winner))
    gained = float(np.median(swings[-4:])) - material(board, winner)
    if gained < LEAST.get(kind, 1.5):
        mate = named["score"].pov(winner).mate()
        if not (kind in LEAST and mate is not None and mate > 0):
            against.append(f"wins {gained:g} points")
    if chance - other_way() < BLUNDER / 2:
        against.append("the move was not that bad")
    return against


def cure_holds(engine, question: dict, answer: dict) -> list[str]:
    """What speaks against the sentence about the better move. Empty when nothing does."""
    board, text = chess.Board(question["fen"]), answer["cure"]
    us = board.turn
    best = chess.Move.from_uci(question["best"][0])
    start = board.copy(stack=False)
    start.push_uci(question["played"])
    first = start.parse_san(answer["wrong"]["line"][0])
    after = board.copy(stack=False)
    after.push(best)
    wrong = []

    def check(name: str, true: bool) -> None:
        if not true:
            wrong.append(name)

    if found := re.search(r" takes the (\w+)\.", text):
        check("takes something else", board.piece_type_at(best.to_square) == NAMES[found[1]])
        check("not the one", best.to_square == first.from_square)
    elif " to safety" in text:
        check("another piece", best.from_square == first.to_square)
        won = VALUE[board.piece_type_at(best.to_square) or chess.KING]
        check("not safe", exchange(after, best.to_square) - won < 2)
    elif found := re.search(r"protects the (\w+) on ([a-h][1-8])", text):
        square = chess.parse_square(found[2])
        check("another piece", after.piece_at(square) == chess.Piece(NAMES[found[1]], us))
        check("no new guard", bool(after.attackers(us, square) - board.attackers(us, square)))
        check("still falls", exchange(after, square) < 2)
    elif "blocks the way" in text:
        between = chess.SquareSet.between(first.from_square, first.to_square)
        check("not between", best.to_square in between)
        check("still possible", first not in after.legal_moves)
    elif found := re.search(r"^After \S+, (\S+) would lose the (\w+)\.", text):
        then = after.copy(stack=False)
        move = then.parse_san(found[1])
        check("another piece", then.piece_type_at(move.from_square) == NAMES[found[2]])
        then.push(move)
        check("not lost", exchange(then, move.to_square) >= 2)
        kept = win_chance(search(engine, then, DEEP)["score"], us)
        check(
            "it works anyway", kept >= win_chance(search(engine, board, DEEP)["score"], us) - 0.05
        )
    else:
        wrong.append("unknown sentence")
    deep = search(engine, board, DEEP)
    if deep["pv"][0] != best:
        named = search(engine, board, DEEP, best)
        lost = win_chance(deep["score"], us) - win_chance(named["score"], us)
        check("something is clearly better", lost <= 0.05)
    return wrong


def cure_kind(text: str) -> str:
    for words in ("takes the", "to safety", "protects", "blocks the way", "would lose"):
        if words in text:
            return f"better move: {words}"
    return "better move: other"


def measure(args: argparse.Namespace) -> None:
    if args.asked and args.asked.exists():
        asked = json.loads(args.asked.read_text())
    else:
        items = sample(args.games, args.count, args.seed, args.skip)
        print(f"{len(items)} random blunders", flush=True)
        asked = share_out(items, args.quick_engine or args.engine, args.workers, quick_lines)
    looks = [(q, a["look"]) for q, a in zip(asked, answers(asked), strict=True)]
    asked = share_out(looks, args.quick_engine or args.engine, args.workers, second_look)
    if args.asked:
        args.asked.write_text(json.dumps(asked))
    told = answers(asked)
    for answer in told:
        for side in ("wrong", "missed"):
            if answer[side] and answer[side]["kind"] in args.off:
                answer[side] = None
        # It is about what went wrong, so it makes no sense on its own.
        answer["cure"] = answer["wrong"] and answer["cure"]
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
    cures = [(q, a) for q, a in zip(asked, told, strict=True) if a["cure"]]
    cured = share_out(cures, args.engine, args.workers, lambda one, entry: cure_holds(one, *entry))
    table: dict[str, Counter] = defaultdict(Counter)
    failures = []
    for (question, side, claim), verdict in zip(claims, judged, strict=True):
        good = not verdict["board"] and not verdict["play"]
        for name in ("all", side, claim["kind"]):
            table[name]["claims"] += 1
            table[name]["right"] += good
        if not good:
            keep = {k: question[k] for k in ("fen", "played", "best", "reply")}
            failures.append({**keep, "kind": claim["kind"], "text": said(claim), **verdict})
    better: dict[str, Counter] = defaultdict(Counter)
    for (question, answer), against in zip(cures, cured, strict=True):
        for name in ("all", cure_kind(answer["cure"])):
            better[name]["claims"] += 1
            better[name]["right"] += not against
        if against:
            keep = {k: question[k] for k in ("fen", "played", "best", "reply")}
            failures.append({**keep, "kind": "cure", "text": answer["cure"], "play": against})
    spoken = sum(bool(a["wrong"] or a["missed"]) for a in told)

    def shares(counts: dict[str, Counter]) -> dict:
        rows = sorted(counts.items(), key=lambda x: -x[1]["claims"])
        return {n: {**c, "percent": round(100 * c["right"] / c["claims"], 1)} for n, c in rows}

    result = {
        "blunders": len(asked),
        "explained": spoken,
        "claims": shares(table),
        "better moves": shares(better),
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
    parser.add_argument(
        "--asked", type=Path, help="keep the quick lines here, or take them from here"
    )
    parser.add_argument("--off", nargs="*", default=[], help="kinds that the app does not say")
    parser.add_argument("--details", type=Path, help="also save every explanation and failure")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.step == "measure":
        measure(args)
    else:
        page(args)


if __name__ == "__main__":
    main()
