import json

import numpy as np
import pytest
import torch

from blundersense import columns, data, net, train
from blundersense.judge import Judge, mix, weigh


@pytest.fixture
def folder(rows_file, tmp_path):
    learn, valid = data.split_by_game(data.load(rows_file), 0.25)
    trees = train.fit_trees(learn, valid, columns.everything(), rounds=30)
    trees.model.save_model(tmp_path / "trees.txt")
    train.save(net.BlunderNet(width=8, blocks=1).eval(), tmp_path / "net.pt")
    (tmp_path / "blend.json").write_text(json.dumps([0.1, 0.8, 0.3]))
    return tmp_path, learn, valid


def test_answers_with_trees_and_network_together(folder):
    where, _, valid = folder
    judge = Judge.load(where)
    parts = judge.parts(valid)
    together = mix(parts["trees"], parts["network"], [0.1, 0.8, 0.3])
    np.testing.assert_allclose(judge.predict(valid), together)


def test_finds_the_weights_of_a_blend():
    rng = np.random.default_rng(0)
    a, b = rng.beta(1, 9, 200_000), rng.beta(1, 9, 200_000)
    truth = mix(a, b, [0.2, 0.7, 0.4])
    found = weigh(a, b, rng.random(len(a)) < truth)
    assert found == pytest.approx([0.2, 0.7, 0.4], abs=0.07)


def test_going_on_with_a_network_starts_where_it_was(folder):
    _, learn, valid = folder
    seen = net.seen_in(learn)
    label = torch.from_numpy(learn["blunder"].to_numpy()).float()
    offset = torch.zeros(len(learn))
    first = train.fit(seen, offset, label, valid, width=8, blocks=1, epochs=1, checks=1)
    again = train.fit(seen, offset, label, valid, epochs=0.2, rate=1e-6, start=first, checks=1)
    np.testing.assert_allclose(net.predict(first, valid), net.predict(again, valid), atol=0.02)
