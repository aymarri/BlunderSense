"""Scoring for a rare, noisy event.

Accuracy is useless here: predicting "no blunder" every time is right about 19 times in 20.
What matters is whether the probabilities are honest (log loss, calibration) and whether the
risky moments rank above the safe ones (AUC, average precision).
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import asdict, dataclass

import numpy as np
from sklearn.metrics import average_precision_score, roc_auc_score


@dataclass(frozen=True)
class Scores:
    n: int
    rate: float
    log_loss: float
    # Share of the base rate's log loss that the model removes. 0 is useless, 1 is perfect.
    skill: float
    brier: float
    auc: float
    average_precision: float
    calibration_error: float

    def as_dict(self) -> dict[str, float]:
        return asdict(self)


def log_loss(y: np.ndarray, p: np.ndarray) -> float:
    p = np.clip(np.asarray(p, dtype=np.float64), 1e-7, 1 - 1e-7)
    return float(-np.mean(np.where(y, np.log(p), np.log1p(-p))))


def calibration_bins(
    y: np.ndarray, p: np.ndarray, bins: int = 20
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Mean prediction, observed rate and size of equally filled bins."""
    order = np.argsort(p, kind="stable")
    groups = np.array_split(order, min(bins, len(order)))
    predicted = np.array([p[g].mean() for g in groups])
    observed = np.array([y[g].mean() for g in groups])
    return predicted, observed, np.array([len(g) for g in groups])


def calibration_error(y: np.ndarray, p: np.ndarray, bins: int = 20) -> float:
    predicted, observed, size = calibration_bins(y, p, bins)
    return float(np.average(np.abs(predicted - observed), weights=size))


def score(y: np.ndarray, p: np.ndarray) -> Scores:
    y = np.asarray(y, dtype=bool)
    p = np.asarray(p, dtype=np.float64)
    rate = float(y.mean())
    loss = log_loss(y, p)
    base = log_loss(y, np.full(len(y), rate))
    both = 0 < rate < 1
    return Scores(
        n=len(y),
        rate=rate,
        log_loss=loss,
        skill=1 - loss / base if both else float("nan"),
        brier=float(np.mean((p - y) ** 2)),
        auc=float(roc_auc_score(y, p)) if both else float("nan"),
        average_precision=float(average_precision_score(y, p)) if both else float("nan"),
        calibration_error=calibration_error(y, p),
    )


def balanced_accuracy(y: np.ndarray, p: np.ndarray, threshold: float) -> float:
    """Accuracy on an even mix of blunders and non blunders, as the Maia paper reports it."""
    y = np.asarray(y, dtype=bool)
    flagged = np.asarray(p) >= threshold
    return float((flagged[y].mean() + (~flagged[~y]).mean()) / 2)


def bootstrap_by_game(
    games: np.ndarray,
    statistic: Callable[[np.ndarray], float],
    rounds: int = 200,
    seed: int = 0,
) -> tuple[float, float]:
    """95% interval that resamples whole games, since moves within a game are not independent.

    `statistic` receives row indices.
    """
    _, game_index = np.unique(games, return_inverse=True)
    order = np.argsort(game_index, kind="stable")
    starts = np.searchsorted(game_index[order], np.arange(game_index.max() + 2))
    rng = np.random.default_rng(seed)
    n_games = len(starts) - 1
    values = []
    for _ in range(rounds):
        picked = rng.integers(0, n_games, n_games)
        lengths = starts[picked + 1] - starts[picked]
        offsets = np.arange(lengths.sum()) - np.repeat(np.cumsum(lengths) - lengths, lengths)
        values.append(statistic(order[np.repeat(starts[picked], lengths) + offsets]))
    low, high = np.percentile(values, [2.5, 97.5])
    return float(low), float(high)
