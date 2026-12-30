"""Loading, labelling and splitting the extracted table."""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path

import numpy as np
import polars as pl

# A blunder throws away at least 20 points of win probability.
#
# Lichess's own "??" uses pawns instead: a loss of 3.00 or more. That marks dropping from +9 to +6
# as a blunder even though the game is still won. Of the round thresholds, 20 points agrees best
# with "??", and most of the disagreements are in games that were already decided.
BLUNDER = 0.20
# The Maia papers use 10 points, so results at this threshold can be compared with theirs.
MAIA_BLUNDER = 0.10

SPEEDS = ["ultrabullet", "bullet", "blitz", "rapid", "classical"]


def speed() -> pl.Expr:
    """Lichess speed category, from the expected length of a 40 move game."""
    seconds = pl.col("base_s").cast(pl.Int32) + 40 * pl.col("inc_s").cast(pl.Int32)
    return (
        pl.when(seconds < 30)
        .then(pl.lit("ultrabullet"))
        .when(seconds < 180)
        .then(pl.lit("bullet"))
        .when(seconds < 480)
        .then(pl.lit("blitz"))
        .when(seconds < 1500)
        .then(pl.lit("rapid"))
        .otherwise(pl.lit("classical"))
    )


def load(
    paths: Path | str | Sequence[Path | str],
    *,
    threshold: float = BLUNDER,
    speeds: Sequence[str] = ("bullet", "blitz", "rapid"),
    movers: pl.Series | None = None,
    games: pl.Series | None = None,
) -> pl.DataFrame:
    """Reads extracted rows and adds the label.

    Positions where a blunder is impossible are dropped. Someone with a 5% chance of winning
    cannot lose 20 points of it, so keeping those rows would hand every model free credit for
    knowing that lost positions stay lost.

    `movers` keeps only decisions made by those players, `games` only those games.
    """
    frame = (
        pl.scan_parquet(paths)
        .with_columns(
            speed().alias("speed"),
            (pl.col("clock_s") / pl.col("base_s").clip(lower_bound=1))
            .cast(pl.Float32)
            .alias("clock_share"),
            (pl.col("after_drop") >= threshold).alias("blunder"),
        )
        .filter(pl.col("speed").is_in(list(speeds)), pl.col("win_before") >= threshold)
    )
    if movers is not None:
        frame = frame.filter(pl.col("mover_id").is_in(movers.implode()))
    if games is not None:
        frame = frame.filter(pl.col("game_id").is_in(games.implode()))
    return frame.collect(engine="streaming")


def split_by_game(frame: pl.DataFrame, share: float, seed: int = 0) -> tuple[pl.DataFrame, ...]:
    """Splits so that no game lands on both sides.

    Neighbouring positions in a game are near copies of each other. A random split over rows
    would leak the answer.
    """
    bucket = pl.col("game_id").hash(seed=seed) % 10_000
    held_out = bucket < round(share * 10_000)
    return frame.filter(~held_out), frame.filter(held_out)


def unpack_boards(packed: np.ndarray) -> np.ndarray:
    """`(n, 32)` packed bytes to `(n, 64)` piece codes, a1 first, from the mover's side."""
    boards = np.empty((len(packed), 64), dtype=np.uint8)
    boards[:, 0::2] = packed & 0xF
    boards[:, 1::2] = packed >> 4
    return boards


def boards_of(frame: pl.DataFrame, column: str = "board") -> np.ndarray:
    """The packed board column, or another one like it, as a `(n, 32)` byte array."""
    joined = b"".join(frame[column].to_list())
    return np.frombuffer(joined, dtype=np.uint8).reshape(-1, 32)
