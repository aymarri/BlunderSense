import json
from pathlib import Path

import numpy as np
import polars as pl
import pytest

from blundersense import gifts, level
from blundersense.persistence import halves, log_odds, probability

APP = Path(__file__).parents[1] / "app/tests"


def players(spread: float, lean: float, count: int = 1200, games: int = 100) -> pl.DataFrame:
    """Made-up players: one decision in five comes after a mistake of the opponent."""
    rng = np.random.default_rng(0)
    size = count * games * 25
    who = np.repeat(np.arange(count), games * 25)
    typical, gift = rng.beta(1, 12, size), rng.choice([0, 0, 0, 0, 1], size)
    usual, extra = rng.normal(0, level.SPREAD, count), rng.normal(0, spread, count)
    shift = np.where(gift == 1, (1 + lean) * usual[who] + extra[who], usual[who])
    return pl.DataFrame(
        {
            "mover_id": who.astype(np.uint64),
            "game_id": np.repeat(np.arange(count * games), 25).astype(str),
            "date": np.repeat(np.arange(count * games) % games, 25),
            "mover_rating": rng.integers(1000, 2000, count)[who],
            "typical": typical,
            "gift": gift.astype(np.int32),
            "blunder": rng.random(size) < probability(log_odds(typical) + shift),
        }
    )


def test_finds_how_much_players_differ():
    found = gifts.learn(players(0.3, -0.4))
    assert found["spread"] == pytest.approx(0.3, abs=0.04)
    assert found["lean"] == pytest.approx(-0.4, abs=0.1)
    assert found["cluster"] == pytest.approx(1, abs=0.05)


@pytest.mark.parametrize("wider, low, high", [(1, 0.88, 0.95), (3, 0, 0.86)])
def test_the_range_holds_only_if_the_numbers_are_right(wider, low, high):
    cut = halves(players(wider * gifts.SPREAD, gifts.LEAN))
    assert low < gifts.covered(cut)["range holds"] < high


def test_says_when_the_opponent_went_wrong():
    # Moves of both sides, and what the opponent lost with the move before each of them.
    lost = [0.0, 0.3, 0.0, 0.0, 0.0, 0.12, 0.0, 0.2]
    every = pl.DataFrame({"game_id": ["a"] * 8, "ply": range(10, 18), "prev_opp_drop": lost})
    found = gifts.with_gifts(every, every)["gift"].to_list()
    assert found == [0, 1, 0, 2, 0, 1, 0, 1]


def test_the_numbers_the_app_has_to_reproduce():
    """app/tests/model.unit.ts expects the same numbers for the same player."""
    judged = json.loads((APP / "judged.json").read_text())
    known = json.loads((APP / "gifts.json").read_text())
    white = [
        (chance, blunder, known["gifts"].get(key, 0))
        for key, (chance, side, blunder) in judged.items()
        if side
    ]
    found = gifts.summary(*np.array(white).T)
    # The stored chances are rounded to six digits, and hundreds of them are added up here.
    assert found == pytest.approx(known["found"], abs=1e-4)
