import chess
import numpy as np
import pytest

from blundersense import columns, data


def test_rows_where_a_blunder_is_impossible_are_dropped(rows_file):
    frame = data.load(rows_file)
    assert frame["win_before"].min() >= data.BLUNDER
    assert 0 < frame["blunder"].mean() < 1


def test_speed_filter(rows_file):
    assert set(data.load(rows_file)["speed"]) == {"blitz"}
    assert len(data.load(rows_file, speeds=["rapid"])) == 0


def test_split_never_shares_a_game(rows_file):
    train, held_out = data.split_by_game(data.load(rows_file), 0.2)
    assert not set(train["game_id"]) & set(held_out["game_id"])
    assert 0.15 < len(held_out) / (len(train) + len(held_out)) < 0.25


def test_columns_known_after_the_move_cannot_be_used(monkeypatch):
    assert not set(columns.features()) & set(columns.AFTER_THE_MOVE)
    monkeypatch.setitem(columns.GROUPS, "cheat", ["spent_s"])
    with pytest.raises(ValueError, match="spent_s"):
        columns.features("cheat")


def test_unpacking_matches_the_extractor_layout():
    board = chess.Board()
    codes = np.zeros(64, dtype=np.uint8)
    for square, piece in board.piece_map().items():
        codes[square] = piece.piece_type + (0 if piece.color == chess.WHITE else 6)
    packed = (codes[0::2] | (codes[1::2] << 4))[None]
    assert (data.unpack_boards(packed)[0] == codes).all()
