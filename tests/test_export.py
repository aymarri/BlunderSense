"""The browser reads what `export` writes, so rounding and folding must not change any answer.

That the two sides then agree on real games is tested in app/tests/model.unit.ts.
"""

import json
import struct

import numpy as np
import polars as pl
import pytest
import torch

from blundersense import columns, data, export, net, train
from blundersense.judge import Judge


@pytest.fixture
def judge(rows_file):
    learn, valid = data.split_by_game(data.load(rows_file), 0.25)
    trees = train.fit_trees(learn, valid, columns.everything(), rounds=30)
    return Judge(trees, net.BlunderNet(width=8, blocks=1).eval(), [-0.1, 0.7, 0.4])


def test_rounded_thresholds_keep_every_decision():
    rng = np.random.default_rng(0)
    exact = rng.normal(size=5000) * 10.0 ** rng.integers(-6, 6, 5000)
    small = export.not_above(exact)
    assert small.dtype == np.float32
    assert (small <= exact).all()
    # The two inputs nearest to a threshold are the ones that could change sides.
    for near in (small, np.nextafter(small, np.float32(np.inf))):
        np.testing.assert_array_equal(near <= exact, near <= small)


def test_folding_the_normalisation_into_the_convolution_changes_nothing():
    torch.manual_seed(0)
    conv, norm = torch.nn.Conv2d(3, 5, 3, padding=1, bias=False), torch.nn.BatchNorm2d(5)
    norm.running_mean.normal_()
    norm.running_var.uniform_(0.5, 2)
    norm.eval()
    numbers = np.frombuffer(export.conv_bytes(conv, norm), "<f2").astype(np.float32)
    weight = torch.from_numpy(numbers[:-5]).reshape(3, 3, 3, 5).permute(3, 2, 0, 1)
    board = torch.randn(2, 3, 8, 8)
    folded = torch.nn.functional.conv2d(board, weight, torch.from_numpy(numbers[-5:]), padding=1)
    torch.testing.assert_close(folded, norm(conv(board)), atol=5e-3, rtol=5e-3)


def test_the_file_starts_with_what_the_reader_expects(judge):
    whole = export.model_bytes(judge)
    assert whole[:4] == b"BSM2"
    *numbers, trees = struct.unpack("<3fI", whole[4:20])
    np.testing.assert_allclose(numbers, judge.weights, rtol=1e-6)
    assert trees == judge.trees.model.num_trees()


def test_expected_numbers_cover_every_decision(judge, rows_file, tmp_path):
    whole = pl.read_parquet(rows_file).with_columns(pl.lit(True).alias("white_to_move"))
    whole.write_parquet(path := tmp_path / "sided.parquet")
    found = json.loads(export.expected(judge, path))
    rows = data.load(path)
    assert len(found) == rows.select("game_id", "ply").n_unique()
    assert all(0 < chance < 1 for chance, _, _ in found.values())
