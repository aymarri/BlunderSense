import json
from pathlib import Path

import numpy as np
import polars as pl
import pytest

from blundersense import level
from blundersense.persistence import log_odds, probability

EXPECTED = Path(__file__).parents[1] / "app/tests/judged.json"


def players(count: int, games: int, spread: float, seed: int = 0) -> pl.DataFrame:
    """Simulated players whose true level is known to differ by `spread`."""
    rng = np.random.default_rng(seed)
    size = count * games * 25
    who = np.repeat(np.arange(count), games * 25)
    typical = rng.beta(1, 12, size)
    own = probability(log_odds(typical) + rng.normal(0, spread, count)[who])
    return pl.DataFrame(
        {
            "mover_id": who.astype(np.uint64),
            "game_id": np.repeat(np.arange(count * games), 25).astype(str),
            "date": np.repeat(np.arange(count * games) % games, 25),
            "mover_rating": rng.integers(1000, 2000, count)[who],
            "expected": typical,
            "blunder": rng.random(size) < own,
        }
    )


def test_the_range_holds_as_often_as_it_says():
    found = level.check(players(1500, 30, level.SPREAD))
    # The simulation has no clusters, so the range should be right slightly more than 90%.
    assert 0.88 < found["dealt"]["all"] < 0.95
    assert 0.88 < found["later"]["all"] < 0.95
    assert found["spread"] == pytest.approx(level.SPREAD, abs=0.04)
    assert found["cluster"] == pytest.approx(1, abs=0.05)


def test_the_check_notices_a_range_that_is_too_narrow():
    found = level.check(players(1500, 30, 3 * level.SPREAD))
    assert found["dealt"]["all"] < 0.86


def test_the_numbers_the_app_has_to_reproduce():
    """app/tests/model.unit.ts expects the same numbers for the same player."""
    pairs = json.loads(EXPECTED.read_text()).values()
    white = np.array([(chance, blunder) for chance, side, blunder in pairs if side])
    known = json.loads((EXPECTED.parent / "level.json").read_text())
    assert level.summary(white[:, 0], white[:, 1]) == pytest.approx(known["in the app"], abs=1e-6)
    doubted = level.summary(white[:, 0], white[:, 1], doubt=0.1)
    assert doubted == pytest.approx(known["with a doubt of 0.1"], abs=1e-6)


def test_a_doubt_about_the_model_widens_the_range_and_never_moves_it_away_from_typical():
    rng = np.random.default_rng(0)
    typical = rng.beta(1, 12, 20_000)
    blunder = (rng.random(20_000) < 1.3 * typical).astype(float)
    sure, doubted = (level.summary(typical, blunder, doubt) for doubt in (0.0, 0.1))
    assert 1 < doubted["ratio"] < sure["ratio"]
    assert doubted["low"] < sure["low"]
    assert doubted["high"] - doubted["low"] > sure["high"] - sure["low"]
