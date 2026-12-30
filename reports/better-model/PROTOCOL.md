# Protocol: a better model

Written on 29 December 2026, before anything was trained for it. The model in the app learned from October
2026, from players rated 800 to 2200. This is the attempt to replace it. If it doesn't clearly beat the present
one, the present one stays.

## The games

All from Lichess, rated, bullet to rapid, between two people, with engine scores and clocks. From each month an
even sample is taken, not its first days.

| Part | From | For |
|---|---|---|
| Learning | April to September 2026, and the first half of the October sample | the trees and the networks |
| Choosing | the second half of the October sample | the weights of a blend, then which candidate is best |
| Test | parts of November 2026 that no other step has read | the marks below, once |

- **Ratings 600 to 2600**, all three speeds. Games between 1200 and 2000 are the most common by far, so some of them are
  left out for learning, by rating alone. The rating is an input, so this does not bend the chances.
- **Lichess's scores** changed size on 26 July and 6 September 2026. Scores from before are converted first, with the
  factors from [own-scores](../own-scores/README.md).
- The present model learned from October. It is never compared with a candidate on October, only on November.

## New inputs

The present model sees 24 numbers next to the board. The new ones, 23 more, say what the extractor knows anyway or can
work out without an engine: the best capture for each side after all exchanges, how many moves lose material at
once, threats, pins, attackers near the kings, passed pawns, pieces with nowhere to go, how much has gone
wrong in this game so far, and the time both players took for their last moves. None of them needs an engine or
knows the move that was played.

The network also sees the last move, and how often each square is attacked by each side.

## Candidates

1. Trees with the old inputs
2. Trees with the new inputs
3. The network at its present size (64 wide, 5 blocks), with the new inputs
4. A bigger network (96 wide, 6 blocks)
5. A blend of the better trees with either network

The one with the lowest log loss on the choosing games is taken, if it can keep marks 3 and 4. The bigger network is only
taken when it is better than the smaller one with the whole 95% interval.

## Pass marks on the test games

The chosen model goes in only if it passes all four:

1. **Clearly better.** Its log loss is lower than that of the present model on the same decisions. The 95% interval of the
   difference, over games drawn again and again, lies completely on the better side.
2. **Right within 1 point** in every band: ratings in steps of 200 from 600 to 2600, time left under 5, 10, 20, 40,
   90 and 180 seconds and above, and each speed. A band with fewer than 10,000 decisions is joined with its
   neighbour, because luck alone could move it by a point.
3. **Under 5 MB** as the file that the app loads.
4. **Not noticeably slower.** Judging the same games in Chromium, slowed down four times like a phone, takes at
   most 1.5 times as long.

The test runs once. The result is published in any case.

## If it passes

Everything that rests on the model is done again before it goes in: the range of the level, the two habits, the
chances of the practice positions, the corrections for the app's own scores and for chess.com, and the test that Python
and the browser give the same chances.

## Added on 29 December 2026: the model's own error in the range of the level

Added before any candidate was trained. While testing the app with a made-up player, mixed from 1,000 games of random
people rated 1400 to 1650, the report said "about 6% more often than typical, between 2% and 10%". A mix of
random people is typical by definition. On all games of that part of November, the present model expects 3% too few
blunders, and 6% too few for these ratings. That is far within one blunder in 100 decisions, but with 1,000 games
the range is so narrow that the model's error is blamed on the player.

So the range gets a third part, next to the spread between players and the luck of the games: how far the model itself is
off, in log odds. This is done for the model that is used in the end, new or old.

- **Learning.** On the second half of the October sample, or for the present model on the first half of the November test
  games by a stable draw: the decisions are split by rating (steps of 200) and speed. The part is the spread of the real
  against the expected number between these groups, after taking out what luck explains, and it also counts the
  shared shift.
- **Test.** On the November test games, or on the other half of them for the present model: made-up players, each
  mixed from random games of one rating step of 200, with 300 and with 1,000 games. The true level of such a player is
  "typical". **The 90% range has to hold for at least 87% of them.** The old range is shown next to it.
- If it fails, the app says so and rounds the level to "about typical" unless it is off by more than 10%.

**Three details, fixed before any of this was run.** A group needs at least 10,000 decisions, and every group counts the
same, so that rare ratings are not drowned by common ones. The made-up players take 200 draws for every step of
ratings that has at least twice as many players as one of them needs. The share that has to hold is the average over those
steps, for 300 and for 1,000 games on their own.

**The bigger network is too slow, measured before any training.** With random numbers in it, it takes 2.6 times as long as the
present model for the same 25 games in WebAssembly (4.04 against 1.57 seconds), and mark 4 allows 1.5. The network at its
present size takes 1.09 times as long, new inputs included. So the bigger one can't be chosen. It is trained all the
same, on the same decisions and for as many passes, to know what a phone is missing.

**After the choice, before the test.** The blend of the trees with all inputs and the network at its present size had the
lowest log loss on the choosing games ([choose.json](choose.json)). Its file has 2.5 MB, and it takes 0.89 times as long as
the present model in Chromium ([speed.json](speed.json)), so marks 3 and 4 are met and it goes to the test. The chances of
the present model for the test games are computed in Python from the app's own file, because the reader in Rust would
need more than three hours. On the example games the two never differ by more than 0.0000001.
