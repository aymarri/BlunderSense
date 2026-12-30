# The plan

## What changed from the original idea

The original idea was an AI that predicts human mistakes, finds a player's weaknesses and makes
puzzles, starting with "will this move be a blunder, given rating, position and time left?".

The [research](research.md) showed that the starting point has been done well by others, and that
apps already turn mistakes into puzzles. So the prediction model stays, but as a measuring
instrument. The project is now about the question nobody seems to have answered:

> **Which of your mistakes are really yours, and can you prove it?**

## The core idea: blunders over expected

Football analysts compare goals scored with *expected* goals, because a tap-in and a 30 metre shot
are not the same chance. Chess tools do not do this. They count mistakes, so a player who likes
sharp positions looks weaker than one who trades queens early.

BlunderSense compares your blunders with what a typical player of your rating would do in the same
positions with the same time left. What remains is yours. Then it checks how much of that could be
luck, and says so.

## Goals

Each goal has a test that can fail. If it fails, the result still gets published.

| # | Goal | How we will know | So far |
|---|---|---|---|
| 1 | **An honest probability.** Predict blunders from position, rating and clock across bullet, blitz and rapid. | On a later month: beats every simple baseline on log loss, and predicted rates match real ones within 1 point in every rating and clock band. | **Met.** Within 0.4 points. [Results](../reports/first-results/README.md) |
| 2 | **Prove weaknesses exist.** Measure blunders over expected in half of a player's games and see if it predicts the other half. | Split-half correlation clearly above zero, and better than plain mistake counting. If a theme does not last, the app must not report it. | **Half met.** The general level lasts. Broad themes do not at 27 games per half. Of 24 narrow ones, two last with 200 games, and so does one of 13 about *when* people go wrong. [Broad](../reports/persistence/README.md), [narrow](../reports/narrow-themes/README.md), [when](../reports/when/README.md) |
| 3 | **Find what is worth training.** Pick positions you are likely to get wrong but someone 200 points higher gets right. | The predicted gap matches the real gap between rating groups on held out games. | **Met, on the second try.** Within 0.2 points in every group of positions. The gaps are real but small. [Results](../reports/trainable-positions/README.md) |
| 4 | **Beat a 2250.** Shown two positions, which one is a 1500 more likely to blunder in? Ammar answers blind, then the model does. | At least 200 pairs, scored the same way for both. Whoever wins, it is a great result. | **Dropped.** The test is built and the model's answers are fixed, but nobody has played it and nobody is asked to. So there is no claim that the model beats a person. [The test](../duel/README.md) |
| 5 | **Explain it.** Say what went wrong in plain English, building on Explain My Move. | Every claim is checked against an engine line, so a "fork" that wins nothing is never called a fork. | **Met.** 96% of claims are true, and three blunders in five get no claim. [Results](../reports/explanations/README.md) |
| 6 | **Make it usable.** Type a Lichess name, get a report and a training set. Runs in the browser, so hosting costs nothing. | A stranger gets a useful report in under two minutes. | **Built, not proven.** 312 games are judged in 5 to 15 seconds, but the live download from Lichess has never been tried, and no stranger has either. [Results](../reports/app/README.md) |

Later, if goals 1 to 3 hold: test whether training on these puzzles actually helps, by comparing a
player's targeted theme with one they were not given.

## Not goals

- Playing chess, or predicting exact moves. Maia-3 does that.
- A chatbot coach. Fluent advice that nobody has checked is what this project is against.
- Live help during games. That is cheating. BlunderSense only looks at finished games.

## What the first study changed

Themes such as "endgame" or "time trouble" turned out to be too broad, and a few dozen games too
few. Three changes follow:

1. **Every claim needs enough games.** The report shows your general level early on and unlocks a
   theme only when there is evidence for it.
2. **Narrower themes.** Missed forks, back rank mates, hanging pieces after a trade. Each has to
   pass the same test before it is allowed in.
3. **Training no longer depends on personal weaknesses.** Stage 3 picks positions from the gap
   between your rating and one 200 points higher. That needs no personal history at all.

## What stage 3 changed

1. **No promises about single positions.** Even in the best chosen positions, 200 rating points take
   away only 3 or 4 blunders in 100. The app can say "a third of players at your level go wrong
   here". It must not say "someone 200 points higher would find this".
2. **Predicted gaps need the correction.** The model on its own promises too much in hard positions,
   which are exactly the ones a training set is made of.
3. **Picking by gap is worth it, but only a little.** It beats picking the hardest positions by about
   half a blunder in 100. A clear right answer probably matters more for a good exercise.

## Roadmap

| Stage | What | State |
|---|---|---|
| 1 | Data extractor, blunder model, honest evaluation | [done](../reports/first-results/README.md) |
| 2 | Do weaknesses last? | [first answer](../reports/persistence/README.md) |
| 3 | Trainable positions, using rating as a dial | [done](../reports/trainable-positions/README.md) |
| 4 | The "beat a 2250" test page | [built](../duel/README.md), then dropped: no human answers, so no result |
| 5 | Narrower themes, tested on players with hundreds of analysed games | [done](../reports/narrow-themes/README.md), 2 of 24 passed |
| 6 | Explanations checked by the engine | [done](../reports/explanations/README.md), checked by machines only |
| 7 | Browser app with your own report | [online](https://aymarri.github.io/BlunderSense/), see [how it is built](../app/README.md) |
| 8 | Solid ground: more browsers, a self check, clear errors | done |
| 9 | Redesign, phone first | done |
| 10 | Any game, not only analysed ones: Stockfish in the browser, checked against Lichess | [done](../reports/own-scores/README.md), at the third try |
| 11 | chess.com names, with a rating conversion that is measured first | [done](../reports/chess-com/README.md), blitz at the second try. Bullet failed with the model of stage 16 |
| 12 | Saved games, a page for every game, and progress over time | [done](../reports/progress/README.md) |
| 13 | Training: at least 3,000 checked positions, spaced repetition, two drills | [done](../reports/practice/README.md), one of six marks missed |
| 14 | More explanations, just as true | [done](../reports/explanations/README.md), at the second try: two blunders in five, not one in two |
| 15 | Second study: *when* do people go wrong? | [done](../reports/when/README.md), 1 of 13 passed |
| 16 | A better model, only if it clearly wins | [done](../reports/better-model/README.md), it did |
| 17 | Findings in the app, sharing, offline use, and a last full review | planned |

What is done, what is next and why things were decided is in [progress.md](progress.md).

## Technical choices

| Choice | Why |
|---|---|
| **Rust** for the extractor | A month is about 200 GB of text once unpacked. Rust reads it in minutes and has excellent chess libraries. |
| **Python** for the models | PyTorch, LightGBM and Polars have no real rival here. |
| **TypeScript** for the app | Runs the model and Stockfish inside the visitor's browser, so there is no server to pay for. |
| **Parquet** in between | One typed file that every language can read. |
| Engine scores from Lichess | Millions of positions already analysed for free. Running Stockfish ourselves would take weeks. |

## Lessons from Explain My Move

It was a useful reference, mostly for what to do differently:

- It judged moves by pawns lost, with 4 pawns as a blunder. That calls +9 to +5 a disaster.
  BlunderSense uses win probability.
- Moves near checkmate were graded wrongly. Here, checkmate is read off the board and tested.
- Its rules detect patterns without checking they work, so a "fork" of two defended pawns counts.
  Goal 5 fixes that.
- Its best part, plain English at two levels, is worth bringing back in stage 6.
- Its Stockfish path only worked on one computer. Nothing here depends on a personal path.
