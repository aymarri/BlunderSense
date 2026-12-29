"""The theme that passed the second study, made ready for the app: after the opponent's mistake.

The rules and marks are at the end of reports/when/PROTOCOL.md.

    python -m blundersense.gifts learn --data data/when
    python -m blundersense.gifts check --rows fresh.parquet --today 2026-11.parquet \\
        --lichess l.parquet --own o.parquet --sides scored.txt.sides --out reports/when

`learn` measures the numbers at the top of this file, on the players of June and July and with the
typical player of the study. `check` tests them on players of August and September. Its tables come
from the extractor with `--model app/public/model.bin --scale date`, and `--theirs` for the players.
app/src/habits.ts uses the same numbers and the same calculation, and a test holds the two together.
The numbers for that test:

    $B app/public/example.pgn --model app/public/model.bin --out data/ex.parquet
    python -m blundersense.gifts expected --rows data/ex.parquet --out app/tests/gifts.json
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import polars as pl

from blundersense import level
from blundersense.data import BLUNDER, load
from blundersense.level import NINETY, without_shared
from blundersense.own import correct, looked_at
from blundersense.persistence import halves, log_odds, probability
from blundersense.when import IN_GAME

MISTAKE = 0.10
# How much players differ after a mistake of the opponent, in log odds, beside their general level.
SPREAD = 0.135
# How much these blunders hang together in one game. Fewer do than at other times.
CLUSTER = 1.02
# How much more or less of the general level shows up there. Only 60% of it does.
LEAN = -0.4

NONE, NOW, BEFORE = 0, 1, 2
RATINGS = [0, 1200, 1600, 2000, 4000]


def with_gifts(rows: pl.DataFrame, every: pl.DataFrame) -> pl.DataFrame:
    """`gift` says whether the opponent went wrong with their last move, or with the one before.

    `every` has all decisions, because the one two half moves earlier may be left out of `rows`.
    """
    earlier = every.select(
        "game_id",
        (pl.col("ply") + 2).alias("ply"),
        (pl.col("prev_opp_drop") >= MISTAKE).alias("earlier"),
    )
    rows = rows.join(earlier, on=["game_id", "ply"], how="left", maintain_order="left")
    gift = (
        pl.when(pl.col("prev_opp_drop") >= MISTAKE)
        .then(NOW)
        .when(pl.col("earlier"))
        .then(BEFORE)
        .otherwise(NONE)
    )
    return rows.with_columns(gift.alias("gift")).drop("earlier")


def read(path: Path, movers: pl.Series | None = None) -> pl.DataFrame:
    every = pl.scan_parquet(path).select("game_id", "ply", "prev_opp_drop").collect()
    return with_gifts(load(path, movers=movers).drop("board"), every)


def of_the_study(data: Path) -> pl.DataFrame:
    """The studied players' own decisions, with what `when.py expect` found out about them."""
    flag = 1 << IN_GAME.index("after the opponent's mistake")
    gift = pl.when(pl.col("in_a") & flag > 0).then(NOW).when(pl.col("in_b") & flag > 0).then(BEFORE)
    studied = pl.read_parquet(data / "studied.parquet")["mover_id"]
    return (
        pl.scan_parquet(data / "expected.parquet")
        .filter(pl.col("mover_id").is_in(studied.implode()))
        .select(
            *["game_id", "date", "mover_id", "mover_rating", "blunder"],
            pl.col("expected").alias("typical"),
            gift.otherwise(NONE).alias("gift"),
        )
        .collect()
    )


def estimate(
    z: np.ndarray,
    blunder: np.ndarray,
    gift: np.ndarray,
    who: np.ndarray,
    size: int,
    spread: float | None = None,
    lean: float | None = None,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """For every player: the general level, what comes on top after a mistake of the opponent, and
    how unsure the two are together. In log odds. `z` is the typical player.
    """
    spread, lean = SPREAD if spread is None else spread, LEAN if lean is None else lean
    now, other = gift == NOW, gift == NONE
    prior = 1 / level.SPREAD**2, 1 / spread**2
    usual, extra = np.zeros(size), np.zeros(size)
    share = 1 + lean
    for step in range(31):
        p = probability(z + np.where(now, share * usual[who] + extra[who], usual[who]))
        surprise, information = blunder - p, p * (1 - p)
        s, i, t, j = (
            np.bincount(who[part], v[part], size) / cluster
            for part, cluster in ((other, level.CLUSTER), (now, CLUSTER))
            for v in (surprise, information)
        )
        # The curvature of the two unknowns: [[a, b], [b, c]].
        a, b, c = i + share**2 * j + prior[0], share * j, j + prior[1]
        det = a * c - b * b
        if step == 30:
            break
        first, second = s + share * t - usual * prior[0], t - extra * prior[1]
        usual = usual + np.clip((c * first - b * second) / det, -1, 1)
        extra = extra + np.clip((a * second - b * first) / det, -1, 1)
    # Variances of the level and of the extra, and what the two share.
    return usual, extra, np.stack([c, a, -b]) / det


def summary(chance: np.ndarray, blunder: np.ndarray, gift: np.ndarray) -> dict[str, float]:
    """What the app shows for one player."""
    z, one = log_odds(chance), np.zeros(len(chance), int)
    usual, extra, (_, doubt, _) = (v[..., 0] for v in estimate(z, blunder, gift, one, 1))
    there = z[gift == NOW] + (1 + LEAN) * usual
    expected = probability(there).sum()
    width = NINETY * np.sqrt(doubt)
    names = {"ratio": extra, "low": extra - width, "high": extra + width}
    return {
        "expected": float(expected),
        **{name: float(probability(there + e).sum() / expected) for name, e in names.items()},
    }


def enough(z: np.ndarray, gift: np.ndarray) -> bool:
    """Do these games say at least as much as what is known about players in general?"""
    p = probability(z[gift == NOW])
    return bool((p * (1 - p)).sum() / CLUSTER >= 1 / SPREAD**2)


def unshared(rows: pl.DataFrame) -> np.ndarray:
    """What these players share is taken out, after mistakes of the opponent and at other times."""
    z, y = log_odds(rows["typical"].to_numpy()), rows["blunder"].to_numpy().astype(float)
    rating, gift = rows["mover_rating"].to_numpy(), rows["gift"].to_numpy()
    out = z.copy()
    for kind in (NONE, NOW):
        k = gift == kind
        out[k] = without_shared(z[k], y[k], rating[k])
    return out


def columns(rows: pl.DataFrame) -> tuple[np.ndarray, ...]:
    return (
        unshared(rows),
        rows["blunder"].to_numpy().astype(float),
        rows["gift"].to_numpy(),
        rows["mover_id"].rank("dense").to_numpy().astype(int) - 1,
    )


def learn(rows: pl.DataFrame) -> dict[str, float]:
    """How much players differ, from what the two halves of their games have in common."""
    cut = halves(rows.filter(pl.col("gift") != BEFORE))
    z, y, gift, who = columns(cut)
    size, half = int(who.max()) + 1, cut["half"].to_numpy()
    now = gift == NOW

    def usual(part: np.ndarray) -> np.ndarray:
        k = part & ~now
        return level.estimate(z[k], y[k], who[k], size)[0]

    levels = [usual(half == h) for h in (0, 1)]
    # Lean: one half gives the level, the other half shows how much of it is there after mistakes.
    lean = 0.0
    for _ in range(6):
        slope = curve = 0.0
        for h in (0, 1):
            k = now & (half == h)
            known = levels[1 - h][who[k]]
            p = probability(z[k] + (1 + lean) * known)
            slope += (known * (y[k] - p)).sum()
            curve += (known**2 * p * (1 - p)).sum()
        lean += slope / curve
    parts = []
    for h in (0, 1):
        k = now & (half == h)
        p = probability(z[k] + (1 + lean) * levels[h][who[k]])
        parts.append([np.bincount(who[k], v, size) for v in (y[k] - p, p * (1 - p))])
    (a, i), (b, j) = parts
    spread = float(np.sqrt(max(0.0, (a * b).sum() / (i * j).sum())))
    general, extra, _ = estimate(z, y, gift, who, size, spread, lean)
    own = probability(z + np.where(now, (1 + lean) * general[who] + extra[who], general[who]))
    game = cut.select(pl.struct("mover_id", "game_id").rank("dense")).to_series().to_numpy()
    each = np.bincount(game[now].astype(int), (y - own)[now])
    cluster = float((each**2).sum() / (own * (1 - own))[now].sum())
    return {"players": size, "spread": spread, "lean": float(lean), "cluster": cluster}


def covered(cut: pl.DataFrame) -> dict[str, float]:
    """For how many players does the range from one half hold in the other?"""
    z, y, gift, who = columns(cut)
    size, second = int(who.max()) + 1, cut["half"].to_numpy() == 1
    first = [v[~second] for v in (z, y, gift, who)]
    _, extra, (_, doubt, _) = estimate(*first, size)
    k = second & (gift == NONE)
    usual, error = level.estimate(z[k], y[k], who[k], size)
    k = second & (gift == NOW)
    p = probability(z[k] + ((1 + LEAN) * usual + extra)[who[k]])
    surprise, information = (np.bincount(who[k], v, size) for v in (y[k] - p, p * (1 - p)))
    unsure = CLUSTER * information + information**2 * (doubt + ((1 + LEAN) * error) ** 2)
    far = surprise / np.sqrt(unsure + 1e-12)
    ready = np.array([enough(*pair) for pair in by_player(z[~second], gift[~second], first[3])])
    sides = np.abs(extra) > NINETY * np.sqrt(doubt)
    return {
        "players": size,
        "range holds": float((np.abs(far) < NINETY).mean()),
        "enough games in one half": float(ready.mean()),
        "of those, whole range on one side": float(sides[ready].mean()) if ready.any() else 0.0,
    }


def by_player(z: np.ndarray, gift: np.ndarray, who: np.ndarray):
    order = np.argsort(who, kind="stable")
    cuts = np.flatnonzero(np.diff(who[order])) + 1
    return zip(np.split(z[order], cuts), np.split(gift[order], cuts), strict=True)


def after_against_other(rows: pl.DataFrame, chance: np.ndarray) -> dict[str, float]:
    """Real blunders for each expected one after a mistake of the opponent, and at other times."""
    y, gift = rows["blunder"].to_numpy(), rows["gift"].to_numpy()
    after, other = (y[gift == kind].sum() / chance[gift == kind].sum() for kind in (NOW, NONE))
    return {
        "blunders": int(y[gift == NOW].sum()),
        "after": float(after),
        "other times": float(other),
        "ratio": float(after / other),
    }


def today(rows: pl.DataFrame) -> dict[str, dict[str, float]]:
    found = {"all": after_against_other(rows, rows["typical"].to_numpy())}
    for low, high in zip(RATINGS, RATINGS[1:], strict=False):
        part = rows.filter(pl.col("mover_rating") >= low, pl.col("mover_rating") < high)
        found[f"{low} to {high}"] = after_against_other(part, part["typical"].to_numpy())
    return found


def two_scores(lichess: Path, own: Path, sides: Path, change: Path) -> dict[str, dict[str, float]]:
    """The same games with Lichess's scores and with those from the app."""
    asked = pl.read_csv(sides, separator=" ", has_header=False, new_columns=["game_id", "side"])
    asked = asked.select("game_id", (pl.col("side") == "white").alias("white_to_move"))
    ours = looked_at(read(own), asked)
    theirs = read(lichess).join(
        ours.select("game_id", "white_to_move").unique(),
        on=["game_id", "white_to_move"],
        how="semi",
    )
    corrected = correct(ours, tuple(json.loads(change.read_text())))
    return {
        "Lichess": after_against_other(theirs, theirs["typical"].to_numpy()),
        "the app": after_against_other(ours, corrected),
    }


def check(args: argparse.Namespace) -> dict:
    rows = read(args.rows).filter(pl.col("gift") != BEFORE)
    ranges = {name: covered(halves(rows, later)) for name, later in [("dealt", 0), ("later", 1)]}
    del rows
    typical = today(read(args.today))
    scores = two_scores(args.lichess, args.own, args.sides, args.change)
    bands = [v["ratio"] for k, v in typical.items() if k != "all"]
    differ = scores["the app"]["ratio"] / scores["Lichess"]["ratio"]
    return {
        "numbers": {"spread": SPREAD, "lean": LEAN, "cluster": CLUSTER, "blunder": BLUNDER},
        "ranges": ranges,
        "typical today": typical,
        "two scores": scores,
        "passes": {
            "the range is honest": all(v["range holds"] >= 0.87 for v in ranges.values()),
            "typical is typical": 0.95 <= typical["all"]["ratio"] <= 1.05
            and all(0.9 <= v <= 1.1 for v in bands),
            "scores from the phone say the same": abs(differ - 1) <= 0.1,
        },
    }


def expected(path: Path) -> dict:
    """What the app has to say about the example games, for its tests."""
    rows = read(path)
    marked = (
        rows.filter(pl.col("gift") != NONE).select("game_id", "ply", "gift").sort("game_id", "ply")
    )
    white = rows.filter("white_to_move").select("typical", "blunder", "gift").to_numpy()
    return {
        "gifts": {f"{game}/{ply}": gift for game, ply, gift in marked.iter_rows()},
        "found": summary(*white.T.astype(float)),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("step", choices=["learn", "check", "expected"])
    parser.add_argument("--data", type=Path, help="learn: the folder of the study")
    parser.add_argument("--rows", type=Path)
    parser.add_argument("--today", type=Path)
    parser.add_argument("--lichess", type=Path)
    parser.add_argument("--own", type=Path)
    parser.add_argument("--sides", type=Path, help="which side the app looked at twice")
    parser.add_argument("--change", type=Path, default=Path("reports/own-scores/change.json"))
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    if args.step == "expected":
        args.out.write_text(json.dumps(expected(args.rows), separators=(",", ":")) + "\n")
        return
    if args.step == "learn":
        print(json.dumps(learn(of_the_study(args.data)), indent=2))
        return
    found = check(args)
    text = json.dumps(found, indent=2)
    print(text)
    (args.out / "app.json").write_text(text + "\n")


if __name__ == "__main__":
    main()
