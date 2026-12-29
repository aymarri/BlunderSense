# What does a chess.com rating mean on Lichess?

The app compares a visitor with players of the same rating. The model behind it only knows Lichess ratings, and
the same number means something else on chess.com. So before chess.com names were allowed in, this study
measured the difference.

**Short answer:** add about 310 points at 600 and about 130 at 1800. In bullet and rapid that held in the
test, so the app uses it. **Blitz failed**, by a hair, so the app shows blitz games from chess.com without
comparing them to anybody. A second round for blitz is under way.

The rules and pass marks were [written down first](PROTOCOL.md).

## How it was measured

Not by asking people for both of their ratings, but by watching how they play. A chess.com player rated 1200
blunders as often as Lichess players of some rating, in the same kind of positions, with the same time left.
That Lichess rating is the answer.

- 8,800 rated games from 2026, bullet to rapid, of 2,072 players. They were drawn from the public player lists of 28
  countries, and some are opponents of those players. The sample was taken so that weak and strong players are
  equally common in it.
- All games were scored with the app's own engine, the way the app does it for a visitor.
- The model judged every game nine times, each time as if the players had another rating. The line through all
  blunders of a speed that fits best is the conversion.
- One half of the players was for learning, the other half for the test. 250 more players with 16 games each show whether
  the range in the report holds.

## The result

![What a rating on chess.com means on Lichess](conversion.png)

| chess.com | Bullet | Blitz | Rapid |
|---|---|---|---|
| 600 | 910 (850 to 960) | 950 (920 to 990) | 960 (920 to 1000) |
| 1000 | 1250 (1200 to 1310) | 1270 (1240 to 1310) | 1270 (1240 to 1310) |
| 1400 | 1590 (1540 to 1670) | 1600 (1540 to 1640) | 1590 (1550 to 1630) |
| 1800 | 1930 (1860 to 2040) | 1920 (1850 to 1980) | 1900 (1840 to 1960) |

The range is where the true number is with 95% certainty, because of luck in the sample.

## The test

| | Bullet | Blitz | Rapid |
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
1800. So a straight line is not quite the right shape. The second round for blitz uses a curve instead, on new
players. Its rules are in the [protocol](PROTOCOL.md#second-round-only-for-blitz).

## What it can't do

- **It is about blunders, not about strength.** If two players of the same strength blunder differently on the two sites,
  this says who blunders as often, not who would win.
- **The ends are guesses.** Below 600 and above 1800 there are fewer games, and the line just goes on.
- **It is a snapshot.** Both sites change their ratings from time to time. This is 2026.
- **Two large countries are missing.** The United States and India have no public player list there. Players
  from them are only in the sample as opponents.
- **Names were needed to fetch the games.** They never left the machine that did it and are not in this
  repository. Only sums are.

## Run it yourself

The commands are at the top of [`ratings.py`](../../blundersense/ratings.py). It needs a file of chess.com games,
scored by [`score-games.ts`](../../app/tools/score-games.ts).
