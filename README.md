# BlunderSense

**Which of your chess mistakes are really yours?**

Chess tools count your mistakes. That is unfair: a player who loves sharp positions will always look worse
than one who trades queens on move ten. BlunderSense asks a better question. *Would a typical player of your
rating, in the same position, with the same time left, have gone wrong too?* What is left over is yours.

It is the idea behind expected goals in football, applied to blunders.

**Try it on your phone: https://aymarri.github.io/BlunderSense/**

<p>
  <img src="docs/screenshots/report.png" width="32%" alt="A report: blunders as dots, from rare to common, against a typical player">
  <img src="docs/screenshots/blunder.png" width="32%" alt="A blunder on the board, with the reason in one sentence">
  <img src="docs/screenshots/practice.png" width="32%" alt="A practice position">
</p>

## What it does

- **Reads your games** from Lichess or chess.com and compares every blunder with players of your rating.
- **Works out missing engine scores** on your device, with Stockfish.
- **Says in one sentence why a move was a blunder**, and only when an engine line proves it.
- **Shows every game** with its winning chances, and whether you are getting better.
- **Gives you something to practise:** your own rarest blunders and 3,050 checked positions, which come back
  after a day, three days, a week and so on.

There is no server, no account and no tracking. Your games stay on your device. After the first visit the
app also opens without a connection.

Something not working? [This page](https://aymarri.github.io/BlunderSense/#check) tries every part on your
device and says what is wrong. It does not show your name.

## What we found

Every claim in the app comes from a study with a pass mark that was written down before anybody looked at a
result. Tests that failed are published too.

| Question | Answer | |
|---|---|---|
| Can blunders be predicted? | Yes. When the model says 20 in 100, about 20 in 100 go wrong, for every rating and every clock. | [study](reports/first-results/README.md) |
| Does blundering more than your level last? | Yes, and about 14 games are enough for a first answer. | [study](reports/persistence/README.md) |
| "You are weak in endgames"? | Not shown. Of 24 narrow themes only two last: putting pieces where they can be taken, and blundering with captures. Both held again on new months. | [study](reports/narrow-themes/README.md) |
| *When* do people go wrong? | One of 13 themes lasts: going wrong right after the opponent did. Tilt, tiredness and haste could not be shown for one person. | [study](reports/when/README.md) |
| Would a stronger player have seen it? | Less often than you think. In the best chosen positions, 200 rating points save 3 or 4 blunders in 100. | [study](reports/trainable-positions/README.md) |
| Are the explanations true? | 96% of 1,320 are. That was the second try, the first failed at 94.5%. Three blunders in five get no explanation, because none could be proven. | [study](reports/explanations/README.md) |
| Can a phone score games as well as Lichess? | Yes, at the third try. The first failed because Lichess had changed its scores over the years. | [study](reports/own-scores/README.md) |
| Is 1000 the same everywhere? | No. A 1000 in rapid on chess.com blunders like a 1340 on Lichess. Bullet failed its test, so the app doesn't compare it. | [study](reports/chess-com/README.md) |
| Are you getting better? | The app says so only when it is more than luck. With 100 games it rarely is. | [study](reports/progress/README.md) |
| Does practising help? | **Nobody has shown that**, so the app doesn't promise it. It has a fair test for one person. | [study](reports/training-test/README.md) |
| Does a better model exist? | Yes. It learned from seven months of 2026 and players from 600 to 2600, and removes 22% of the uncertainty. The first one removed 19%. | [study](reports/better-model/README.md) |

![Agreement between two halves for 24 narrow themes](reports/narrow-themes/themes.png)

*Each dot is a theme. Only a theme that agrees between two halves of somebody's games says anything about that
person.*

## How it works

```mermaid
flowchart LR
    A[Your games] --> B[Rust, in the browser]
    B --> C[One row per decision]
    C --> D[Model: chance that a typical player blunders]
    C --> E[What you did]
    D --> F[Your blunders against the expected ones, with a range]
    E --> F
```

1. **Learning.** A Rust program reads Lichess's public games and writes one row for every decision: the board, both
   ratings, both clocks and the engine's view, all as they were *before* the move. The model learns from millions
   of them how often people go wrong.
2. **Judging.** The same Rust code runs in the browser as WebAssembly, and gives the same chance as the Python
   that trained the model. A blunder is a move that throws away at least 20 points of winning chances.
3. **Saying only what is proven.** Every number comes with a range, and every kind of statement had to pass a test
   first.

## Run it yourself

You need [Rust](https://rustup.rs) and Python 3.11 or newer.

```bash
git clone https://github.com/aymarri/BlunderSense.git
cd BlunderSense
pip install -e ".[dev]"
cargo build --release --manifest-path extractor/Cargo.toml
```

Get samples spread across three months (about 250 MB for each 32 chunks, not the full 30 GB):

```bash
python -m blundersense.download 2026-09 --chunks 8 --out data/raw/2026-09
python -m blundersense.download 2026-10 --chunks 32 --out data/raw/2026-10
python -m blundersense.download 2026-11 --chunks 16 --out data/raw/2026-11
```

Turn it into tables. On Windows the program is `extractor\target\release\blundersense-extractor.exe`.

```bash
extractor/target/release/blundersense-extractor data/raw/2026-09 --out data/rows/2026-09.parquet
extractor/target/release/blundersense-extractor data/raw/2026-10 --out data/rows/2026-10.parquet
extractor/target/release/blundersense-extractor data/raw/2026-11 --out data/rows/2026-11.parquet
```

Train the trees on October, then the network, which takes longest. The blend of the two is learned on games that neither has
seen, here from September:

```bash
python -m blundersense.train trees --rows data/rows/2026-10.parquet --out models/next
python -m blundersense.train net --rows data/rows/2026-10.parquet --out models/next --epochs 2
python -m blundersense.judge --folder models/next --rows data/rows/2026-09.parquet
```

The model in the app learned from seven months, which took two hours on four CPU cores. How it was chosen and tested is in
[its own report](reports/better-model/README.md). To compare simple models on a later month:

```bash
python -m blundersense.evaluate --train data/rows/2026-10.parquet --test data/rows/2026-11.parquet --out reports/first-results
```

## What is where

| Path | What it does |
|---|---|
| `extractor/` | Rust program that turns archives into tables. The same code runs in the browser |
| `extractor/src/explain.rs` | Says what went wrong, from two engine lines |
| `app/` | The browser app, see [its own page](app/README.md). Its `tools/` hold the tests of "you are getting better" and of the drills |
| `reports/` | Every study, with its rules and its numbers |
| `docs/` | [Goals](docs/plan.md), [progress and choices](docs/progress.md), and [what others have done](docs/research.md) |
| `scripts/` | Second checks of the board features and the positions, with other libraries |

The Python side, in `blundersense/`:

| File | What it does |
|---|---|
| `download.py`, `data.py`, `columns.py` | Get the games, label them, and keep anything out of the model that would be cheating |
| `net.py`, `train.py`, `judge.py` | The network, the training, and trees and network together |
| `better.py` | The test that a new model has to pass before it goes in |
| `baselines.py`, `evaluate.py` | Simpler models, and a fair comparison on a later month |
| `export.py`, `level.py` | Hand the model to the app, and check the range it shows |
| `weakness.py`, `persistence.py` | Blunders over expected, and the test of whether that lasts |
| `narrow.py`, `habits.py` | The test of 24 narrow themes, and the two that passed |
| `when.py`, `gifts.py` | When people go wrong, and the theme that passed |
| `own.py`, `scale.py` | The app's own engine scores against Lichess's, and how those changed over the years |
| `ratings.py` | What a chess.com rating means on Lichess |
| `practice.py`, `picks.py`, `dial.py`, `reasons.py` | Practice positions, and the study of where 200 more points help |
| `explain.py`, `explained/` | How often the explanations are true, and a page to judge examples |
| `duel.py`, `duel/` | The "beat a 2250" test |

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
