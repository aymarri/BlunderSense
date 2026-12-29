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
            "speed": rng.choice(["blitz", "rapid"], count)[game],
            "typical": typical,
            "win_before": np.full(size, 0.6),
            "after_drop": np.where(rng.random(size) < truth, 0.4, 0.02),
        }
    ).with_columns((pl.col("after_drop") >= 0.2).alias("blunder"))


def test_the_line_is_found_again():
    rows = games(8000, shift=0.3, slope=0.9)
    a, b = own.fit_line(rows["typical"].to_numpy(), rows["blunder"].to_numpy().astype(float))
    assert (a, b) == (pytest.approx(0.3, abs=0.06), pytest.approx(0.9, abs=0.03))
    fixed = own.correct(rows["typical"].to_numpy(), (a, b))
    assert fixed.sum() == pytest.approx(rows["blunder"].sum(), rel=1e-6)


def test_the_same_table_twice_is_the_same_everywhere():
    rows = games(400)
    found = own.same_moves(rows, rows)
    assert found["the same"] == found["blunders by Lichess"] == found["blunders by the app"]
    assert found["ours that lose 10 points or more by Lichess"] == 1
    bands = own.shifts(rows, rows, (0.0, 1.0))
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
    found = own.players(rows, half, (0.0, 1.0))
    assert found["players"] == 400
    assert found["games scored by the app"] == 4000
    assert found["levels closer than half the range"] == 1
    # Nobody differs from typical here, so the range is too careful and nearly always right.
    assert found["range holds, app then Lichess"] == found["range holds, Lichess then Lichess"]
    assert found["range holds, app then Lichess"] > 0.9


def test_a_shift_in_unasked_games_is_learned_on_one_half_only():
    fine = own.unasked(games(3000), (0.0, 1.0))
    assert not fine["shift is clearly not zero"]
    same = fine["test half without a shift"]["all"]["ratio"]
    assert fine["test half"]["all"]["ratio"] == pytest.approx(same)
    off = own.unasked(games(6000, shift=0.4), (0.0, 1.0))
    assert off["shift is clearly not zero"]
    assert off["test half without a shift"]["all"]["ratio"] > 1.2
    assert off["test half"]["all"]["ratio"] == pytest.approx(1, abs=0.05)
