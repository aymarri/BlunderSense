# What is already known

Research done on 24 December 2026. The question was simple: if BlunderSense predicts human chess
mistakes, what has already been done, and what is left that is worth doing?

Sources marked **read** were checked in full text or source code. Sources marked **summary only**
were seen through abstracts, search results or someone else's description, so treat their numbers
with more care.

## Short version

1. Predicting human moves is largely solved, by teams with far more computing power. Do not compete.
2. Predicting blunders from position, rating and clock has also been done, including by a good
   hobby project. It is a foundation here, not the selling point.
3. Position difficulty matters most. Rating and clock add less than most players expect.
4. No source was found that tests whether a player's interpretable "weaknesses" last from one set
   of games to the next. Coaching apps report them anyway. **That is the gap.**

## Predicting human error

| Work | What it found | Status |
|---|---|---|
| [Anderson, Kleinberg, Mullainathan 2016](https://arxiv.org/abs/1606.04956) | Used solved endgames as perfect ground truth. On balanced data, difficulty features alone gave 75% accuracy, rating alone 55%, time left alone 53%. Also found positions where stronger players err *more*. | read |
| [Maia, KDD 2020](https://arxiv.org/abs/2006.01855) | Defined a blunder as losing 10 points of win probability. Best network: 67.7% balanced accuracy from the board, 71.7% when also given ratings, time left and the engine score. | read |
| [Rokach and Shapira 2026](https://doi.org/10.1007/s10489-026-07131-2) | One network with a learned "profile" per player reaches 0.801 AUC. The profile predicts errors better than rating does. It is a black box, and its description lists no clock input. | summary only |
| [blunder-predictor](https://github.com/arkid-lutaj/blunder-predictor) | Hobby project. Calibrated blunder probability in blitz: 0.792 AUC without an engine, 0.871 with one. Found that clock features added almost nothing. | read (README) |
| [ChessMimic 2026](https://arxiv.org/abs/2606.04473) | Human blunder rate (200+ centipawns) rises from 8.5% with over 2 minutes left to 15.0% under 5 seconds. | read |
| [Temporal conditioning 2026](https://arxiv.org/abs/2611.33106) | Move models that ignore the clock play far too well in time trouble. Adding the clock fixes most of it. | read |
| [Errors in chess, Scientific Reports 2026](https://www.nature.com/articles/s41598-026-82917-5) | Across a million games, a mistake is followed by worse play for novices but not for experts. | summary only |

Two of these disagree in an interesting way. ChessMimic shows blunders nearly doubling in time
trouble, while blunder-predictor found the clock barely helps prediction. Both can be true:
players with five seconds left are rare, and the move number already hints at how much time is
left. It does mean the clock must be tested properly instead of assumed. The
[first results](../reports/first-results/README.md) here agree with both: a clear effect on its own,
and very little added once the rest is known.

## Predicting human moves

[Maia-2](https://arxiv.org/abs/2409.20553), [Maia-3](https://github.com/CSSLab/maia3),
[Otter](https://arxiv.org/abs/2608.05206) and ChessMimic predict the exact move a person will play
around 55 to 57% of the time (summary only for the exact figures). They are trained on billions of
positions. BlunderSense can use one as a tool, for example to ask "which wrong move would a 1500
find tempting here?".

Licence note: the Maia-3 code is AGPL-3.0 (read). This repository is GPL-3.0. Calling Maia-3 as a
separate program is simplest. Copying its code in would bring AGPL terms with it.

## Coaching apps

Chessy, Chessence, Chessdock, ChessGPT and others already import games, count mistakes and make
puzzles from them (summary only, mostly store pages). So "puzzles from your own games" is not new
either. None of the pages seen explained how a weakness is separated from hard positions, time
trouble or plain luck.

## Facts about the data

Checked directly while building the extractor.

- Lichess publishes every rated game under CC0. The full set is 8.4 billion games and 2.67 TB. A
  recent month is about 30 GB compressed.
- About 1 in 10 games in the sample used here carries Stockfish scores. Those games were analysed
  because somebody asked, so they are **not a random sample** of all games.
- `%clk` is the time left *after* a move. The time a player had when deciding is the value from
  their own previous move.
- Each archive is a chain of independent blocks of about 4.7 MB, so a month can be sampled evenly
  without downloading all of it.
- **How Lichess marks moves in these files.** Several forum posts and blogs describe thresholds in
  winning chances. The files say otherwise. `??` is a loss of 3.00 pawns or more, `?` is 1.00 or
  more, `?!` is 0.50 or more, and nothing is marked unless it costs at least 5 points of win
  probability. This rule reproduces 99.8% of the marks on 646,975 moves.

## What this means for the design

- **Label:** a blunder loses 20 or more points of win probability. Pawns are a poor unit: dropping
  from +9 to +6 loses three pawns and changes nothing. Of the round thresholds tried, 20 points
  agrees best with Lichess's `??`, and 77% of the `??` moves it leaves out came from games that
  were already decided. Maia uses 10 points, and `--threshold 0.10` switches to that.
- **Skip hopeless positions.** With a 15% chance of winning you cannot lose 20 points. Leaving
  those rows in gives every model free marks.
- **Never report plain accuracy.** Always answering "no blunder" is right more than 90% of the time.
- **Split by month and by game.** Positions from the same game are near copies of each other.
