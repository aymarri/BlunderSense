"""Recomputes the extractor's features with python-chess, an unrelated library, and compares.

python scripts/check_extractor.py data/rows/2026-11.parquet
"""

import sys
from collections import Counter

import chess
import polars as pl

from blundersense.data import boards_of, unpack_boards

VALUE = {1: 1, 2: 3, 3: 3, 4: 5, 5: 9, 6: 0}
CASTLING = [chess.BB_H1, chess.BB_A1, chess.BB_H8, chess.BB_A8]


def rebuild(codes: list[int], castling: int, ep_file: int) -> chess.Board:
    board = chess.Board(None)
    for square, code in enumerate(codes):
        if code:
            board.set_piece_at(square, chess.Piece((code - 1) % 6 + 1, code <= 6))
    board.turn = chess.WHITE
    board.castling_rights = sum(mask for i, mask in enumerate(CASTLING) if castling >> i & 1)
    if ep_file != 255:
        board.ep_square = chess.square(ep_file, 5)
    return board


def hanging(board: chess.Board, side: bool) -> int:
    total = 0
    for square, piece in board.piece_map().items():
        if piece.color != side or piece.piece_type == chess.KING:
            continue
        attackers = [board.piece_type_at(a) for a in board.attackers(not side, square)]
        worth = VALUE[piece.piece_type]
        cheaper = any(a != chess.KING and VALUE[a] < worth for a in attackers)
        if attackers and (cheaper or not board.attackers(side, square)):
            total += worth
    return total


def mates_and_checks(board: chess.Board) -> tuple[bool, int]:
    mate, checks = False, 0
    for move in list(board.legal_moves):
        board.push(move)
        if board.is_check():
            checks += 1
            mate = mate or board.is_checkmate()
        board.pop()
    return mate, checks


def main() -> None:
    rows = pl.read_parquet(sys.argv[1]).sample(5000, seed=0)
    boards = unpack_boards(boards_of(rows)).tolist()
    wrong: Counter[str] = Counter()
    for row, codes in zip(rows.iter_rows(named=True), boards, strict=True):
        board = rebuild(codes, row["castling"], row["ep_file"])
        moves = list(board.legal_moves)
        mate, checks = mates_and_checks(board)
        faces_mate = False
        if not board.is_check():
            passed = board.copy()
            passed.push(chess.Move.null())
            faces_mate = mates_and_checks(passed)[0]
        expected = {
            "legal_moves": len(moves),
            "legal_captures": sum(map(board.is_capture, moves)),
            "legal_checks": checks,
            "in_check": board.is_check(),
            "has_mate_in_1": mate,
            "faces_mate_in_1": faces_mate,
            "own_hanging": hanging(board, chess.WHITE),
            "opp_hanging": hanging(board, chess.BLACK),
        }
        wrong["invalid position"] += not board.is_valid()
        for name, value in expected.items():
            wrong[name] += value != row[name]
    print(f"{len(rows)} positions, mismatches: {dict(wrong)}")
    sys.exit(any(wrong.values()))


if __name__ == "__main__":
    main()
