import numpy as np
import polars as pl
import pytest


def make_rows(n: int, seed: int = 0) -> pl.DataFrame:
    """Rows with the extractor's columns and a known link from rating and clock to blunders."""
    rng = np.random.default_rng(seed)
    rating = rng.integers(800, 2400, n)
    clock = rng.integers(0, 180, n)
    log_odds = -1.5 - (rating - 1600) / 500 + 1.5 * (clock < 15)
    blunder = rng.random(n) < 1 / (1 + np.exp(-log_odds))
    boards = rng.integers(0, 13, (n, 64), dtype=np.uint8)
    packed = boards[:, 0::2] | (boards[:, 1::2] << 4)
    small = {
        name: rng.integers(0, 10, n).astype(np.uint8)
        for name in [
            "legal_moves",
            "legal_captures",
            "legal_checks",
            "own_material",
            "opp_material",
            "pieces_left",
            "own_hanging",
            "opp_hanging",
        ]
    }
    flags = {
        name: rng.random(n) < 0.1
        for name in ["in_check", "has_mate_in_1", "faces_mate_in_1", "eval_is_mate"]
    }
    return pl.DataFrame(
        {
            "game_id": [f"g{i // 20}" for i in range(n)],
            "ply": rng.integers(10, 90, n).astype(np.uint16),
            "mover_id": rng.integers(0, 50, n).astype(np.uint64),
            "mover_rating": rating.astype(np.uint16),
            "opp_rating": (rating + rng.integers(-100, 100, n)).astype(np.uint16),
            "base_s": np.full(n, 180, np.uint16),
            "inc_s": np.zeros(n, np.uint16),
            "clock_s": clock.astype(np.uint16),
            "opp_clock_s": rng.integers(0, 180, n).astype(np.uint16),
            "win_before": rng.uniform(0.05, 1, n).astype(np.float32),
            "prev_opp_drop": rng.uniform(0, 0.2, n).astype(np.float32),
            "prev_own_drop": rng.uniform(0, 0.2, n).astype(np.float32),
            "board": [row.tobytes() for row in packed],
            "castling": rng.integers(0, 16, n).astype(np.uint8),
            "after_drop": np.where(blunder, 0.3, 0.01).astype(np.float32),
            **small,
            **flags,
        }
    )


@pytest.fixture
def rows_file(tmp_path):
    path = tmp_path / "rows.parquet"
    make_rows(20_000).write_parquet(path)
    return path
