import numpy as np
import polars as pl

from blundersense import persistence


def simulate(player_sd: float, endgame_sd: float, players=150, games=60, seed=0) -> pl.DataFrame:
    """Players whose true blunder rate differs from expected overall and in endgames."""
    rng = np.random.default_rng(seed)
    n = players * games * 30
    who = np.repeat(np.arange(players), games * 30)
    pieces = rng.integers(0, 15, n)
    expected = rng.beta(2, 25, n)
    truth = (
        expected
        + rng.normal(0, player_sd, players)[who]
        + rng.normal(0, endgame_sd, players)[who] * (pieces <= 4)
    )
    return pl.DataFrame(
        {
            "mover_id": who.astype(np.uint64),
            "game_id": [f"{i // 30}" for i in range(n)],
            "date": np.full(n, 20261001),
            "expected": expected,
            "blunder": rng.random(n) < np.clip(truth, 0, 1),
            "pieces_left": pieces,
            "clock_s": np.full(n, 100),
            "clock_share": np.full(n, 0.3),
            "win_before": np.full(n, 0.5),
            "prev_opp_drop": np.zeros(n),
            "prev_own_drop": np.zeros(n),
            "own_hanging": np.zeros(n),
            "faces_mate_in_1": np.zeros(n, bool),
            "in_check": np.zeros(n, bool),
        }
    )


def test_halves_never_split_a_game():
    rows = persistence.halves(simulate(0, 0, players=5))
    assert rows.group_by("mover_id", "game_id").agg(pl.col("half").n_unique())["half"].max() == 1
    assert 0.4 < rows["half"].mean() < 0.6


def test_no_false_alarm_when_players_are_identical():
    results = persistence.study(simulate(0, 0))
    for theme in ["everything", "endgame"]:
        found = results["themes"][theme]["excess"]
        assert found["low"] < 0 < found["high"]


def test_detects_a_lasting_endgame_weakness():
    themes = persistence.study(simulate(0.01, 0.04))["themes"]
    assert themes["endgame"]["relative"]["low"] > 0.2
    assert 2.5 < themes["endgame"]["true_spread"] < 5.5


def test_forecast_gains_nothing_from_identical_players():
    result = persistence.study(simulate(0, 0))["forecast"]
    assert abs(result["personal_over_typical"]["percent"]) < 0.05
    assert abs(result["themes_over_personal"]["percent"]) < 0.05


def test_forecast_uses_lasting_weaknesses():
    result = persistence.study(simulate(0.01, 0.04))["forecast"]
    assert result["personal_over_typical"]["low"] > 0
    assert result["themes_over_personal"]["low"] > 0


def test_player_id_matches_the_extractor():
    # The Rust test for the same function covers this name.
    assert persistence.player_id("Bob") == persistence.player_id("bob") == 0x4D4419134A0A54
