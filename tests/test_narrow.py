"""The stage 5 study must not see weaknesses that are not there, and must see those that are."""

import re
from pathlib import Path

import numpy as np
import polars as pl
import pytest

from blundersense import narrow
from blundersense.persistence import log_odds, probability

PLAYERS, GAMES, MOVES = 400, 40, 24
FORK = "knight fork to find"


def bit(name: str, among: list[str]) -> int:
    return 1 << among.index(name)


def table(seed: int = 0, shared_sd: float = 0.0) -> tuple[pl.DataFrame, pl.Series]:
    """Studied players against passing opponents, with one theme on the board a third of the time.

    `shared_sd` makes the theme harder or easier in all games of a player, for both sides alike, as
    a favourite opening would.
    """
    rng = np.random.default_rng(seed)
    n = PLAYERS * GAMES * MOVES
    who = np.repeat(np.arange(PLAYERS), GAMES * MOVES)
    game = np.arange(n) // MOVES
    mine = np.arange(n) % 2 == 0
    inside = rng.random(n) < 1 / 3
    expected = rng.beta(4, 8, n)
    shift = inside * rng.normal(0, shared_sd, PLAYERS)[who]
    blunder = rng.random(n) < probability(log_odds(expected) + shift)
    share = np.where(blunder, 0.3, np.nan).astype(np.float32)
    me, them = who.astype(np.uint64), (10**6 + game).astype(np.uint64)
    rows = pl.DataFrame(
        {
            "game_id": game.astype(str),
            "date": 20170601 + game % 28,
            "mover_id": np.where(mine, me, them),
            "opp_id": np.where(mine, them, me),
            "blunder": blunder,
            "situations": (inside * bit(FORK, narrow.SITUATIONS)).astype(np.uint32),
            "after_ways": (blunder & (rng.random(n) < 0.3)).astype(np.uint32),
            "expected": expected.astype(np.float32),
            **{f"w{i}": share for i in range(len(narrow.WAYS))},
        }
    )
    return rows, pl.Series("mover_id", np.arange(PLAYERS), dtype=pl.UInt64)


def run(rows, studied, outcomes, rounds=1000) -> dict:
    split = {name: narrow.Sides(rows, studied, name != narrow.SPLITS[0]) for name in narrow.SPLITS}
    measured = {name: narrow.measure(sides, outcomes, rounds) for name, sides in split.items()}
    return narrow.summarise(measured)


def test_the_theme_lists_match_the_extractor():
    source = (Path(__file__).parents[1] / "extractor/src/themes.rs").read_text()
    for name in ["SITUATIONS", "WAYS"]:
        block = re.search(rf"pub const {name}: \[&str; \d+\] = \[(.*?)\];", source, re.S)
        assert re.findall(r'"([^"]+)"', block.group(1)) == getattr(narrow, name)


def test_no_theme_passes_when_players_only_differ_in_general():
    found = run(*table(), narrow.pretend({}, seed=3))
    verdicts = {name: f["verdict"] for name, f in found.items() if name in narrow.THEMES}
    assert not {"passes", "too faint"} & set(verdicts.values()), verdicts
    assert found["general level"]["alternating"]["own_agreement"] > 0.5


def test_a_planted_weakness_is_found_and_only_that_one():
    found = run(*table(), narrow.pretend({FORK: 0.7, "ignored threat": 0.7}, seed=4))
    passed = {name for name, f in found.items() if f["verdict"] in ("passes", "too faint")}
    assert passed == {FORK, "ignored threat"}
    assert found[FORK]["alternating"]["true_spread"] == pytest.approx(0.7, abs=0.2)


def test_a_habit_of_the_positions_is_not_a_habit_of_the_player():
    """Both sides find the theme harder in this player's games, so it says nothing about them."""
    rows, studied = table(shared_sd=0.7)
    found = run(rows, studied, narrow.recorded)[FORK]
    assert found["alternating"]["both_halves"] > 0.4
    assert found["alternating"]["opponents"] > 0.4
    assert found["verdict"] == "not shown"


def test_the_pass_mark():
    def found(own, low, players=500):
        return {"players": players, "own_agreement": own, "low": low}

    good = found(0.5, 0.3)
    assert narrow.verdict({"a": good, "b": good}) == "passes"
    assert narrow.verdict({"a": good, "b": found(0.2, 0.1)}) == "too faint"
    assert narrow.verdict({"a": good, "b": found(0.4, -0.1)}) == "not shown"
    assert narrow.verdict({"a": good, "b": {"players": 12}}) == "too rare"


def test_a_faint_theme_must_beat_what_luck_alone_can_do():
    def found(own):
        return {"players": 500, "own_agreement": own, "low": 0.01, "high": 0.3}

    luck = {"a": 0.12, "b": 0.10}
    assert narrow.verdict({"a": found(0.15), "b": found(0.14)}, luck) == "too faint"
    assert narrow.verdict({"a": found(0.15), "b": found(0.09)}, luck) == "not shown"

    run = {name: found(0.0) for name in narrow.THEMES}
    runs = [{**run, "weak back rank": found(own)} for own in (0.05, 0.12)]
    by_luck = {"a": narrow.highest_by_luck([*runs, {**run, "weak back rank": {"players": 3}}])}
    assert by_luck["a"]["weak back rank"] == 0.12
    faint = narrow.summarise({"a": {"general level": {}, **runs[1]}}, by_luck)
    assert faint["weak back rank"]["verdict"] == "not shown"


def test_details_are_read_off_the_row(rows_file):
    rows = pl.read_parquet(rows_file).head(50)
    boards = narrow.unpack_boards(narrow.boards_of(rows))
    rows = rows.with_columns(pl.Series("situations", np.arange(50, dtype=np.uint32)))
    found = narrow.with_details(rows)
    assert found["own_q"].to_list() == (boards == 5).sum(1).tolist()
    assert found["opp_n"].to_list() == (boards == 8).sum(1).tolist()
    assert found["s1"].to_list() == [i // 2 % 2 for i in range(50)]
    assert "after_ways" not in narrow.FEATURES
