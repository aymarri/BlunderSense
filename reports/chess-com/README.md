# What does a chess.com rating mean on Lichess?

The app compares a visitor with players of the same rating. The model behind it only knows Lichess ratings, and
the same number means something else on chess.com. So before chess.com names were allowed in, this study
measured the difference.

**Short answer:** in blitz and rapid, add about 340 points at 600 and 130 to 160 at 1800. **For bullet, the app
makes no comparison.** Its conversion passed with the first model, but failed twice with the
[new one](../better-model/README.md), always for players under 600.

The rules and pass marks were [written down first](PROTOCOL.md).

## How it was measured

Not by asking people for both of their ratings, but by watching how they play. A chess.com player rated 1200
blunders as often as Lichess players of some rating, in the same kind of positions, with the same time left.
That Lichess rating is the answer.

- For the first round, 8,800 rated games from 2026, bullet to rapid, of 2,072 players. They were drawn from the public player lists of 28
  countries, and some are opponents of those players. The sample was taken so that weak and strong players are
  equally common in it.
- All games were scored with the app's own engine, the way the app does it for a visitor.
- The model judged every game nine times, each time as if the players had another rating. The line through all
  blunders of a speed that fits best is the conversion.
- One half of the players was for learning, the other half for the test. 250 more players with 16 games each show whether
  the range in the report holds.

## The result

With the model that is in the app now, and after the third round:

![What a rating on chess.com means on Lichess](conversion.png)

| chess.com | Blitz | Rapid |
|---|---|---|
| 600 | 950 (910 to 980) | 930 (900 to 960) |
| 1000 | 1360 (1320 to 1400) | 1340 (1300 to 1370) |
| 1400 | 1690 (1660 to 1740) | 1670 (1630 to 1700) |
| 1800 | 1960 (1920 to 2000) | 1930 (1890 to 1970) |

The range is where the true number is with 95% certainty, because of luck in the sample.

## The first test, with the first model

| | Bullet | Blitz, first try | Rapid |
|---|---|---|---|
| Decisions | 34,476 | 37,139 | 34,920 |
| Real blunders for each expected one | 0.99 (0.95 to 1.02) | 0.97 (0.93 to 1.00) | 1.01 (0.97 to 1.05) |
| Off in 100 decisions, under 600 | +0.85 | +0.91 | +0.92 |
| Off in 100 decisions, 600 to 1000 | +0.16 | **−1.07** | −0.50 |
| Off in 100 decisions, 1000 to 1400 | −0.35 | −0.60 | −0.41 |
| Off in 100 decisions, 1400 to 1800 | −0.17 | −0.47 | −0.43 |
| Off in 100 decisions, over 1800 | −0.56 | −0.15 | +0.67 |

The numbers for each band are blunders in 100 decisions, real minus expected. 1 is allowed.

- **How sure:** the conversion is known to within 110 points everywhere. The mark was 150.
- **Each speed:** between 0.95 and 1.05 real blunders for each expected one. All three pass.
- **Each band:** bullet and rapid pass. **Blitz fails** between 600 and 1000.
- **All speeds together:** 0.99, where 0.97 to 1.03 was asked for.
- **Range:** what the report says from one half of a player's games held for the other half in 93% of 250
  players. 87% was asked for, and 90% is what the app promises.

All three speeds are off in the same way: too few blunders expected under 600, a few too many between 600 and
1800. So a straight line is not quite the right shape.

## The second round for blitz

Its [rules](PROTOCOL.md#second-round-only-for-blitz) were written before any of the new games had scores, and
said that there won't be a third try. All blitz games of the first round, 106,754 decisions, went into one curve:
with `x = (rating - 1200) / 400`, add `326 - 74.7 x - 23.4 x²`. Then came 3,000 blitz games of 1,552 players who
were in no game before, at most two for each, with 141,799 decisions.

| | Blitz, second try | Allowed |
|---|---|---|
| Real blunders for each expected one | 1.00 (0.99 to 1.02) | 0.95 to 1.05 |
| Off in 100 decisions, under 600 | −0.36 | 1 |
| Off in 100 decisions, 600 to 1000 | −0.40 | 1 |
| Off in 100 decisions, 1000 to 1400 | −0.03 | 1 |
| Off in 100 decisions, 1400 to 1800 | +0.40 | 1 |
| Off in 100 decisions, over 1800 | +0.28 | 1 |

**It passes.** At 1000 the curve gives 85 points more than the first line. A line through the same 106,754
decisions gives only 15 more, so most of it comes from the shape.

## The third round, with a new model

The [new model](../better-model/README.md) has other chances, so everything was learned and tested again on the same
games. Blitz passed again. Bullet and rapid, with their straight lines, did not: under 600, 1.6 and 1.4 more blunders
happened in 100 decisions than expected. So both got what blitz had got, a curve and new players, by
[rules written before](PROTOCOL.md#a-new-model-second-round-for-bullet-and-rapid-30-december-2026) the games were
fetched. 4,968 new games of 2,102 players came in, at most two for each player and speed.

| | Bullet | Blitz | Rapid | Allowed |
|---|---|---|---|---|
| Decisions | 84,707 | 141,799 | 127,531 | |
| Real blunders for each expected one | 0.99 (0.97 to 1.01) | 1.01 (0.99 to 1.02) | 1.00 (0.99 to 1.02) | 0.95 to 1.05 |
| Off in 100 decisions, under 600 | **−1.16** | +0.09 | +0.18 | 1 |
| Off in 100 decisions, 600 to 1000 | −0.46 | −0.48 | −0.21 | 1 |
| Off in 100 decisions, 1000 to 1400 | +0.22 | +0.05 | −0.29 | 1 |
| Off in 100 decisions, 1400 to 1800 | +0.25 | +0.44 | +0.39 | 1 |
| Off in 100 decisions, over 1800 | +0.21 | +0.05 | −0.19 | 1 |

**Blitz and rapid pass. Bullet fails**, this time because the weakest players blunder less than the curve says. From 600 up it
would have been fine, but the rules knew no such exception, and one made up afterwards would be worth nothing. There is no
further try. So in bullet the app shows the blunders of a chess.com player and their reasons, and says that it
can't compare them.

All three speeds together are at 1.00, and the range from one half of a player's games held for the other half in
94% of the 250 players.

The numbers of this round are in [model-2/curves.json](model-2/curves.json), and those of the straight lines in
[model-2/conversion.json](model-2/conversion.json).

## What it can't do

- **It is about blunders, not about strength.** If two players of the same strength blunder differently on the two sites,
  this says who blunders as often, not who would win.
- **The ends are less sure.** Above 1800 there are fewer games, and above 2400 too few to tell.
- **It is a snapshot.** Both sites change their ratings from time to time. This is 2026.
- **Two large countries are missing.** The United States and India have no public player list there. Players
  from them are only in the sample as opponents.
- **Names were needed to fetch the games.** They never left the machine that did it and are not in this
  repository. Only sums are.

## Run it yourself

The commands are at the top of [`ratings.py`](../../blundersense/ratings.py). It needs a file of chess.com games,
scored by [`score-games.ts`](../../app/tools/score-games.ts).
