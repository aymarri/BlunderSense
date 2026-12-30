# Can the app score games itself?

Lichess only analyses a game when somebody asks for it. Most games have no engine scores, so the app could not
read them. This study checks whether Stockfish, running on a visitor's own phone, can fill the gap. On the way
it found something else: Lichess has changed the size of its scores several times, and the app had not
noticed.

**Short answer: yes, at the third try.** On 600 players the app had never seen, its own scores and Lichess's
give the same number of blunders over expected, within 1%. **Two earlier tests failed, and one of the reasons
was a mistake in the app that nobody had noticed.**

The rules and pass marks were [written down first](PROTOCOL.md), with every later change and its reason.

## How the app scores a game

It runs Stockfish 19 in its small version, with 10,000 positions for every move. A move that seems to lose
between 8 and 40 points of winning chances gets a second look with 60,000. The count of positions is fixed,
not the time, so a slow phone takes longer but finds the same blunders. A game takes about 10 seconds.

This engine's numbers are smaller than those on Lichess, so they are multiplied by 1.17. A small correction to
the chances, learned on other games, takes care of what is left. It depends on the rating, on whether it is
bullet, and on whether there are less than 30 seconds left.

## Three tests

In each one, the same games were scored by Lichess and by the app. The first two failed. All three are
published, and the marks never changed.

| | First | Second | Third | Mark |
|---|---|---|---|---|
| Players and games | 400, 3,182 | 400, 3,178 | 600, 4,766 |  |
| Blunders over expected, app against Lichess | **1.21** | **1.037** | 0.993 | 0.97 to 1.03 |
| The worst speed or rating band | **1.23 (over 2000)** | **1.09 (bullet)** | 0.97 (over 2000) | 0.93 to 1.07 |
| Players whose two levels are close | **86%** | 95% | 96% | 95% |
| The 90% range holds | 88% | 88% | 91% | 87% |
| The same with Lichess on both sides | 89% | 89% | 91% |  |
| The app's blunders that also lose 10 points by Lichess | 99% | 99% | 99% | 95% |
| Losses of 30 points by Lichess that the app finds too | 98% | 98% | 98% | 90% |

Bold numbers miss the mark.

**The first test failed because Lichess had changed.** Its games were from 1 September, the learning games
from November. In between, Lichess's scores had become larger. A small sample of every month since April 2017
shows that this has happened several times:

![Blunders in 100 moves for every month since 2017, by Lichess's scores](scores.png)

These are always the same kind of games: blitz and rapid, players rated 1400 to 1900. From 2019 to 2022 the
line rises by almost half. Players did not get that much worse. Most of it is that the scores were larger, so
more moves crossed the line of 20 points.
Lichess changed its engine, and Stockfish itself changed what "one pawn ahead" means in December 2022.

The model of the app learned from October 2026. So for games from most other years, **the levels in the app
were wrong until now**. Somebody whose games are from 2024 was told that they blunder about a fifth less than
they do.

**The second test failed because of bullet.** The small engine finds a little less than Lichess in blitz and
rapid, but not in bullet, and the correction had no part for that. It was also learned on too few games,
2,000.

**The third test was announced as the last one**, before its games were downloaded. The correction now has a
part for bullet and learned from 5,200 games. It passed every mark.

## Older scores

Time is cut into eight periods. The app's own engine, which never changes, scored games of each. On some of
them we looked for the number to multiply Lichess's scores with, and on the others we checked it. The marks
were 7% for each period and 3% for all together. The first study had 300 games for each period, which was too
few to tell a right factor from a wrong one: three periods failed. The second had 1,000 more for each, and
only fresh games in the test.

| From | Multiplied by | Before | After | |
|---|---:|---:|---:|---|
| April 2017 | 1.30 | 0.83 | 0.99 | passed |
| January 2019 | 1.08 | 0.93 | 0.97 | passed |
| December 2020 | 1.00 | 1.02 | 1.02 | passed |
| June 2021 | 0.83 | 1.11 | 0.94 | passed |
| 5 December 2022 | 1.23 | 0.82 | 1.02 | passed |
| March 2024 | 1.31 | 0.78 | 1.00 | passed |
| 26 July 2026 | 1.15 | 0.84 | 0.95 | passed |
| 6 September 2026 | 1.00 | 0.95 | 0.95 | passed |

All periods together: 0.98.

"Before" and "after" say how many blunders over expected Lichess's scores give, compared with the app's own.
1.00 is the same. The first study is kept in [scale-1.json](scale-1.json), the second is in
[scale.json](scale.json).

## Did players change too?

This was not planned. We looked at it after the study, because its games allow it. The app's engine is the
same for every year, so it can say whether players with the same rating blundered as often in the past as
those of 2026.

| Played from | First model | 95% range | [New model](../better-model/README.md) |
|---|---:|---|---:|
| April 2017 | 1.02 | 0.99 to 1.05 | 1.03 |
| January 2019 | 1.03 | 1.00 to 1.06 | 1.04 |
| December 2020 | 1.08 | 1.05 to 1.11 | 1.07 |
| June 2021 | 1.09 | 1.06 to 1.12 | 1.08 |
| 5 December 2022 | 1.03 | 1.00 to 1.06 | 1.04 |
| March 2024 | 1.00 | 0.97 to 1.02 | 1.01 |
| 26 July 2026 | 0.98 | 0.95 to 1.00 | 0.99 |
| 6 September 2026 | 1.02 | 0.95 to 1.08 | 1.04 |

Not much. The exception is 2021 and 2022, when they blundered about 7% more often than players with the same
rating do now. The app does not correct this. It says so in the report of everybody who has games from those
two years.

## Games that nobody had analysed

Perhaps people ask for an analysis when a game was special. Then the model, which only ever saw such games,
would be wrong for all others. So the app scored 6,000 random games without an analysis.

They are no different. In one half of them there were 1.01 times the expected blunders, with a range from 0.99
to 1.03. So nothing had to be learned from it, and the other half was the test: 1.02 times the expected
number, with a mark of 0.97 to 1.03. In every band of rating, speed and time left, the chances were within 0.9
points of what happened. The mark was 1. The numbers are in [unasked-2.json](unasked-2.json). An earlier
version of the correction, without the part for bullet, was 5% off on the same games and needed a second one
on top, see [unasked.json](unasked.json).

## Again, with a new model

The app has a [new model](../better-model/README.md) since stage 16. Its chances are not those of the first one, so the
correction was learned again on the same games and everything above was tested again.

**One mark failed at first.** For games without an analysis and with under 10 seconds left, the chances were 1.3 points too
high, and 1 is allowed. With the first model it was 0.9, so it had only just passed. The correction got a part for
short time, and because those games were used up, it was [tested on 6,000 new ones](PROTOCOL.md#a-new-model-and-a-part-for-the-clock-30-december-2026):

| | First model | New model | Mark |
|---|---|---|---|
| Blunders over expected, app against Lichess, 600 players | 0.993 | 1.009 | 0.97 to 1.03 |
| The worst speed or rating band | 0.97 | 1.03 | 0.93 to 1.07 |
| Players whose two levels are close | 96% | 96% | 95% |
| The 90% range holds | 91% | 92% | 87% |
| Games without an analysis, blunders over expected | 1.02 | 1.02, on new games | 0.97 to 1.03 |
| The worst band of rating, speed or time left, in points | 0.9 | 0.5, on new games | 1 |
| Older scores, the worst period | 0.94 | 0.94 | 0.93 to 1.07 |
| Older scores, all periods together | 0.98 | 0.97 | 0.97 to 1.03 |

Everything passes, the last line only just: 0.973. The factors for older scores were kept. The numbers are in
[model-2-test.json](model-2-test.json), [model-2-unasked.json](model-2-unasked.json) and
[model-2-scale.json](model-2-scale.json).

## What it can't do

- **A game analysed late.** The app goes by the date of the game. If somebody asked Lichess to analyse an old
  game years later, its scores have another size, and nothing in the file says so.
- **The edges of the periods** come from small samples, to within a few weeks. Only the two of 2026 are known
  to within days.
- **Lichess is not perfectly steady.** Within November 2026, the size of its scores compared with the app's
  engine moves by up to 4% from week to week. Nothing can be more exact than that.
- **Single blunders can differ.** Of those that either engine finds, about 3 in 4 are the same. Nearly all of
  the others are moves just above or below the line of 20 points.

## Run it yourself

The commands are at the top of [`own.py`](../../blundersense/own.py) and
[`scale.py`](../../blundersense/scale.py). The engine runs through
[`score-games.ts`](../../app/tools/score-games.ts), with the same code as in the app.
