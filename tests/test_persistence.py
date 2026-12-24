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


def test_time_order_puts_every_earlier_date_in_the_first_half():
    days = pl.int_range(pl.len()) // 30 % 28
    rows = simulate(0, 0, players=5).with_columns((20261001 + days).alias("date"))
    rows = persistence.halves(rows, in_time_order=True)
    ends = rows.group_by("mover_id").agg(
        pl.col("date").filter(pl.col("half") == 0).max().alias("last_early"),
        pl.col("date").filter(pl.col("half") == 1).min().alias("first_late"),
    )
    assert (ends["last_early"] <= ends["first_late"]).all()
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
    for result in persistence.study(simulate(0, 0))["forecast"].values():
        assert abs(result["personal_over_typical"]["percent"]) < 0.05
        assert abs(result["themes_over_personal"]["percent"]) < 0.05


def test_forecast_uses_lasting_weaknesses():
    for result in persistence.study(simulate(0.01, 0.04))["forecast"].values():
        assert result["personal_over_typical"]["low"] > 0
        assert result["themes_over_personal"]["low"] > 0


def test_player_id_matches_the_extractor():
    # The Rust test for the same function covers this name.
    assert persistence.player_id("Bob") == persistence.player_id("bob") == 0x4D4419134A0A54


def test_a_generally_weaker_player_has_no_special_theme():
    """Being 30% worse at everything adds more blunders where blunders are common.

    That must not be reported as a special weakness in the difficult positions.
    """
    rng = np.random.default_rng(1)
    rows = simulate(0, 0, players=300)
    n = len(rows)
    slipped = rng.random(n) < 0.2
    expected = np.where(slipped, rng.beta(6, 14, n), rng.beta(2, 40, n))
    general = rng.normal(0, 0.4, 300)[rows["mover_id"].to_numpy()]
    truth = 1 / (1 + np.exp(-persistence.log_odds(expected) - general))
    rows = rows.with_columns(
        pl.Series("prev_opp_drop", np.where(slipped, 0.3, 0.0)),
        pl.Series("expected", expected),
        pl.Series("blunder", rng.random(n) < truth),
    )
    themes = persistence.study(rows)["themes"]
    assert themes["everything"]["excess"]["low"] > 0.5
    found = themes["opponent just slipped"]["relative"]
    assert found["low"] < 0 < found["high"]


def test_joint_fit_recovers_planted_adjustments():
    rng = np.random.default_rng(2)
    size, each = 400, 3000
    players, part = np.repeat(np.arange(size), each), np.tile([0, 1], size * each // 2)
    inside = rng.random(size * each) < 0.3
    z = persistence.log_odds(rng.beta(2, 20, size * each))
    general, special = rng.normal(0, 0.3, size), rng.normal(0, 0.4, size)
    truth = persistence.probability(z + general[players] + special[players] * inside)
    y = (rng.random(size * each) < truth).astype(float)

    own = persistence.theme_variance(y, z, players, part, size, inside)
    assert 0.3 < np.sqrt(own) < 0.5
    always = np.ones(size * each, bool)
    found = persistence.fit_players(y, z, players, size, [always, inside], [0.09, own])
    assert np.corrcoef(found[:, 0], general)[0, 1] > 0.85
    assert np.corrcoef(found[:, 1], special)[0, 1] > 0.80


def test_general_level_does_not_count_as_theme_variance():
    rng = np.random.default_rng(3)
    size, each = 1000, 1000
    players, part = np.repeat(np.arange(size), each), np.tile([0, 1], size * each // 2)
    inside = rng.random(size * each) < 0.3
    z = persistence.log_odds(rng.beta(2, 20, size * each))
    truth = persistence.probability(z + rng.normal(0, 0.3, size)[players])
    y = (rng.random(size * each) < truth).astype(float)
    assert np.sqrt(persistence.theme_variance(y, z, players, part, size, inside)) < 0.12


def test_blunders_that_cluster_in_one_game_are_not_a_weakness():
    """Some games are chaotic for everyone. Two such games must not look like a personal trait."""
    rng = np.random.default_rng(4)
    size, games, moves = 1000, 40, 25
    players = np.repeat(np.arange(size), games * moves)
    game = np.repeat(np.arange(size * games), moves)
    chaos = rng.normal(0, 1.0, size * games)[game]
    inside = rng.random(len(game)) < 0.3
    z = persistence.log_odds(rng.beta(2, 20, len(game)))
    y = (rng.random(len(game)) < persistence.probability(z + chaos * inside)).astype(float)
    own = persistence.theme_variance(y, z, players, game % 2, size, inside)
    assert np.sqrt(own) < 0.15
