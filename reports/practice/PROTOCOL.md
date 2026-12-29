# Protocol: a practice set of 3,000 positions, and two drills

Written before any position was picked.

## The set

Nine levels, 800 to 2400 in steps of 200, at least 334 positions each and 3,000 in all. They come from
analysed Lichess games of November 2026, picked the way [stage 3](../trainable-positions/README.md) did:
at least 30 seconds on the clock, one per game, no board twice, and first the ones where a player 200
points higher does better by the largest margin. The chances come from the model in the app.

A position stays only if all of this is true:

1. A quick look and then Stockfish at depth 18 find **one or two right moves**, within 5 points of
   winning chances of the best one, and every other move is at least 10 points worse.
2. Stockfish agrees with the archive about the position, within 10 points.
3. A deep search with 5 million nodes finds **exactly the same right moves** by the same rule.

### Pass marks

- **Clear answers.** 150 random positions of the finished set are searched again to depth 28 or 60
  seconds, as in stage 3. At least 95% have to hold up. In stage 3 only 89% did.
- **Honest numbers.** The app says "about 30 in 100 players rated 1400 blunder here". Picking clear
  positions makes them harder than the model thinks, because it can't know which ones are clear. One
  correction for all levels is learned on a random half of the positions, from what the real players did
  in them. On the other half, expected and real have to be within 4 points for all positions together,
  and within 8 points in every level, where a level has only about 170 positions to go by.

If the numbers fail, the app shows no number for these positions. If the answers fail, the doubtful kinds
are looked for, and the set gets a new, stricter step and a new sample to test.

## The drills

"Is this piece safe there?" shows a move that puts a knight, bishop, rook or queen on a square that the
opponent attacks. "Should you take?" shows a capture. Both have two answers. At least 300 positions for
each drill in each of three groups of ratings: under 1400, 1400 to 1800, and over 1800.

- **No** means: a real player did this, it loses at least 20 points, and for the first drill the piece
  can be won there.
- **Yes** means: a real player did this, and it is within 5 points of the best move.
- A search with 5 million nodes has to confirm either answer. Moves between the two are left out.

### Pass marks

- **Guessing doesn't work.** Half of the answers are yes. For everything that can be seen without
  thinking there are as many yes as no: which piece moves, what it takes, whether it gives check, and
  which side plays. No rule of thumb made from one or two of these gets more than 60% right.
- **True answers.** Of 100 random drill positions, at least 95 hold up at depth 28 or 60 seconds: a "no"
  still loses at least 15 points, a "yes" at most 10.

## The test whether training helps

It gets its own rules in [../training-test/PROTOCOL.md](../training-test/PROTOCOL.md).
