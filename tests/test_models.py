import numpy as np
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
    boards, context, label = net.tensors(frame)
    assert context.shape == (256, net.CONTEXT)
    assert context.isfinite().all() and context.abs().max() < 10
    model = net.BlunderNet(width=16, blocks=2)
    optimiser = torch.optim.AdamW(model.parameters(), lr=1e-2)
    losses = []
    for _ in range(60):
        loss = torch.nn.functional.binary_cross_entropy_with_logits(model(boards, context), label)
        optimiser.zero_grad()
        loss.backward()
        optimiser.step()
        losses.append(loss.item())
    assert losses[-1] < 0.3 * losses[0], "should be able to memorise a tiny set"
    assert net.predict(model, frame).shape == (256,)


def test_thinning_correction_restores_the_true_rate(rows_file):
    frame = data.load(rows_file)
    thinned, shift = net.thin_negatives(frame, 0.2)
    rate = thinned["blunder"].mean()
    assert thinned["blunder"].sum() == frame["blunder"].sum()
    corrected = 1 / (1 + np.exp(-(np.log(rate / (1 - rate)) + shift)))
    assert abs(corrected - frame["blunder"].mean()) < 0.01
