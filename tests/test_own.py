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
    a, b, c, d = own.fit(rows)
    assert (a, b) == (pytest.approx(0.3, abs=0.06), pytest.approx(-0.1, abs=0.03))
    assert c == pytest.approx(0, abs=0.03)
    assert d == pytest.approx(0, abs=0.05)
    assert own.correct(rows, (a, b, c, d)).sum() == pytest.approx(rows["blunder"].sum(), rel=1e-6)


def test_ratings_below_1500_do_not_wrap_around():
    rows = games(10).with_columns(pl.lit(1100).cast(pl.UInt16).alias("mover_rating"))
    change = own.correct(rows, (0.0, 0.0, 0.5, 0.0))
    assert log_odds(change) == pytest.approx(log_odds(rows["typical"].to_numpy()) - 0.5)


def test_two_changes_in_a_row_are_one():
    rows = games(50)
    first, then = (0.1, -0.05, -0.04, 0.07), (-0.2, 0.03, 0.02, -0.05)
    x = own.inputs(rows, first)
    step = probability(x[:, 1] + x @ np.array(then))
    assert own.correct(rows, own.both(first, then)) == pytest.approx(step)


def test_bullet_has_a_part_of_its_own():
    rows = games(4000)
    # Every other blunder in bullet goes unseen.
    unseen = (pl.col("speed") == "bullet") & (pl.int_range(pl.len()) % 2 == 0)
    fewer = rows.with_columns(blunder=pl.col("blunder") & ~unseen)
    *_, d = own.fit(fewer)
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


def test_a_shift_in_unasked_games_is_learned_on_one_half_only():
    fine = own.unasked(games(3000), own.NONE)
    assert not fine["shift is clearly not zero"]
    same = fine["test half without it"]["all"]["ratio"]
    assert fine["test half"]["all"]["ratio"] == pytest.approx(same)
    off = own.unasked(games(6000, shift=0.4), own.NONE)
    assert off["shift is clearly not zero"]
    assert off["test half without it"]["all"]["ratio"] > 1.2
    assert off["test half"]["all"]["ratio"] == pytest.approx(1, abs=0.05)


def test_picked_games_belong_to_one_player_and_are_dealt_in_turn():
    def game(white: str, black: str, at: int) -> str:
        return (
            f'[Event "Rated Blitz game"]\n[Site "https://lichess.org/{white}{black}{at:02}"]\n'
            f'[White "{white}"]\n[Black "{black}"]\n[UTCDate "2026.09.01"]\n'
            f'[UTCTime "10:{at:02}:00"]\n\n1. e4 e5 1-0\n'
        )

    # Ann has five games, and the one against Ben is nobody's. Ben has too few of his own.
    text = "\n".join(
        [game("ann", "cat", 1), game("cat", "ann", 2), game("ann", "ben", 3)]
        + [game("ann", "dan", 4), game("eve", "ann", 5), game("ben", "cat", 6)]
    )
    wanted = {own.player_id("ann"), own.player_id("ben")}
    found = own.pick(text, wanted, count=10, most=4)
    assert found["sides"] == [
        "anncat01 white",
        "catann02 black",
        "anndan04 white",
        "eveann05 black",
    ]
    assert [g.split("lichess.org/")[1][:8] for g in found["scored"]] == ["anncat01", "anndan04"]
    assert len(found["all"]) == 4
