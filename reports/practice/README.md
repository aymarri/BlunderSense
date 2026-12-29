# 3,000 positions to practise with, and two drills

The app had 120 practice positions. Now it has 3,050, for ratings from 800 to 2400, and two drills for the two habits
that [last](../narrow-themes/README.md). This page says how they were made and how far they can be trusted.

**Short answer: the answers are right, the drills can't be guessed, and the numbers failed.** 97% of the positions and all drill
answers held up in a much longer search. The chances of going wrong were 10 points off for one rating, so the app doesn't show
them. **Nobody knows yet whether practising helps.**

The rules and marks were [written down first](PROTOCOL.md).

## Where they come from

Real games of November 2026 on Lichess. The model says where a player 200 points higher does better by the largest margin.
Those positions come first, because there is most to learn in them. Then Stockfish looks three times, longer
each time, and a position stays only when one or two moves are clearly right and all others clearly worse.

| Rating | Looked at | In the set | Real players who blundered there |
|---|---|---|---|
| 800 | 684 | 338 | 46 in 100 |
| 1000 | 702 | 340 | 44 in 100 |
| 1200 | 854 | 340 | 44 in 100 |
| 1400 | 792 | 340 | 43 in 100 |
| 1600 | 673 | 339 | 36 in 100 |
| 1800 | 776 | 340 | 37 in 100 |
| 2000 | 799 | 339 | 43 in 100 |
| 2200 | 825 | 340 | 32 in 100 |
| 2400 | 756 | 338 | 30 in 100 |

About 45 in 100 looked at were clear enough. The usual reason for dropping one: several moves were about equally good.

## Are the answers right?

150 random positions of the set and 100 random questions of the drills were searched again, to depth 28 or for a minute.

| | Checked | Hold up | Mark |
|---|---|---|---|
| Positions: the same moves are right, all others clearly worse | 150 | **146 (97%)** | 95% |
| Drills: the yes is still a yes, the no still a no | 100 | **100** | 95 |

In [stage 3](../trainable-positions/README.md) only 89% held up, so the third and deeper look was worth it. The four positions that did not hold
up are left out of the app, which leaves 3,050. Among the ones that were not checked, about 80 more are probably like them.


## Are the numbers right?

The plan was to say after every answer how many players of that rating go wrong in the position. Clear positions are
harder than the model thinks, because it can't know which ones are clear. So the chances got one correction, learned on
half of the positions from what the real players did there, and were tested on the other half.

| | Positions | Expected | Real |
|---|---|---|---|
| **All** | 1527 | 40 in 100 | 39 in 100 |
| 800 | 169 | 53 in 100 | 48 in 100 |
| 1000 | 174 | 49 in 100 | 41 in 100 |
| 1200 | 184 | 45 in 100 | 47 in 100 |
| 1400 | 164 | 40 in 100 | 41 in 100 |
| 1600 | 162 | 40 in 100 | 36 in 100 |
| 1800 | 165 | 37 in 100 | 37 in 100 |
| 2000 | 170 | 34 in 100 | 44 in 100 |
| 2200 | 163 | 32 in 100 | 28 in 100 |
| 2400 | 176 | 31 in 100 | 28 in 100 |

The marks were 4 points for all together and 8 for every rating. All together it is 1 point. But **at 2000 it is 10
points, so this test failed.** With about 170 positions for each rating, luck alone pushes one of the nine over the
mark about once in four times. That could have been worked out before the mark was set, so it is no excuse.

The rule for this case was written down too: **the app shows no chance for these positions.** It says what happened in the
real game instead, for example "In the real game, a player rated about 1400 went wrong with Rfd1". That needs no model.

## The drills

"Is this piece safe there?" and "Should you take?" show a move from a real game and ask for yes or no.

| Drill | Rating | Questions | Best rule of thumb |
|---|---|---|---|
| Is this piece safe there? | under 1400 | 320 | 50% |
| Is this piece safe there? | 1400 to 1800 | 320 | 50% |
| Is this piece safe there? | over 1800 | 320 | 50% |
| Should you take? | under 1400 | 320 | 50% |
| Should you take? | 1400 to 1800 | 320 | 50% |
| Should you take? | over 1800 | 320 | 50% |

Half of the answers are yes. The last column says how many a visitor would get right who doesn't look at the position but knows
a trick, such as "a queen that gives check is safe". The mark was at most 60%.

## Does it help?

Nobody knows yet. That these positions are hard and their answers right does not show that practising them makes anybody play
better. The app says so, and it offers a [test for one person](../training-test/README.md).

## Limits

- The positions come from analysed games, and people choose which games they have analysed.
- The answers are Stockfish's. A move that is 6 points worse than the best one counts as wrong here, even if
  most people would be happy with it.
- The numbers were checked on the same month the positions come from, on other positions.

## Run it again

The commands are at the top of [`practice.py`](../../blundersense/practice.py). The search takes about nine hours on four
cores and can be stopped and started again. The numbers are in [`result.json`](result.json) and
[`audit.json`](audit.json).
