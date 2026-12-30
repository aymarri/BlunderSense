import numpy as np
import polars as pl
import pytest

from blundersense import dial

# The network's dial taken at its word: no toning down.
NETWORK_ALONE = {
    "size": 1.0,
    "where": 1.0,
    "harder": 0.0,
    "centre": 0.0,
    "average": {str(p): 0.0 for p in dial.LEVELS[:-1]},
}


def chance(frame: pl.DataFrame, matters: str = "matters") -> np.ndarray:
    """The true blunder chance in a simulated world, for whatever rating the row now has."""
    steps = (frame["mover_rating"].to_numpy().astype(float) - 1600) / 200
    z = frame["difficulty"].to_numpy() - steps * frame[matters].to_numpy()
    return 1 / (1 + np.exp(-z))


def asked(matters: str = "matters"):
    """A model of the simulated world. The network's view of where rating matters can be wrong."""
    return lambda frame: {"together": chance(frame), "network": chance(frame, matters)}


def world(n: int = 250_000, seed: int = 0) -> pl.DataFrame:
    """Rating helps a lot in some positions and hardly at all in others.

    Stronger players also reach harder positions, which hides part of their advantage.
    """
    rng = np.random.default_rng(seed)
    rating = rng.integers(900, 2300, n)
    frame = pl.DataFrame(
        {
            "game_id": [f"g{i // 25}" for i in range(n)],
            "ply": np.arange(n) % 25,
            "mover_rating": rating.astype(np.uint16),
            "opp_rating": (rating + rng.integers(-80, 80, n)).astype(np.uint16),
            "difficulty": rng.normal(-2.0, 1.0, n) + 0.25 * (rating - 1600) / 200,
            "matters": rng.choice([0.05, 0.75], n),
            "shuffled": rng.choice([0.05, 0.75], n),
        }
    )
    return frame.with_columns(pl.Series("blunder", rng.random(n) < chance(frame)))


@pytest.fixture(scope="module")
def simulated():
    return world()


@pytest.fixture(scope="module")
def pairs(simulated):
    return dial.pair_up(dial.score_levels(simulated, asked()))


def test_turning_the_dial_changes_ratings_and_nothing_else(rows_file):
    before = pl.read_parquet(rows_file)
    after = dial.at_rating(before, 1800)
    assert (after["mover_rating"] == 1800).all()
    difference = pl.col("opp_rating").cast(int) - pl.col("mover_rating").cast(int)
    assert after.select(difference).equals(before.select(difference))
    ratings = ["mover_rating", "opp_rating"]
    assert after.drop(ratings).equals(before.drop(ratings))


def test_matching_removes_the_unfairness_of_harder_positions(simulated, pairs):
    truth = pairs["gap"].mean()
    at_1500 = simulated.filter(pl.col("mover_rating").is_between(1500, 1699))["blunder"].mean()
    at_1700 = simulated.filter(pl.col("mover_rating").is_between(1700, 1899))["blunder"].mean()
    assert at_1500 - at_1700 < 0.7 * truth, "a plain comparison underrates the stronger players"
    found = dial.matched_gap(pairs, dial.cells(pairs), rounds=20)
    assert found["predicted"] == pytest.approx(100 * truth, abs=0.05)
    # Four standard errors. A 95% interval would fail this test one time in twenty for no reason.
    assert found["real"] == pytest.approx(100 * truth, abs=0.2)
    assert 0.05 < found["high"] - found["real"] < 0.15


def test_the_gap_is_real_in_the_positions_that_were_picked(pairs):
    chosen = dial.top_share(pairs["gap"].to_numpy(), pairs["pair"].to_numpy(), 0.05)
    found = dial.matched_gap(pairs.filter(pl.Series(chosen)), dial.cells(pairs)[chosen], rounds=10)
    assert found["real"] > 10
    assert found["real"] == pytest.approx(found["predicted"], abs=3)


def test_picking_by_gap_beats_picking_what_is_hard_when_rating_matters_unevenly(pairs):
    cell, group = dial.cells(pairs), pairs["pair"].to_numpy()
    ours = dial.top_share(pairs["gap"].to_numpy(), group, 0.05)
    hardest = dial.top_share(pairs["low"].to_numpy(), group, 0.05)
    found = dial.better_picks(pairs, cell, ours, hardest, rounds=10)
    one_by_one = [
        dial.matched_gap(pairs.filter(pl.Series(rows)), cell[rows], rounds=2)["real"]
        for rows in (ours, hardest)
    ]
    assert found["real"] == pytest.approx(one_by_one[0] - one_by_one[1])
    assert found["low"] > 0
    same = dial.better_picks(pairs, cell, ours, ours, rounds=10)
    assert same["real"] == same["low"] == same["high"] == 0


def test_sharpness_accepts_a_dial_that_knows_where_rating_matters(pairs):
    found = dial.sharpness(pairs, rounds=20)
    assert found["size"]["value"] == pytest.approx(1, abs=0.1)
    assert found["where"]["value"] == pytest.approx(1, abs=0.1)


@pytest.fixture(scope="module")
def misled(simulated):
    """A network that singles out the wrong positions, though it is right on average."""
    return dial.score_levels(simulated, asked("shuffled"))


def test_sharpness_exposes_a_dial_that_singles_out_the_wrong_positions(misled):
    found = dial.sharpness(dial.pair_up(misled, NETWORK_ALONE), rounds=20)
    assert abs(found["where"]["value"]) < 0.15
    assert found["where"]["low"] < 0.05


def test_tuning_silences_a_misled_network_but_keeps_the_average_gap(simulated, pairs, misled):
    assert dial.tune(dial.score_levels(simulated, asked()))["where"] == pytest.approx(1, abs=0.1)
    tuning = dial.tune(misled)
    assert abs(tuning["where"]) < 0.15
    tuned = dial.pair_up(misled, tuning)
    found = dial.matched_gap(tuned, dial.cells(tuned), rounds=2)
    assert found["real"] == pytest.approx(100 * pairs["gap"].mean(), abs=0.2)
    assert found["predicted"] == pytest.approx(found["real"], abs=0.4)


def test_tuning_learns_that_rating_helps_less_in_harder_positions(simulated):
    """The network thinks rating helps equally everywhere. The truth is otherwise."""
    rng = np.random.default_rng(5)

    def truth(frame):
        matters = (0.35 - 0.12 * (frame["difficulty"].to_numpy() + 2)).clip(0, 1)
        return chance(frame.with_columns(pl.Series("matters", matters)))

    def ask(frame):
        flat = frame.with_columns(pl.lit(0.35).alias("matters"))
        # A little noise, since a dial without any variation has no "where" to measure.
        wobble = rng.choice([0.33, 0.37], len(frame))
        return {
            "together": truth(frame),
            "network": chance(flat.with_columns(pl.Series("matters", wobble))),
        }

    blunder = pl.Series("blunder", rng.random(len(simulated)) < truth(simulated))
    tuning = dial.tune(dial.score_levels(simulated.with_columns(blunder), ask), rounds=10)
    assert tuning["harder"] == pytest.approx(-0.12, abs=0.03)
    assert tuning["harder"] < -5 * tuning["errors"]["harder"]


def test_same_board_compares_only_people_who_saw_the_same_thing():
    rng = np.random.default_rng(1)
    boards, each = 400, 60
    n = boards * each
    board = np.repeat(np.arange(boards), each)
    rating = rng.integers(1000, 2200, n)
    frame = pl.DataFrame(
        {
            "game_id": [f"g{i}" for i in range(n)],
            "mover_rating": rating.astype(np.uint16),
            "board": [int(b).to_bytes(32, "little") for b in board],
            "castling": np.zeros(n, np.uint8),
            "ep_file": np.full(n, 255, np.uint8),
            "difficulty": rng.normal(-1, 0.5, boards)[board],
            "matters": np.full(n, 0.4),
        }
    )
    p = chance(frame)
    frame = frame.with_columns(pl.Series("blunder", rng.random(n) < p))
    found = dial.same_board(frame, p)
    assert found["boards"] == boards
    assert 100 < found["points_apart"] < 400
    assert found["real"] > 3
    assert found["low"] < found["predicted"] < found["high"]


def test_top_share_picks_inside_every_group():
    values = np.arange(200.0)
    group = np.repeat([1, 2], 100)
    chosen = dial.top_share(values, group, 0.05)
    assert np.flatnonzero(chosen).tolist() == [*range(95, 100), *range(195, 200)]
