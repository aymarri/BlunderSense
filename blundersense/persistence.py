"""Are personal weaknesses real, or just luck?

Every coaching app tells players what they are weak at. Few check that the weakness would still be
there next month. This does: split each player's games into two halves, measure blunders over
expected in both, and see whether the first half says anything about the second.

    python -m blundersense.persistence --rows data/rows/2017-05*.parquet --out reports/persistence

It needs an unbroken stretch of games, because a sample spread over a month catches each player only
once or twice. The model of a typical player is trained on everybody else, so nobody is compared
with themselves.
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
# Testing many themes at 95% would find a "weakness" by luck about every other study. Dividing the
# 5% by the number of themes keeps the chance of any false alarm at 5%.
THEME_LEVEL = 1 - 0.05 / len(weakness.THEMES)


def halves(rows: pl.DataFrame, in_time_order: bool = False) -> pl.DataFrame:
    """Splits each player's games in two, without ever splitting a game.

    Dealt alternately, both halves cover the same days, which asks "is this measurement
    repeatable?". In time order, half 0 is played before half 1, which asks the harder question a
    coach cares about: "will it still be there later?". `part` splits each half in two again.
    """
    rows = rows.with_columns(
        (pl.struct("date", "game_id").rank("dense").over("mover_id") - 1).cast(int).alias("order")
    )
    order = pl.col("order")
    half, part = order % 2, order // 2 % 2
    if in_time_order:
        half, part = (order * 2 > order.max().over("mover_id")).cast(int), order % 2
    return rows.with_columns(half.alias("half"), part.alias("part")).drop("order")


def by_theme(rows: pl.DataFrame, keys: list[str]) -> pl.DataFrame:
    """Blunders over expected in every theme, plus the same figure for all decisions."""
    tables = [weakness.excess(rows, keys).with_columns(pl.lit("everything").alias("theme"))]
    for name, condition in weakness.THEMES.items():
        table = weakness.excess(rows.filter(condition), keys)
        tables.append(table.with_columns(pl.lit(name).alias("theme")))
    return pl.concat(tables)


def log_odds(p: np.ndarray) -> np.ndarray:
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return np.log(p / (1 - p))


def probability(z: np.ndarray) -> np.ndarray:
    return 1 / (1 + np.exp(-z))


def interval(level: float) -> list[float]:
    """The two percentiles that leave `level` of the values between them."""
    return [50 * (1 - level), 50 * (1 + level)]


def compare(table: pl.DataFrame) -> pl.DataFrame:
    """One row per player and theme with both halves side by side."""
    keys = ["mover_id", "theme"]
    enough = table.filter(pl.col("decisions") >= MIN_DECISIONS)
    first = enough.filter(pl.col("half") == 0).select(*keys, pl.col("excess").alias("first"))
    second = enough.filter(pl.col("half") == 1).select(*keys, pl.col("excess").alias("second"))
    return first.join(second, on=keys)


def correlation(
    pairs: pl.DataFrame, level: float = 0.95, rounds: int = 4000, seed: int = 0
) -> dict[str, float]:
    """Correlation between halves, with an interval from resampling players."""
    a, b = pairs["first"].to_numpy(), pairs["second"].to_numpy()
    rng = np.random.default_rng(seed)
    picks = rng.integers(0, len(a), (rounds, len(a)))
    values = [np.corrcoef(a[i], b[i])[0, 1] for i in picks]
    low, high = np.nanpercentile(values, interval(level))
    return {
        "players": len(a),
        "r": float(np.corrcoef(a, b)[0, 1]),
        "low": float(low),
        "high": float(high),
    }


def own_level(rows: pl.DataFrame, keys: list[str]) -> pl.DataFrame:
    """Moves `expected` to each player's own general level, in log odds.

    Afterwards a theme only stands out if the player is worse at it than at everything else.
    Subtracting plain percentages would not do: someone slightly worse at everything loses more
    points where blunders are common, which would look like a special weakness there.
    """
    group = rows.select(pl.struct(keys).rank("dense"))[keys[0]].to_numpy().astype(int) - 1
    size = int(group.max()) + 1
    y, z = rows["blunder"].to_numpy().astype(float), log_odds(rows["expected"].to_numpy())
    actual = np.bincount(group, y, minlength=size)
    shift = np.zeros(size)
    for _ in range(8):
        p = probability(z + shift[group])
        information = np.bincount(group, p * (1 - p), minlength=size)
        shift += np.clip((actual - np.bincount(group, p, minlength=size)) / information, -1, 1)
        shift = np.clip(shift, -4, 4)
    return rows.with_columns(pl.Series("expected", probability(z + shift[group])))


def true_variance(
    surprise: np.ndarray, information: np.ndarray, players: np.ndarray, part: np.ndarray, size: int
) -> float:
    """How much players really differ, in log odds.

    Multiplies what one set of a player's games says by what another set says. Luck is unrelated
    between the two, so it averages out to nothing. Only a real difference shows up in both.
    Simply subtracting the expected luck would not be safe, because blunders come in clusters: one
    chaotic game can hold four of them.
    """
    return max(0.0, _agreement(*_by_part(surprise, information, players, part, size)))


def _by_part(surprise, information, players, part, size) -> tuple[np.ndarray, np.ndarray]:
    """Both sums for every player, as arrays with one row per part."""
    slot = players + size * part
    return tuple(
        np.bincount(slot, values, minlength=2 * size).reshape(2, size)
        for values in (surprise, information)
    )


def _agreement(surprise: np.ndarray, information: np.ndarray) -> float:
    weight = float((information[0] * information[1]).sum())
    return float((surprise[0] * surprise[1]).sum()) / weight if weight > 0 else 0.0


def theme_variance(
    y: np.ndarray,
    z: np.ndarray,
    players: np.ndarray,
    part: np.ndarray,
    size: int,
    inside: np.ndarray,
) -> float:
    """How much players differ at one theme compared with their own play elsewhere.

    It works on the gap between each player's results inside and outside the theme. A player's
    general level moves both sides equally, so it cancels out and cannot pass for a weakness.
    """
    p = probability(z)
    sides = [
        _by_part((y - p)[side], (p * (1 - p))[side], players[side], part[side], size)
        for side in (inside, ~inside)
    ]
    with np.errstate(divide="ignore", invalid="ignore"):
        gap = sides[0][0] / sides[0][1] - sides[1][0] / sides[1][1]
        precision = 1 / (1 / sides[0][1] + 1 / sides[1][1])
    known = np.isfinite(gap) & (precision > 0)
    gap, precision = np.where(known, gap, 0.0), np.where(known, precision, 0.0)
    if not known.any():
        return 0.0
    # Whatever all of these players share is not personal.
    gap -= (gap * precision).sum() / precision.sum()
    return max(0.0, _agreement(gap * precision, precision))


def fit_players(
    y: np.ndarray,
    z: np.ndarray,
    players: np.ndarray,
    size: int,
    situations: list[np.ndarray],
    variances: list[float],
    steps: int = 6,
) -> np.ndarray:
    """One adjustment per player and situation, in log odds, all estimated together.

    A logistic regression per player with a bell curve prior on every adjustment. The narrower the
    prior, the more evidence it takes to move away from the typical player.
    """
    k = len(situations)
    weights = [s.astype(float) for s in situations]
    prior = 1 / np.array(variances)
    found = np.zeros((size, k))
    for _ in range(steps):
        p = probability(z + sum(found[players, j] * weights[j] for j in range(k)))
        slope = np.empty((size, k))
        curve = np.empty((size, k, k))
        for i in range(k):
            slope[:, i] = np.bincount(players, (y - p) * weights[i], minlength=size)
            for j in range(i, k):
                both = p * (1 - p) * weights[i] * weights[j]
                curve[:, i, j] = curve[:, j, i] = np.bincount(players, both, minlength=size)
        slope -= found * prior
        found += np.linalg.solve(curve + np.diag(prior), slope[:, :, None])[:, :, 0]
    return found


def forecast(rows: pl.DataFrame, rounds: int = 4000, seed: int = 0) -> dict:
    """Does a player's first half help to predict their second half?

    Three forecasts are compared on the second half: the typical player, that plus one personal
    adjustment, and that plus a personal adjustment for each theme. `by_theme` then asks about one
    theme at a time, counting only the decisions inside it.
    """
    y = rows["blunder"].to_numpy().astype(float)
    base = log_odds(rows["expected"].to_numpy())
    themes = {
        name: rows.select(condition.alias("in"))["in"].to_numpy()
        for name, condition in weakness.THEMES.items()
    }
    players = rows["mover_id"].rank("dense").to_numpy().astype(int) - 1
    size = int(players.max()) + 1
    learn = rows["half"].to_numpy() == 0
    picks = np.random.default_rng(seed).integers(0, size, (rounds, size))

    def loss(z: np.ndarray, where: np.ndarray) -> np.ndarray:
        p = np.clip(probability(z[where]), 1e-9, 1 - 1e-9)
        each = -np.where(y[where] > 0, np.log(p), np.log1p(-p))
        return np.bincount(players[where], each, minlength=size)

    def gain(before: np.ndarray, after: np.ndarray, level: float = 0.95) -> dict[str, float]:
        saved = before - after
        draws = saved[picks].sum(1) / before[picks].sum(1)
        low, high = np.nanpercentile(draws, interval(level))
        return {
            "percent": 100 * float(saved.sum() / before.sum()),
            "low": 100 * float(low),
            "high": 100 * float(high),
        }

    # People who play this much are not quite like everyone else. Fit what the whole group shares
    # first, so that it cannot be mistaken for something personal.
    everyone = np.zeros(int(learn.sum()), int)
    shared = [np.ones(len(y), bool), *[t for t in themes.values() if t[learn].any()]]
    offsets = fit_players(
        y[learn], base[learn], everyone, 1, [s[learn] for s in shared], [100.0] * len(shared)
    )
    base = base + sum(offsets[0, j] * s for j, s in enumerate(shared))

    def fit(situations: list[np.ndarray], variances: list[float]) -> np.ndarray:
        """Learns from the first half, returns the adjusted forecast for every decision."""
        rows_in = [s[learn] for s in situations]
        found = fit_players(y[learn], base[learn], players[learn], size, rows_in, variances)
        return base + sum(found[players, j] * s for j, s in enumerate(situations))

    p = probability(base[learn])
    part = rows["part"].to_numpy()[learn]
    general = true_variance(y[learn] - p, p * (1 - p), players[learn], part, size)
    always = np.ones(len(y), bool)
    overall = fit([always], [general]) if general > 0 else base

    situations, variances, alone = [always], [general], {}
    for name, inside in themes.items():
        test = ~learn & inside
        if not test.any():
            continue
        own = theme_variance(y[learn], overall[learn], players[learn], part, size, inside[learn])
        after = overall
        if own > 0 and general > 0:
            after = fit([always, inside], [general, own])
            situations.append(inside)
            variances.append(own)
        alone[name] = gain(loss(overall, test), loss(after, test), THEME_LEVEL)
        alone[name]["spread"] = float(np.sqrt(own))
    themed = fit(situations, variances) if len(situations) > 1 else overall

    test = ~learn
    losses = {
        name: loss(z, test)
        for name, z in {"typical": base, "personal": overall, "themes": themed}.items()
    }
    return {
        "decisions": int(test.sum()),
        "log_loss": {name: float(value.sum() / test.sum()) for name, value in losses.items()},
        "personal_over_typical": gain(losses["typical"], losses["personal"]),
        "themes_over_personal": gain(losses["personal"], losses["themes"]),
        "general_spread": float(np.sqrt(general)),
        "by_theme": alone,
    }


def opponents_check(rows: pl.DataFrame, opponents: pl.DataFrame) -> dict:
    """Is the personal effect just a habit of asking for analysis after a loss?

    Lichess only has engine scores for games somebody chose to analyse. A player who mostly
    analyses losses would look blunder prone in every half. But their opponents, who won those
    games, would then look unusually accurate. So: does a player's excess in one half go with
    a low excess for their opponents in the other half?
    """
    keys = ["mover_id", "half"]
    owner = halves(rows).select("game_id", "mover_id", "half").unique()
    theirs = opponents.drop("mover_id").join(
        owner.rename({"mover_id": "me"}), left_on=["game_id", "opp_id"], right_on=["game_id", "me"]
    )
    theirs = theirs.rename({"opp_id": "mover_id"})
    mine = weakness.excess(halves(rows), keys).select(*keys, pl.col("excess").alias("mine"))
    other = weakness.excess(theirs, keys).select(*keys, pl.col("excess").alias("theirs"))
    other = other.with_columns((1 - pl.col("half")).alias("half"))
    pairs = mine.join(other, on=keys)
    return {
        "own_excess_mean": float(mine["mine"].mean()),
        "opponents_excess_mean": float(other["theirs"].mean()),
        "correlation": correlation(
            pairs.filter(pl.col("half") == 0).rename({"mine": "first", "theirs": "second"})
        ),
    }


def study(rows: pl.DataFrame) -> dict:
    later = forecast(halves(rows, in_time_order=True))
    rows = halves(rows)
    keys = ["mover_id", "half"]
    relative = own_level(rows, keys)
    measures = {
        "excess": compare(by_theme(rows, keys)),
        "relative": compare(by_theme(relative, keys)).filter(pl.col("theme") != "everything"),
    }
    results: dict = {
        "players": rows["mover_id"].n_unique(),
        "games": rows["game_id"].n_unique(),
        "decisions": len(rows),
        "observed_rate": float(rows["blunder"].mean()),
        "expected_rate": float(rows["expected"].mean()),
        "forecast": {"other_games": forecast(rows), "later_games": later},
        "themes": {},
    }
    for theme in ["everything", *weakness.THEMES]:
        found = {}
        for name, pairs in measures.items():
            chosen = pairs.filter(pl.col("theme") == theme)
            if len(chosen) >= 20:
                found[name] = correlation(chosen, 0.95 if theme == "everything" else THEME_LEVEL)
        whole = weakness.excess(
            rows if theme == "everything" else rows.filter(weakness.THEMES[theme]), ["mover_id"]
        ).filter(pl.col("decisions") >= 2 * MIN_DECISIONS)
        found["true_spread"] = float(np.sqrt(weakness.spread(whole)))
        found["typical_noise"] = float(whole["noise"].median() or 0)
        results["themes"][theme] = found
    return results


def pick_players(paths: list[Path], min_games: int) -> tuple[pl.Series, pl.Series]:
    """Players with enough analysed games to study, and everyone else."""
    games = (
        pl.scan_parquet(paths)
        .group_by("mover_id")
        .agg(pl.col("game_id").n_unique().alias("games"))
        .sort("mover_id")
        .collect()
    )
    studied = games.filter(pl.col("games") >= min_games)["mover_id"]
    others = games.filter(pl.col("games") < min_games)["mover_id"]
    return studied, others


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--rows", type=Path, nargs="+", required=True)
    parser.add_argument("--min-games", type=int, default=40)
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
    ours = rows.select("game_id", pl.col("mover_id").alias("opp_id")).unique()
    opponents = load(args.rows, games=ours["game_id"].unique()).drop("board")
    opponents = opponents.join(ours, on=["game_id", "opp_id"], how="semi")
    opponents = opponents.with_columns(pl.Series("expected", model.predict(opponents)))
    results["opponents_check"] = opponents_check(rows, opponents)
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "results.json").write_text(json.dumps(results, indent=2) + "\n")
    print(f"{results['players']} players, {results['games']} games, {results['decisions']} moves")
    print(f"observed {results['observed_rate']:.4f}, expected {results['expected_rate']:.4f}")
    print(json.dumps({k: results[k] for k in ["forecast", "opponents_check"]}, indent=2))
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
