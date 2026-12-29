import json
import re
from types import SimpleNamespace

import numpy as np
import polars as pl

from blundersense import scale

STARTS = [0, 20190101, 20240301]


def game(number: int, date: str) -> str:
    return (
        f'[Event "Rated game"]\n[Site "https://lichess.org/game{number:04}"]\n'
        f'[UTCDate "{date}"]\n\n1. e4 e5 1-0'
    )


def test_a_period_begins_on_its_first_day():
    dates = [20170401, 20181231, 20190101, 20240229, 20240301]
    assert [scale.period_of(date, STARTS) for date in dates] == [0, 0, 1, 1, 2]
    parts = scale.split("\n\n".join([game(1, "2018.12.31"), game(2, "2019.01.01")]), STARTS)
    assert [part.count("[Event ") for part in parts] == [1, 1, 0]


def test_games_are_spread_over_the_months(tmp_path, monkeypatch):
    months = {"2018-01": 9, "2018-02": 2, "2019-01": 9, "2024-03": 1}

    def program(command, **_):
        month = command[1].name
        lines = [game(i, f"{month.replace('-', '.')}.05") for i in range(months[month])]
        command[-1].write_text("\n\n".join(lines) + "\n")

    monkeypatch.setattr(scale.subprocess, "run", program)
    for month in months:
        (tmp_path / month).mkdir()
    games, sides = scale.pick(tmp_path, "program", STARTS, 6)
    found = [re.search(r"\d{4}\.\d{2}", re.search(r"UTCDate.*", one)[0])[0] for one in games]
    # The month with two games gives both, and the other one fills the rest.
    assert [found.count(month.replace("-", ".")) for month in months] == [4, 2, 6, 1]
    assert len(sides) == 13 and all(re.fullmatch(r"game\d{4} (white|black)", s) for s in sides)


def test_a_second_draw_leaves_out_known_games_and_the_last_period(tmp_path, monkeypatch):
    def program(command, **_):
        date = command[1].name.replace("-", ".") + ".05"
        command[-1].write_text("\n\n".join(game(i, date) for i in range(9)) + "\n")

    monkeypatch.setattr(scale.subprocess, "run", program)
    for month in ("2018-01", "2024-03"):
        (tmp_path / month).mkdir()
    known = frozenset({"game0001", "game0002"})
    games, _ = scale.pick(tmp_path, "program", STARTS, 20, known)
    assert len(games) == 7
    assert not any(place in one for one in games for place in known)
    assert all("2018" in one for one in games)


def test_the_factor_that_was_put_in_is_found(tmp_path, monkeypatch):
    """Scores that were too small by a known factor give too few blunders until it is put right."""
    rng = np.random.default_rng(1)
    truth = {2018: 1.25, 2020: 0.85, 2025: 1.0}
    games = [game(i, f"{year}.02.03") for i, year in enumerate(np.repeat(list(truth), 400))]
    lost = {i: rng.exponential(0.09, 60) for i in range(len(games))}

    def table(_program, file, factor, _out):
        rows = []
        for one in file.read_text().split("\n\n[Event"):
            number = int(re.search(r"game(\d{4})", one)[1])
            year = int(re.search(r'UTCDate "(\d{4})', one)[1])
            own = "own" in file.name
            size = 1.0 if own else factor / truth[year]
            rows += [(f"game{number:04}", True, bool(x * size >= 0.2), 0.1) for x in lost[number]]
        return pl.DataFrame(
            rows, schema=["game_id", "white_to_move", "blunder", "typical"], orient="row"
        )

    monkeypatch.setattr(scale, "table", table)
    monkeypatch.setattr(scale, "correct", lambda rows, _change: rows["typical"].to_numpy())
    (tmp_path / "change.json").write_text("[0, 0, 0, 0]")
    for name in ("games.txt", "own.pgn"):
        (tmp_path / name).write_text("\n\n".join(games) + "\n")
    lines = "\n".join(f"game{i:04} white" for i in range(len(games)))
    (tmp_path / "games.txt.sides").write_text(lines + "\n")
    scale.fit(SimpleNamespace(out=tmp_path, games=tmp_path, program=""), STARTS)
    found = json.loads((tmp_path / "scale.json").read_text())
    factors = [period["factor"] for period in found["periods"]]
    assert np.allclose(factors, list(truth.values()), atol=0.04)
    assert found["passes"] and all(period["passes"] for period in found["periods"])
    assert found["periods"][0]["not converted against own"] < 0.8

    # The games of an earlier study only help to learn.
    known = frozenset(f"game{i:04}" for i in range(100))
    scale.fit(SimpleNamespace(out=tmp_path, games=tmp_path, program=""), STARTS, known)
    again = json.loads((tmp_path / "scale.json").read_text())["periods"]
    assert 140 < again[0]["games in the test"] < 220 and again[2]["games in the test"] == 400
    assert np.allclose([p["factor"] for p in again], list(truth.values()), atol=0.05)
