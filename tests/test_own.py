import numpy as np
import polars as pl
import pytest

from blundersense import own
from blundersense.persistence import log_odds, probability


def games(count: int, seed: int = 0, shift: float = 0.0, slope: float = 1.0) -> pl.DataFrame:
    """Simulated decisions, 25 for each game and 20 games for each player."""
    rng = np.random.default_rng(seed)
    size = count * 25
    typical = rng.beta(1, 12, size)
    truth = probability(shift + slope * log_odds(typical))
    game = np.repeat(np.arange(count), 25)
    return pl.DataFrame(
        {
            "game_id": game.astype(str),
            "ply": np.tile(np.arange(25), count).astype(np.uint16),
            "mover_id": (game // 20).astype(np.uint64),
            "mover_rating": rng.integers(800, 2400, count)[game],
            "clock_s": rng.integers(0, 400, size),
            "speed": rng.choice(["bullet", "blitz", "rapid"], count)[game],
            "typical": typical,
            "win_before": np.full(size, 0.6),
            "after_drop": np.where(rng.random(size) < truth, 0.4, 0.02),
        }
    ).with_columns((pl.col("after_drop") >= 0.2).alias("blunder"))


def test_a_change_is_found_again():
    rows = games(8000, shift=0.3, slope=0.9)
    a, b, c, d, e = own.fit(rows)
    assert (a, b) == (pytest.approx(0.3, abs=0.06), pytest.approx(-0.1, abs=0.03))
    assert c == pytest.approx(0, abs=0.03)
    assert d == pytest.approx(0, abs=0.05)
    assert e == pytest.approx(0, abs=0.15)
    assert own.correct(rows, (a, b, c, d, e)).sum() == pytest.approx(
        rows["blunder"].sum(), rel=1e-6
    )


def test_ratings_below_1500_do_not_wrap_around():
    rows = games(10).with_columns(pl.lit(1100).cast(pl.UInt16).alias("mover_rating"))
    change = own.correct(rows, (0.0, 0.0, 0.5, 0.0, 0.0))
    assert log_odds(change) == pytest.approx(log_odds(rows["typical"].to_numpy()) - 0.5)


def test_bullet_has_a_part_of_its_own():
    rows = games(4000)
    # Every other blunder in bullet goes unseen.
    unseen = (pl.col("speed") == "bullet") & (pl.int_range(pl.len()) % 2 == 0)
    fewer = rows.with_columns(blunder=pl.col("blunder") & ~unseen)
    *_, d, _ = own.fit(fewer)
    assert d < -0.5
    slow = fewer.filter(pl.col("speed") != "bullet")
    assert own.fit(slow)[3] == pytest.approx(0, abs=1e-6)


def test_only_the_side_that_got_a_second_look_counts():
    rows = games(3).with_columns(white_to_move=pl.col("ply") % 2 == 0)
    left = own.looked_at(rows, pl.DataFrame({"game_id": ["1"], "white_to_move": [True]}))
    assert left.filter(pl.col("game_id") == "1")["white_to_move"].all()
    assert len(left.filter(pl.col("game_id") != "1")) == 50


def test_the_same_table_twice_is_the_same_everywhere():
    rows = games(400)
    found = own.same_moves(rows, rows)
    assert found["the same"] == found["blunders by Lichess"] == found["blunders by the app"]
    assert found["ours that lose 10 points or more by Lichess"] == 1
    bands = own.shifts(rows, rows, own.NONE)
    assert all(band["own against lichess"] == pytest.approx(1) for band in bands.values())


def test_single_moves_are_compared_on_the_same_move():
    theirs, ours = games(200, seed=1), games(200, seed=1)
    ours = ours.with_columns(
        # Half of our blunders are nonsense, and none of theirs is missed.
        pl.when((pl.col("ply") == 3) & ~pl.col("blunder"))
        .then(0.4)
        .otherwise("after_drop")
        .alias("after_drop")
    ).sample(fraction=1, shuffle=True, seed=1)
    found = own.same_moves(theirs, ours)
    extra = found["blunders by the app"] - found["blunders by Lichess"]
    assert extra > 100
    assert found["the same"] == found["blunders by Lichess"]
    right = found["the same"] / found["blunders by the app"]
    assert found["ours that lose 10 points or more by Lichess"] == pytest.approx(right)
    assert found["Lichess losses of 30 points or more that we call a blunder"] == 1


def test_players_are_measured_on_one_half_and_checked_on_the_other():
    rows = games(8000)
    half = rows.filter(pl.col("game_id").cast(int) % 2 == 0)
    found = own.players(rows, half, own.NONE)
    assert found["players"] == 400
    assert found["games scored by the app"] == 4000
    assert found["levels closer than half the range"] == 1
    # Nobody differs from typical here, so the range is too careful and nearly always right.
    assert found["range holds, app then Lichess"] == found["range holds, Lichess then Lichess"]
    assert found["range holds, app then Lichess"] > 0.9


def test_only_the_part_for_short_time_is_learned_from_unasked_games():
    def fewer_in_a_hurry(rows):
        hurry = np.maximum(0, 1 - rows["clock_s"].to_numpy() / 30)
        chance = probability(log_odds(rows["typical"].to_numpy()) - 0.8 * hurry)
        seen = np.random.default_rng(3).random(len(rows)) < chance
        return rows.with_columns(blunder=pl.Series(seen))

    change = (0.0, 0.0, 0.0, 0.0, -0.1)
    learn, test = (fewer_in_a_hurry(games(12_000, seed=seed)) for seed in (1, 2))
    found = own.unasked(learn, test, change)
    assert found["change"] == (*change[:4], pytest.approx(-0.8, abs=0.15))
    assert found["without it"]["clock 0 to 10"]["ratio"] < 0.8
    assert found["test"]["clock 0 to 10"]["ratio"] == pytest.approx(1, abs=0.08)
    assert found["test"]["clock 60 to 180"] == found["without it"]["clock 60 to 180"]
