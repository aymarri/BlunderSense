import shutil

import chess
import chess.engine
import numpy as np
import polars as pl
import pytest

from blundersense import picks


def test_a_clear_answer_has_one_or_two_right_moves_and_the_rest_are_much_worse():
    assert picks.right_answers([("Qh5", 0.90), ("Qg4", 0.60), ("a3", 0.55)]) == ["Qh5"]
    assert picks.right_answers([("Qh5", 0.90), ("Qg4", 0.88), ("a3", 0.55)]) == ["Qh5", "Qg4"]


def test_positions_without_a_clear_answer_are_rejected():
    assert picks.right_answers([("a", 0.90), ("b", 0.89), ("c", 0.88)]) == [], "three good moves"
    assert picks.right_answers([("a", 0.90), ("b", 0.84), ("c", 0.50)]) == [], "nearly as good"
    assert picks.right_answers([("a", 0.90)]) == [], "nothing to get wrong"


def test_candidates_are_the_biggest_gaps_without_repeats_or_time_scrambles():
    n = 8
    frame = pl.DataFrame(
        {
            "game_id": ["a", "a", "b", "c", "d", "e", "f", "g"],
            "level": [1400] * 7 + [2200],
            "clock_s": [60, 60, 60, 60, 5, 60, 60, 60],
            "board": [bytes([i]) for i in [1, 2, 3, 3, 4, 5, 6, 7]],
            "castling": np.zeros(n, np.uint8),
            "ep_file": np.full(n, 255, np.uint8),
            "ply": np.arange(n),
            "blunder": [False] * n,
            "mover_rating": [1400] * 7 + [2200],
            "here:together": [0.50, 0.45, 0.40, 0.39, 0.90, 0.35, 0.10, 0.90],
        }
        | {
            f"{place}:{model}": [0.05] * n
            for place in ["below", "here", "above"]
            for model in ["together", "network"]
            if (place, model) != ("here", "together")
        }
    )
    found = picks.candidates(frame, each=3)
    # Dropped: the second position of game a, the repeat of board 3, the scramble and level 2200.
    assert found["game_id"].to_list() == ["a", "b", "e"]


@pytest.mark.skipif(not shutil.which("stockfish"), reason="needs Stockfish")
@pytest.mark.parametrize("mirrored", [False, True])
def test_the_engine_finds_the_only_move_for_either_colour(mirrored):
    # Only the back rank mate wins. Everything else leaves an equal rook ending.
    board = chess.Board("6k1/5ppp/8/8/8/8/r4PPP/3R2K1 w - - 0 1")
    if mirrored:
        board = board.mirror()
    with chess.engine.SimpleEngine.popen_uci("stockfish") as engine:
        checked = picks.check(board, engine, depth=12)
    assert checked["right"] == (["Rd1#"] if mirrored else ["Rd8#"])
    assert checked["chance"] > 0.95


def test_the_listing_links_to_the_right_side_and_hides_answers():
    position = {
        "level": 1400,
        "fen": "6k1/5ppp/8/8/8/8/r4PPP/3R2K1 b - - 0 1",
        "chance_here": 30.4,
        "chance_above": 25.2,
        "right": ["Ra1", "Ra8"],
        "played": "h6",
        "it_was_a_blunder": True,
        "line": "1... Ra1",
    }
    text = picks.listing([position])
    question, answer = text.split("<details>", 2)[0], text
    assert "6k1/5ppp/8/8/8/8/r4PPP/3R2K1_b_-_-_0_1?color=black" in text
    assert "30% blunder at 1400, 25% at 1600" in text
    assert "**Ra1 or Ra8**. In the game: h6, a blunder" in answer
    assert "Ra1" not in question
