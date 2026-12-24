# Are the explanations true?

Stage 6 says in plain English what went wrong with a move. This page says how often it is right.

**Short answer: 98% of the claims are true, and about two blunders in three get no explanation at
all.** The app would rather say nothing than guess.

| Sample | Blunders | Explained | Claims | Right |
|---|---|---|---|---|
| Main sample, Stockfish 16 | 1,000 | 356 | 376 | **98.4%** |
| Second sample, the small Stockfish 19 that runs in the app | 3,000 | 983 | 1,033 | **98.3%** |
| Third sample, after a review, same engine | 3,000 | 1,057 | 1,113 | **97.9%** |

The pass mark was 95%. It was written down before any sample was drawn. One kind of claim did not
make it: "the pawn becomes a queen" is now switched off in the app.

The third sample was needed because a review found a hole in the checks. When a protected piece could
be won, the text always said that the attacker is "worth less", even when it was not, and nothing
tested that. The first two samples counted some of those sentences as right. The text now gives the
real reason, the checker tests it, and the third sample was drawn fresh after that.

## What it says

- "This allows Nxc7+, a fork. One knight attacks your king and your rook on a8, and it wins the rook."
- "The rook was protecting your knight on c4. Now Rxc4 wins the knight."
- "You could have taken the queen on d4: Qxd4 wins the queen. Nothing was protecting it."

Each claim comes with the moves that prove it. A fork that wins nothing is never called a fork.

## What counts as right

These rules were written before the final samples.

Random blunders are taken from real games, one per game. A quick engine search (depth 14, about what
a phone manages) provides two lines: the best play before the move, and the best reply after it. The
explainer turns those into claims, or stays silent. Then every claim is checked twice:

1. **On the board.** python-chess, a separate library, checks each stated fact: is there a knight on
   e5, does it attack both pieces, is the bishop pinned, was the rook under attack before?
2. **In play.** A fresh search at depth 20 checks that the named move is as good as any other (within
   5 points of winning chances), that it wins at least 2 points of material by the end of its line or
   forces mate, and that the blunder cost at least 10 points.

A claim is right only if it passes both.

The pass mark:

- At least **95% of all claims** right, on a sample of 1,000 blunders the rules were not tuned on.
- Any kind of claim with 10 or more examples and **under 90%** right is switched off in the app.
- Silence is allowed. How often it happens is reported, but it is not a failure.

## By kind of claim

The main sample had only a handful of the rarer kinds. The second sample was added afterwards to
judge those, and to test the engine that the app really uses. Its blunders are new, and the rules did
not change in between. The third has new blunders again.

| Kind | Main sample | Second sample | Third sample |
|---|---|---|---|
| A piece that can simply be taken | 235 of 237 | 643 of 655 | 688 of 700 |
| Checkmate | 53 of 53 | 160 of 160 | 178 of 178 |
| Fork | 42 of 42 | 95 of 99 | 109 of 115 |
| Discovered attack | 6 of 7 | 36 of 38 | 25 of 25 |
| Pin | 11 of 12 | 15 of 15 | 16 of 17 |
| Back rank mate | 10 of 10 | 17 of 17 | 23 of 23 |
| Trapped piece | 7 of 7 | 16 of 16 | 23 of 24 |
| **Promotion** | 0 of 1 | 18 of 18 | **11 of 14** |
| Skewer | 3 of 4 | 4 of 4 | 7 of 7 |
| Removed defender | 2 of 2 | 5 of 5 | 4 of 4 |
| Stalemate | 1 of 1 | 4 of 4 | 4 of 4 |
| Pinned defender | none | 2 of 2 | 2 of 2 |

Promotion was right 11 times out of 14 in the third sample, and 29 out of 33 in all three. That is
under the 90% that was asked for, so the app no longer says it. In the three misses the pawn does
become a queen, but the other side gets as much in return. No simple rule tells those three from the
other eleven, so it stays off and was not patched until it passed.

Fewer than 10 examples say little. Skewers, removed and pinned defenders and stalemate are allowed in
because nothing speaks against them, not because they are proven.

Nearly all failures look the same: the piece does fall, but a deeper search finds something in return,
so the gain is 1 point and not 2 or more. One failure in the first two samples is the checker's own
fault. It read "one king attacks" as the other king. It still counts as wrong here.

## Why it stays silent so often

Many blunders have no reason that fits in a sentence. A slow attack, a lost pawn ending or a string of
small threats is not a pattern. The explainer also keeps quiet when:

- the quick engine sees less than 15 points of loss, so the real reason is beyond it
- the line never reaches a quiet point where material can be counted
- the gain is less than a full piece, or an exchange

## Do others use the words the same way?

Lichess puzzles carry tags such as "fork", written by a different program. On 100,000 of them, the
explainer had something to say about 41,824. When it said fork, Lichess had the same tag in 92% of
cases. Pins agree in 94%, skewers in 93%, trapped pieces in 87%, and mates, promotions and discovered
attacks in 99%.

Three agree less: back rank mates (65%), pieces that can simply be taken (39%) and removed defenders
(28%). There the words do not cover the same ground. This project, for example, also counts a
protected queen that a rook can take. These puzzles were looked at while the rules were being
written, so this is a comparison of words and not a test.

## In practice mode

In the app you can also try a position yourself, so it has to answer any wrong move and not only the
one from the game. `scripts/check_practice.py` tried 1,662 moves: random wrong ones in the 120
training positions and in 250 more blunders, and those blunders themselves. The app's small engine
judged each move, as on a phone. Then a depth 20 search checked the answers. There was no pass mark
for this.

| What the app said | Moves | Checked |
|---|---|---|
| A reason, such as "Now Rxc4 wins the knight" | 642 | 640 right |
| Only a number: "Your winning chances would go from 60% to 20%" | 909 | 92% within 10 points of the deep search |
| "Kd2 is right." | 103 | none loses 20 points |
| "The small engine sees little wrong with it, but a deeper search did" | 8 | 7 lose 10 to 28 points. The other was fine, in a [doubtful position](../trainable-positions/deeper-check.md) that the app now leaves out |

In 12 cases the app turned down a move that is within 5 points of the best one. It saw them lose 6 to
15 points. The two wrong reasons were about real mistakes, but the piece that falls is partly won
back.

Of the 642 reasons, 12 were promotions. All 12 were right here, but the app now gives a number there
instead, because of the result above.

So the answers can be trusted, but more than half of them are only a number. The first try showed one
bug, fixed before this run: the app could call a move wrong and in the same breath say that it raises
the winning chances. All the numbers are in [`practice.json`](practice.json).

## Limits

- These are checks by machines. Whether an explanation is *useful* is a question for a strong player.
  [40 examples](../../explained/index.html) are ready to be judged, but no verdict has been recorded.
- The rules were tuned on 580 other blunders. Accuracy there went from 95% to 99%.
- All games are from June 2017.

## Run it again

```bash
python -m blundersense.explain measure --games data/raw/2017-06 --seed 2026 --skip 400000000 --out reports/explanations --details data/explained.json
```

```bash
python -m blundersense.explain page --details data/explained.json --out explained
```

```bash
python scripts/check_puzzle_tags.py data/puzzles/part.csv.zst
```

```bash
python scripts/check_practice.py --positions reports/trainable-positions/positions.json --games data/raw/2017-06 --count 250 --seed 7 --skip 200000000 --engine-app "node stockfish-19-lite-single.js" --out data/practice.json --summary reports/explanations/practice.json
```

The second sample adds `--count 3000 --seed 2027 --skip 800000000 --name app-engine` and
`--quick-engine "node stockfish-19-lite-single.js"`. The third is the same with
`--seed 2028 --skip 1200000000 --name after-review`. All the numbers are in
[`results.json`](results.json), [`app-engine.json`](app-engine.json) and
[`after-review.json`](after-review.json).
