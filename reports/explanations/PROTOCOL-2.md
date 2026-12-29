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
| Threat | A quiet move threatens mate or a piece, and both can't be stopped for free | Passing would allow it, and the line loses at least 2 points or ends in mate |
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
