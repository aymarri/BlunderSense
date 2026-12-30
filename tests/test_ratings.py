import numpy as np
import polars as pl
import pytest

from blundersense import ratings
from blundersense.persistence import player_id, probability

SOME = ["bullet", "blitz"]


def players(count: int, games: int, seed: int = 0, gap: float = 300.0, tilt: float = 60.0):
    """Players of a site where a rating means `gap` points more, and more so for strong players."""
    rng = np.random.default_rng(seed)
    size = count * games * 25
    game = np.repeat(np.arange(count * games), 25)
    who = game // games
    raw = rng.integers(400, 2000, count)[who].astype(float)
    level = rng.normal(0, 0.27, count)[who]
    position = np.log(rng.beta(1.5, 14, size) + 1e-4)
    # The stronger the player, the fewer blunders: 6% fewer for every 100 points.
    z = np.column_stack([position - 0.0006 * (raw + by - 1500) + 0.3 for by in ratings.MOVES])
    truth = position - 0.0006 * (raw + gap + tilt * (raw - 1200) / 400 - 1500) + 0.3
    speed = rng.integers(0, 3, count * games)[game]
    rows = pl.DataFrame(
        {
            "game_id": game.astype(str),
            "white_to_move": np.ones(size, bool),
            "mover_rating": raw.astype(np.uint16),
            "base_s": np.array([60, 300, 600])[speed],
            "inc_s": np.zeros(size, int),
            "blunder": rng.random(size) < probability(truth + level),
        }
    )
    dealt = pl.DataFrame(
        {
            "game_id": np.arange(count * games).astype(str),
            "side": ["white"] * (count * games),
            "player": (np.arange(count * games) // games).astype(np.uint64),
            "half": np.arange(count * games) % 2,
        }
    )
    return (rows, z), dealt


def test_the_right_line_is_found_again():
    (rows, z), _ = players(6000, 2)
    line = ratings.line_through(
        rows["mover_rating"].to_numpy().astype(float), z, rows["blunder"].to_numpy().astype(float)
    )
    assert line[0] == pytest.approx(300, abs=60)
    assert line[1] == pytest.approx(60, abs=60)


def test_numbers_between_two_moves_lie_on_a_line():
    z = np.arange(len(ratings.MOVES), dtype=float)[None].repeat(3, 0)
    now, slope = ratings.between(z, np.array([0.0, 100.0, 5000.0]))
    assert now == pytest.approx([3, 3.5, 8], abs=1e-3)
    assert slope == pytest.approx([1 / 200] * 3)


def test_a_study_of_players_who_fit_passes_and_says_how_sure_it_is():
    single, dealt = players(3000, 2)
    # Half of the players teach, the other half test.
    dealt = dealt.with_columns((pl.col("player") % 2).cast(pl.Int64).alias("half"))
    whole, again = players(250, 16, seed=5)
    names = again["game_id"] + "w"
    whole = (whole[0].with_columns(pl.col("game_id") + "w"), whole[1])
    again = again.with_columns(names.alias("game_id"), pl.col("player") + 100_000)
    found = ratings.study(single, whole, pl.concat([dealt, again]), tries=40)
    assert found["test"]["ratio"] == pytest.approx(1, abs=0.05)
    assert found["players"]["players"] == 250
    assert found["players"]["range holds"] > 0.85
    for speed in found["speeds"].values():
        at = speed["lichess"]["1400"]
        assert at["low"] < at["rating"] < at["high"]
        assert at["rating"] == pytest.approx(1730, abs=200)
        assert set(speed["bands"]) <= {"0 to 600", "600 to 1000", "1000 to 1400", "1400 to 1800"}


def test_speeds_have_the_names_of_the_site():
    times = {(60, 1): "bullet", (120, 1): "bullet", (180, 0): "blitz", (300, 5): "blitz"}
    times |= {(600, 0): "rapid", (900, 10): "rapid", (15, 0): None, (1800, 0): None}
    for (base, increment), name in times.items():
        assert ratings.speed_of(base, increment) == name


def pgn(place: int, white: str, black: str, rating: int = 900, time: str = "300+0", plies=30):
    moves = " ".join(["1. e4 {[%clk 0:04:59.9]}"] * plies)
    return (
        f'[Event "Rated Blitz game"]\n[Site "https://www.chess.com/game/live/{place}"]\n'
        f'[White "{white}"]\n[Black "{black}"]\n[WhiteElo "{rating}"]\n[BlackElo "{rating + 7}"]\n'
        f'[TimeControl "{time}"]\n\n{moves} 1-0\n\n'
    )


def test_games_are_picked_by_the_rules():
    text = "".join(pgn(i, "busy", "x") for i in range(20))
    text += "".join(pgn(100 + i, "x", "calm") for i in range(5))
    text += "".join(pgn(200 + i, "calm", "x", time="60+0") for i in range(5))
    text += (
        pgn(300, "calm", "busy")
        + pgn(301, "short", "x", plies=8)
        + pgn(302, "long", "x", 9, "1800+0")
    )
    text += pgn(303, "again", "x") * 2
    sampled = {player_id(name) for name in ("busy", "calm", "short", "long", "again")}
    found = ratings.pick(text, sampled, per_speed=10, players=1)
    assert len(found["whole"]) == 16
    by_player: dict = {}
    for place, side, who, half in found["who"]:
        by_player.setdefault(who, []).append((place, side, half))
    busy, calm = by_player[player_id("busy")], by_player[player_id("calm")]
    assert len(busy) == 16 and sum(half for *_, half in busy) == 8
    # Two games for each speed, all in the same half, and none against another drawn player.
    assert len(calm) == 4 and len({half for *_, half in calm}) == 1
    assert {side for place, side, _ in calm if int(place) < 200} == {"black"}
    assert len(by_player[player_id("again")]) == 1
    assert set(by_player) == {player_id(name) for name in ("busy", "calm", "again")}


def test_a_second_round_takes_new_players_only():
    text = pgn(1, "old", "x") + pgn(2, "new", "old") + pgn(3, "new", "x")
    text += pgn(4, "new", "y", time="60+0")
    used = {player_id("old")}
    found = ratings.pick(text, {player_id("new")}, 10, 0, speeds=["blitz"], used=used)
    assert [place for place, *_ in found["who"]] == ["3"]


def test_moving_ratings_changes_nothing_else():
    text = pgn(1, "a", "b", rating=900)
    other = ratings.moved(text, 200)
    assert '[WhiteElo "1100"]' in other and '[BlackElo "1107"]' in other
    assert ratings.moved(other, -200) == text
    assert '[WhiteElo "100"]' in ratings.moved(text, -2000)


def test_a_second_round_with_a_curve():
    single, dealt = players(2500, 2)
    whole, again = players(100, 16, seed=5)
    names = again["game_id"] + "w"
    whole = (whole[0].with_columns(names.gather(whole[0]["game_id"].cast(pl.Int64))), whole[1])
    again = again.with_columns(names.alias("game_id"), pl.col("player") + 100_000)
    dealers = pl.concat([dealt, again])
    curves = {name: ratings.curve(single, whole, dealers, name, tries=20) for name in SOME}
    assert all(len(one["line"]) == 3 for one in curves.values())
    assert curves["blitz"]["lichess"]["1400"]["rating"] == pytest.approx(1730, abs=120)
    # No curve was learned for rapid, so it is left out of what holds for all speeds together.
    fresh = ratings.again(players(2500, 2, seed=9)[0], dealt, {"speeds": curves}, tries=20)
    assert fresh["test"]["ratio"] == pytest.approx(1, abs=0.06)
    parts = [one["test"]["decisions"] for one in fresh["speeds"].values()]
    assert fresh["test"]["decisions"] == sum(parts)
    for one in fresh["speeds"].values():
        assert one["test"]["ratio"] == pytest.approx(1, abs=0.08)
        assert all(abs(band["points off"]) < 1.7 for band in one["bands"].values())
