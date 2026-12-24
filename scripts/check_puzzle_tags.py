"""Does "fork" mean the same here as on Lichess? Compares the explainer with the tags on puzzles.

Lichess tags its puzzles with a program of its own. A puzzle starts with a blunder and goes on with
the punishment, so it can be handed to the explainer as it is.

    curl -r 0-8000000 -o puzzles.csv.zst https://database.lichess.org/lichess_db_puzzle.csv.zst
    python scripts/check_puzzle_tags.py puzzles.csv.zst
"""

import csv
import io
import json
import sys
from collections import Counter
from itertools import islice
from pathlib import Path

import zstandard

sys.path.insert(0, str(Path(__file__).parents[1]))
from blundersense.explain import answers  # noqa: E402

TAGS = {
    "fork": {"fork"},
    "pin": {"pin"},
    "pinned_defender": {"pin"},
    "skewer": {"skewer"},
    "discovered_attack": {"discoveredAttack", "discoveredCheck"},
    "trapped_piece": {"trappedPiece"},
    "promotion": {"promotion"},
    "back_rank_mate": {"backRankMate"},
    "mate": {"mate"},
    "hanging_piece": {"hangingPiece"},
    "removed_defender": {"capturingDefender"},
}


def lines(path: Path):
    """Whole lines from a file that may stop in the middle."""
    with path.open("rb") as file:
        text = io.TextIOWrapper(zstandard.ZstdDecompressor().stream_reader(file), encoding="utf-8")
        try:
            yield from text
        except zstandard.ZstdError:
            return


def main() -> None:
    puzzles = list(islice(csv.DictReader(lines(Path(sys.argv[1]))), 100_000))
    questions = []
    for puzzle in puzzles:
        played, *reply = puzzle["Moves"].split()
        questions.append({"fen": puzzle["FEN"], "played": played, "reply": reply})
    claims, agree = Counter(), Counter()
    for puzzle, answer in zip(puzzles, answers(questions), strict=True):
        if answer["wrong"]:
            kind = answer["wrong"]["kind"]
            claims[kind] += 1
            agree[kind] += bool(TAGS.get(kind, set()) & set(puzzle["Themes"].split()))
    print(json.dumps({"puzzles": len(puzzles), "explained": claims.total()}))
    for kind, count in claims.most_common():
        print(f"{kind:18s} {count:6d} claims, the tag agrees in {100 * agree[kind] / count:.0f}%")


if __name__ == "__main__":
    main()
