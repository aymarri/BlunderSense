"""Downloads a small, evenly spread sample of a month of Lichess games.

A full month is about 30 GB. Taking the first few hundred megabytes would only cover the first
hours of the first day. The archives are written by pzstd as a chain of independent blocks, so
it is possible to start reading at any block instead.

    python -m blundersense.download 2026-10 --chunks 36 --out data/raw/2026-10
"""

from __future__ import annotations

import argparse
import time
import urllib.error
import urllib.request
from pathlib import Path

URL = "https://database.lichess.org/standard/lichess_db_standard_rated_{month}.pgn.zst"
# pzstd puts this 12 byte marker before each block: a skippable frame holding the block's size.
MARKER = bytes.fromhex("502a4d18") + (4).to_bytes(4, "little")
MARKER_SIZE = 12


def first_block(data: bytes) -> int | None:
    """Offset of the first compressed block in a slice that starts at an arbitrary byte."""
    at = data.find(MARKER)
    while at >= 0:
        if data[at + MARKER_SIZE : at + MARKER_SIZE + 4] == bytes.fromhex("28b52ffd"):
            return at + MARKER_SIZE
        at = data.find(MARKER, at + 1)
    return None


def offsets(size: int, chunks: int, chunk_bytes: int) -> list[int]:
    """Evenly spaced starting points that keep every slice inside the file."""
    last = max(0, size - chunk_bytes)
    return [round(i * last / max(1, chunks - 1)) for i in range(chunks)]


def _open(url: str, headers: dict[str, str] | None = None, method: str = "GET"):
    request = urllib.request.Request(url, headers=headers or {}, method=method)
    return urllib.request.urlopen(request, timeout=60)


def fetch(url: str, start: int, length: int, attempts: int = 4) -> bytes:
    for attempt in range(attempts):
        try:
            wanted = {"Range": f"bytes={start}-{start + length - 1}"}
            with _open(url, wanted) as response:
                if response.status != 206:
                    raise RuntimeError("the server ignored the range request")
                return response.read()
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if attempt == attempts - 1:
                raise
            time.sleep(2 ** (attempt + 1))
    raise AssertionError("unreachable")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("month", help="for example 2026-10")
    parser.add_argument("--chunks", type=int, default=36)
    parser.add_argument("--megabytes", type=float, default=10, help="size of each chunk")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()

    url = URL.format(month=args.month)
    chunk_bytes = int(args.megabytes * 1e6)
    with _open(url, method="HEAD") as response:
        size = int(response.headers["Content-Length"])
    args.out.mkdir(parents=True, exist_ok=True)

    # One request at a time, as a courtesy to a free service run by a charity.
    for index, start in enumerate(offsets(size, args.chunks, chunk_bytes)):
        path = args.out / f"{index:03d}.pgn.zst"
        if path.exists():
            continue
        data = fetch(url, start, chunk_bytes)
        begin = first_block(data)
        if begin is None:
            print(f"{path.name}: no block found, skipped")
            continue
        partial = path.with_suffix(".part")
        partial.write_bytes(data[begin:])
        partial.rename(path)
        print(f"{path.name}: {(len(data) - begin) / 1e6:.1f} MB", flush=True)


if __name__ == "__main__":
    main()
