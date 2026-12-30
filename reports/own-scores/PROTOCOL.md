# Stage 10: the rules, written before looking

Can the app score games itself, on a phone, well enough to use them in the report? This page fixes
the data, the measurements and the pass marks. It was pushed before any result was seen. Anything
that had to change later is listed at the bottom, with the reason.

What was known before: 105 example games had been scored with Stockfish 16 at 30,000 nodes for each
position. Lichess scores gave 380 blunders, the quick search 359, and 300 were the same.

## The engine

- The app's own file, `stockfish-19-lite-single`, one thread, 16 MB of memory. The study runs the
  same file and the same app code (`app/src/score.ts`) in Node.
- Every position gets a fixed number of nodes, not a fixed time. A slow phone then takes longer but
  finds the same blunders. So the test does not depend on the computer it runs on.
- A phone should finish a game in about ten seconds. With 150,000 nodes a second and 55 positions
  that allows about 30,000 nodes for a position on average. No setting may cost more than that.

## Data

All games are from Lichess in 2026, rated, bullet to rapid, between two people. The model learned
from October, so September and November are new to it. The three sets share no games.

| Set | Where from | Used for |
|---|---|---|
| learning games | 2,000 random analysed games, November sample | choosing the setting, learning the correction |
| test games | players with at least 16 analysed games in the first part of September | the pass marks below, once |
| unasked games | 6,000 random games without scores, November sample | whether the model is right for games nobody had analysed |

Test games: at most 16 games for each player, chosen by a stable draw. The games are dealt in turn
into two halves. The app's engine scores one half. At least 2,000 different games must be scored
this way. If fewer players than 150 reach 16 games, more of September is used.

## Choosing the setting

On the learning games only. Tried: different numbers of nodes, going through a game forwards or
backwards, and a second, deeper look at moves that lose close to 20 points. The cheapest setting
that passes every mark on the learning games is taken. The correction is a line in log odds,
`a + b * log odds of the model's chance`, fitted to the blunders that the app's engine finds.

## Pass marks on the test games

**General level**, after the correction, on the same games scored both ways:

1. **Shift.** Blunders divided by expected blunders, app's engine against Lichess: between 0.97 and
   1.03 for all games together. Between 0.93 and 1.07 for every speed and every rating band (under
   1200, 1200 to 1600, 1600 to 2000, over 2000) with at least 300 blunders.
2. **Single players.** For at least 95% of players the two levels differ by less than half of the
   distance from the middle to the end of the 90% range.
3. **Range.** The 90% range from the half that the app scored holds for the other half, scored by
   Lichess, for at least 87% of players. In the app today, with Lichess scores on both sides, it
   holds for 88 to 90%.

**Single blunders:**

4. Of the blunders the app's engine finds, at least 95% lose 10 points or more by Lichess scores.
5. Of the moves that lose 30 points or more by Lichess scores, the app calls at least 90% a blunder.

How often both agree on the exact line of 20 points is published too, without a pass mark.

If 1, 2 or 3 fails, the app does not work out a level from its own scores. If 4 or 5 fails, the app
does not show single blunders from its own scores.

## Pass marks for games that nobody had analysed

The unasked games are split in two by a stable draw. On the first half we learn whether the chances
need another shift, and only use it if it is clearly not zero (95% interval over games). On the
second half, blunders divided by expected blunders must be between 0.97 and 1.03, and the chances
within 1 point of what happened in every rating band, speed and band of time left.

If this fails, the report says that levels from such games are not reliable, and shows no level.

## Changes

All of these were made while looking at the learning games only, before any test game was scored.

1. **A scale.** The small engine gives smaller numbers than Lichess for the same position: about 1.0
   where Lichess says 1.2. The app multiplies them by one number, learned on the learning games, before
   anything else happens. The line in log odds follows after that.
2. **Test games.** The first 900 MB of September have 1,493 players with at least 16 analysed games. 800
   of them are drawn at random, then 400 of those with 16 games from bullet to rapid that are not
   against each other. That gives 6,400 games, of which the app scores 3,200.
3. **The rule for the setting.** It said: the cheapest setting that passes every mark on the learning
   games. A plain 10,000 nodes passed mark 4 with 95.2% on 500 games, which could be luck. The rule is
   now that a mark has to be passed with its whole 95% interval. Tried on 500 games, all with the scale:

   | Nodes, and a second look | Nodes for a position, on average | Mark 4 | Mark 5 | Blunders the same |
   |---|---|---|---|---|
   | 10,000 | 10,000 | 95.2% | 95.8% | 1,426 of 1,769 |
   | 20,000 | 19,800 | 96.8% | 96.9% | 1,473 |
   | 10,000, then 60,000 for losses of 8 to 40 points | 16,900 | 98.4% | 98.5% | 1,535 |
   | 10,000, then 80,000 for losses of 10 to 35 points | 17,400 | 98.6% | 98.4% | 1,536 |

   Going through a game forwards instead of backwards changed nothing that matters. The second look is
   only for the moves of the player whose report it is, and the averages count it that way. 30,000
   nodes were not tried to the end, because something cheaper already passed. The third row is chosen.
4. **The correction.** It was a line fitted to the blunders of the app's engine alone. But the model is a
   little off in November with Lichess scores too, and that is not the engine's fault. And in every
   setting the small engine found slightly too many blunders at low ratings and too few at high ones.
   So the correction is now `a + b * z + c * (rating - 1500) / 400`, added to the log odds z, and it is
   the difference between two fits on the same games: one to the app's scores, one to Lichess's. For
   the unasked games the same form is used, on top of it.

## The first test failed

29 December 2026. The numbers are in [`test-1.json`](test-1.json). Marks 3, 4 and 5 passed. **Marks 1 and 2
failed:** on the test games the app found 20.5% more blunders over expected than Lichess did, and levels were
close enough for only 86% of players instead of 95%.

The code had crashed once before, on player numbers too large for a list, and had printed nothing. The fix
changed no rule.

## Why it failed, and what happens next

Written on 29 December 2026 after the failed test, and before any of the games below were read.

**Lichess changed its scores, not the app.** All test games are from 1 September 2026. The app's engine found
0.97 times the expected blunders there and 1.01 times in November. Lichess found 0.81 times in the test games and
1.01 times in November. A small sample of 24 months says the same without the app or its model: for players
rated 1400 to 1900 in blitz and rapid, Lichess scores gave 5.3 to 5.8 blunders for every 100 moves from January to May 2026, 6.2 in August
and 7.2 in October. Day by day, the change was complete by about 6 September. In early 2022 it was 9.

So "the same as Lichess" meant two different things in the learning games and in the test games. The model of the app learned
from October, on the new scale. Two things follow.

**1. A second test, with the same pass marks.** Fresh games from the first 900 MB of November 2026, all on the
new scale. Again 400 players with at least 16 analysed games, picked by the same program, and none of the learning
games among them. Setting, scale and correction stay as they are. This test counts. The first one stays
published as failed.

**2. Older Lichess scores have to be converted.** The app reads them for games from any year, and without a conversion its levels
are wrong for them, today as well. Lichess scores of each period get one factor, which the app multiplies them
with before anything else.

- A small even sample of every month since April 2017 shows when the scale changed. Months between two changes form a period.
- For each period, the app's engine scores 300 analysed games, one side of each. On half of them we look for the
  factor with which Lichess's scores give as many blunders over expected as the app's own scores.
- Pass marks on the other half: blunders over expected, converted Lichess scores against the app's own, between
  0.93 and 1.07 in every period, and between 0.97 and 1.03 for all periods together.
- A period that fails gets no levels from Lichess's scores. The app then scores these games itself, or says that it
  can't judge them.

### The periods

Read off `months.json`, and off more samples of the days around each change. Fixed before the app's engine scored
a single game for this step. "Blunders" is for every 100 moves of players rated 1400 to 1900 in blitz and rapid. "Two
points ahead" is the middle score, in pawns, of quiet positions with two points of material more.

| From | Blunders | Two points ahead | What fits in time |
|---|---:|---:|---|
| April 2017 | 5.4 to 6.5, rising slowly | 3.2 to 4.1 | |
| January 2019 | 6.4 to 7.7 | 4.2 to 4.7 | |
| December 2020 | 7.7 to 8.6 | 4.9 to 5.5 | |
| June 2021 | 8.0 to 9.4 | 5.7 to 6.6 | |
| 5 December 2022 | 5.9 to 7.3 | 4.0 to 5.1 | Stockfish 15.1, which gave its scores a new unit |
| March 2024 | 5.3 to 6.3 | 3.8 to 4.3 | |
| 26 July 2026 | 6.2 to 7.0 | 4.4 to 5.0 | |
| 6 September 2026 | 7.0 to 7.4 | 5.1 to 5.5 | |

The model learned in the last period, so its factor is 1. It is tested like the others.

## The second test failed too, narrowly

29 December 2026. The numbers are in [`test-2.json`](test-2.json). Marks 2 to 5 passed: levels close enough for
95.3% of 400 players, the range holds for 87.5%, single blunders 98.9% and 98.4%. **Mark 1 failed:** 1.037 for all games
instead of at most 1.03, and 1.085 for bullet instead of at most 1.07.

What was found afterwards, on games that had been used already:

- **Bullet is different.** The small engine finds about 4% fewer blunders over expected than Lichess in blitz and
  rapid, but as many in bullet. That was there in the learning games as well (1.040 for bullet after the correction). The
  correction had no part for it.
- **The learning games were few.** With 2,000 games the correction itself is only known to about 1%.
- **One day is not a month.** All test games were from 1 November. Lichess's scores are not quite even: compared with the
  app's engine, their size moves by up to 4% between the weeks of November.

## The third test, the last one

Written before any of its games were downloaded.

- **The correction** gets a part for bullet: `a + b * z + c * (rating - 1500) / 400 + d * bullet`. It is learned
  as before, on the learning games and the games of the second test together, 5,200 in all. The setting and the scale stay as
  they are.
- **Fresh games:** 900 MB from the middle of the November file. 600 players instead of 400, so that luck
  counts for less, picked by the same program. None of the games used so far is among them.
- **The marks stay the same.** If one of the first three fails again, there is no fourth test. The app then does not work
  out a level from its own scores, as it says above, and the report tells people so.
- **The games that nobody had analysed** get the part for bullet too. It is learned again on their first half and tested again on
  their second half, with the same marks. That half was looked at once before, so
  [the first result](unasked.json) is kept next to the new one.

**Result, 29 December 2026:** it passed every mark, on 600 players and 4,766 games. The numbers are in
[`test-3.json`](test-3.json).

## The periods: the first study was too small

29 December 2026. The numbers are in [`scale-1.json`](scale-1.json). All periods together passed (1.02). Five of the eight
periods passed, three failed: 0.89 for 2017 and 2018, 1.10 for 2019 and 2020, 1.17 for December 2022 to February 2024.

With 150 games in each half there are only about 250 blunders to compare, and the two engines disagree about 28 in 100
of them. So luck alone moves the result of a period by about 6%, with a mark of 7%. A right factor would often fail, and a wrong
one could pass. The study can't tell.

So there is a second one, written down before any of its games were drawn:

- **1,000 fresh games for every period** except the last, whose factor is 1 by definition and which the third test above looks at
  with 4,800 games. Drawn the same way, spread over the months of the period.
- The factor is learned on all 300 games of the first study and 400 of the new ones, and tested on the other
  600. Luck then moves a result by about 3%.
- It is done again for **all** periods, not only for those that failed.
- **Same marks:** 0.93 to 1.07 for every period, 0.97 to 1.03 for all together. A period that fails gets no levels from
  Lichess's scores. There is no third study.

## A new model, and a part for the clock (30 December 2026)

The app gets a [new model](../better-model/README.md), so the correction was learned again on the same games and every
test was repeated. The third test passes again. **The marks for games that nobody had analysed fail in one band:** with under
10 seconds left, the chances are 1.3 points too high on the test half, and 1 is allowed.

That is no accident. The old model was 0.9 points off in the same place, and the learning games show it too. So, written
before any new game was scored:

- **The correction gets a fifth part:** `e * max(0, 1 - seconds left / 30)`. Its form was chosen after a look at the
  learning games and the 5,904 games without an analysis, which are all used up now.
- **Learning.** First all five parts on the learning games, as the difference between the app's scores and Lichess's. Then the
  fifth part alone, once more, on all 5,904 games without an analysis.
- **Test.** 6,000 new games without an analysis, drawn at random from the parts of November that only the test of the
  new model has read, and it threw such games away. All of them count, once. The marks are the old ones: 0.97 to 1.03 for all
  together, and within 1 point in every band of rating, speed and time left.
- **The third test** is repeated with the new correction, on its old games, and has to pass all its marks again.
- If either fails, the present model stays in the app.
