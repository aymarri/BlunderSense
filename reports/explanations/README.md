# Are the explanations true?

Stage 6 says in plain English what went wrong with a move. This page says how often it is right.

**The rules below were written before the final sample was drawn.** Results follow further down.

## What counts as right

Random blunders are taken from real games, one per game. A quick engine search (depth 14, about what
a phone manages) provides two lines: the best play before the move, and the best reply after it. The
explainer turns those into claims, or stays silent. Then every claim is checked twice:

1. **On the board.** python-chess, a separate library, checks each stated fact: is there a knight on
   e5, does it attack both pieces, is the bishop pinned, was the rook under attack before?
2. **In play.** A fresh search at depth 20 checks that the named move is as good as any other (within
   5 points of winning chances), that it wins at least 2 points of material by the end of its line or
   forces mate, and that the blunder cost at least 10 points.

A claim is right only if it passes both.

## Pass mark

- At least **95% of all claims** right, on a sample of 1,000 blunders the rules were not tuned on.
- Any kind of claim with 10 or more examples and **under 90%** right is switched off in the app.
- Silence is allowed. How often it happens is reported, but it is not a failure.
