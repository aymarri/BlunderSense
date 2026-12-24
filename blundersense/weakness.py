"""Blunders over expected: which weaknesses are really the player's own?

Counting blunders is misleading. Someone who plays sharp positions in time trouble will blunder
more than someone who trades queens, without being weaker at anything. So compare each player with
what the model expects from a typical player of the same rating, in the same positions, with the
same time left. This is the idea behind expected goals in football.
"""

from __future__ import annotations

import polars as pl

# Situations a coach can name and a player can practise.
THEMES: dict[str, pl.Expr] = {
    "time trouble": pl.col("clock_s") < 20,
    "plenty of time": pl.col("clock_share") > 0.5,
    "endgame": pl.col("pieces_left") <= 4,
    "full board": pl.col("pieces_left") >= 12,
    "piece under attack": pl.col("own_hanging") >= 3,
    "mate threat against you": pl.col("faces_mate_in_1"),
    "in check": pl.col("in_check"),
    "opponent just slipped": pl.col("prev_opp_drop") >= 0.10,
    "after your own mistake": pl.col("prev_own_drop") >= 0.10,
    "clearly winning": pl.col("win_before") >= 0.80,
    "clearly worse": pl.col("win_before") <= 0.35,
}


def excess(rows: pl.DataFrame, by: list[str]) -> pl.DataFrame:
    """Actual minus expected blunders for each group.

    `rows` needs `blunder` and the model's `expected` probability. `excess` is per 100 decisions,
    `noise` is how far that number would wander by luck alone.
    """
    p = pl.col("expected")
    n = pl.len()
    return (
        rows.group_by(by)
        .agg(
            n.alias("decisions"),
            pl.col("blunder").sum().alias("actual"),
            p.sum().alias("expected"),
            (100 * (pl.col("blunder").cast(pl.Float64) - p).sum() / n).alias("excess"),
            (100 * (p * (1 - p)).sum().sqrt() / n).alias("noise"),
        )
        .sort(by)
    )


def spread(table: pl.DataFrame) -> float:
    """How much players truly differ in one theme, as a variance, after removing luck.

    Zero means the differences between players are no bigger than chance would produce.
    """
    if len(table) < 2:
        return 0.0
    weight = 1 / table["noise"] ** 2
    centre = (table["excess"] * weight).sum() / weight.sum()
    chi2 = (weight * (table["excess"] - centre) ** 2).sum()
    scale = weight.sum() - (weight**2).sum() / weight.sum()
    return max(0.0, float((chi2 - (len(table) - 1)) / scale))


def shrink(table: pl.DataFrame, true_variance: float) -> pl.DataFrame:
    """Pulls each estimate toward zero by the share of it that is probably luck."""
    trust = true_variance / (true_variance + pl.col("noise") ** 2)
    return table.with_columns(trust.alias("trust"), (pl.col("excess") * trust).alias("estimate"))
