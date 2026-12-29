"""Makes the practice positions and the two drills of the app. The rules are in
reports/practice/PROTOCOL.md.

    blundersense-extractor data/raw/2026-11-sample --themes --levels --model app/public/model.bin \
        --out data/practice/rows.parquet
    python -m blundersense.practice pick --rows data/practice/rows.parquet --work data/practice
    python -m blundersense.practice search --work data/practice --workers 4
    python -m blundersense.practice finish --work data/practice --out reports/practice \
        --app app/public/practice
    python -m blundersense.practice audit --work data/practice --out reports/practice

`pick` chooses candidates, `search` asks Stockfish about them and can be stopped and started again,
`finish` keeps what is clear and writes the files of the app, and `audit` looks at a random part of
those again, for much longer.
"""

from __future__ import annotations

import argparse
import json
import random
from collections import Counter
from collections.abc import Callable, Iterable
from concurrent.futures import ThreadPoolExecutor
from itertools import combinations
from pathlib import Path
from threading import Lock

import chess
import chess.engine
import numpy as np
import polars as pl

from blundersense.boards import find_move, real_board, real_square
from blundersense.data import BLUNDER, boards_of, speed, unpack_boards
from blundersense.picks import MAX_RIGHT, MIN_CLOCK, RIGHT, win_chance

LEVELS = list(range(800, 2401, 200))
EACH = 340
# Per level. In stage 3, about one candidate in three was clear.
CANDIDATES = 1400
QUICK = chess.engine.Limit(depth=10)
STAGE_3 = chess.engine.Limit(depth=18)
DEEP = chess.engine.Limit(nodes=5_000_000)
AUDIT = chess.engine.Limit(depth=28, time=60)
# The quick look is forgiving, because it only has to save time.
NEARLY_CLEAR = 0.05

GROUPS = {"under 1400": (0, 1400), "1400 to 1800": (1400, 1800), "over 1800": (1800, 4000)}
PER_GROUP = 320
SURE = {
    chess.KNIGHT: 3,
    chess.BISHOP: 3,
    chess.ROOK: 5,
    chess.QUEEN: 9,
    chess.PAWN: 1,
    chess.KING: 99,
}
BAD_SQUARE = 1  # the first bit of `after_ways`


# ---------------------------------------------------------------------------------- candidates


def exercises(rows: pl.DataFrame) -> pl.DataFrame:
    """The biggest gaps at every level, one per game and one per board."""
    return (
        rows.filter(pl.col("here") > 0, pl.col("clock_s") >= MIN_CLOCK)
        .with_columns(
            ((pl.col("mover_rating").cast(pl.Int32) + 100) // 200 * 200).alias("level"),
            (pl.col("here") - pl.col("above")).alias("gap"),
        )
        .sort("gap", descending=True)
        .unique("game_id", keep="first", maintain_order=True)
        .unique(["board", "castling", "ep_file"], keep="first", maintain_order=True)
        .group_by("level", maintain_order=True)
        .head(CANDIDATES)
    )


def exchange(board: chess.Board, square: int) -> int:
    """What the side to move wins by capturing on a square, in pawns. 0 when it is better not to."""
    victim = board.piece_type_at(square)
    takers = [m for m in board.generate_legal_moves(to_mask=chess.BB_SQUARES[square])]
    if victim is None or not takers:
        return 0
    move = min(takers, key=lambda m: SURE[board.piece_type_at(m.from_square)])
    board.push(move)
    won = SURE[victim] - exchange(board, square)
    board.pop()
    return max(0, won)


def drill_of(board: chess.Board, move: chess.Move) -> str | None:
    """Which question a move belongs to."""
    if board.is_castling(move) or move.promotion:
        return None
    if board.is_capture(move):
        return "take"
    if board.piece_type_at(move.from_square) in (chess.PAWN, chess.KING):
        return None
    return "safe" if board.is_attacked_by(not board.turn, move.to_square) else None


def looks(board: chess.Board, move: chess.Move) -> dict[str, str]:
    """What anybody sees at once. Yes and no have to be equally common for each of these."""
    taken = board.piece_type_at(move.to_square) or (chess.PAWN if board.is_capture(move) else None)
    return {
        "piece": chess.piece_name(board.piece_type_at(move.from_square)),
        "takes": chess.piece_name(taken) if taken else "nothing",
        "check": "check" if board.gives_check(move) else "no check",
        "side": "White" if board.turn else "Black",
    }


def questions(rows: pl.DataFrame, seed: int = 13) -> list[dict]:
    """Equally many yes and no for everything that can be seen at once, one per game."""
    lost, fine = pl.col("after_drop") >= BLUNDER, pl.col("after_drop") <= RIGHT / 2
    some = (
        rows.filter(
            pl.col("clock_s") >= MIN_CLOCK, pl.col("win_before").is_between(0.25, 0.95), lost | fine
        )
        .sort("game_id", "ply")
        .sample(fraction=1.0, shuffle=True, seed=seed)
    )
    # Mistakes are the rare half, so all of them are looked at, and only some of the good moves.
    bad = some.filter(lost)
    good = some.filter(fine, pl.col("game_id").is_in(bad["game_id"].implode()).not_()).head(400_000)
    found: dict[tuple, dict[bool, list[dict]]] = {}
    seen = set()
    for part in (bad, good):
        for row, board, move in boards(part):
            if row["game_id"] in seen or move is None:
                continue
            drill = drill_of(board, move)
            if drill is None:
                continue
            yes = row["after_drop"] < BLUNDER
            seeing = looks(board, move)
            after = board.copy(stack=False)
            after.push(move)
            winnable = exchange(after, move.to_square) > 0
            # "No" is about this piece, and "yes" must not be a sacrifice.
            if drill == "safe" and winnable == yes:
                continue
            group = next(name for name, (a, b) in GROUPS.items() if a <= row["mover_rating"] < b)
            key = (drill, group, *seeing.values())
            seen.add(row["game_id"])
            found.setdefault(key, {True: [], False: []})[yes].append(
                {
                    "kind": drill,
                    "group": group,
                    "id": f"{row['game_id']}/{row['ply']}",
                    "fen": board.fen(),
                    "move": move.uci(),
                    "yes": yes,
                    "chance": round(row["typical"], 4),
                    "win_before": round(row["win_before"], 4),
                    **seeing,
                }
            )
    chosen = []
    for group in GROUPS:
        for drill in ("safe", "take"):
            mine = {k: v for k, v in found.items() if k[:2] == (drill, group)}
            pairs = {k: min(len(v[True]), len(v[False])) for k, v in mine.items()}
            # Common kinds are cut to the same share, so that rare ones stay in.
            share = min(1.0, PER_GROUP * 0.75 / max(1, sum(pairs.values())))
            for key, count in pairs.items():
                take = int(np.ceil(count * share))
                chosen += mine[key][True][:take] + mine[key][False][:take]
    return chosen


def boards(rows: pl.DataFrame) -> Iterable[tuple[dict, chess.Board, chess.Move | None]]:
    for part in rows.iter_slices(20_000):
        codes = unpack_boards(boards_of(part)).tolist()
        for row, code in zip(part.iter_rows(named=True), codes, strict=True):
            white = row["white_to_move"]
            board = real_board(code, row["castling"], row["ep_file"], white, row["ply"])
            squares = [real_square(row[name], white) for name in ("played_from", "played_to")]
            yield row, board, find_move(board, *squares)


def pick(rows: pl.DataFrame) -> list[dict]:
    rows = rows.with_columns(speed().alias("speed")).filter(
        pl.col("speed").is_in(["bullet", "blitz", "rapid"]), pl.col("win_before") >= BLUNDER
    )
    sets = [
        {
            "kind": "set",
            "level": row["level"],
            "id": f"{row['game_id']}/{row['ply']}",
            "fen": board.fen(),
            "here": round(row["here"], 4),
            "above": round(row["above"], 4),
            "win_before": round(row["win_before"], 4),
            "played": move.uci() if move else None,
            "blunder": row["after_drop"] >= BLUNDER,
        }
        for row, board, move in boards(exercises(rows))
    ]
    return sets + questions(rows)


# --------------------------------------------------------------------------------------- engine


def lines_of(engine, board: chess.Board, limit: chess.engine.Limit, count: int) -> list:
    found = engine.analyse(board, limit, multipv=count)
    return [(i["pv"][0].uci(), round(win_chance(i["score"], board.turn), 4)) for i in found]


def right_moves(lines: list, rest_worse: float = BLUNDER / 2) -> list[str]:
    """Moves within 5 points of the best, or nothing when there are too many or it is not clear."""
    best = lines[0][1]
    right = [move for move, chance in lines if best - chance <= RIGHT]
    rest = [chance for move, chance in lines if move not in right]
    clear = len(right) <= MAX_RIGHT and rest and best - max(rest) >= rest_worse
    return right if clear else []


def look_at_set(engine, item: dict) -> dict:
    board = chess.Board(item["fen"])
    quick = lines_of(engine, board, QUICK, MAX_RIGHT + 1)
    if not right_moves(quick, NEARLY_CLEAR):
        return {"dropped": "quick"}
    first = lines_of(engine, board, STAGE_3, MAX_RIGHT + 1)
    if abs(first[0][1] - item["win_before"]) > BLUNDER / 2:
        return {"dropped": "archive"}
    right = right_moves(first)
    if not right:
        return {"dropped": "depth 18"}
    deep = lines_of(engine, board, DEEP, MAX_RIGHT + 1)
    if sorted(right_moves(deep)) != sorted(right):
        return {"dropped": "deep"}
    return {"right": right_moves(deep), "lines": deep}


def lost_by(engine, board: chess.Board, move: chess.Move, limit) -> tuple[float, list[str]]:
    """How much a move costs, and how the opponent goes on."""
    best = engine.analyse(board, limit)
    after = board.copy(stack=False)
    after.push(move)
    if after.is_game_over():
        won = 1.0 if after.is_checkmate() else 0.5
        return win_chance(best["score"], board.turn) - won, []
    reply = engine.analyse(after, limit)
    cost = win_chance(best["score"], board.turn) - win_chance(reply["score"], board.turn)
    return cost, [m.uci() for m in reply["pv"][:5]]


def look_at_drill(engine, item: dict) -> dict:
    board, move = chess.Board(item["fen"]), chess.Move.from_uci(item["move"])
    for name, limit in (("quick", chess.engine.Limit(depth=12)), ("deep", DEEP)):
        cost, line = lost_by(engine, board, move, limit)
        slack = 0.05 if name == "quick" else 0.0
        holds = cost <= RIGHT + slack if item["yes"] else cost >= BLUNDER - slack
        if not holds:
            return {"dropped": name}
    # The piece has to be lost where it stands. Otherwise another reason would be the answer.
    if item["kind"] == "safe" and not item["yes"] and line[0][2:4] != item["move"][2:4]:
        return {"dropped": "other reason"}
    return {"cost": round(cost, 4), "line": line}


def search(
    items: list[dict], work: Path, name: str, look: Callable, engine: str, workers: int
) -> None:
    """Asks about every item once. Answers are written at once, so nothing is lost by stopping.

    `finish` takes the first `EACH` clear positions of a level, so a level that has them is done.
    """
    path = work / f"{name}.jsonl"
    known = [json.loads(line) for line in path.open()] if path.exists() else []
    done = {answer["id"]: "dropped" not in answer for answer in known}
    print(f"{name}: {len(done)} of {len(items)} done", flush=True)
    lock, count, clear = Lock(), Counter(), Counter()
    waiting = iter(items)

    def following() -> dict | None:
        """The next one to ask about. All before it are done or being asked about right now."""
        with lock:
            for item in waiting:
                level = item.get("level")
                if level is not None and clear[level] >= EACH:
                    continue
                if item["id"] not in done:
                    return item
                clear[level] += done[item["id"]]
        return None

    def share(_: int) -> None:
        with chess.engine.SimpleEngine.popen_uci(engine) as one:
            one.configure({"Hash": 128})
            while item := following():
                found = look(one, item)
                with lock, path.open("a") as out:
                    out.write(json.dumps({"id": item["id"], "kind": item["kind"], **found}) + "\n")
                    clear[item.get("level")] += "dropped" not in found
                    count[found.get("dropped", "kept")] += 1
                    if sum(count.values()) % 200 == 0:
                        print(name, dict(count), flush=True)

    with ThreadPoolExecutor(workers) as pool:
        list(pool.map(share, range(workers)))


# -------------------------------------------------------------------------------------- the files


def shift_for(chance: np.ndarray, happened: np.ndarray) -> float:
    """One step in log odds after which the chances add up to what happened."""
    z = np.log(chance / (1 - chance))
    low, high = -3.0, 3.0
    for _ in range(50):
        middle = (low + high) / 2
        if (1 / (1 + np.exp(-(z + middle)))).sum() < happened.sum():
            low = middle
        else:
            high = middle
    return (low + high) / 2


def shifted(chance: np.ndarray, shift: float) -> np.ndarray:
    return 1 / (1 + (1 - chance) / chance * np.exp(-shift))


def honest(kept: list[dict], seed: int = 13) -> dict:
    """Learns the shift on one half of the positions, and compares on the other half."""
    half = np.random.default_rng(seed).permutation(len(kept)) % 2 == 0
    here = np.array([p["here"] for p in kept])
    level = np.array([p["level"] for p in kept])
    blunder = np.array([p["blunder"] for p in kept], dtype=float)
    shift = shift_for(here[half], blunder[half])
    said = shifted(here, shift)

    def compare(rows: np.ndarray) -> dict:
        return {
            "positions": int(rows.sum()),
            "expected": round(100 * float(said[rows].mean()), 1),
            "real": round(100 * float(blunder[rows].mean()), 1),
            "without the correction": round(100 * float(here[rows].mean()), 1),
        }

    return {
        "shift": round(shift, 3),
        "all": compare(~half),
        "by level": {str(one): compare(~half & (level == one)) for one in LEVELS},
    }


def best_rule(items: list[dict]) -> dict:
    """The best rule of thumb from one or two things that can be seen at once."""
    names = ["piece", "takes", "check", "side"]
    best = {"rule": "always the same answer", "right": 0.0}
    for size in (0, 1, 2):
        for chosen in combinations(names, size):
            groups: dict[tuple, Counter] = {}
            for item in items:
                groups.setdefault(tuple(item[n] for n in chosen), Counter())[item["yes"]] += 1
            right = sum(max(c.values()) for c in groups.values()) / len(items)
            if right > best["right"]:
                best = {"rule": " and ".join(chosen) or best["rule"], "right": round(right, 4)}
    return best


def balanced(items: list[dict], most: int) -> list[dict]:
    """As many yes as no for everything that can be seen, after the engine has thrown some out."""
    piles: dict[tuple, dict[bool, list[dict]]] = {}
    for item in items:
        key = tuple(item[n] for n in ("piece", "takes", "check", "side"))
        piles.setdefault(key, {True: [], False: []})[item["yes"]].append(item)
    pairs = [(a, b) for v in piles.values() for a, b in zip(v[True], v[False], strict=False)]
    random.Random(13).shuffle(pairs)
    return [item for pair in pairs[: most // 2] for item in pair]


def finish(work: Path) -> tuple[dict, dict[str, list]]:
    # A few candidates are in both the set and a drill. There the later one, the drill, takes the
    # place of the other, and nobody meets the same position twice.
    items = {item["id"]: item for item in json.loads((work / "candidates.json").read_text())}
    answers = {}
    for name in ("set", "drill"):
        for line in (work / f"{name}.jsonl").open():
            answer = json.loads(line)
            answers[answer["id"]] = answer
    count: dict[str, Counter] = {"set": Counter(), "safe": Counter(), "take": Counter()}
    kept = []
    for key, item in items.items():
        answer = answers.get(key)
        if answer is None:
            continue
        count[item["kind"]][answer.get("dropped", "kept")] += 1
        if "dropped" not in answer:
            kept.append({**item, **answer})
    sets, files = [], {}
    for level in LEVELS:
        sets += [p for p in kept if p["kind"] == "set" and p["level"] == level][:EACH]
    numbers = honest(sets)
    for level in LEVELS:
        files[str(level)] = [
            [p["fen"], p["right"], p["played"], int(p["blunder"])]
            for p in sets
            if p["level"] == level
        ]
    drills = {}
    for drill in ("safe", "take"):
        for place, group in enumerate(GROUPS):
            mine = [p for p in kept if p["kind"] == drill and p["group"] == group]
            chosen = balanced(mine, PER_GROUP)
            files[f"{drill}-{place}"] = [
                [p["fen"], p["move"], p["yes"], p["line"][:1] if p["yes"] else p["line"]]
                for p in chosen
            ]
            drills[f"{drill}, {group}"] = {"positions": len(chosen), "best rule": best_rule(chosen)}
    report = {
        "candidates": {name: dict(c) for name, c in count.items()},
        "positions": {str(level): len(files[str(level)]) for level in LEVELS},
        "all positions": len(sets),
        "blundered in the real game": {
            "all": round(100 * float(np.mean([p["blunder"] for p in sets])), 1),
            **{
                str(level): round(
                    100 * float(np.mean([p["blunder"] for p in sets if p["level"] == level])), 1
                )
                for level in LEVELS
            },
        },
        "chances": numbers,
        "drills": drills,
    }
    return report, files


def audit(files: Path, engine: str, workers: int, seed: int = 13) -> dict:
    """Looks at random positions of the finished files again, as long as stage 3 did."""
    draw = random.Random(seed)
    sets = [p for level in LEVELS for p in json.loads((files / f"{level}.json").read_text())]
    drills = [
        [*p, drill]
        for drill in ("safe", "take")
        for place in range(len(GROUPS))
        for p in json.loads((files / f"{drill}-{place}.json").read_text())
    ]
    sets, drills = draw.sample(sets, 150), draw.sample(drills, 100)

    def check(share: list) -> list[dict]:
        out = []
        with chess.engine.SimpleEngine.popen_uci(engine) as one:
            one.configure({"Hash": 256})
            for what, item in share:
                board = chess.Board(item[0])
                if what == "set":
                    lines = lines_of(one, board, AUDIT, MAX_RIGHT + 1)
                    right = [m for m, c in lines if lines[0][1] - c <= RIGHT]
                    others = [c for m, c in lines if m not in item[1]]
                    holds = set(item[1]) == set(right) and (
                        not others or lines[0][1] - max(others) >= BLUNDER / 2
                    )
                    out.append({"kind": what, "fen": item[0], "holds": holds, "lines": lines})
                else:
                    cost, _ = lost_by(one, board, chess.Move.from_uci(item[1]), AUDIT)
                    holds = cost <= 0.10 if item[2] else cost >= 0.15
                    out.append(
                        {
                            "kind": item[4],
                            "fen": item[0],
                            "holds": holds,
                            "move": item[1],
                            "yes": item[2],
                            "cost": round(cost, 4),
                        }
                    )
                print(sum(1 for o in out if o["holds"]), "of", len(out), flush=True)
        return out

    jobs = [("set", p) for p in sets] + [("drill", p) for p in drills]
    with ThreadPoolExecutor(workers) as pool:
        found = [
            f for part in pool.map(check, [jobs[i::workers] for i in range(workers)]) for f in part
        ]
    share = {
        name: {"checked": len(some), "hold": sum(f["holds"] for f in some)}
        for name, some in [
            ("positions", [f for f in found if f["kind"] == "set"]),
            ("drills", [f for f in found if f["kind"] != "set"]),
        ]
    }
    return {**share, "doubtful": [f for f in found if not f["holds"]]}


def write(path: Path, rows: list) -> None:
    text = json.dumps(rows, separators=(",", ":"))
    path.write_text(text.replace('],["', '],\n["') + "\n")


def leave_out(doubtful: set[str], files: Path) -> None:
    """What did not hold up is not asked in the app."""
    for path in files.glob("*.json"):
        rows = json.loads(path.read_text())
        write(path, [row for row in rows if row[0] not in doubtful])


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("step", choices=["pick", "search", "finish", "audit"])
    parser.add_argument("--rows", type=Path)
    parser.add_argument("--work", type=Path, required=True)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--app", type=Path)
    parser.add_argument("--engine", default="stockfish")
    parser.add_argument("--workers", type=int, default=4)
    args = parser.parse_args()
    if args.step == "pick":
        items = pick(pl.read_parquet(args.rows))
        args.work.mkdir(parents=True, exist_ok=True)
        (args.work / "candidates.json").write_text(json.dumps(items))
        print(Counter((i["kind"], i.get("level") or i["group"]) for i in items))
    elif args.step == "search":
        items = json.loads((args.work / "candidates.json").read_text())
        ask = (args.engine, args.workers)
        search([i for i in items if i["kind"] == "set"], args.work, "set", look_at_set, *ask)
        search([i for i in items if i["kind"] != "set"], args.work, "drill", look_at_drill, *ask)
    elif args.step == "finish":
        report, files = finish(args.work)
        args.app.mkdir(parents=True, exist_ok=True)
        for name, rows in files.items():
            write(args.app / f"{name}.json", rows)
        args.out.mkdir(parents=True, exist_ok=True)
        (args.out / "result.json").write_text(json.dumps(report, indent=2) + "\n")
        print(json.dumps(report, indent=1))
    else:
        found = audit(args.app, args.engine, args.workers)
        (args.out / "audit.json").write_text(json.dumps(found, indent=2) + "\n")
        leave_out({f["fen"] for f in found["doubtful"]}, args.app)
        print({k: v for k, v in found.items() if k != "doubtful"})


if __name__ == "__main__":
    main()
