"""Recomputes the stage 5 themes with python-chess, written separately, and compares.

python scripts/check_themes.py data/study/rows.parquet

The two trade situations need earlier moves, which a row does not hold, so Rust tests cover those.
"""

import sys
from collections import Counter

import chess
import polars as pl

from blundersense.boards import find_move, rebuild
from blundersense.data import boards_of, unpack_boards
from blundersense.narrow import SITUATIONS, WAYS

VALUE = {1: 1, 2: 3, 3: 3, 4: 5, 5: 9, 6: 100}
SKIPPED = {"after a trade", "time to take back"}


def best_recapture(board: chess.Board, square: int, side: bool) -> int:
    """What `side` can still gain on a square by plain exchanges. Changes the board it is given."""
    attackers = list(board.attackers(side, square))
    if not attackers:
        return 0
    start = min(attackers, key=lambda s: VALUE[board.piece_type_at(s)])
    if board.piece_type_at(start) == chess.KING and board.attackers(not side, square):
        return 0
    prize = VALUE[board.piece_type_at(square)]
    board.set_piece_at(square, board.remove_piece_at(start))
    return max(0, prize - best_recapture(board, square, not side))


def gain(board: chess.Board, move: chess.Move) -> int:
    prize = 1 if board.is_en_passant(move) else VALUE[board.piece_type_at(move.to_square)]
    scratch = board.copy(stack=False)
    side = board.turn
    scratch.set_piece_at(move.to_square, scratch.remove_piece_at(move.from_square))
    return prize - best_recapture(scratch, move.to_square, not side)


def winnable(board: chess.Board) -> dict[int, int]:
    found: dict[int, int] = {}
    for move in board.legal_moves:
        if board.is_capture(move):
            found[move.to_square] = max(found.get(move.to_square, 0), gain(board, move))
    return found


def is_fork(board: chess.Board, move: chess.Move) -> bool:
    if board.is_castling(move):
        return False
    after = board.copy(stack=False)
    after.push(move)
    if after.is_checkmate() or winnable(after).get(move.to_square, 0) > 0:
        return False
    piece = after.piece_type_at(move.to_square)
    hits = 0
    for square in after.attacks(move.to_square):
        target = after.piece_at(square)
        if target is None or target.color == board.turn or target.piece_type == chess.PAWN:
            continue
        loose = not after.attackers(target.color, square)
        worth_more = VALUE[target.piece_type] > VALUE[piece]
        hits += target.piece_type == chess.KING or worth_more or loose
    return hits >= 2


def forks(board: chess.Board) -> tuple[bool, bool]:
    kinds = {board.piece_type_at(m.from_square) for m in board.legal_moves if is_fork(board, m)}
    return chess.KNIGHT in kinds, bool(kinds - {chess.KNIGHT})


def flipped(board: chess.Board) -> chess.Board | None:
    if board.is_check():
        return None
    other = board.copy(stack=False)
    other.push(chess.Move.null())
    return other


def situations(board: chess.Board, ply: int) -> dict[str, bool]:
    """The mover always has White here."""
    us, them = chess.WHITE, chess.BLACK
    count = {(p, c): len(board.pieces(p, c)) for p in range(1, 7) for c in (us, them)}
    total = {p: count[p, us] + count[p, them] for p in range(1, 7)}
    minors = total[2] + total[3]
    queens = bool(count[5, us] and count[5, them])
    pinned = any(
        p.color == us and p.piece_type != chess.PAWN and board.is_pinned(us, s)
        for s, p in board.piece_map().items()
        if p.piece_type != chess.KING
    )
    king, enemy = board.king(us), board.king(them)
    ahead = [s for s in board.attacks(king) if chess.square_rank(s) == 1]
    boxed = chess.square_rank(king) == 0 and all(
        board.color_at(s) == us or board.attackers(them, s) for s in ahead
    )
    own_pawns = board.pieces(chess.PAWN, us)
    danger = any(
        chess.square_rank(p) in (1, 2)
        and not any(
            chess.square_rank(o) < chess.square_rank(p)
            and abs(chess.square_file(o) - chess.square_file(p)) <= 1
            for o in own_pawns
        )
        for p in board.pieces(chess.PAWN, them)
    )
    threat = flipped(board)
    knight, other = forks(board)
    files = sorted([chess.square_file(king), chess.square_file(enemy)])
    return {
        "free material": max(winnable(board).values(), default=0) >= 2,
        "knight fork to find": knight,
        "other fork to find": other,
        "knight fork against you": bool(threat and forks(threat)[0]),
        "piece under attack": bool(threat and max(winnable(threat).values(), default=0) >= 2),
        "pinned piece": pinned,
        "weak back rank": boxed and bool(count[4, them] or count[5, them]),
        "rook endgame": bool(count[4, us] and count[4, them]) and not total[5] and not minors,
        "pawn endgame": bool(total[1]) and not (total[4] or total[5] or minors),
        "minor piece endgame": bool(minors) and not (total[4] or total[5]),
        "queen endgame": queens and not total[4] and not minors,
        "dangerous passed pawn": danger,
        "opposite castling": queens and files[0] <= 2 and files[1] >= 5,
        "king in the centre": queens and chess.square_file(king) in (3, 4) and ply >= 24,
    }


def ways(board: chess.Board, move: chess.Move) -> dict[str, bool]:
    after = board.copy(stack=False)
    after.push(move)
    taken = 0
    if board.is_capture(move):
        taken = 1 if board.is_en_passant(move) else VALUE[board.piece_type_at(move.to_square)]
    threat = flipped(board)
    earlier = winnable(threat) if threat else None
    lost = winnable(after)
    others = [s for s, g in lost.items() if g >= 2 and s != move.to_square]

    def was_loose(square: int) -> bool:
        if earlier is not None:
            return earlier.get(square, 0) >= 2
        if board.piece_type_at(square) is None:
            return False
        return best_recapture(board.copy(stack=False), square, chess.BLACK) >= 2

    knight, other = forks(after)
    mates = []
    for reply in after.legal_moves:
        after.push(reply)
        if after.is_checkmate():
            mates.append((after.piece_type_at(reply.to_square), reply.to_square))
        after.pop()
    home = chess.square_rank(after.king(chess.WHITE)) == 0
    return {
        "bad square": lost.get(move.to_square, 0) - taken >= 2,
        "ignored threat": any(was_loose(s) for s in others),
        "uncovered piece": any(not was_loose(s) for s in others),
        "walked into a knight fork": knight,
        "walked into another fork": other,
        "walked into mate": bool(mates),
        "walked into a back rank mate": home
        and any(p in (4, 5) and chess.square_rank(s) == 0 for p, s in mates),
        "wrong capture": board.is_capture(move),
    }


def main() -> None:
    frame = pl.scan_parquet(sys.argv[1])
    rows = frame.collect().sample(4000, seed=0)
    slips = frame.filter(pl.col("after_drop") >= 0.2).collect().sample(4000, seed=0)
    wrong: Counter[str] = Counter()
    seen: Counter[str] = Counter()
    for part, names in ((rows, SITUATIONS), (slips, WAYS)):
        boards = unpack_boards(boards_of(part)).tolist()
        for row, codes in zip(part.iter_rows(named=True), boards, strict=True):
            board = rebuild(codes, row["castling"], row["ep_file"])
            if names is SITUATIONS:
                stored, found = row["situations"], situations(board, row["ply"])
            else:
                move = find_move(board, row["played_from"], row["played_to"])
                if move.promotion:
                    continue  # the row does not say which piece the pawn became
                stored, found = row["after_ways"], ways(board, move)
            for i, name in enumerate(names):
                if name not in SKIPPED:
                    seen[name] += found[name]
                    wrong[name] += found[name] != bool(stored >> i & 1)
    for name in seen:
        print(f"{name:30s} seen {seen[name]:5d}  mismatches {wrong[name]}")
    sys.exit(any(wrong.values()))


if __name__ == "__main__":
    main()
