import numpy as np
import pytest
import torch

from blundersense import baselines, columns, data, metrics, net


def test_baselines_recover_a_planted_signal(rows_file):
    train, valid = data.split_by_game(data.load(rows_file), 0.25)
    wanted = columns.features("skill", "clock")
    y = valid["blunder"].to_numpy()
    constant = metrics.score(y, baselines.Constant().fit(train, valid).predict(valid))
    for model in [baselines.Logistic(wanted), baselines.Trees(wanted, rounds=80)]:
        result = metrics.score(y, model.fit(train, valid).predict(valid))
        assert result.auc > 0.70
        assert result.log_loss < constant.log_loss


def test_net_shapes_and_learning(rows_file):
    torch.manual_seed(0)
    frame = data.load(rows_file).head(256)
    seen, label = net.seen_in(frame), torch.from_numpy(frame["blunder"].to_numpy()).float()
    assert seen.context.shape == (256, net.CONTEXT)
    assert seen.context.isfinite().all()
    assert (seen.marks.sum(1) <= 3).all()
    model = net.BlunderNet(width=16, blocks=2)
    model.fit_scale(seen.context)
    optimiser = torch.optim.AdamW(model.parameters(), lr=1e-2)
    losses = []
    for _ in range(60):
        loss = torch.nn.functional.binary_cross_entropy_with_logits(model(seen), label)
        optimiser.zero_grad()
        loss.backward()
        optimiser.step()
        losses.append(loss.item())
    assert losses[-1] < 0.3 * losses[0], "should be able to memorise a tiny set"
    assert net.predict(model, frame).shape == (256,)


def test_what_is_left_out_can_be_undone(rows_file):
    frame = data.load(rows_file)
    truth = 1 / (1 + np.exp(1.5 + (frame["mover_rating"].to_numpy() - 1600.0) / 500))
    thinned, offset = net.thin(frame, truth / 4)
    assert thinned["blunder"].sum() == frame["blunder"].sum()
    assert len(thinned) < 0.8 * len(frame)
    # A model of nothing but one number, trained with the offset, finds the true average.
    y = thinned["blunder"].to_numpy()
    calm = thinned["clock_s"].to_numpy() >= 15
    rating = thinned["mover_rating"].to_numpy().astype(float)
    z = -1.5 - (rating - 1600) / 500 + offset
    assert (1 / (1 + np.exp(-z)))[calm].sum() == pytest.approx(y[calm].sum(), rel=0.03)
