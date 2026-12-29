"""The study of when people go wrong: the flags, and that it finds only what was planted."""

import numpy as np
import polars as pl
import pytest

from blundersense import when
from blundersense.persistence import log_odds, probability

PLAYERS, GAMES, MOVES = 400, 40, 24
ME, OTHER = 7, 9


def calendar(*games: tuple) -> pl.DataFrame:
    """Games as (day in June, hour, minute, who won as Me)."""
    lines = [
        {
            "game_id": f"g{i}",
            "date": 20170600 + day,
            "time": 3600 * hour + 60 * minute,
            "white": ME,
            "black": OTHER,
            "base_s": 180,
            "inc_s": 0,
            "result": result,
        }
        for i, (day, hour, minute, result) in enumerate(games)
    ]
    return pl.DataFrame(lines, schema_overrides={"white": pl.UInt64, "black": pl.UInt64})


def test_a_session_ends_after_an_hour_without_a_new_game():
    games = calendar((1, 23, 0, "w"), (1, 23, 50, "b"), (2, 0, 40, "w"), (2, 1, 41, "w"))
    found = when.sessions(games, pl.Series([ME], dtype=pl.UInt64)).sort("start")
    assert found["number"].to_list() == [1, 2, 3, 1]
    assert found["since"].to_list() == [0, 3000, 6000, 0]
    assert found["lost_1"].to_list() == [False, False, True, False]
    # The other player lost the games that White won.
    theirs = when.sessions(games, pl.Series([OTHER], dtype=pl.UInt64)).sort("start")
    assert theirs["lost_1"].to_list() == [False, True, False, False]
    assert theirs["lost_2"].to_list() == [False, False, True, False]


def test_the_day_ends_where_nobody_plays():
    # Plays from 14 to 22 o'clock. Nobody knows when it is night in between, so take the middle.
    games = calendar(*[(day, hour, 0, "w") for day in range(1, 5) for hour in range(14, 23)])
    found = when.sessions(games, pl.Series([ME], dtype=pl.UInt64))
    begin = found["quiet"][0]
    assert begin == 3, "quiet windows can begin at any hour from 23 to 8"
    assert when.middle(np.array([True, False, False, True])) == 3
    assert when.middle(np.ones(24, bool)) == 11
    left = dict(zip(found["hour"], found["left"], strict=True))
    assert left[22] == 4


def decision(**changes) -> pl.DataFrame:
    row = {
        "prev_own_drop": 0.0,
        "prev_opp_drop": 0.0,
        "own_before": None,
        "opp_before": None,
        "win_before": 0.5,
        "own_material": 30,
        "opp_material": 30,
        "clock_s": 100,
        "opp_clock_s": 100,
        "base_s": 180,
        "ply": 30,
    }
    kinds = {name: pl.UInt8 for name in ("own_material", "opp_material")}
    kinds |= {name: pl.UInt16 for name in ("clock_s", "opp_clock_s", "base_s", "ply")}
    kinds |= {name: pl.Float32 for name in when.MORE}
    return pl.DataFrame([row | changes], schema_overrides=kinds)


@pytest.mark.parametrize(
    ("changes", "a", "b"),
    [
        ({}, set(), set()),
        ({"prev_own_drop": 0.1}, {"after your own mistake"}, set()),
        ({"own_before": 0.3}, set(), {"after your own mistake"}),
        ({"own_before": 0.3, "prev_own_drop": 0.2}, {"after your own mistake"}, set()),
        ({"opp_before": 0.3}, set(), {"after the opponent's mistake"}),
        ({"win_before": 0.9}, {"when winning"}, set()),
        ({"win_before": 0.7, "opp_material": 27}, set(), {"when winning"}),
        ({"win_before": 0.3}, {"when losing"}, set()),
        ({"win_before": 0.4, "own_material": 28}, set(), {"when losing"}),
        ({"clock_s": 18}, {"little time"}, set()),
        ({"clock_s": 40}, set(), {"little time"}),
        ({"clock_s": 60}, set(), set()),
        ({"ply": 80}, {"late in a long game"}, set()),
        ({"ply": 79}, set(), {"late in a long game"}),
    ],
)
def test_themes_about_a_decision(changes, a, b):
    packed = decision(**changes).select(when.pack(when.in_game(), when.IN_GAME, 0))
    for expected, column in [(a, "in_a"), (b, "in_b")]:
        found = {name for i, name in enumerate(when.IN_GAME) if packed[column][0] >> i & 1}
        assert found == expected, column


def test_fast_is_compared_with_the_clock_and_with_the_player():
    rows = pl.DataFrame(
        {
            "mover_id": [1] * 5 + [2] * 5,
            "speed": ["blitz"] * 10,
            "ply": pl.Series([20] * 10, dtype=pl.UInt16),
            "base_s": pl.Series([300] * 10, dtype=pl.UInt16),
            "clock_s": pl.Series([200, 200, 200, 200, 100] * 2, dtype=pl.UInt16),
            # The first player usually takes 12 seconds, the second usually none.
            "spent_s": pl.Series([3, 4, 12, 40, 24, 0, 0, 0, 24, 1], dtype=pl.Int16),
        }
    )
    found = when.with_pace(rows)
    assert found["p0_a"].to_list() == [1, 0, 0, 0, 255, 1, 1, 1, 0, 255]
    assert found["p0_b"].to_list() == [1, 1, 0, 0, 255, 1, 1, 1, 0, 255]
    assert found["p1_a"].to_list() == [0, 0, 0, 1, 1, 0, 0, 0, 1, 0]
    assert found["p1_b"].to_list() == [0, 0, 0, 1, 0] + [255] * 5


def test_history_looks_one_move_further_back():
    rows = pl.DataFrame(
        {
            "game_id": ["x"] * 4,
            "ply": pl.Series([10, 11, 12, 14], dtype=pl.UInt16),
            "prev_own_drop": [0.3, 0.0, 0.1, 0.0],
            "prev_opp_drop": [0.0, 0.3, 0.2, 0.0],
        }
    ).with_columns(pl.col("ply").cast(pl.UInt16))
    found = when.with_history(rows)
    assert found["own_before"].to_list() == [None, None, 0.3, 0.1]
    assert found["opp_before"].to_list() == [None, None, 0.0, 0.2]


def table(seed: int = 0) -> tuple[pl.DataFrame, pl.Series]:
    """Studied players against passing opponents. Every theme is there a quarter of the time."""
    rng = np.random.default_rng(seed)
    n = PLAYERS * GAMES * MOVES
    who, game = np.repeat(np.arange(PLAYERS), GAMES * MOVES), np.arange(n) // MOVES
    expected = rng.beta(4, 8, n)
    first, second = np.zeros(n, np.uint32), np.zeros(n, np.uint32)
    for index in range(len(when.SITUATIONS)):
        draw = rng.random(n)
        first |= (draw < 0.25).astype(np.uint32) << index
        second |= ((draw >= 0.25) & (draw < 0.5)).astype(np.uint32) << index
    share = {f"e_{name}": rng.beta(6, 14, n).astype(np.float32) for name in when.PACES}
    rows = pl.DataFrame(
        {
            "game_id": pl.Series(game, dtype=pl.UInt32),
            "date": 20170601 + game % 28,
            "owner": who.astype(np.uint64),
            "side": (np.arange(n) % 2).astype(np.int32),
            "blunder": rng.random(n) < probability(log_odds(expected)),
            "expected": expected.astype(np.float32),
            "in_a": first,
            "in_b": second,
            **share,
        }
    )
    return rows, pl.Series("mover_id", np.arange(PLAYERS), dtype=pl.UInt64)


def run(outcomes: when.Outcomes) -> dict[str, str]:
    rows, studied = table()
    measured = {
        split: when.measure(when.Sides(rows, studied, split != when.SPLITS[0]), outcomes, 1000)
        for split in when.SPLITS
    }
    return {name: found["verdict"] for name, found in when.summarise(measured).items()}


@pytest.mark.parametrize("quick", [0.0, 0.8])
def test_nothing_passes_when_nobody_has_a_special_weakness(quick):
    found = run(when.pretend({}, 3, quick=quick))
    assert set(found.values()) == {"not shown"}, found


def test_planted_weaknesses_are_found_and_nothing_else():
    planted = {"after your own mistake": 0.7, "late in a long session": 0.7, when.PACE[0]: 0.9}
    found = run(when.pretend(planted, 4, quick=0.8))
    assert {name for name, verdict in found.items() if verdict == "passes"} == set(planted), found


def test_fresh_games_need_the_same_marks_in_both_ways_of_halving():
    good = {"players": 400, "own_agreement": 0.4, "low": 0.1}
    assert when.holds_again({"a": good, "b": good})
    for worse in ({"players": 299}, {"own_agreement": 0.32}, {"low": -0.01}):
        assert not when.holds_again({"a": good, "b": good | worse})
