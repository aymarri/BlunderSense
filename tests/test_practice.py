"""The practice positions: which are clear, and that guessing does not work in the drills."""

import json
from contextlib import nullcontext

import chess
import chess.engine
import numpy as np

from blundersense import practice
from blundersense.practice import (
    balanced,
    best_rule,
    drill_of,
    exchange,
    honest,
    right_moves,
    shift_for,
    shifted,
)


def test_an_exchange_is_counted_to_its_end():
    # A knight on d5, taken by a pawn and defended by one: 3 for 1.
    board = chess.Board("4k3/8/2p5/3N4/4P3/8/8/4K3 b - - 0 1")
    assert exchange(board, chess.D5) == 2
    # A pawn on d5 that a queen could take, but another pawn takes back.
    board = chess.Board("3qk3/8/8/3P4/4P3/8/8/4K3 b - - 0 1")
    assert exchange(board, chess.D5) == 0
    assert exchange(chess.Board(), chess.E4) == 0


def test_which_question_a_move_belongs_to():
    board = chess.Board("4k3/8/2p5/8/4P3/2N5/8/4K3 w - - 0 1")
    assert drill_of(board, chess.Move.from_uci("c3d5")) == "safe"
    assert drill_of(board, chess.Move.from_uci("c3a4")) is None
    assert drill_of(board, chess.Move.from_uci("e4e5")) is None
    board = chess.Board("4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1")
    assert drill_of(board, chess.Move.from_uci("e4d5")) == "take"


def test_one_or_two_right_moves_with_a_gap_behind_them():
    assert right_moves([("a", 0.8), ("b", 0.6), ("c", 0.5)]) == ["a"]
    assert right_moves([("a", 0.8), ("b", 0.76), ("c", 0.5)]) == ["a", "b"]
    assert right_moves([("a", 0.8), ("b", 0.72), ("c", 0.5)]) == []
    assert right_moves([("a", 0.8), ("b", 0.79), ("c", 0.78)]) == []


def test_the_chances_learn_from_one_half_and_are_compared_on_the_other():
    luck = np.random.default_rng(1)
    here = luck.uniform(0.2, 0.4, 6000)
    happened = luck.random(6000) < shifted(here, 0.5)
    assert abs(shift_for(here, happened) - 0.5) < 0.08
    kept = [
        {"here": h, "level": 800 + 200 * (i % 9), "blunder": bool(b)}
        for i, (h, b) in enumerate(zip(here, happened, strict=True))
    ]
    found = honest(kept)["all"]
    assert abs(found["expected"] - found["real"]) < 3
    assert found["real"] - found["without the correction"] > 5


def test_yes_and_no_look_the_same():
    luck = np.random.default_rng(2)
    items = []
    for i in range(900):
        piece = ["queen", "knight"][luck.integers(2)]
        # Before balancing, a queen is usually the wrong answer.
        yes = bool(luck.random() < (0.2 if piece == "queen" else 0.8))
        items.append(
            {"piece": piece, "takes": "nothing", "check": "no", "side": "White", "yes": yes}
        )
        items[-1]["id"] = i
    assert best_rule(items)["right"] > 0.7
    chosen = balanced(items, 300)
    assert len(chosen) == 300
    assert best_rule(chosen)["right"] == 0.5


def test_a_full_level_is_not_searched_any_further(tmp_path, monkeypatch):
    class Quiet:
        def configure(self, _):
            pass

    monkeypatch.setattr(practice, "EACH", 5)
    monkeypatch.setattr(chess.engine.SimpleEngine, "popen_uci", lambda _: nullcontext(Quiet()))
    items = [{"id": f"{n}/{i}", "kind": "set", "level": n} for n in (800, 1000) for i in range(30)]
    asked = []

    def look(_, item):
        asked.append(item["id"])
        if len(asked) == 6:
            raise KeyboardInterrupt
        # Every second one is clear.
        return {} if int(item["id"].split("/")[1]) % 2 else {"dropped": "quick"}

    for _ in range(2):  # stopped in the middle, then started again
        try:
            practice.search(items, tmp_path, "set", look, "engine", 1)
        except KeyboardInterrupt:
            pass
    lines = [json.loads(line) for line in (tmp_path / "set.jsonl").open()]
    assert [line["id"] for line in lines] == [f"{n}/{i}" for n in (800, 1000) for i in range(10)]
    assert len(asked) == 21
