import numpy as np
import polars as pl
from test_dial import asked, chance, world

from blundersense import dial, reasons


def test_finds_the_real_reason_and_not_the_one_that_only_makes_positions_harder():
    frame = world(150_000, seed=3)
    rng = np.random.default_rng(4)
    checked, crowded = rng.random(len(frame)) < 0.5, rng.random(len(frame)) < 0.5
    # Rating helps more when in check. A crowded board is harder, but equally so for everyone.
    frame = frame.with_columns(
        pl.Series("in_check", checked),
        pl.Series("crowded", crowded),
        pl.Series("matters", np.where(checked, 0.6, 0.2)),
        pl.Series("difficulty", frame["difficulty"].to_numpy() + 0.8 * crowded),
    )
    frame = frame.with_columns(pl.Series("blunder", rng.random(len(frame)) < chance(frame)))
    # A network that has no idea, apart from noise.
    guess = pl.Series("shuffled", rng.choice([0.38, 0.42], len(frame)))
    scored = dial.score_levels(frame.with_columns(guess), asked("shuffled"))
    tried = {"in check": pl.col("in_check"), "crowded": pl.col("crowded")}
    found = reasons.explain(scored, tried)
    assert next(iter(found)) == "in check"
    assert found["in check"]["sureness"] > 8
    assert 0.15 < found["in check"]["worth"] < 0.25, "half of the true difference of 0.4"
    assert abs(found["crowded"]["sureness"]) < 3
