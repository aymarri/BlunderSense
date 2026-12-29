"""How large were Lichess's scores, and when did that change?

Lichess changed its engine, and the unit of its scores, several times. The model learned from
scores of October 2026. The rules are in reports/own-scores/PROTOCOL.md.

With a small sample of every month in data/scale/raw and B as the extractor:

    for m in data/scale/raw/*; do $B $m --out data/scale/bare/$(basename $m).parquet; done
    python -m blundersense.scale months --tables data/scale/bare --out reports/own-scores

`periods.json` then says from which day on each period begins. For every period:

    python -m blundersense.scale pick --games data/scale/raw --program $B --out data/scale
    node app/tools/score-games.ts data/scale/games.txt data/scale/own.pgn
    python -m blundersense.scale fit --games data/scale --program $B --out reports/own-scores

The second study does the same with `pick --each 1000 --known data/scale/games.txt.sides` and
`fit --known data/scale/games.txt.sides`, on the games of both. `players` then reads the tables that
`fit` left behind, and says whether players with the same rating blundered as often in every period.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from functools import cache
from pathlib import Path

import numpy as np
import polars as pl

from blundersense.data import load
from blundersense.own import correct

RESULTS = Path("reports/own-scores")
EACH = 300
PERIOD_MARK, WHOLE_MARK = 0.07, 0.03
FACTORS = [0.8, 0.9, 1.0, 1.15, 1.3, 1.5]
SPEEDS = ["blitz", "rapid"]


def sizes(rows: pl.DataFrame) -> dict[str, float]:
    """The score of a material lead with nothing hanging. It hardly depends on who played."""
    lead = pl.col("own_material").cast(pl.Int32) - pl.col("opp_material").cast(pl.Int32)
    calm = rows.filter(~pl.col("eval_is_mate"), pl.col("own_hanging") + pl.col("opp_hanging") == 0)
    calm = calm.with_columns(lead=lead)
    middle = rows.filter(pl.col("mover_rating").is_between(1400, 1900))
    return {
        "games": rows["game_id"].n_unique(),
        "blunders in 100 moves": 100 * float(middle["blunder"].mean()),
        **{f"score {n} points ahead": lead_score(calm, n) for n in (1, 2, 3, 5)},
    }


def lead_score(calm: pl.DataFrame, points: int) -> float:
    return float(calm.filter(pl.col("lead") == points)["eval_cp"].median() or 0) / 100


def months(tables: Path) -> dict[str, dict[str, float]]:
    found = {}
    for path in sorted(tables.glob("*.parquet")):
        found[path.stem] = sizes(load(path, speeds=SPEEDS))
    return found


@cache
def periods() -> tuple[list[int], list[float]]:
    found = json.loads((RESULTS / "scale.json").read_text())["periods"]
    return [one["from"] for one in found], [one["factor"] for one in found]


def factor_on(date: int) -> float:
    """What to multiply Lichess's scores with in a game of this day, written like 20260906."""
    starts, factors = periods()
    return factors[period_of(date, starts)]


def period_of(date: int, starts: list[int]) -> int:
    return int(np.searchsorted(starts, date, side="right")) - 1


def pick(
    folder: Path, program: str, starts: list[int], each: int, known: frozenset[str] = frozenset()
) -> tuple[list[str], list[str]]:
    """The same number of games from every period, spread evenly over its months, and one side.

    Without the `known` games, and then also without the last period, which needs no factor."""
    piles: dict[int, dict[int, list]] = {}
    for month in sorted(p for p in folder.iterdir() if p.is_dir()):
        file = folder / f"{month.name}.txt"
        subprocess.run([program, month, "--games", "--out", file], check=True, capture_output=True)
        for part in ("\n" + file.read_text()).split("\n[Event ")[1:]:
            tags = dict(re.findall(r'^\[(\w+) "(.*)"\]$', "[Event " + part, re.M))
            date, place = int(tags["UTCDate"].replace(".", "")), tags["Site"].rsplit("/", 1)[1]
            period = period_of(date, starts)
            if known and (place in known or period == len(starts) - 1):
                continue
            pile = piles.setdefault(period, {}).setdefault(date // 100, [])
            pile.append((place, "[Event " + part.strip()))
        file.unlink()
    rng = np.random.default_rng(12)
    games, sides = [], []
    for _, by_month in sorted(piles.items()):
        for pile in by_month.values():
            rng.shuffle(pile)
        taken = 0
        while taken < each and any(by_month.values()):
            for pile in by_month.values():
                if pile and taken < each:
                    place, game = pile.pop()
                    games.append(game)
                    sides.append(f"{place} {rng.choice(['white', 'black'])}")
                    taken += 1
    return games, sides


def table(program: str, games: Path, factor: float, out: Path) -> pl.DataFrame:
    """Every decision with Lichess's scores multiplied by this."""
    model = "app/public/model.bin"
    command = [program, games, "--scale", str(factor), "--model", model, "--out", out]
    subprocess.run(command, check=True, capture_output=True)
    return load(out)


def over_expected(rows: pl.DataFrame) -> float:
    return rows["blunder"].sum() / rows["typical"].sum()


def crossing(factors: list[float], values: list[float], wanted: float) -> float:
    """Where a rising line of measurements reaches this value."""
    slope, start = np.polyfit(np.log(factors), values, 1)
    return float(np.exp((wanted - start) / slope))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("step", choices=["months", "pick", "fit", "players"])
    parser.add_argument("--tables", type=Path)
    parser.add_argument("--games", type=Path)
    parser.add_argument("--each", type=int, default=EACH, help="pick: games of each period")
    parser.add_argument("--known", type=Path, help="games of an earlier study, only for learning")
    parser.add_argument("--program", default="extractor/target/release/blundersense-extractor")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.step == "months":
        found = months(args.tables)
        for month, row in found.items():
            print(month, *(f"{value:8.2f}" for value in row.values()), flush=True)
        (args.out / "months.json").write_text(json.dumps(found, indent=1) + "\n")
        return
    starts = json.loads((RESULTS / "periods.json").read_text())["starts"]
    known = frozenset(sides_in(args.known)["game_id"]) if args.known else frozenset()
    if args.step == "pick":
        games, sides = pick(args.games, args.program, starts, args.each, known)
        (args.out / "games.txt").write_text("\n\n".join(games) + "\n")
        (args.out / "games.txt.sides").write_text("\n".join(sides) + "\n")
        print(f"{len(games)} games from {len(starts)} periods")
        return
    if args.step == "players":
        found = {start: players(args.games, i, args.out) for i, start in enumerate(starts)}
        (args.out / "players.json").write_text(json.dumps(found, indent=2) + "\n")
        print(json.dumps(found, indent=1))
        return
    fit(args, starts, known)


def players(folder: Path, period: int, out: Path) -> dict:
    """Real against expected blunders by the app's own engine, whose scores never changed."""
    rows = load(folder / "tables" / f"{period}-own.1.0.parquet")
    change = tuple(json.loads((out / "change.json").read_text()))
    rows = rows.with_columns(typical=pl.Series(correct(rows, change)))
    games = rows.group_by("game_id").agg(pl.col("blunder", "typical").sum()).sort("game_id")
    sums = games.select("blunder", "typical").to_numpy().astype(float)
    rng, share = np.random.default_rng(0), np.full(len(sums), 1 / len(sums))
    drawn = np.array([rng.multinomial(len(sums), share) @ sums for _ in range(1000)])
    low, high = np.percentile(drawn[:, 0] / drawn[:, 1], [2.5, 97.5])
    ratio = sums[:, 0].sum() / sums[:, 1].sum()
    return {"games": len(sums), "ratio": float(ratio), "low": float(low), "high": float(high)}


def sides_in(path: Path) -> pl.DataFrame:
    columns = ["game_id", "side"]
    found = pl.read_csv(path, separator=" ", has_header=False, new_columns=columns)
    return found.select("game_id", white_to_move=pl.col("side") == "white")


def split(text: str, starts: list[int]) -> list[str]:
    """The games of each period."""
    parts = [[] for _ in starts]
    for game in ("\n" + text).split("\n[Event ")[1:]:
        date = int(re.search(r'\[UTCDate "([\d.]+)"\]', game)[1].replace(".", ""))
        parts[period_of(date, starts)].append("[Event " + game.strip())
    return ["\n\n".join(part) + "\n" for part in parts]


def fit(args: argparse.Namespace, starts: list[int], known: frozenset[str] = frozenset()) -> None:
    """The factor of each period from one part of its games, and the test on the other part.

    The first study used half of its games for each. In the second one, all `known` games are for
    learning, and four in ten of the others."""
    change = tuple(json.loads((args.out / "change.json").read_text()))
    sides = sides_in(args.games / "games.txt.sides")
    work = args.games / "tables"
    work.mkdir(exist_ok=True)
    for name in ("games.txt", "own.pgn"):
        for period, games in enumerate(split((args.games / name).read_text(), starts)):
            (work / f"{period}-{name}").write_text(games)

    def rows(job: tuple[int, str, float]) -> pl.DataFrame:
        period, name, factor = job
        file = work / f"{period}-{name}"
        found = table(args.program, file, factor, file.with_suffix(f".{factor}.parquet"))
        found = found.join(sides, on=["game_id", "white_to_move"], how="semi")
        luck = pl.col("game_id").hash(seed=4)
        if not known:
            return found.with_columns(learn=luck % 2 == 0)
        old = pl.col("game_id").is_in(pl.Series(sorted(known)).implode())
        # The last period needs no factor, so all of its games can go into the test.
        fixed = period == len(starts) - 1
        return found.with_columns(learn=~pl.lit(fixed) & (old | (luck % 10 < 4)))

    def every(jobs: list[tuple[int, str, float]]) -> list[pl.DataFrame]:
        with ThreadPoolExecutor(4) as pool:
            return list(pool.map(rows, jobs))

    def half(found: pl.DataFrame, learn: bool) -> pl.DataFrame:
        return found.filter(pl.col("learn") == learn)

    count = range(len(starts))
    own = every([(period, "own.pgn", 1.0) for period in count])
    own = [found.with_columns(typical=pl.Series(correct(found, change))) for found in own]
    tried = [every([(period, "games.txt", factor) for period in count]) for factor in FACTORS]
    chosen = []
    for period in count[:-1]:
        wanted = over_expected(half(own[period], True))
        values = [over_expected(half(found[period], True)) for found in tried]
        chosen.append(round(crossing(FACTORS, values, wanted), 2))
    chosen.append(1.0)
    converted = every([(period, "games.txt", chosen[period]) for period in count])
    plain = tried[FACTORS.index(1.0)]
    result = []
    for period in count:
        test, ours = half(converted[period], False), over_expected(half(own[period], False))
        ratio = over_expected(test) / ours
        result.append(
            {
                "from": starts[period],
                "factor": chosen[period],
                "games in the test": test["game_id"].n_unique(),
                "blunders": int(test["blunder"].sum()),
                "converted against own": ratio,
                "not converted against own": over_expected(half(plain[period], False)) / ours,
                "passes": abs(ratio - 1) <= PERIOD_MARK,
            }
        )
        print(result[-1], flush=True)

    def together(tables: list[pl.DataFrame]) -> float:
        return over_expected(pl.concat([half(found, False) for found in tables]))

    whole = together(converted) / together(own)
    found = {"periods": result, "all": whole, "passes": abs(whole - 1) <= WHOLE_MARK}
    print("all periods together", whole)
    (args.out / "scale.json").write_text(json.dumps(found, indent=2) + "\n")


if __name__ == "__main__":
    main()
