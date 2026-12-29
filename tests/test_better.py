from types import SimpleNamespace

import numpy as np
import polars as pl

from blundersense import better, train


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
        rows=tmp_path / "rows.parquet", now=tmp_path / "now.parquet", folder=tmp_path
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
