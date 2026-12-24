"""Are personal weaknesses real, or just luck?

Every coaching app tells players what they are weak at. Few check that the weakness would still be
there next month. This does: split each player's games into two halves, measure blunders over
expected in both, and see whether the first half says anything about the second.

    python -m blundersense.persistence --rows data/rows/2017-05.parquet --out reports/persistence

It needs one complete month, because only then do some players have enough analysed games. The
model of a typical player is trained on everybody else, so nobody is compared with themselves.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import polars as pl

from blundersense import columns, weakness
from blundersense.baselines import Trees
from blundersense.data import load, split_by_game

MIN_DECISIONS = 100


def halves(rows: pl.DataFrame) -> pl.DataFrame:
    """Deals each player's games alternately into halves, so both cover the same period."""
    order = pl.struct("date", "game_id").rank("dense").over("mover_id")
    return rows.with_columns((order % 2).alias("half"))


def by_theme(rows: pl.DataFrame, keys: list[str]) -> pl.DataFrame:
    """Blunders over expected in every theme, plus the same figure for all decisions."""
    tables = [weakness.excess(rows, keys).with_columns(pl.lit("everything").alias("theme"))]
    for name, condition in weakness.THEMES.items():
        table = weakness.excess(rows.filter(condition), keys)
        tables.append(table.with_columns(pl.lit(name).alias("theme")))
    return pl.concat(tables)


def compare(table: pl.DataFrame, value: str = "excess") -> pl.DataFrame:
    """One row per player and theme with both halves side by side."""
    keys = ["mover_id", "theme"]
    enough = table.filter(pl.col("decisions") >= MIN_DECISIONS)
    first = enough.filter(pl.col("half") == 0).select(*keys, pl.col(value).alias("first"))
    second = enough.filter(pl.col("half") == 1).select(*keys, pl.col(value).alias("second"))
    return first.join(second, on=keys)


def correlation(pairs: pl.DataFrame, rounds: int = 2000, seed: int = 0) -> dict[str, float]:
    """Correlation between halves, with a 95% interval from resampling players."""
    a, b = pairs["first"].to_numpy(), pairs["second"].to_numpy()
    rng = np.random.default_rng(seed)
    picks = rng.integers(0, len(a), (rounds, len(a)))
    values = [np.corrcoef(a[i], b[i])[0, 1] for i in picks]
    low, high = np.nanpercentile(values, [2.5, 97.5])
    return {
        "players": len(a),
        "r": float(np.corrcoef(a, b)[0, 1]),
        "low": float(low),
        "high": float(high),
    }


def relative(table: pl.DataFrame) -> pl.DataFrame:
    """Theme excess minus the player's overall excess in the same half.

    Separates "worse than expected in endgames" from "worse than expected at everything", which
    usually just means the rating is out of date.
    """
    overall = table.filter(pl.col("theme") == "everything").select(
        "mover_id", "half", pl.col("excess").alias("overall")
    )
    return (
        table.filter(pl.col("theme") != "everything")
        .join(overall, on=["mover_id", "half"])
        .with_columns((pl.col("excess") - pl.col("overall")).alias("relative"))
    )


def log_odds(p: np.ndarray) -> np.ndarray:
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return np.log(p / (1 - p))


def personal_shift(
    group: np.ndarray, size: int, y: np.ndarray, p: np.ndarray, learn: np.ndarray
) -> np.ndarray:
    """How far to move each group's log odds, learned only from the `learn` rows.

    One Newton step with a bell curve prior centred on zero. The width of the prior is estimated
    from the same rows, so if groups do not really differ every shift shrinks to nothing.
    """
    g = group[learn]
    surprise = np.bincount(g, (y[learn] - p[learn]), minlength=size)
    information = np.bincount(g, p[learn] * (1 - p[learn]), minlength=size)
    # Under pure luck, surprise^2 averages exactly `information`. Anything above that is real.
    seen = information > 0
    if not seen.any():
        return np.zeros(size)
    variance = max(
        0.0,
        float((surprise[seen] ** 2 - information[seen]).sum() / (information[seen] ** 2).sum()),
    )
    if variance == 0:
        return np.zeros(size)
    return surprise / (information + 1 / variance)


def forecast(rows: pl.DataFrame, rounds: int = 1000, seed: int = 0) -> dict:
    """Does a player's first half help to predict their second half?

    Three forecasts are compared on the second half: the typical player, that plus one personal
    adjustment, and that plus a personal adjustment for each theme.
    """
    y = rows["blunder"].to_numpy().astype(float)
    base = log_odds(rows["expected"].to_numpy())
    players = rows["mover_id"].rank("dense").to_numpy().astype(int) - 1
    size = int(players.max()) + 1
    learn = rows["half"].to_numpy() == 0

    def probability(z: np.ndarray) -> np.ndarray:
        return 1 / (1 + np.exp(-z))

    overall = base + personal_shift(players, size, y, probability(base), learn)[players]
    themed = overall.copy()
    for condition in weakness.THEMES.values():
        inside = rows.select(condition.alias("in"))["in"].to_numpy()
        shift = personal_shift(players, size, y, probability(themed), learn & inside)
        themed = themed + np.where(inside, shift[players], 0.0)

    test = ~learn
    who = players[test]
    counts = np.bincount(who, minlength=size)

    def loss(z: np.ndarray) -> np.ndarray:
        p = np.clip(probability(z[test]), 1e-9, 1 - 1e-9)
        each = -np.where(y[test] > 0, np.log(p), np.log1p(-p))
        return np.bincount(who, each, minlength=size)

    losses = {"typical": loss(base), "personal": loss(overall), "themes": loss(themed)}
    rng = np.random.default_rng(seed)
    picks = rng.integers(0, size, (rounds, size))

    def gain(before: str, after: str) -> dict[str, float]:
        saved = losses[before] - losses[after]
        whole = losses[before].sum()
        draws = saved[picks].sum(1) / losses[before][picks].sum(1)
        low, high = np.percentile(draws, [2.5, 97.5])
        return {
            "percent": 100 * float(saved.sum() / whole),
            "low": 100 * float(low),
            "high": 100 * float(high),
        }

    return {
        "decisions": int(counts.sum()),
        "log_loss": {name: float(value.sum() / counts.sum()) for name, value in losses.items()},
        "personal_over_typical": gain("typical", "personal"),
        "themes_over_personal": gain("personal", "themes"),
    }


def study(rows: pl.DataFrame) -> dict:
    rows = halves(rows)
    table = by_theme(rows, ["mover_id", "half"])
    measures = {
        "excess": compare(table),
        "relative": compare(relative(table), "relative"),
    }
    results: dict = {
        "players": rows["mover_id"].n_unique(),
        "games": rows["game_id"].n_unique(),
        "decisions": len(rows),
        "observed_rate": float(rows["blunder"].mean()),
        "expected_rate": float(rows["expected"].mean()),
        "forecast": forecast(rows),
        "themes": {},
    }
    for theme in ["everything", *weakness.THEMES]:
        found = {}
        for name, pairs in measures.items():
            chosen = pairs.filter(pl.col("theme") == theme)
            if len(chosen) >= 20:
                found[name] = correlation(chosen)
        whole = weakness.excess(
            rows if theme == "everything" else rows.filter(weakness.THEMES[theme]), ["mover_id"]
        ).filter(pl.col("decisions") >= 2 * MIN_DECISIONS)
        found["true_spread"] = float(np.sqrt(weakness.spread(whole)))
        found["typical_noise"] = float(whole["noise"].median() or 0)
        results["themes"][theme] = found
    return results


def pick_players(path: Path, min_games: int) -> tuple[pl.Series, pl.Series]:
    """Players with enough analysed games to study, and everyone else."""
    games = (
        pl.scan_parquet(path)
        .group_by("mover_id")
        .agg(pl.col("game_id").n_unique().alias("games"))
        .collect()
    )
    studied = games.filter(pl.col("games") >= min_games)["mover_id"]
    others = games.filter(pl.col("games") < min_games)["mover_id"]
    return studied, others


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--rows", type=Path, required=True)
    parser.add_argument("--min-games", type=int, default=60)
    parser.add_argument("--others", type=int, default=40_000, help="players used for training")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()

    studied, others = pick_players(args.rows, args.min_games)
    print(f"{len(studied):,} players with {args.min_games}+ analysed games", flush=True)
    reference = others.sample(min(args.others, len(others)), seed=0)
    crowd = load(args.rows, movers=reference).drop("board")
    # Games against a studied player are left out, so the two groups share nothing.
    crowd = crowd.filter(~pl.col("opp_id").is_in(studied.implode()))
    train, valid = split_by_game(crowd, 0.1)
    print(f"typical player learned from {len(train):,} decisions", flush=True)
    model = Trees(columns.features()).fit(train, valid)

    rows = load(args.rows, movers=studied).drop("board")
    rows = rows.with_columns(pl.Series("expected", model.predict(rows)))
    results = study(rows)
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "results.json").write_text(json.dumps(results, indent=2) + "\n")
    print(f"{results['players']} players, {results['games']} games, {results['decisions']} moves")
    print(f"observed {results['observed_rate']:.4f}, expected {results['expected_rate']:.4f}")
    print(json.dumps(results["forecast"], indent=2))
    for theme, found in results["themes"].items():
        parts = [f"{theme:26s}"]
        for name in ["excess", "relative"]:
            if name in found:
                c = found[name]
                parts.append(f"{name} r={c['r']:+.2f} [{c['low']:+.2f}, {c['high']:+.2f}]")
        parts.append(f"spread {found['true_spread']:.2f} noise {found['typical_noise']:.2f}")
        print("  ".join(parts))


def player_id(name: str) -> int:
    """Same FNV-1a hash as the extractor, so a known player can be found in the table."""
    value = 0xCBF29CE484222325
    for byte in name.lower().encode():
        value = ((value ^ byte) * 0x100000001B3) % 2**64
    return value


if __name__ == "__main__":
    main()
