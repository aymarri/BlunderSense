from types import SimpleNamespace

import numpy as np
import polars as pl

from blundersense import better, train
from blundersense.persistence import log_odds, probability


def rows(count: int, seed: int = 0) -> tuple[pl.DataFrame, np.ndarray]:
    """Decisions with a known chance of a blunder, 20 to a game."""
    rng = np.random.default_rng(seed)
    chance = rng.beta(1, 9, count)
    frame = pl.DataFrame(
        {
            "game_id": [f"g{i // 20}" for i in range(count)],
            "ply": [i % 20 for i in range(count)],
            "blunder": rng.random(count) < chance,
            "mover_rating": rng.integers(600, 2600, count),
            "clock_s": rng.integers(0, 600, count),
            "speed": rng.choice(["bullet", "blitz", "rapid"], count),
        }
    )
    return frame, chance


def test_the_truth_beats_a_guess_but_not_itself():
    frame, truth = rows(40_000)
    guess = np.full(len(truth), truth.mean())
    assert better.gain(frame, truth, guess)["low"] > 0
    assert better.gain(frame, guess, truth)["high"] < 0
    same = better.gain(frame, truth, truth)
    assert same["low"] <= 0 <= same["high"]


def test_small_bands_join_their_neighbours(monkeypatch):
    monkeypatch.setattr(better, "ENOUGH", 10)
    values = np.repeat([700, 900, 1100, 1300, 1500], [2, 30, 30, 3, 4])
    found = better.groups(values, [600, 800, 1000, 1200, 1400, 1600])
    assert [name for name, _ in found] == ["600 to 999", "1000 to 1599"]
    assert [int(mask.sum()) for _, mask in found] == [32, 37]
    everything = better.groups(values[:3], [600, 800, 1000])
    assert [name for name, _ in everything] == ["600 to 999"]


def test_the_test_knows_an_honest_model_from_a_boaster(monkeypatch, tmp_path):
    frame, truth = rows(120_000)
    frame.with_columns(typical=pl.Series(np.full(len(truth), truth.mean()))).write_parquet(
        tmp_path / "now.parquet"
    )
    monkeypatch.setattr(better, "load", lambda path: pl.read_parquet(path))
    frame.write_parquet(tmp_path / "rows.parquet")
    args = SimpleNamespace(
        rows=tmp_path / "rows.parquet",
        now=tmp_path / "now.parquet",
        folder=tmp_path,
        keep=None,
    )

    def judge(chance):
        return SimpleNamespace(load=lambda _folder: SimpleNamespace(predict=lambda _rows: chance))

    monkeypatch.setattr(better, "Judge", judge(truth))
    good = better.test(args)
    assert good["clearly better"] and good["right in every band"]
    monkeypatch.setattr(better, "Judge", judge(1.3 * truth))
    assert not better.test(args)["right in every band"]


def test_common_ratings_are_thinned_and_rare_ones_kept():
    rating = np.repeat([700, 1500, 2700], [500, 50_000, 10])
    kept = train.level_out(pl.DataFrame({"mover_rating": rating}), plenty=5000)
    counts = dict(kept["mover_rating"].value_counts().iter_rows())
    assert counts[700] == 500 and 4700 < counts[1500] < 5300 and 2700 not in counts


def groups_that_are_off(count: int, off: float, seed: int = 0) -> pl.DataFrame:
    """Every step of ratings at every speed has an error of its own in the model."""
    frame, chance = rows(count, seed)
    rng = np.random.default_rng(seed + 1)
    # One person a game, as in the archive, and at one speed.
    game = np.arange(count) // 20
    rating = rng.integers(600, 2600, count)[game]
    speed = rng.integers(0, 3, count)[game]
    error = rng.normal(0, off, (13, 3))[rating // 200, speed]
    return frame.with_columns(
        mover_id=pl.Series(game),
        mover_rating=pl.Series(rating),
        speed=pl.Series(np.array(["bullet", "blitz", "rapid"])[speed]),
        typical=pl.Series(chance),
        blunder=pl.Series(rng.random(count) < probability(log_odds(chance) + error)),
    )


def test_the_error_of_a_model_is_found_and_makes_the_range_honest():
    frame = groups_that_are_off(1_200_000, 0.12)
    found = better.model_error(frame)
    assert found["groups"] == 30 and 0.08 < found["model error"] < 0.16
    made = better.made_up(frame, found["model error"], 300, count=40)
    assert made["new range holds"] > max(0.87, made["old range holds"])


def test_an_honest_model_gets_next_to_no_error():
    frame = groups_that_are_off(1_200_000, 0)
    assert better.model_error(frame)["model error"] < 0.03
    assert better.made_up(frame, 0.0, 300, count=40)["old range holds"] > 0.87
