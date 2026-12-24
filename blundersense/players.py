"""Downloads the analysed games of named Lichess players.

    python -m blundersense.players SomeName --games 300 --out data/players

Only games that already have computer analysis are useful, so request analysis on Lichess for the
games you want studied. Usernames stay in the raw files on your own disk: the extracted table and
every report identify players by a number only.
"""

from __future__ import annotations

import argparse
import random
import re
import time
import urllib.error
import urllib.parse
from pathlib import Path

import zstandard

from blundersense.download import _open

API = "https://lichess.org/api/games/user/{name}?{query}"
VALID_NAME = re.compile(r"[A-Za-z0-9_-]{2,30}")


def url_for(name: str, games: int, speeds: str = "bullet,blitz,rapid") -> str:
    if not VALID_NAME.fullmatch(name):
        raise ValueError(f"not a Lichess username: {name!r}")
    query = urllib.parse.urlencode(
        {
            "max": games,
            "rated": "true",
            "analysed": "true",
            "evals": "true",
            "clocks": "true",
            "perfType": speeds,
        }
    )
    return API.format(name=name, query=query)


def fetch(name: str, games: int, out: Path) -> int:
    """Saves one player's games and returns how many there were."""
    path = out / f"{name.lower()}.pgn"
    if not path.exists():
        with _open(url_for(name, games), {"Accept": "application/x-chess-pgn"}) as response:
            text = response.read()
        partial = path.with_suffix(".part")
        partial.write_bytes(text)
        partial.rename(path)
    return path.read_bytes().count(b"[Event ")


def names_in(archive: Path, count: int, seed: int = 0) -> list[str]:
    """Random players from downloaded archive chunks, for research on the general population."""
    found: set[str] = set()
    for chunk in sorted(archive.glob("*.pgn.zst")):
        # One block is about 13,000 games, which is plenty of names from each part of the month.
        with chunk.open("rb") as file:
            text = zstandard.ZstdDecompressor().stream_reader(file).read(40_000_000)
        for game in text.split(b"\n[Event ")[1:]:
            if b"%eval" in game and b'Title "BOT"' not in game:
                found.update(re.findall(rb'\[(?:White|Black) "([^"]+)"\]', game))
    names = sorted(name.decode() for name in found)
    return random.Random(seed).sample(names, min(count, len(names)))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("names", nargs="*")
    parser.add_argument("--games", type=int, default=300, help="most recent games per player")
    parser.add_argument("--out", type=Path, default=Path("data/players"))
    parser.add_argument("--sample-from", type=Path, help="also take random players from here")
    parser.add_argument("--sample", type=int, default=100)
    parser.add_argument("--minutes", type=float, default=30, help="stop after this long")
    args = parser.parse_args()

    names = list(args.names)
    if args.sample_from:
        names += names_in(args.sample_from, args.sample)
    args.out.mkdir(parents=True, exist_ok=True)
    started = time.time()
    total = missing = 0
    for index, name in enumerate(names, start=1):
        if time.time() - started > 60 * args.minutes:
            print("time limit reached")
            break
        try:
            total += fetch(name, args.games, args.out)
        except urllib.error.HTTPError as error:
            if error.code == 429:
                # Lichess asks clients to wait a full minute when told to slow down.
                time.sleep(65)
                continue
            if error.code != 404:
                raise
            missing += 1
            # A few closed accounts are normal. Every request failing means something else is
            # wrong, such as Lichess refusing exports to servers, so do not carry on in silence.
            if missing >= 5 and total == 0:
                raise SystemExit(
                    "Lichess answered 'not found' for the first 5 players. "
                    "It may be refusing game exports from this network: try your own computer."
                ) from error
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            continue
        if index % 10 == 0:
            print(f"{index}/{len(names)} players, {total} games", flush=True)
    print(f"done: {total} games")


if __name__ == "__main__":
    main()
