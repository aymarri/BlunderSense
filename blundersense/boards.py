"""Turns extracted rows back into real boards, for people and engines to look at.

The extractor always shows the board from the mover's side, as if they had White. That suits a
model but not a reader, so Black's positions are flipped back here.
"""

from __future__ import annotations

import chess

CASTLING = [chess.BB_H1, chess.BB_A1, chess.BB_H8, chess.BB_A8]


def rebuild(codes: list[int], castling: int, ep_file: int) -> chess.Board:
    """The position from the mover's side, with the mover playing White."""
    board = chess.Board(None)
    for square, code in enumerate(codes):
        if code:
            board.set_piece_at(square, chess.Piece((code - 1) % 6 + 1, code <= 6))
    board.turn = chess.WHITE
    board.castling_rights = sum(mask for i, mask in enumerate(CASTLING) if castling >> i & 1)
    if ep_file != 255:
        board.ep_square = chess.square(ep_file, 5)
    return board


def real_board(codes: list[int], castling: int, ep_file: int, white: bool, ply: int) -> chess.Board:
    """The position as it stood in the game."""
    board = rebuild(codes, castling, ep_file)
    if not white:
        board = board.mirror()
    board.fullmove_number = ply // 2 + 1
    return board


def real_square(square: int, white: bool) -> int:
    """A square stored from the mover's side, as it was on the real board."""
    return square if white else chess.square_mirror(square)
