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
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
from pathlib import Path

import numpy as np
import polars as pl

from blundersense.data import load
from blundersense.own import correct

EACH = 300
PERIOD_MARK, WHOLE_MARK = 0.07, 0.03
TODAY = "2026-10"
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


def period_of(date: int, starts: list[int]) -> int:
    return int(np.searchsorted(starts, date, side="right")) - 1


def pick(folder: Path, program: str, starts: list[int], each: int) -> tuple[list[str], list[str]]:
    """The same number of games from every period, spread evenly over its months, and one side."""
    piles: dict[int, dict[int, list]] = {}
    for month in sorted(p for p in folder.iterdir() if p.is_dir()):
        file = folder / f"{month.name}.txt"
        subprocess.run([program, month, "--games", "--out", file], check=True, capture_output=True)
        for part in ("\n" + file.read_text()).split("\n[Event ")[1:]:
            tags = dict(re.findall(r'^\[(\w+) "(.*)"\]$', "[Event " + part, re.M))
            date = int(tags["UTCDate"].replace(".", ""))
            pile = piles.setdefault(period_of(date, starts), {}).setdefault(date // 100, [])
            pile.append((tags["Site"].rsplit("/", 1)[1], "[Event " + part.strip()))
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


def over_expected(rows: pl.DataFrame, chance: np.ndarray | None = None) -> float:
    return rows["blunder"].sum() / (rows["typical"].to_numpy() if chance is None else chance).sum()


def crossing(factors: list[float], values: list[float], wanted: float) -> float:
    """Where a rising line of measurements reaches this value."""
    slope, start = np.polyfit(np.log(factors), values, 1)
    return float(np.exp((wanted - start) / slope))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("step", choices=["months", "pick", "fit"])
    parser.add_argument("--tables", type=Path)
    parser.add_argument("--games", type=Path)
    parser.add_argument("--program", default="extractor/target/release/blundersense-extractor")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.step == "months":
        found = months(args.tables)
        for month, row in found.items():
            print(month, *(f"{value:8.2f}" for value in row.values()), flush=True)
        (args.out / "months.json").write_text(json.dumps(found, indent=1) + "\n")
        return
    starts = json.loads(Path("reports/own-scores/periods.json").read_text())["starts"]
    if args.step == "pick":
        games, sides = pick(args.games, args.program, starts, EACH)
        (args.out / "games.txt").write_text("\n\n".join(games) + "\n")
        (args.out / "games.txt.sides").write_text("\n".join(sides) + "\n")
        print(f"{len(games)} games from {len(starts)} periods")
        return
    fit(args, starts)


def fit(args: argparse.Namespace, starts: list[int]) -> None:
    """The factor of each period from one half of its games, and the test on the other half."""
    change = tuple(json.loads((args.out / "change.json").read_text()))
    sides = pl.read_csv(
        args.games / "games.txt.sides",
        separator=" ",
        has_header=False,
        new_columns=["game_id", "side"],
    ).with_columns(white_to_move=pl.col("side") == "white")
    keys = ["game_id", "white_to_move"]
    work = args.games / "tables"
    work.mkdir(exist_ok=True)

    def ready(rows: pl.DataFrame) -> pl.DataFrame:
        when = pl.Series(np.searchsorted(starts, rows["date"].to_numpy(), side="right") - 1)
        learn = rows["game_id"].hash(seed=4) % 2 == 0
        return rows.with_columns(when.alias("period"), learn.alias("learn")).join(
            sides, on=keys, how="semi"
        )

    own = ready(table(args.program, args.games / "own.pgn", 1.0, work / "own.parquet"))
    own = own.with_columns(typical=pl.Series(correct(own, change)))
    factors = [0.8, 0.9, 1.0, 1.15, 1.3, 1.5]
    tried = [
        ready(table(args.program, args.games / "games.txt", f, work / f"{f}.parquet"))
        for f in factors
    ]

    def part(rows: pl.DataFrame, period: int, learn: bool) -> pl.DataFrame:
        return rows.filter(pl.col("period") == period, pl.col("learn") == learn)

    chosen = []
    for period in range(len(starts)):
        wanted = over_expected(part(own, period, True))
        values = [over_expected(part(rows, period, True)) for rows in tried]
        last = period == len(starts) - 1
        chosen.append(1.0 if last else round(crossing(factors, values, wanted), 2))
    result, converted, ours = [], [], []
    for period, factor in enumerate(chosen):
        rows = ready(table(args.program, args.games / "games.txt", factor, work / "now.parquet"))
        test, mine = part(rows, period, False), part(own, period, False)
        before = over_expected(part(tried[factors.index(1.0)], period, False))
        ratio = over_expected(test) / over_expected(mine)
        converted.append(test)
        ours.append(mine)
        result.append(
            {
                "from": starts[period],
                "factor": factor,
                "games in the test half": test["game_id"].n_unique(),
                "blunders": int(test["blunder"].sum()),
                "converted against own": ratio,
                "not converted against own": before / over_expected(mine),
                "passes": abs(ratio - 1) <= PERIOD_MARK,
            }
        )
        print(result[-1], flush=True)
    whole = over_expected(pl.concat(converted)) / over_expected(pl.concat(ours))
    found = {"periods": result, "all": whole, "passes": abs(whole - 1) <= WHOLE_MARK}
    print("all periods together", whole)
    (args.out / "scale.json").write_text(json.dumps(found, indent=2) + "\n")


if __name__ == "__main__":
    main()
