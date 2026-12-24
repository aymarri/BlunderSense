import json

import chess
import numpy as np
import polars as pl
import pytest
from conftest import make_rows
from test_boards import stored

from blundersense import data, duel


@pytest.fixture
def rows(tmp_path):
    path = tmp_path / "rows.parquet"
    frame = make_rows(40_000).with_columns(pl.Series("legal_moves", np.full(40_000, 20, np.uint8)))
    frame.write_parquet(path)
    return duel.eligible(data.load(path))


def test_every_pair_has_one_blunder_and_never_shares_a_game(rows):
    blunders, fine = duel.draw_pairs(rows, 200)
    assert blunders["blunder"].all() and not fine["blunder"].any()
    assert (blunders["speed"] == fine["speed"]).all()
    assert pl.concat([blunders["game_id"], fine["game_id"]]).n_unique() == 400
    assert pl.concat([blunders, fine])["mover_rating"].is_between(1400, 1599).all()


def test_asking_for_too_many_pairs_fails_loudly(rows):
    with pytest.raises(ValueError, match="not enough games"):
        duel.draw_pairs(rows, 10_000)


def test_the_page_shows_what_the_model_was_told_from_the_right_side():
    """Black to move after 1. e4 e5 2. Nf3, so White's knight move is the last one."""
    board = chess.Board()
    for san in ["e4", "e5"]:
        board.push_san(san)
    codes, castling, ep_file = stored(board)
    last = {"castling": castling, "ep_file": ep_file, "white_to_move": True, "ply": 2}
    last |= {"played_from": chess.G1, "played_to": chess.F3}
    board.push_san("Nf3")
    now, castling, ep_file = stored(board)
    row = {"castling": castling, "ep_file": ep_file, "white_to_move": False, "ply": 3}
    row |= {"mover_rating": 1500, "opp_rating": 1510, "clock_s": 100, "opp_clock_s": 120}
    row |= {"base_s": 180, "inc_s": 2, "win_before": 0.476, "eval_is_mate": False}
    row |= {"prev_own_drop": 0.01, "prev_opp_drop": 0.25}
    seen = duel.show(row, now, (last, codes))
    assert seen["fen"] == board.board_fen() and seen["white"] is False
    assert seen["last"] == ["g1", "f3"]
    assert (seen["rating"], seen["clock"]) == ([1500, 1510], [100, 120])
    assert (seen["control"], seen["chance"], seen["slips"]) == ("3+2", 48, [1, 25])
    assert not set(seen) & {"blunder", "after_drop", "played_from", "played_to"}


def test_score_treats_human_and_model_alike():
    key = {"truth": [0, 1, 0, 1, 0], "model": [0, 0, 0, 1, 1]}
    found = duel.score({"0": 0, "1": 1, "2": 1, "3": 1}, key)
    assert (found["pairs"], found["human"], found["model"]) == (4, 3, 3)
    assert (found["only_human_right"], found["only_model_right"]) == (1, 1)
    assert found["chance_of_luck"] == 1
    swapped = duel.score(
        {str(i): m for i, m in enumerate(key["model"])},
        {"truth": key["truth"], "model": [0, 1, 1, 1, 1]},
    )
    assert swapped["human"] == 3


def test_a_lopsided_split_is_not_called_luck():
    key = {"truth": [0] * 40, "model": [1] * 20 + [0] * 20}
    found = duel.score({str(i): 0 for i in range(40)}, key)
    assert found["only_human_right"] == 20 and found["only_model_right"] == 0
    assert found["chance_of_luck"] < 0.001


def test_changing_an_answer_afterwards_breaks_the_fingerprint():
    pairs, key = [[{"fen": "a"}, {"fen": "b"}]], {"truth": [0], "model": [1]}
    assert duel.unseal(duel.seal(key)) == key
    assert "truth" not in duel.seal(key)
    changed = json.loads(json.dumps(key)) | {"model": [0]}
    assert duel.fingerprint(pairs, key) != duel.fingerprint(pairs, changed)


def test_expected_score_counts_ties_as_a_coin_toss(rows):
    flat = duel.expected_score(rows, np.zeros(len(rows)), count=20_000)
    assert flat["model"] == 0.5
    perfect = duel.expected_score(rows, rows["blunder"].to_numpy().astype(float), count=20_000)
    assert perfect["model"] == 1
