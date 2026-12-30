# BlunderSense

**Which of your chess blunders are really yours?**

Type your Lichess or chess.com name. BlunderSense compares every blunder with what players of your rating do in the
same position, with the same time left.

### [Open the app](https://aymarri.github.io/BlunderSense/) &nbsp;·&nbsp; [See an example report](https://aymarri.github.io/BlunderSense/#example)

Free, on your phone or computer, without an account.

[![Tests](https://github.com/aymarri/BlunderSense/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/aymarri/BlunderSense/actions/workflows/ci.yml)
[![App](https://github.com/aymarri/BlunderSense/actions/workflows/pages.yml/badge.svg?branch=main)](https://github.com/aymarri/BlunderSense/actions/workflows/pages.yml)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/two-blunders-dark.png">
  <img src="docs/pictures/two-blunders-light.png" width="100%" alt="Two blunders from real games. In the first position 1 in 2 players goes wrong, in the second 1 in 200.">
</picture>

Both moves walk into mate. On the left, Bf4 allows mate in one, and half of all players rated 1500 go wrong in that
position. On the right, Kh6 allows mate in two, and almost everybody avoids it. An engine calls both a blunder. The second one says
much more about the player.

## The idea

Chess tools count your mistakes. So a player who loves sharp positions always looks worse than one who trades queens on move
ten. Football had the same problem with shots and answered it with *expected goals*. BlunderSense does that for blunders:

> The player in the example report made **252 blunders** in 104 games. A typical player rated 1520 would have made about
> **189** in the same positions. That is about 30% more, and the true number is probably between 18% and 43%.

The range is part of the answer. With few games it is wide, and the app says that it is too early to tell.

## What you get

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/report-dark.png">
  <img src="docs/pictures/report-light.png" width="32%" alt="A report. Blunders are piled up as dots from rare to common, next to what a typical player would have made.">
</picture>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/blunder-dark.png">
  <img src="docs/pictures/blunder-light.png" width="32%" alt="One blunder on the board, with the reason: this allows d4, a fork that wins the knight.">
</picture>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/practice-dark.png">
  <img src="docs/pictures/practice-light.png" width="32%" alt="A practice position for players rated 1400, Black to move.">
</picture>
</p>

- **Your blunders, from rare to common.** The rare ones come first, because they say the most about you.
- **The reason in one sentence**, only when an engine line proves it. That works for two blunders in five. For the others the
  app shows the better move and doesn't guess.
- **Every game**, with your winning chances move by move. Games without engine scores are scored on your device by Stockfish.
- **Are you getting better?** The app says yes only when it is more than luck.
- **Something to practise:** your own rarest blunders, 3,050 checked positions and two drills. They come back after a day, three
  days, eight days and so on.

Your games stay on your device. There is no server and no tracking. After the first report the app also opens without
a connection.

## What we found

Every claim in the app had to pass a test first. The pass mark was written down before anybody looked at the
result, and failed tests are published as well.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/weaknesses-dark.png">
  <img src="docs/pictures/weaknesses-light.png" width="100%" alt="24 lines, one for each theme. Only the general level, wrong captures and bad squares lie in the part marked as lasting.">
</picture>

This is the main result. 1,177 players with at least 200 analysed games each had their games split in two halves. A real weakness
should show up in both. Of 24 themes, only two did: blundering with a capture, and putting a piece where it can be taken. For
rook endgames, pins, back ranks and most forks, nothing could be shown. (Queen endgames were too rare to draw.)

**What held up**

| | |
|---|---|
| Blundering more or less than your level **lasts**. About 14 analysed games are enough for a first answer. | [Study](reports/persistence/README.md) |
| **Three habits** last too: bad squares, wrong captures, and going wrong right after the opponent did. | [How](reports/narrow-themes/README.md), [when](reports/when/README.md) |
| **The explanations are true** in 96% of 1,320 cases. The first try got 94.5% and failed. | [Study](reports/explanations/README.md) |
| **A phone scores games as well as Lichess**, at the third try. | [Study](reports/own-scores/README.md) |
| **1000 is not 1000 everywhere.** In rapid, a 1000 on chess.com blunders about as often as a 1340 on Lichess. | [Study](reports/chess-com/README.md) |

**What did not**

| | |
|---|---|
| **"You are weak in endgames."** Not shown for any kind of endgame. | [Study](reports/narrow-themes/README.md) |
| **"You tilt after a loss."** It could not be shown that this is worse for one person than for others. | [Study](reports/when/README.md) |
| **"A stronger player would have seen it."** In the best chosen positions, 200 rating points save 3 or 4 blunders in 100. | [Study](reports/trainable-positions/README.md) |
| **"40 in 100 go wrong in this practice position."** The numbers were 10 points off for one rating, so the app doesn't show them. | [Study](reports/practice/README.md) |
| **Bullet on chess.com.** It failed its test, so those blunders are shown without a comparison. | [Study](reports/better-model/README.md) |

**What nobody knows yet:** whether practising with it helps. The app doesn't promise it, and has
[a fair test for one person](reports/training-test/README.md) instead.

## How good is the model?

It was tested once, on 11.8 million decisions from a month that it had never seen.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/predicted-dark.png">
  <img src="docs/pictures/predicted-light.png" width="100%" alt="Blunders in 100 decisions by rating. The model's numbers lie on top of what happened, from 15 at 600 to 4 at 2400.">
</picture>

| | First model | Model in the app |
|---|---|---|
| Uncertainty removed, compared with always saying "8 in 100" | 19.3% | **22.3%** |
| Tells a blunder from a good move (AUC, 0.5 is guessing) | 0.821 | **0.840** |
| Furthest off for any rating, clock or speed | | **0.6 points** |
| Size | | **2.5 MB** |

So the chances are right on average, but most of what decides about a single blunder stays unknown. More in
[the report](reports/better-model/README.md).

## How it works

```mermaid
flowchart TD
    A["Your games from Lichess or chess.com"] --> B["Rust, running in the browser"]
    B --> C["One row per decision:<br>board, ratings, clocks, engine score"]
    C --> D["Model: how likely is a blunder here<br>for a typical player?"]
    C --> E["What you played"]
    D --> F["Your blunders against the expected ones, with a range"]
    E --> F
```

1. **Learning.** A Rust program reads the public games of Lichess and writes down what each player knew *before* the move. Gradient
   boosted trees and a small neural network learn from millions of these decisions how often people go wrong.
2. **Judging.** The same Rust code runs in your browser as WebAssembly. A test makes sure that it gives the same chances as the
   Python that trained the model.
3. **Counting.** A blunder is a move that throws away at least 20 points of winning chances. Adding up the chances gives the
   number that a typical player would have made.

## What it can't do

- **Ratings under 800 with 200 games or more:** the range comes out too narrow. The report says so.
- **Real phones are not tested yet.** The tests run in Chromium, Firefox and WebKit on Linux, with stored games in place of a live
  download. If something doesn't work for you, [this page](https://aymarri.github.io/BlunderSense/#check) tries every part on your
  device. It never shows your name.
- **It is not for use during a game.** That would be cheating, so it only reads finished games.

## Run it yourself

The app needs [Node 22](https://nodejs.org) and [Rust](https://rustup.rs):

```bash
git clone https://github.com/aymarri/BlunderSense.git
cd BlunderSense/app
rustup target add wasm32-unknown-unknown
npm ci
npm run wasm
npm run dev
```

The trained model is in the repository, so nothing has to be trained for this.

<details>
<summary><b>Train the model yourself</b></summary>

<br>

You need Rust and Python 3.11 or newer. In the main folder:

```bash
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

The model in the app learned from seven months, which took about two and a half hours on four CPU cores. How it was chosen
and tested is in [its own report](reports/better-model/README.md). To compare simple models on a later month:

```bash
python -m blundersense.evaluate --train data/rows/2026-10.parquet --test data/rows/2026-11.parquet --out reports/first-results
```

</details>

<details>
<summary><b>Run the tests</b></summary>

<br>

```bash
pytest
cargo test --manifest-path extractor/Cargo.toml
```

The app has [its own tests](app/README.md#test-it), including some in a real browser at phone size.
`python scripts/check_extractor.py data/rows/2026-11.parquet` also works out every board feature again with a second chess
library and compares.

</details>

<details>
<summary><b>What is where</b></summary>

<br>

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

</details>

More to read: [the goals](docs/plan.md), [progress and choices](docs/progress.md), [what others have done](docs/research.md) and
[how the app is built](app/README.md).

## Privacy of the players in the data

The extractor turns usernames into numbers. No name appears in the tables or reports.

## Credits

Built by Ammar. The games come from the [Lichess open database](https://database.lichess.org) (CC0), and for one study from the public
data service of chess.com. The engine is [Stockfish](https://stockfishchess.org), in the build of
[Stockfish.js](https://github.com/nmrugg/stockfish.js). The pieces are by Colin M.L. Burnett.

Released under the [GNU GPL v3](LICENSE).
