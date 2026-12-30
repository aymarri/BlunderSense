"""What does a chess.com rating mean for a model that only knows Lichess?

The rules and pass marks are in reports/chess-com/PROTOCOL.md, written before any result.

    python -m blundersense.ratings pick --games all.pgn --sampled names.txt --out data/study
    python -m blundersense.ratings move --games scored.pgn --by 200 --out moved.pgn
    python -m blundersense.ratings fit  --single t --whole t --who who.csv --out reports/chess-com
    python -m blundersense.ratings curve --single t --whole t --who who.csv --out reports/chess-com
    python -m blundersense.ratings pick --games new.pgn --sampled new.txt --used who.csv \\
        --per-speed 3000 --players 0 --out data/study-2
    python -m blundersense.ratings again --single n --who new.csv --out reports/chess-com

`pick` chooses the games. `move` writes the same games with other ratings, so that the model can
say what it would expect of players that much stronger. `fit` reads one table for each move, named
like t+200.parquet, learns a straight line on half of the players and tests it on the rest. `curve`
and `again` are the second round: the first learns a curve for each speed from all players of round
one, the second tests it on new ones.
"""

from __future__ import annotations

import argparse
import json
import re
from collections.abc import Sequence, Set
from pathlib import Path

import numpy as np
import polars as pl

from blundersense.data import load
from blundersense.level import CLUSTER, NINETY, SPREAD, covered
from blundersense.own import Change, inputs
from blundersense.persistence import player_id, probability

SPEEDS = ["bullet", "blitz", "rapid"]
MOVES = [-600, -400, -200, 0, 200, 400, 600, 800, 1000]
BANDS = [0, 600, 1000, 1400, 1800, 4000]
SAY = [600, 1000, 1400, 1800]
MIDDLE = 1200
ENOUGH = 300


def speed_of(base: int, increment: int) -> str | None:
    """The name chess.com has for it, or None for games the app does not read."""
    length = base + 40 * increment
    if length < 30 or length >= 1500:
        return None
    return "bullet" if length < 180 else "blitz" if length < 600 else "rapid"


def tags_of(game: str) -> dict[str, str]:
    return dict(re.findall(r'^\[(\w+) "(.*)"\]$', game, re.M))


def usable(game: str) -> bool:
    """Long enough for decisions, and with a clock time after every move."""
    moves = len(re.findall(r"\{", game))
    return moves >= 24 and game.count("[%clk ") == moves


def pick(
    text: str,
    sampled: set[int],
    per_speed: int,
    players: int,
    each: int = 16,
    speeds: Sequence[str] = SPEEDS,
    used: Set[int] = frozenset(),
) -> dict:
    """`players` with `each` games in their month, and single games of all the others. Nobody in
    `used` plays in any of them.
    """
    theirs: dict[int, list] = {}
    seen = set()
    for part in ("\n" + text).split("\n[Event ")[1:]:
        game = "[Event " + part.strip()
        tags = tags_of(game)
        base, _, increment = tags["TimeControl"].partition("+")
        # A few games have a tenth of a second as their increment. The app leaves them out too.
        speed = speed_of(int(base), int(increment)) if increment.isdigit() else None
        ids = [player_id(tags["White"]), player_id(tags["Black"])]
        mine = [side for side in (0, 1) if ids[side] in sampled]
        place = tags["Site"].rsplit("/", 1)[1]
        if speed not in speeds or len(mine) != 1 or used & set(ids):
            continue
        if place in seen or not usable(game):
            continue
        seen.add(place)
        rating = int(tags[("WhiteElo", "BlackElo")[mine[0]]])
        theirs.setdefault(ids[mine[0]], []).append((place, mine[0], speed, rating, game))
    rng = np.random.default_rng(11)
    order = rng.permutation(np.array(sorted(theirs), dtype=np.uint64)).tolist()
    busy = [who for who in order if len(theirs[who]) >= each][:players]
    out: dict[str, list] = {"whole": [], "single": [], "who": []}
    for who in busy:
        for turn, at in enumerate(rng.permutation(len(theirs[who]))[:each].tolist()):
            place, side, _, _, game = theirs[who][at]
            out["whole"].append(game)
            out["who"].append((place, ("white", "black")[side], who, turn % 2))
    waiting: dict[tuple[str, int], list] = {}
    for who in [w for w in order if w not in set(busy)]:
        count = dict.fromkeys(speeds, 0)
        for at in rng.permutation(len(theirs[who])).tolist():
            place, side, speed, rating, game = theirs[who][at]
            if count[speed] < 2:
                count[speed] += 1
                band = int(np.searchsorted(BANDS, rating, side="right"))
                entry = (place, ("white", "black")[side], who, game)
                waiting.setdefault((speed, band), []).append(entry)
    for speed in speeds:
        # Bands take turns, so a rare one gives all it has and a common one fills up the rest.
        bands = [waiting.get((speed, band), []) for band in range(1, len(BANDS))]
        taken = 0
        while taken < per_speed and any(bands):
            for band in bands:
                if band and taken < per_speed:
                    place, side, who, game = band.pop(0)
                    out["single"].append(game)
                    out["who"].append((place, side, who, int(player_half(who))))
                    taken += 1
    return out


def player_half(who: int) -> bool:
    """Which half of the players somebody belongs to, always the same one."""
    return bool(np.random.default_rng(who).random() < 0.5)


def moved(text: str, by: int) -> str:
    def other(found: re.Match) -> str:
        return f'[{found[1]} "{max(100, int(found[2]) + by)}"]'

    return re.sub(r'^\[(WhiteElo|BlackElo) "(\d+)"\]$', other, text, flags=re.M)


def tables(stems: Sequence[str], change: Change) -> tuple[pl.DataFrame, np.ndarray]:
    """The decisions, and what the model expects of each after every move of the ratings."""
    rows, columns = None, []
    for by in MOVES:
        # Only the ratings differ, but the order of games may too.
        table = load([Path(f"{stem}{by:+}.parquet") for stem in stems]).sort("game_id", "ply")
        columns.append(inputs(table, change)[:, 1])
        if by == 0:
            rows = table
    return rows, np.column_stack(columns)


def between(z: np.ndarray, by: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Log odds with ratings moved by any number of points, and how fast they change with it."""
    at = np.clip((by - MOVES[0]) / 200, 0, len(MOVES) - 1.0001)
    low = at.astype(int)
    row = np.arange(len(z))
    left, right = z[row, low], z[row, low + 1]
    return left + (at - low) * (right - left), (right - left) / 200


def line_through(
    rating: np.ndarray,
    z: np.ndarray,
    blunder: np.ndarray,
    weight: np.ndarray | None = None,
    numbers: int = 2,
) -> np.ndarray:
    """The numbers for `points` that fit best: two for a straight line, three for a curve."""
    x = powers(rating, numbers)
    weight = np.ones(len(z)) if weight is None else weight
    line = np.array([200.0, 0.0, 0.0][:numbers])
    for _ in range(40):
        now, slope = between(z, x @ line)
        p = probability(now)
        up = (x * (weight * slope * (blunder - p))[:, None]).sum(0)
        curve = (x * (weight * slope**2 * p * (1 - p))[:, None]).T @ x
        # A little pull towards no slope keeps draws with few strong players from running away.
        curve += np.diag([1e-9, 1e-6, 1e-6][:numbers])
        step = np.clip(np.linalg.solve(curve, up), -150, 150)
        line += step
        if np.abs(step).max() < 0.01:
            break
    return line


def powers(rating, numbers: int) -> np.ndarray:
    x = (np.asarray(rating, float) - MIDDLE) / 400
    return np.stack([x**n for n in range(numbers)], axis=-1)


def points(line: np.ndarray, rating) -> np.ndarray:
    """How many points to add to a rating: `a + b x + c x²` with `x = (rating - 1200) / 400`."""
    return powers(rating, len(line)) @ np.asarray(line)


def judged(rows: pl.DataFrame, z: np.ndarray, who: np.ndarray, tries: int, seed: int = 0) -> dict:
    """Expected and real blunders, with a 95% interval over players."""
    y, p = rows["blunder"].to_numpy().astype(float), probability(z)
    names, at = np.unique(who, return_inverse=True)
    sums = np.column_stack([np.bincount(at, y), np.bincount(at, p)])
    rng = np.random.default_rng(seed)
    share = np.full(len(names), 1 / len(names))
    drawn = np.array([rng.multinomial(len(names), share) @ sums for _ in range(tries)])
    low, high = np.percentile(drawn[:, 0] / drawn[:, 1], [2.5, 97.5])
    return {
        "decisions": len(rows),
        "blunders": int(y.sum()),
        "ratio": float(y.sum() / p.sum()),
        "low": float(low),
        "high": float(high),
        "points off": float(100 * (y.mean() - p.mean())),
    }


def speeds_of(rows: pl.DataFrame) -> np.ndarray:
    return np.array([speed_of(b, i) for b, i in rows.select("base_s", "inc_s").iter_rows()])


def arrays(rows: pl.DataFrame) -> tuple[np.ndarray, np.ndarray]:
    rating = rows["mover_rating"].to_numpy().astype(float)
    return rating, rows["blunder"].to_numpy().astype(float)


def learned(rating, z, y, person, tries: int, numbers: int = 2) -> tuple[np.ndarray, dict]:
    """The conversion, and how sure it is at four ratings if the players were drawn again."""
    line = line_through(rating, z, y, numbers=numbers)
    names, at = np.unique(person, return_inverse=True)
    rng = np.random.default_rng(1)
    share = np.full(len(names), 1 / len(names))
    weights = (rng.multinomial(len(names), share)[at].astype(float) for _ in range(tries))
    draws = [line_through(rating, z, y, weight, numbers) for weight in weights]
    return line, {
        str(at): {
            "rating": float(at + points(line, at)),
            "low": float(at + np.percentile([points(d, at) for d in draws], 2.5)),
            "high": float(at + np.percentile([points(d, at) for d in draws], 97.5)),
        }
        for at in SAY
    }


def by_band(rows: pl.DataFrame, z: np.ndarray, person: np.ndarray, tries: int) -> dict:
    rating, y = arrays(rows)
    bands = {}
    for low, high in zip(BANDS, BANDS[1:], strict=False):
        part = (rating >= low) & (rating < high)
        if y[part].sum() >= ENOUGH:
            bands[f"{low} to {high}"] = judged(rows.filter(part), z[part], person[part], tries)
    return bands


def study(single, whole, who: pl.DataFrame, tries: int = 300) -> dict:
    """Learns on one half of the players with single games, tests on everybody else."""
    rows, z = single
    speed = speeds_of(rows)
    of = rows.select("game_id").join(who, on="game_id", how="left", maintain_order="left")
    person, test = of["player"].to_numpy(), of["half"].to_numpy() == 1
    rating, y = arrays(rows)
    out: dict = {"speeds": {}}
    lines = {}
    final = np.zeros(len(rows))
    for name in SPEEDS:
        mask = speed == name
        learn, here = mask & ~test, mask & test
        line, there = learned(rating[learn], z[learn], y[learn], person[learn], tries)
        lines[name] = line
        final[mask] = between(z[mask], points(line, rating[mask]))[0]
        out["speeds"][name] = {
            "learned on": int(learn.sum()),
            "line": [float(v) for v in line],
            "lichess": there,
            "test": judged(rows.filter(here), final[here], person[here], tries),
            "bands": by_band(rows.filter(here), final[here], person[here], tries),
        }
    out["test"] = judged(rows.filter(test), final[test], person[test], tries)
    out["players"] = ranges(*whole, who, lines)
    return out


def curve(single, whole, who: pl.DataFrame, name: str, tries: int = 300) -> dict:
    """One speed with three numbers, learned from all players of the first round."""
    of = single[0].select("game_id").join(who, on="game_id", how="left", maintain_order="left")
    parts = [(*single, of["player"].to_numpy()), theirs(*whole, who)[:3]]
    chosen = [(rows, speeds_of(rows) == name, z, person) for rows, z, person in parts]
    rating, y = (
        np.concatenate([arrays(rows)[i][mask] for rows, mask, _, _ in chosen]) for i in (0, 1)
    )
    z = np.concatenate([z[mask] for _, mask, z, _ in chosen])
    person = np.concatenate([person[mask] for _, mask, _, person in chosen])
    line, there = learned(rating, z, y, person, tries, numbers=3)
    return {"learned on": len(y), "line": [round(float(v), 1) for v in line], "lichess": there}


# How unsure a conversion may be, in points of rating to either side.
WIDEST = 150


def again(single, who: pl.DataFrame, found: dict, tries: int = 300) -> dict:
    """The curves on players that no conversion has ever seen."""
    rows, z = single
    of = rows.select("game_id").join(who, on="game_id", how="left", maintain_order="left")
    person, speed, rating = of["player"].to_numpy(), speeds_of(rows), arrays(rows)[0]
    final = np.zeros(len(rows))
    speeds = {}
    for name, learned_there in found["speeds"].items():
        mask = speed == name
        final[mask] = between(z[mask], points(learned_there["line"], rating[mask]))[0]
        here = rows.filter(mask), final[mask], person[mask], tries
        test, bands = judged(*here), by_band(*here)
        said = learned_there["lichess"].values()
        wide = max(max(at["high"] - at["rating"], at["rating"] - at["low"]) for at in said)
        off = max(abs(band["points off"]) for band in bands.values())
        fine = wide <= WIDEST and abs(test["ratio"] - 1) <= 0.05 and off <= 1
        speeds[name] = learned_there | {"test": test, "bands": bands, "passes": fine}
    known = np.isin(speed, list(speeds))
    whole = judged(rows.filter(known), final[known], person[known], tries)
    return found | {"speeds": speeds, "test": whole}


def theirs(rows: pl.DataFrame, z: np.ndarray, who: pl.DataFrame) -> tuple:
    """Only the decisions of the chosen players, whose they are, and in which half of the games."""
    sides = who.with_columns((pl.col("side") == "white").alias("white_to_move"))
    keys = ["game_id", "white_to_move"]
    of = rows.select(keys).join(sides, on=keys, how="left", maintain_order="left")
    own = of["player"].is_not_null().to_numpy()
    of = of.filter(own)
    return rows.filter(own), z[own], of["player"].to_numpy(), of["half"].to_numpy() == 1


def ranges(rows: pl.DataFrame, z: np.ndarray, who: pl.DataFrame, lines: dict) -> dict:
    """Does the range from one half of somebody's games hold for the other half?"""
    rows, z, person, second = theirs(rows, z, who)
    speed = speeds_of(rows)
    rating, y = arrays(rows)
    now = np.zeros(len(rows))
    for name in SPEEDS:
        mask = speed == name
        now[mask] = between(z[mask], points(lines[name], rating[mask]))[0]
    names, at = np.unique(person, return_inverse=True)
    far = covered(now, y, at, second, SPREAD, CLUSTER)
    return {
        "players": len(names),
        "range holds": float((np.abs(far) < NINETY).mean()),
        "on average off by": float(far.mean()),
    }


def read_who(path: Path) -> pl.DataFrame:
    return pl.read_csv(path, schema_overrides={"player": pl.UInt64, "game_id": pl.String})


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("step", choices=["pick", "move", "fit", "curve", "again"])
    parser.add_argument("--games", type=Path)
    parser.add_argument("--sampled", type=Path, help="pick: names of the players that were drawn")
    parser.add_argument("--used", type=Path, help="pick: who.csv of players to leave out")
    parser.add_argument("--speed", nargs="+", default=SPEEDS, help="pick: only these speeds")
    parser.add_argument("--per-speed", type=int, default=1600)
    parser.add_argument("--players", type=int, default=250)
    parser.add_argument("--by", type=int, help="move: points to add to every rating")
    parser.add_argument("--single", nargs="+", help="fit: start of the names of the tables")
    parser.add_argument("--whole", help="fit: start of the names of the tables")
    parser.add_argument("--who", type=Path, nargs="+")
    parser.add_argument("--change", type=Path, default=Path("reports/own-scores/change.json"))
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.step == "move":
        args.out.write_text(moved(args.games.read_text(), args.by))
        return
    args.out.mkdir(parents=True, exist_ok=True)
    if args.step == "pick":
        sampled = {player_id(name) for name in args.sampled.read_text().split()}
        used = set(read_who(args.used)["player"]) if args.used else set()
        found = pick(
            args.games.read_text(),
            sampled - used,
            args.per_speed,
            args.players,
            speeds=args.speed,
            used=used,
        )
        for name in ("single", "whole"):
            (args.out / f"{name}.pgn").write_text("\n\n".join(found[name]) + "\n")
            print(f"{len(found[name])} {name}")
        columns = {
            "game_id": pl.String,
            "side": pl.String,
            "player": pl.UInt64,
            "half": pl.Int64,
        }
        who = pl.DataFrame(found["who"], schema=columns, orient="row")
        who.write_csv(args.out / "who.csv")
        lines = who.select(pl.format("{} {}", "game_id", "side"))
        (args.out / "whole.pgn.sides").write_text("\n".join(lines.to_series()) + "\n")
        return
    change = tuple(json.loads(args.change.read_text()))
    who = pl.concat([read_who(path) for path in args.who])
    name = "conversion.json" if args.step == "fit" else "curves.json"
    single = tables(args.single, change)
    if args.step == "again":
        found = again(single, who, json.loads((args.out / name).read_text()))
    else:
        whole = tables([args.whole], change)
        if args.step == "fit":
            found = study(single, whole, who)
        else:
            curves = {speed: curve(single, whole, who, speed) for speed in args.speed}
            lines = {speed: one["line"] for speed, one in curves.items()}
            found = {"speeds": curves, "players": ranges(*whole, who, lines)}
    text = json.dumps(found, indent=2)
    print(text)
    (args.out / name).write_text(text + "\n")


if __name__ == "__main__":
    main()
