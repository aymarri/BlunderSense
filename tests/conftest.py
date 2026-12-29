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
            "own_slips",
            "opp_slips",
            "last_took",
            "take_back",
            "best_moves",
            "bad_moves",
            "threat",
            "threats",
            "own_pinned",
            "opp_pinned",
            "own_king_attacks",
            "opp_king_attacks",
            "own_passed",
            "opp_passed",
        ]
    }
    flags = {
        name: rng.random(n) < 0.1
        for name in [
            "in_check",
            "has_mate_in_1",
            "faces_mate_in_1",
            "eval_is_mate",
            "own_boxed_in",
            "opp_boxed_in",
        ]
    }
    attacks = rng.integers(0, 256, (n, 32), dtype=np.uint8)
    more = {
        "attacks": [row.tobytes() for row in attacks],
        "last_from": rng.integers(0, 65, n).astype(np.uint8),
        "last_to": rng.integers(0, 65, n).astype(np.uint8),
        "best_gain": rng.integers(-3, 9, n).astype(np.int8),
        "next_gain": rng.integers(-9, 3, n).astype(np.int8),
        "average_loss": rng.uniform(0, 4, n).astype(np.float32),
        "own_lost": rng.uniform(0, 1, n).astype(np.float32),
        "opp_lost": rng.uniform(0, 1, n).astype(np.float32),
        "opp_last_spent_s": rng.integers(0, 60, n).astype(np.uint16),
        "own_last_spent_s": rng.integers(0, 60, n).astype(np.uint16),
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
            **more,
            **flags,
        }
    )


@pytest.fixture
def rows_file(tmp_path):
    path = tmp_path / "rows.parquet"
    make_rows(20_000).write_parquet(path)
    return path
