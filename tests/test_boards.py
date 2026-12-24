import chess
import numpy as np
import pytest

from blundersense import boards


def stored(board: chess.Board) -> tuple[list[int], int, int]:
    """What the extractor writes: the mover's own view, always playing up the board."""
    view = board if board.turn == chess.WHITE else board.mirror()
    codes = np.zeros(64, dtype=int)
    for square, piece in view.piece_map().items():
        codes[square] = piece.piece_type + (0 if piece.color == chess.WHITE else 6)
    rights = [
        view.has_kingside_castling_rights(chess.WHITE),
        view.has_queenside_castling_rights(chess.WHITE),
        view.has_kingside_castling_rights(chess.BLACK),
        view.has_queenside_castling_rights(chess.BLACK),
    ]
    castling = sum(bit << i for i, bit in enumerate(rights))
    ep_file = chess.square_file(view.ep_square) if view.has_legal_en_passant() else 255
    return codes.tolist(), castling, ep_file


# Castling by both sides, castling rights lost by a king move, and en passant for each colour.
GAMES = [
    "e4 e6 e5 d5 exd6 Bxd6 Nf3 Nf6 Be2 O-O O-O Nc6",
    "a3 d5 a4 d4 e4 dxe3 Ke2 Qd6 Nf3 Bg4 d4 Nc6 h3 O-O-O",
]


@pytest.mark.parametrize("game", GAMES)
def test_every_position_of_a_game_comes_back_as_it_was(game):
    board = chess.Board()
    for ply, san in enumerate(game.split()):
        white = board.turn == chess.WHITE
        again = boards.real_board(*stored(board), white, ply)
        assert (
            again.fen(en_passant="legal").split()[:4] == board.fen(en_passant="legal").split()[:4]
        )
        assert again.fullmove_number == board.fullmove_number
        move = board.parse_san(san)
        own_view = move.from_square if white else chess.square_mirror(move.from_square)
        assert boards.real_square(own_view, white) == move.from_square
        board.push(move)
