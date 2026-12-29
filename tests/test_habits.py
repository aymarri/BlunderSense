"""The app and the study must use the same numbers for the two habits."""

import json
import re
from pathlib import Path

import numpy as np
import polars as pl
import pytest

from blundersense import habits
from blundersense.persistence import log_odds, probability

ROOT = Path(__file__).parents[1]


def test_the_app_uses_the_same_numbers():
    source = (ROOT / "app/src/habits.ts").read_text()
    kinds = source.split("const KINDS")[1].split("];")[0]
    spreads = [float(x) for x in re.findall(r"spread: ([\d.]+)", kinds)]
    assert spreads == list(habits.SPREAD.values())
    assert float(re.search(r"CLUSTER = ([\d.]+)", source).group(1)) == habits.CLUSTER["square"]


def test_the_numbers_are_the_measured_ones():
    found = json.loads((ROOT / "reports/app/habits.json").read_text())
    for habit in habits.HABITS:
        players = found[habit]["on_players"]
        assert habits.SPREAD[habit] == pytest.approx(players["spread"], abs=0.006)
        assert habits.CLUSTER[habit] == pytest.approx(players["cluster"], abs=0.006)


def test_the_range_holds_for_players_whose_habit_is_known():
    rng = np.random.default_rng(0)
    players, blunders = 800, 300
    who = np.repeat(np.arange(players), blunders)
    chance = rng.beta(2, 14, len(who))
    own = rng.normal(0, habits.SPREAD["square"], players)
    went = rng.random(len(who)) < probability(log_odds(chance) + own[who])
    rows = pl.DataFrame(
        {
            "mover_id": who,
            "game_id": np.arange(len(who)) // 2,
            "date": 20170601 + np.arange(len(who)) % 50,
            "mover_rating": 1500 + who % 7 * 50,
        }
    )
    found = habits.on_players(chance, went, rows, "square")
    assert found["spread"] == pytest.approx(habits.SPREAD["square"], abs=0.04)
    assert found["dealt"] == pytest.approx(0.9, abs=0.035)
