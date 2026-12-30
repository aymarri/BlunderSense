# BlunderSense

**Which of your chess mistakes are really yours, and can you prove it?**

Chess tools count your mistakes. That is unfair: a player who loves sharp positions will always
look worse than one who trades queens on move ten. BlunderSense asks a better question. *Would a
typical player of your rating, in the same position, with the same seconds left, have gone wrong
too?* Whatever is left over is yours, and that is what is worth training.

It is the idea behind expected goals in football, applied to blunders.

> **Status:** the model, the studies and the app are built. The live download from Lichess could not be
> tried from the machine where the app is built, because Lichess refuses it. What is done and what is
> next is in [progress.md](docs/progress.md).

## The app

Type a Lichess or chess.com name and see which of your blunders are unusual for your level, why they were
blunders, and which positions to practise. Every game has its own page, and with 60 games or more you
see whether you are getting better. Everything runs in your browser, on a phone too. There is no server
and no account, and your games are only kept on your device.

**Try it: https://aymarri.github.io/BlunderSense/**

Something not working? [This page](https://aymarri.github.io/BlunderSense/#check) tries every part on
your device and says what is wrong. It does not show your name.

It only says what the studies below support. How its numbers were checked is
[written up here](reports/app/README.md).

## First results

**1. Blunders can be predicted, and the percentages can be trusted.** Tested on 1.6 million
decisions from a month the model had never seen. When it says 20%, a blunder happens about 20% of
the time, and it stays within 0.4 points in every rating and clock band. A [second
model](reports/better-model/README.md), from seven months and with more to look at, was clearly better on 11.8 million
decisions (AUC 0.840 against 0.821), so the app uses that one.

| Model | AUC (0.5 = coin toss, 1 = perfect) |
|---|---|
| Rating and clock only | 0.624 |
| Position only | 0.757 |
| **Position, rating, clock and recent mistakes** | **0.820** |

**2. Your general level is real. Most "weaknesses" are not proven.** Across 3,500 players, blundering
more than expected in one half of your games says a lot about the other half. But single themes,
such as "bad at endgames", were close to noise after about 27 games per half.

![Agreement between two halves of a player's games](reports/persistence/themes.png)

Then came 24 narrower themes, such as missed forks and weak back ranks, on 1,177 players with at least
200 analysed games. Two passed: putting a piece where it can be taken, and blundering with a capture.
Three were real but too faint to tell one person about. The rest could not be shown.

![Agreement between two halves for 24 narrow themes](reports/narrow-themes/themes.png)

A second study asked *when* people go wrong: after a loss, late in a session, by moving too fast and ten more. One
of 13 lasted: going wrong [right after the opponent did](reports/when/README.md). It held on two fresh months, and so did
the two habits above.

So BlunderSense will not tell you that you have a weakness until it has enough games to back it up.

**3. The model knows where rating helps, but it helps less than you would think.** It can point to
positions that players 200 points higher handle better, and on 3.1 million new decisions the gaps it
predicted were real. Even in the best chosen positions, though, those 200 points only take away 3 or
4 blunders in 100. You can [try 120 of these positions](reports/trainable-positions/positions.md).

![Predicted against real gap between players 200 points apart](reports/trainable-positions/gaps.png)

**4. Explanations can be checked too.** BlunderSense says in plain English what went wrong, such as
"This allows Nxc7+, a fork", and only when an engine line proves it. On 3,000 random blunders it spoke
up for two in five, and 96% of its claims were true. A first version that said more failed its test, and
stayed out of the app.

**5. The app can score games itself, and that test found a mistake.** Most games on Lichess were never
analysed, so Stockfish runs on your device and fills the gap. The first test failed: Lichess has changed
the size of its scores several times, and the app had been comparing old and new ones. Now every score is
converted by its date. A second test failed too, because of bullet. In the third, on 600 new players, the
app's scores and Lichess's gave the same number of blunders over expected, within 1%.

![Blunders in 100 moves since 2017, by Lichess's scores](reports/own-scores/scores.png)

**6. The same rating means more on chess.com.** Players rated 1000 in rapid there blunder about as often as 1270s on
Lichess. That was [measured](reports/chess-com/README.md) on 11,800 public games. Bullet and rapid passed their test.
Blitz missed one of the marks at first. With a curve in place of a line it passed, on 1,552 new players.

![What a rating on chess.com means on Lichess](reports/chess-com/conversion.png)

Full write ups: [predicting blunders](reports/first-results/README.md),
[do weaknesses last?](reports/persistence/README.md),
[do narrow themes last?](reports/narrow-themes/README.md),
[when do people go wrong?](reports/when/README.md),
[which positions are worth training?](reports/trainable-positions/README.md),
[are the explanations true?](reports/explanations/README.md),
[can the app score games itself?](reports/own-scores/README.md),
[what does a chess.com rating mean?](reports/chess-com/README.md),
[are you getting better?](reports/progress/README.md) and
[is there a better model?](reports/better-model/README.md)

## Beat a 2250

Two real positions, both played by a 1500. In which one did they blunder? The model has already
answered 240 of these. The test was dropped before anybody played it, so there is no result, but you
can still [play the same rounds](duel/README.md).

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

Train the trees, then the network, which takes longest, then the blend of the two on other games of the month:

```bash
python -m blundersense.train trees --rows data/rows/2026-10.parquet --out models/next
python -m blundersense.train net --rows data/rows/2026-10.parquet --out models/next --epochs 2
python -m blundersense.judge --folder models/next --rows data/rows/2026-10-more.parquet
```

The model in the app learned from seven months, which took two hours on four CPU cores. How it was chosen and tested is in
[its own report](reports/better-model/README.md). To compare simple models on a later month:

```bash
python -m blundersense.evaluate --train data/rows/2026-10.parquet --test data/rows/2026-11.parquet --out reports/first-results
```

## What is where

| Path | What it does |
|---|---|
| `extractor/` | Rust program that turns Lichess archives into tables |
| `blundersense/net.py`, `train.py` | The PyTorch model and its training |
| `blundersense/baselines.py`, `evaluate.py` | Simpler models, and a fair comparison on a later month |
| `blundersense/weakness.py` | Blunders over expected |
| `blundersense/persistence.py` | The test of whether weaknesses last |
| `blundersense/narrow.py` | The test of 24 narrow themes |
| `blundersense/habits.py` | The two themes that passed, made ready for the app |
| `blundersense/when.py`, `gifts.py` | The study of when people go wrong, and the theme that passed it |
| `blundersense/judge.py` | The best model, trees and network together, saved for reuse |
| `blundersense/better.py` | The test that a new model has to pass before it goes in |
| `blundersense/dial.py`, `reasons.py` | Where 200 more rating points help, and the test of whether that is true |
| `blundersense/picks.py` | Training positions, checked by Stockfish |
| `blundersense/duel.py`, `duel/` | The "beat a 2250" test |
| `extractor/src/explain.rs` | Says what went wrong, from two engine lines |
| `blundersense/explain.py`, `explained/` | Measures how often that is true, and a page to judge examples |
| `app/` | The browser app, see [its own page](app/README.md) |
| `blundersense/export.py`, `level.py` | Hands the model to the app, and checks the app's range |
| `docs/research.md` | What others have already done, with sources |
| `docs/plan.md` | Goals, how each one could fail, and the roadmap |
| `docs/progress.md` | What is done, what is next, and the choices made on the way |

## Tests

```bash
pytest
cargo test --manifest-path extractor/Cargo.toml
```

The app has [its own tests](app/README.md#test-it), including one in a real browser at phone size.

`python scripts/check_extractor.py data/rows/2026-11.parquet` also recomputes every board feature
with a second chess library and compares.

## Fair play and privacy

BlunderSense only looks at finished games. It is not built to help during one, because that is
cheating. Usernames are turned into numbers by the extractor and never appear in tables or reports.

## Credits

Built by Ammar. Games come from the [Lichess open database](https://database.lichess.org) (CC0), and for one
study from the public data service of chess.com.
Released under the [GNU GPL v3](LICENSE).
