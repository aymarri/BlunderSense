# Protocol: more explanations, just as true

Written before any of the new explanations were tested. The first study is in [README.md](README.md). There,
98% of claims were true, but two blunders in three got none.

## The goal

- **At least half** of all blunders get an explanation. If it stays below that, the number is published
  as it is. Nothing is loosened to reach it.
- **At least 95% of all claims are true**, on at least 3,000 fresh blunders. If not, the new kinds stay out of the
  app.
- A kind with 10 or more examples and **under 90%** true is switched off. A new kind with fewer than 10
  examples stays off too, because nothing is known about it.

## New kinds

| Kind | What it says | When it is allowed to say it |
| --- | --- | --- |
| Pawn | A pawn can be taken for nothing, or falls | The first move of the reply takes it, and the line ends at least one pawn worse |
| Later | Material falls some moves later | The line is followed to a quiet point, and there at least 2 points are gone |
| Threat | A quiet move threatens mate or a piece, and both can't be stopped for free | Passing would allow it, and the line loses at least 3 points or ends in mate |
| Pawn ending | Kings and pawns only, and it is lost, or no longer won | The engine is sure about the side that wins, and was not before the move |
| Perpetual check | The game is drawn by checks that never end | Every move of that side in the line is a check, and a position comes back |
| Missed draw | The better move would have held the game by such checks | The same, for the line of the better move |
| Promotion | A pawn becomes a queen, and that decides | It stays on the board, and the line ends at least 5 points better |

The better move also gets a sentence, when it can be proven: it moves the piece away, protects it, takes the
attacker, blocks the line, or takes the square away.

## What counts as right

As in the first study: python-chess, which is separate from the program that writes the text, checks every
stated fact on the board. Then a fresh search at depth 20 checks the play:

- the named move is within 5 points of the best one, and the blunder cost at least 10 points
- **Pawn:** the deep line wins at least 1 point of material
- **Later, Threat, Promotion:** at least 2 points of material, or mate. For a promotion at least 5
- **Pawn ending:** at depth 26, the side that is said to win has at least 90%. If the text says that it was a
  draw or won before, the deep search agrees within the same limits
- **Perpetual check:** the deep search gives 45% to 55%
- **The sentence about the better move:** its fact holds on the board, and the deep search finds that
  the better move loses less than 5 points against the best

A claim is right only if everything in it is right. The sentence about the better move is counted on its own, with the
same marks: 95% in all, 90% for each kind.

## The games

- The rules are tuned on blunders from November 2026.
- They are tested once on blunders from **September 2026**, one per game, with the small Stockfish that runs in the app at
  depth 14 for the quick look. September was not looked at for this before.
- If something fails and is changed after that, the next test uses other games of that month, and both
  results are published.

## Changes, all of them before the test

Made on 29 December 2026 while tuning on November, before any blunder of September was drawn.

- **Depth 16 and a second look.** With the quick look at depth 14, only 88% of the claims held up on 1,000 tuning
  blunders. Pawns (66%), threats (81%) and material that falls later (88%) were the reason. The app now looks at depth 16. Before
  it says one of these three, it also looks at the position after the first move of the line, and the second line
  has to come to a similar gain. For a pawn it has to come to more than a pawn, because a single pawn is rarely why a move is
  a blunder. On the same blunders 95% held up, and 48% of the blunders got an explanation instead of 56%.
- **A mistake in the checker.** It looked for the pawn that falls on the board before the blunder. If the blunder was
  the move of that pawn, it was not there yet. Now it looks at the board after the blunder.
- **Small threats.** On 3,000 tuning blunders, threats that win only 2 points held up in 63 of 76 cases, and
  all others in 107 of 110. So a threat has to win at least 3 points. Before this change, 95.7% of 1,594 claims were
  right and 50% of the blunders got an explanation. After it, 96.5% and 48%. True claims matter more here
  than one in two.
- **Lichess's scores of September.** Lichess scored on a smaller scale until about 6 September 2026, as
  reports/own-scores found. Without a conversion only the clearer blunders of early September would be drawn, and
  the share with an explanation would look too good. So these scores are converted first.

## The test failed, and what comes next

Written on 29 December 2026, after the first test and before the second one.

**First test:** 94.5% of 1,577 claims on 3,000 blunders were right, and the mark is 95%. 48% of the blunders got an
explanation, and the goal was 50%. Everything is in [`more-kinds.json`](more-kinds.json). So these rules don't go into the
app.

**What went wrong:** nearly always the piece falls, but the deeper search finds enough in return that 1 point is won
and not 2. That happened to one in seven of the claims about material that falls later, when they came to only two points. On
the tuning blunders of November it had been one in eight, and it should have been noticed there.

**What changes:**

- **Later** has to win at least 3 points, as a threat already has to.
- The second look at a **threat** has to come to 3 points as well, and not to 2.
- **Promotion** (13 of 18 right) is switched off. So are **pawn endings** (6 of 8) and **perpetual check** (6 of 6), because
  fewer than 10 examples say too little.
- **Discovered attack** (15 of 17) is under 90%. It is said in the app only if it reaches 90% both in the second test and
  in both tests together.

On all 6,000 blunders seen so far, 96.7% of the claims would then be right, and 42% of the blunders would get an explanation.

**Second test:** 3,000 other blunders of September 2026, from a later part of the same file, with the same marks. It runs
once. If it fails as well, all new kinds stay out of the app, and there is no third test in this stage.

## How the second test went

Added on 29 December 2026, after it. 95.6% of 1,320 claims were right, so it **passed**. Discovered attack got 28 of 32
(87.5%) and stays out of the app, as decided above. So do skewers: 7 of 8 in each test is too few for the rule on 10 examples,
but 14 of 16 together is under 90%.

The first start of this test stopped with a programming error in the part about better moves, before it showed or saved any
result. The error was fixed and the test finished on the same blunders.
