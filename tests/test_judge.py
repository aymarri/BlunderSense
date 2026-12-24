import numpy as np
import pytest

from blundersense import data, net, train
from blundersense.baselines import Trees
from blundersense.columns import features
from blundersense.evaluate import blend
from blundersense.judge import Judge


@pytest.fixture
def fitted(rows_file, tmp_path):
    learn, valid = data.split_by_game(data.load(rows_file), 0.25)
    path = tmp_path / "net.pt"
    train.save(net.BlunderNet(width=8, blocks=1), -0.5, 0.2, path)
    return Judge.fit(learn, valid, path), learn, valid, path


def test_combines_the_models_exactly_as_the_evaluation_does(fitted):
    judge, learn, valid, path = fitted
    trees = Trees(features()).fit(learn, valid).predict(valid)
    board = net.predict(judge.net, valid, judge.shift)
    both = blend(trees, board, valid["blunder"].to_numpy())
    np.testing.assert_allclose(judge.predict(valid), both(trees, board), atol=1e-9)


def test_survives_saving(fitted, tmp_path):
    judge, _, valid, path = fitted
    judge.save(tmp_path / "judge", path)
    again = Judge.load(tmp_path / "judge")
    np.testing.assert_allclose(again.predict(valid), judge.predict(valid), atol=1e-9)
