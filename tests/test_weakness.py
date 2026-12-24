import numpy as np
import polars as pl

from blundersense import weakness


def players(true_excess, decisions=2000, seed=0):
    """Simulated players who blunder this much more often than expected."""
    rng = np.random.default_rng(seed)
    n = len(true_excess) * decisions
    expected = rng.beta(2, 30, n)
    extra = np.repeat(true_excess, decisions)
    return pl.DataFrame(
        {
            "mover_id": np.repeat(np.arange(len(true_excess)), decisions),
            "expected": expected,
            "blunder": rng.random(n) < np.clip(expected + extra, 0, 1),
        }
    )


def test_finds_a_real_weakness_without_bias():
    table = weakness.excess(players([0.0] * 100 + [0.05] * 100), ["mover_id"])
    typical, weak = table["excess"][:100], table["excess"][100:]
    assert abs(typical.mean()) < 0.2
    assert abs(weak.mean() - 5) < 0.3
    assert (weak > 3 * table["noise"][100:]).mean() > 0.95


def test_noise_matches_the_luck_actually_seen():
    table = weakness.excess(players([0.0] * 400), ["mover_id"])
    assert abs(table["excess"].std() / table["noise"].mean() - 1) < 0.1


def test_hard_positions_alone_are_not_a_weakness():
    rng = np.random.default_rng(1)
    p = np.r_[np.full(5000, 0.02), np.full(5000, 0.20)]
    rows = pl.DataFrame(
        {"mover_id": np.repeat([0, 1], 5000), "expected": p, "blunder": rng.random(10_000) < p}
    )
    table = weakness.excess(rows, ["mover_id"])
    assert table["actual"][1] > 5 * table["actual"][0], "raw counts look damning"
    assert (table["excess"].abs() < 3 * table["noise"]).all(), "but there is no weakness"


def test_spread_is_near_zero_when_everyone_is_equal():
    luck_only = weakness.excess(players(np.zeros(300)), ["mover_id"])
    rng = np.random.default_rng(2)
    varied = weakness.excess(players(rng.normal(0, 0.02, 300)), ["mover_id"])
    assert weakness.spread(luck_only) < 0.1
    assert 2 < weakness.spread(varied) < 6, "true variance is 4"


def test_shrinking_reduces_error():
    rng = np.random.default_rng(3)
    truth = rng.normal(0, 0.01, 400)
    table = weakness.excess(players(truth, decisions=300), ["mover_id"])
    table = weakness.shrink(table, weakness.spread(table))
    raw = np.mean((table["excess"].to_numpy() - 100 * truth) ** 2)
    shrunk = np.mean((table["estimate"].to_numpy() - 100 * truth) ** 2)
    assert shrunk < 0.7 * raw
