"""Simple models a neural network has to beat before it earns its place."""

from __future__ import annotations

import lightgbm as lgb
import numpy as np
import polars as pl
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import SplineTransformer, StandardScaler


def matrix(frame: pl.DataFrame, columns: list[str]) -> np.ndarray:
    return frame.select(pl.col(columns).cast(pl.Float32)).to_numpy()


class Constant:
    """Always predicts the average blunder rate."""

    def fit(self, train: pl.DataFrame, valid: pl.DataFrame) -> Constant:
        self.rate = float(train["blunder"].mean())
        return self

    def predict(self, frame: pl.DataFrame) -> np.ndarray:
        return np.full(len(frame), self.rate)


class Logistic:
    """Logistic regression on smooth curves of each input."""

    def __init__(self, columns: list[str], max_rows: int = 500_000):
        self.columns = columns
        self.max_rows = max_rows

    def fit(self, train: pl.DataFrame, valid: pl.DataFrame) -> Logistic:
        if len(train) > self.max_rows:
            train = train.sample(self.max_rows, seed=0)
        self.model = make_pipeline(
            StandardScaler(),
            SplineTransformer(n_knots=6, degree=3, knots="uniform", extrapolation="constant"),
            LogisticRegression(max_iter=300),
        )
        self.model.fit(matrix(train, self.columns), train["blunder"].to_numpy())
        return self

    def predict(self, frame: pl.DataFrame) -> np.ndarray:
        return self.model.predict_proba(matrix(frame, self.columns))[:, 1]


class Trees:
    """Gradient boosted trees, usually the strongest model on a plain table."""

    def __init__(self, columns: list[str], rounds: int = 600):
        self.columns = columns
        self.rounds = rounds

    def fit(self, train: pl.DataFrame, valid: pl.DataFrame) -> Trees:
        params = {
            "objective": "binary",
            "learning_rate": 0.08,
            "num_leaves": 63,
            "min_data_in_leaf": 500,
            "feature_fraction": 0.8,
            "bagging_fraction": 0.8,
            "bagging_freq": 1,
            "verbosity": -1,
            "seed": 0,
        }
        train_set = lgb.Dataset(
            matrix(train, self.columns), train["blunder"].to_numpy(), feature_name=self.columns
        )
        valid_set = train_set.create_valid(matrix(valid, self.columns), valid["blunder"].to_numpy())
        self.model = lgb.train(
            params,
            train_set,
            num_boost_round=self.rounds,
            valid_sets=[valid_set],
            callbacks=[lgb.early_stopping(30, verbose=False)],
        )
        return self

    def predict(self, frame: pl.DataFrame) -> np.ndarray:
        return self.model.predict(matrix(frame, self.columns))

    def importance(self) -> dict[str, float]:
        gain = self.model.feature_importance("gain")
        return dict(sorted(zip(self.columns, gain / gain.sum(), strict=True), key=lambda x: -x[1]))
