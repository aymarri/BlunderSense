# Are the explanations true?

The app says in one plain sentence what was wrong with a move. This page says how often that is right.

**Short answer: 96% of the claims are true, and two blunders in five get an explanation.** The goal was one in two, and it
was missed. The app would rather say nothing than guess.

| Study | Blunders | Explained | Claims | Right |
|---|---|---|---|---|
| First study, June 2017 | 3,000 | 35% | 1,113 | 97.9% |
| More kinds, first test | 3,000 | 48% | 1,577 | **94.5%, failed** |
| More kinds, second test | 3,000 | 42% | 1,320 | **95.6%, passed** |
| What the app says now, on the same blunders | 3,000 | 40% | 1,280 | 95.9% |

The pass mark is 95%. The [rules and marks](PROTOCOL-2.md) were written down before each test.

**The first test failed.** The new explanations were right in 94.5% of cases, so they did not go into the app. The weak spot was
material that falls some moves later. When it came to only two points, one claim in seven did not hold up. Now it has
to come to three. That changed rule was then tested on 3,000 other blunders, and passed. Whoever tests twice has two
chances to pass, so 95.6% is a little less certain than it looks.

The first study had three samples, with 98.4%, 98.3% and 97.9% right. The table shows the last one. It was needed
because a review found a hole in the checks: the text always said that the attacker is "worth less", even when it was not,
and nothing tested that.

The last row leaves out two kinds that the second test told us to switch off. That makes it a little kinder than a test would be.

## What it says

One short sentence. "Show me why" opens the rest, with the moves that prove it on the board.

- "This allows Nxc7+, a fork that wins the rook." Why: "One knight attacks your king and your rook on a8."
- "Now Rxc4 wins the knight." Why: "The rook was protecting your knight on c4."
- "You could have taken the queen on d4: Qxd4 wins the queen." Why: "Nothing was protecting it."

A fork that wins nothing is never called a fork.

New since the first study: a pawn that falls, material that falls some moves later, and threats that can't be met. The
better move gets a sentence of its own when it can be proven, for example "Nf3 protects the bishop on d4."

## What counts as right

Random blunders are taken from real games, one per game. A quick search (depth 16, with the small Stockfish of the app) gives
the best play before the move and the best reply after it. The explainer turns those lines into claims, or stays silent.
For the new kinds it also looks at the position one move further on, and that second look has to agree. Then every claim is
checked twice:

1. **On the board.** python-chess, a separate library, checks each stated fact: is there a knight on
   e5, does it attack both pieces, is the bishop pinned, was the rook under attack before?
2. **In play.** A fresh search at depth 20 checks that the named move is as good as any other (within
   5 points of winning chances), that it wins at least 2 points of material by the end of its line or
   forces mate, and that the blunder cost at least 10 points. For a pawn, 1 point of material is enough.

A claim is right only if everything in it is right. The marks:

- At least **95% of all claims** right, on 3,000 blunders the rules were not tuned on.
- Any kind of claim with 10 or more examples and **under 90%** right is switched off in the app.
- A new kind with fewer than 10 examples stays off too.
- The goal was an explanation for half of all blunders. Missing it is published, and nothing is loosened for it.

## By kind of claim

| Kind | First study | First test | Second test | In the app |
|---|---|---|---|---|
| A piece that can simply be taken | 688 of 700 | 560 of 580 | 469 of 483 | yes |
| Material that falls later (new) | | 369 of 404 | 239 of 255 | yes |
| A pawn that falls (new) | | 116 of 120 | 127 of 138 | yes |
| Checkmate | 178 of 178 | 137 of 137 | 130 of 130 | yes |
| Fork | 109 of 115 | 97 of 104 | 100 of 106 | yes |
| A threat that can't be met (new) | | 103 of 113 | 88 of 93 | yes |
| Trapped piece | 23 of 24 | 22 of 23 | 25 of 25 | yes |
| Back rank mate | 23 of 23 | 12 of 12 | 18 of 18 | yes |
| Pin | 16 of 17 | 11 of 11 | 15 of 16 | yes |
| Removed defender | 4 of 4 | 7 of 7 | 8 of 8 | yes |
| Stalemate | 4 of 4 | 6 of 6 | 5 of 5 | yes |
| Pinned defender | 2 of 2 | 3 of 3 | 3 of 3 | yes |
| Discovered attack | 25 of 25 | 15 of 17 | 28 of 32 | **no** |
| Skewer | 7 of 7 | 7 of 8 | 7 of 8 | **no** |
| Promotion | 11 of 14 | 13 of 18 | not said | **no** |
| Lost pawn ending (new) | | 6 of 8 | not said | **no** |
| Perpetual check (new) | | 6 of 6 | not said | **no** |

**Discovered attacks** did well in the first study and fell under 90% in both new tests, so they are off. **Skewers** never had
10 examples in one test. In the two new tests together they were right 14 times out of 16, which is under 90%, so they are
off as well. **Perpetual check** was never wrong, but six examples say too little.

Removed and pinned defenders and stalemate are allowed in because nothing speaks against them, not because they are proven.

Nearly all failures look the same: the piece does fall, but a deeper search finds something in return, so the gain is
1 point and not 2 or more.

## The better move

The sentence about the better move was right in 330 of 333 cases in the first test, and in all 289 in the second.

## Why it stays silent so often

Many blunders have no reason that fits in a sentence. A slow attack or a string of small threats is not a pattern. The explainer
also keeps quiet when:

- the quick engine sees less than 15 points of loss, so the real reason is beyond it
- the line never reaches a quiet point where material can be counted
- the gain is too small to be sure of

## Do others use the words the same way?

Lichess puzzles carry tags such as "fork", written by a different program. On 100,000 of them, the
explainer had something to say about 42,448. When it said fork, Lichess had the same tag in 92% of
cases. Pins agree in 94%, trapped pieces in 87%, and mates in 99%.

Three agree less: back rank mates (65%), pieces that can simply be taken (39%) and removed defenders
(28%). There the words do not cover the same ground. This project, for example, also counts a
protected queen that a rook can take. These puzzles were looked at while the rules were being
written, so this is a comparison of words and not a test.

## In practice mode

In the app you can also try a position yourself, so it has to answer any wrong move and not only the
one from the game. `scripts/check_practice.py` tried 1,412 moves: random wrong ones in 120 positions of the practice set
and in 200 more blunders of September 2026, and those blunders themselves. The app's small engine judged each move, as
on a phone. Then a depth 20 search checked the answers. There was no pass mark for this.

| What the app said | Moves | Checked |
|---|---|---|
| A reason, such as "Now Rxc4 wins the knight" | 625 | 608 right (97%) |
| Only a number: "Your winning chances would go from 60% to 20%" | 702 | 95% within 10 points of the deep search |
| "Kd2 is right." | 85 | none loses 20 points, the worst one 17 |

In 9 cases the app turned down a move that is within 5 points of the best one. It saw them lose 5 to 12 points. The wrong
reasons were nearly all the usual ones: the piece or pawn falls, but it is partly won back.

So the answers can be trusted, but half of them are only a number. All the counts are in [`practice.json`](practice.json).

## Limits

- These are checks by machines. No strong player has judged whether the explanations are *useful*.
- The first study used games of June 2017, the new tests games of September 2026. Its rows can't be compared one to one with
  the new ones, because the wording, the depth and the games are different.
- A phone searches as deep as these tests did, and gets up to 10 seconds for each search. A very slow one may stop
  earlier and say something else.

## Run it again

The second test:

```bash
python -m blundersense.explain measure --games data/raw/2026-09 --count 3000 --seed 15 --skip 3000000000 --off promotion pawn_ending perpetual --quick-engine "node stockfish-19-lite-single.js" --name more-kinds-2 --out reports/explanations --details data/explained.json
```

The first one is the same with `--seed 14 --name more-kinds` and without `--skip` and `--off`. The comparison with puzzles, and the
practice mode:

```bash
python scripts/check_puzzle_tags.py data/puzzles/part.csv.zst
```

```bash
python scripts/check_practice.py --positions app/public/practice --games data/raw/2026-09 --skip 2000000000 --off promotion pawn_ending perpetual discovered_attack skewer --engine-app "node stockfish-19-lite-single.js" --out data/practice.json --summary reports/explanations/practice.json
```

All the numbers are in [`more-kinds.json`](more-kinds.json) and [`more-kinds-2.json`](more-kinds-2.json). Those of the first study are in
[`results.json`](results.json), [`app-engine.json`](app-engine.json) and [`after-review.json`](after-review.json).
