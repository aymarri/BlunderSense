# BlunderSense

**Which of your chess mistakes are really yours, and can you prove it?**

Chess tools count your mistakes. That is unfair: a player who loves sharp positions will always
look worse than one who trades queens on move ten. BlunderSense asks a better question. *Would a
typical player of your rating, in the same position, with the same seconds left, have gone wrong
too?* Whatever is left over is yours, and that is what is worth training.

It is the idea behind expected goals in football, applied to blunders.

> **Status: early.** The data pipeline, the blunder model and the first study are done. There is no
> app yet. See the [plan](docs/plan.md).

## First results

**1. Blunders can be predicted, and the percentages can be trusted.** Tested on 1.6 million
decisions from a month the model had never seen. When it says 20%, a blunder happens about 20% of
the time, and it stays within 0.4 points in every rating and clock band.

| Model | AUC (0.5 = coin toss, 1 = perfect) |
|---|---|
| Rating and clock only | 0.624 |
| Position only | 0.757 |
| **Position, rating, clock and recent mistakes** | **0.820** |

**2. Your general level is real. Most "weaknesses" are not proven.** Across 3,500 players, blundering
more than expected in one half of your games says a lot about the other half. But single themes,
such as "bad at endgames", were close to noise after about 27 games per half.

![Agreement between two halves of a player's games](reports/persistence/themes.png)

So BlunderSense will not tell you that you have a weakness until it has enough games to back it up.

Full write ups: [predicting blunders](reports/first-results/README.md) and
[do weaknesses last?](reports/persistence/README.md)

## How it works

```mermaid
flowchart LR
    A[Lichess archive] --> B[Rust extractor]
    B --> C[One row per decision]
    C --> D[Chance a typical player blunders]
    C --> E[What you actually did]
    D --> F[Blunders over expected]
    E --> F
    F --> G[Does it last? Then train it]
```

1. The **extractor** reads Lichess's public games and writes one row for every decision a player
   made: the board, both ratings, both clocks and the engine's view, all as they were *before* the
   move.
2. The **model** learns how often people blunder in each kind of situation.
3. **Blunders over expected** compares a player with the model and works out how much of the
   difference could be luck.

A blunder here is a move that throws away at least 20 percentage points of winning chances.

## Run it yourself

You need [Rust](https://rustup.rs) and Python 3.11 or newer.

```bash
git clone https://github.com/aymarri/BlunderSense.git
cd BlunderSense
pip install -e ".[dev]"
cargo build --release --manifest-path extractor/Cargo.toml
```

Get a sample spread across a month (about 250 MB, not the full 30 GB):

```bash
python -m blundersense.download 2026-10 --chunks 32 --out data/raw/2026-10
python -m blundersense.download 2026-11 --chunks 16 --out data/raw/2026-11
```

Turn it into tables. On Windows the program is `extractor\target\release\blundersense-extractor.exe`.

```bash
extractor/target/release/blundersense-extractor data/raw/2026-10 --out data/rows/2026-10.parquet
extractor/target/release/blundersense-extractor data/raw/2026-11 --out data/rows/2026-11.parquet
```

Train the network (about 25 minutes on four CPU cores), then compare every model on November:

```bash
python -m blundersense.train --train data/rows/2026-10.parquet --out models/net.pt --epochs 2
python -m blundersense.evaluate --train data/rows/2026-10.parquet --test data/rows/2026-11.parquet --net models/net.pt --out reports/first-results
```

## What is where

| Path | What it does |
|---|---|
| `extractor/` | Rust program that turns Lichess archives into tables |
| `blundersense/net.py`, `train.py` | The PyTorch model and its training |
| `blundersense/baselines.py`, `evaluate.py` | Simpler models, and a fair comparison on a later month |
| `blundersense/weakness.py` | Blunders over expected |
| `blundersense/persistence.py` | The test of whether weaknesses last |
| `docs/research.md` | What others have already done, with sources |
| `docs/plan.md` | Goals, how each one could fail, and the roadmap |

## Tests

```bash
pytest
cargo test --manifest-path extractor/Cargo.toml
```

`python scripts/check_extractor.py data/rows/2026-11.parquet` also recomputes every board feature
with a second chess library and compares.

## Fair play and privacy

BlunderSense only looks at finished games. It is not built to help during one, because that is
cheating. Usernames are turned into numbers by the extractor and never appear in tables or reports.

## Credits

Built by Ammar. Games come from the [Lichess open database](https://database.lichess.org) (CC0).
Released under the [GNU GPL v3](LICENSE).
