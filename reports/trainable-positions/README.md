# Which positions are worth training?

The idea of stage 3: train on positions you are likely to get wrong but someone 200 points higher
gets right. The model can guess where those are. This study checks whether the guesses are true.

**Short answer: yes, after a correction. But 200 points buy less than you might think, even in the
best chosen positions.**

## How it was tested

The model is asked about every position twice: once at a player's rating, once 200 points higher.
The difference is the predicted gap.

Checking it takes care, because each position is only played once and stronger players reach
different positions. So:

- **Like with like.** Real players 200 points apart are compared only on decisions the model finds
  equally hard at both ratings.
- **The same board.** In the opening, different people reach exactly the same position. There,
  nothing has to be matched.
- **New games.** The final test used 3.1 million decisions from 80,673 games of November 2026 that
  played no part in training or in the correction.

## The first try failed

Taken at its word, the model was right on average but promised too much in the hardest positions,
which are the ones you would pick. For its top 1% it promised a gap of 4.8 blunders per 100
decisions. The real gap was 2.3, no better than simply taking the hardest positions.

The reason turned out to be simple. **The harder the position, the less rating helps.** The model had
missed part of that. It also exaggerated how special single positions are: only about half of the
extra gap it claimed was real. Three numbers now correct for this. They were learned from the games
of the failed test, which is why the final test needed new ones.

## The second try holds up

![Predicted against real gap, before and after the correction](gaps.png)

| | Predicted gap | Real gap (95% interval) |
|---|---|---|
| All positions | 1.07 | 1.12 (1.10 to 1.14) |
| Tenth with the biggest gaps | 2.76 | 2.66 (2.53 to 2.80) |
| Top 5% | 3.06 | 2.86 (2.64 to 3.08) |
| Top 1% | 3.62 | 3.49 (2.95 to 4.03) |

Gaps are in blunders per 100 decisions.

- Split into ten groups by predicted gap, reality is never more than 0.2 points away. Four of the
  middle groups are underrated by 0.05 to 0.16 points. That is small, but more than luck.
- By rating level the largest miss is 0.24 points (1200 against 1400).
- On exactly the same board, the model's own rating effect was 0.58 and the real one 0.55 (0.42 to
  0.67), from 104,541 decisions.
- **Picking by gap beats picking what is hardest**, by 0.51 points in the top 5% (0.28 to 0.73) and
  0.88 in the top 1% (0.09 to 1.67).

The correction makes the promise honest. It does not make the picks better: without it, the chosen
positions had gaps at least as big, but the numbers next to them were wrong.

## What this means for training

- **There is no magic position** that a 1500 gets wrong and a 1700 gets right. Across all positions,
  200 points mean about 13% fewer blunders. In the best 1% of positions, about 31 in 100
  people go wrong, and 200 points take away 3 or 4 of those.
- **So the app should not promise otherwise.** "A third of players at your level go wrong here" is
  true. "Someone 200 points higher would find this" is not.
- **The type of position hardly matters.** Fifteen possible reasons why rating helps more in one
  place than another were tried together, such as checks, captures, loose pieces and mate threats.
  Only two clear ones came out: how hard the position is, and how much time is left. With more time,
  the stronger player gains more. ([Numbers](reasons.json))

## The training positions

[**120 positions to try**](positions.md), 20 for each level from 1000 to 2000. They have the biggest
gaps among positions where:

- the player had at least 30 seconds, so the answer is not just "be faster"
- Stockfish finds one or two right moves, and every other move is clearly worse
- Stockfish agrees with the score in the archive

Of 960 candidates, 552 had no clear right answer, and in 30 the two engine scores disagreed. The
best 20 per level were kept from the 378 that were left. As a sanity check, 63 of the 120 players
found a right move, and the archive calls 0 of those moves a blunder. Of the other 57 moves, it calls
50 a blunder. In total 50 of the 120 went
wrong, where the model expected 41. That is no surprise: it did not know that only one or two moves
would be right.

A later look with a much deeper search found [13 of them doubtful](deeper-check.md): a move that
counts as right is clearly second best, or another one is just as good. The app leaves those 13 out.
The list and the numbers above stay as they were.

## Limits

- **"200 points higher" compares different people.** It shows what stronger players do better, not
  that practising these positions makes anyone stronger. That needs its own experiment.
- The comparison is only as fair as the model's sense of difficulty. The same board test does not
  depend on it, but only covers openings.
- The first Stockfish filter was too shallow for about one position in nine.
- The Stockfish filter was applied after the gap was tested, so the 120 positions themselves are too
  few to check on their own.
- Ratings from 900 to 2300, bullet to rapid, and only games that somebody chose to analyse.
- The correction was learned and tested on the same month, though on different games.

## Run it again

This was done with the first model. To make that one again, go back to its code with
`git checkout 15445d4` and train `models/net.pt` as the README says there. Scoring takes about 10
minutes per million decisions on four CPU cores.

```bash
python -m blundersense.judge --train data/rows/2026-10.parquet --net models/net.pt --out models/judge
```

```bash
python -m blundersense.download 2026-11 --chunks 40 --out data/raw/2026-11-fresh
```

```bash
extractor/target/release/blundersense-extractor data/raw/2026-11-fresh --out data/rows/2026-11-fresh.parquet
```

The scoring, correcting and checking commands are at the top of
[`blundersense/dial.py`](../../blundersense/dial.py). Then, with [Stockfish](https://stockfishchess.org)
installed:

```bash
python -m blundersense.picks --scored data/scored/2026-11-fresh.parquet --dial models/dial.json --engine stockfish --out reports/trainable-positions
```

All the numbers are in [`results.json`](results.json), with the failed first try in
[`first-try.json`](first-try.json).
