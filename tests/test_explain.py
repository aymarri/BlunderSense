"""The checker decides whether an explanation is right, so it has to notice when one is wrong."""

import json

import chess
import chess.engine
import pytest

from blundersense import explain, scale

GAME = """[Event "Rated Blitz game"]
[UTCDate "2026.09.01"]
[White "a"]
[Black "b"]
[WhiteElo "1500"]
[BlackElo "1600"]

1. e4 { [%eval 0.2] } e5 { [%eval 0.2] } 2. Nf3 { [%eval 0.2] } Nc6 { [%eval 0.2] }
3. Bb5 { [%eval 0.2] } a6 { [%eval 0.2] } 4. Ba4 { [%eval 0.2] } Nf6 { [%eval 0.2] }
5. O-O { [%eval 0.2] } Be7 { [%eval 0.2] } 6. Re1 { [%eval 0.2] } b5 { [%eval 0.2] }
7. Bb3 { [%eval 0.2] } O-O { [%eval 0.2] } 8. Nxe5 { [%eval -4.0] } Nxe5 { [%eval -4.0] } *
"""

# White to move. Kf1 walks into Ng3+, which attacks the king and the rook on h1.
FORK = "4k3/8/8/8/4n3/8/6P1/4K2R w - - 0 1"


def claim(text: str, *line: str, kind: str = "fork") -> dict:
    return {"kind": kind, "text": text, "line": list(line), "squares": []}


def facts(fen: str, played: str, found: dict, side: str = "wrong") -> list[str]:
    return explain.facts(chess.Board(fen), chess.Move.from_uci(played), found, side)


@pytest.fixture(autouse=True)
def sizes(monkeypatch):
    """Scores of 5 September 2026 and before count double."""
    monkeypatch.setattr(scale, "periods", lambda: ([0, 20260906], [2.0, 1.0]))


def test_blunders_are_found_by_the_projects_own_rule():
    (found,) = explain.blunders_in(GAME.replace("2026.09.01", "2026.09.06"))
    assert found["played"] == "f3e5"
    assert found["rating"] == 1500
    assert found["before"] - found["after"] >= explain.BLUNDER


def test_old_scores_are_made_as_large_as_those_of_today():
    small = GAME.replace("-4.0", "-1.6")
    assert explain.blunders_in(small.replace("2026.09.01", "2026.09.06")) == []
    (found,) = explain.blunders_in(small)
    assert found["played"] == "f3e5"
    mate = explain.resized(chess.engine.PovScore(chess.engine.Mate(3), chess.WHITE), 2.0)
    assert mate.white() == chess.engine.Mate(3)


def test_true_fork_passes_and_false_ones_do_not():
    good = "This allows Ng3+, a fork. One knight attacks your king and your rook on h1."
    assert facts(FORK, "e1f1", claim(good, "Ng3+")) == []
    # The knight reaches neither g2 nor a rook on g2.
    bad = good.replace("rook on h1", "pawn on g2")
    assert "the fork misses" in facts(FORK, "e1f1", claim(bad, "Ng3+"))
    missing = good.replace("rook on h1", "rook on a1")
    assert "no rook on a1" in facts(FORK, "e1f1", claim(missing, "Ng3+"))


def test_a_protected_piece_is_not_called_unprotected():
    text = "You could have taken the knight on d5: Rxd5 wins the knight. Nothing was protecting it."
    free = "4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1"
    held = "4k3/8/4p3/3n4/8/8/8/3RK3 w - - 0 1"
    line = claim(text, "Rxd5", kind="hanging_piece")
    assert facts(free, "e1e2", line, "missed") == []
    assert facts(held, "e1e2", line, "missed") == ["it is protected"]


def test_a_rook_is_not_worth_less_than_the_knight_it_takes():
    fen = "3rk3/3r4/8/8/8/5N2/3Q4/6K1 w - - 0 1"
    text = "This puts your knight on a square where it can be taken: Rxd4 wins the knight. "
    cheap = claim(text + "It is protected, but the rook is worth less.", "Rxd4")
    assert facts(fen, "f3d4", cheap) == ["wrong about the worth"]
    often = claim(text + "It is attacked more often than it is protected.", "Rxd4")
    assert facts(fen, "f3d4", often) == []


def test_checkmate_has_to_be_checkmate_in_that_many_moves():
    # Kg1 walls the king in behind its own pawns, and the rook comes to a1.
    fen = "6k1/8/8/8/8/8/r4PPP/5K2 w - - 0 1"
    mate = claim("This allows Ra1#, which is checkmate.", "Ra1#", kind="back_rank_mate")
    assert facts(fen, "f1g1", mate) == []
    late = claim("This allows checkmate in 2 moves, starting with Ra1#.", "Ra1#", kind="mate")
    assert facts(fen, "f1g1", late) == ["wrong count"]


def test_stalemate_is_read_off_the_board():
    fen = "2k5/8/1Q6/1K6/8/8/8/8 w - - 6 92"
    said = claim("stalemate", kind="stalemate")
    assert facts(fen, "b5c6", said) == []
    assert facts(fen, "b5a6", said) == ["not stalemate"]


def rows(kinds: list[str]) -> list[dict]:
    return [
        {
            "fen": FORK,
            "played": "e1f1",
            "wrong": claim(f"example {i}", "Ng3+", "Kg1", "Nxh1", kind=kind),
            "missed": None,
            "best_san": "Kd1",
            "rating": 1500,
            "before": 0.5,
            "after": 0.1,
        }
        for i, kind in enumerate(kinds)
    ]


def test_rare_kinds_get_a_place_among_the_examples():
    chosen = explain.choose(rows(["fork"] * 50 + ["pin", "skewer"]), 6, seed=0)
    assert len(chosen) == 6
    assert {"pin", "skewer"} <= {r["wrong"]["kind"] for r in chosen}


def test_silent_rows_are_never_examples():
    silent = [{**r, "wrong": None} for r in rows(["fork"] * 3)]
    assert explain.choose(silent, 5, seed=0) == []


def test_an_example_can_be_stepped_through():
    shown = explain.example(rows(["fork"])[0])
    steps = shown["claims"][0]["steps"]
    assert [s["san"] for s in steps] == ["Ng3+", "Kg1", "Nxh1"]
    assert steps[-1]["fen"].endswith("6Kn")
    json.dumps(shown)


@pytest.mark.parametrize("pieces", [1, 3])
def test_work_is_shared_out_in_order(monkeypatch, pieces):
    class Engine:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            pass

        def configure(self, _):
            pass

    monkeypatch.setattr(chess.engine.SimpleEngine, "popen_uci", lambda _: Engine())
    out = explain.share_out(list(range(10)), "stockfish", pieces, lambda _, item: item * 2)
    assert out == [2 * i for i in range(10)]
