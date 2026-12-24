import numpy as np
import pytest

from blundersense import metrics


@pytest.fixture
def honest():
    rng = np.random.default_rng(0)
    p = rng.beta(1, 15, 100_000)
    return rng.random(len(p)) < p, p


def test_base_rate_has_no_skill(honest):
    y, _ = honest
    result = metrics.score(y, np.full(len(y), y.mean()))
    assert result.skill == pytest.approx(0, abs=1e-9)
    assert result.auc == pytest.approx(0.5)


def test_calibration_error_spots_overconfidence(honest):
    y, p = honest
    assert metrics.calibration_error(y, p) < 0.005
    assert metrics.calibration_error(y, np.clip(2 * p, 0, 1)) > 0.05


def test_true_probabilities_beat_distorted_ones(honest):
    y, p = honest
    assert metrics.score(y, p).log_loss < metrics.score(y, p**0.5).log_loss


def test_balanced_accuracy_ignores_how_rare_blunders_are():
    y = np.array([True] + [False] * 99)
    assert metrics.balanced_accuracy(y, np.zeros(100), 0.5) == 0.5
    assert metrics.balanced_accuracy(y, y.astype(float), 0.5) == 1.0


def test_game_bootstrap_is_wider_when_games_are_correlated():
    rng = np.random.default_rng(0)
    games = np.repeat(np.arange(200), 50)
    values = np.repeat(rng.normal(size=200), 50)

    def width(ids):
        low, high = metrics.bootstrap_by_game(ids, lambda i: values[i].mean())
        return high - low

    assert width(games) > 4 * width(np.arange(len(values)))
