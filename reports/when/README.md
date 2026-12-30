# When do people go wrong?

The [first study](../narrow-themes/README.md) of single weaknesses found that *how* people go wrong lasts and *where* does
not. This one asks *when*: after a mistake, after a loss, late in a session, by moving too fast.

**Short answer: one of 13 themes lasts. Some players go wrong right after a mistake of their opponent more often than
their level explains, and some less often. It passed on June and July 2017 and again on August and September. Tilt after
a loss, tired late games and moving too fast could not be shown to belong to a person.** The two habits of the first
study were tested on the new months as well, and both held up.

## How it was tested

The themes, the marks and the data were [written down first](PROTOCOL.md).

- **Games.** All analysed bullet, blitz and rapid games on Lichess of June and July 2017 from 1,177 players with at least 200 of
  them: 340,580 games. Then the same for August and September: 1,017 players and 292,645 games, read for the first
  time.
- **Sessions.** What came before a game is taken from every rated game these players played, analysed or not.
- **Compared with yourself.** The question is whether somebody blunders more in a situation than *their own* level at
  other times explains. What is hard for everybody is already in the expected chance.
- **Two versions.** Every theme has a second version that looks for the same thing in other decisions. Whoever really has
  the habit should show both.
- **Two halves, and the opponents as control**, as in the first study.

## Would it notice?

Simulated players on the same real positions, before any real result:

- **Nobody has a special weakness:** no theme passed.
- **Some play everything fast, which is no weakness:** no theme passed, "too fast" included.
- **Three planted themes:** "after your own mistake" (0.86) and "too fast" (0.71) were found. "Late in a long session" was
  seen clearly (0.78), but too few players have enough decisions for its second version, so it can't pass.

One warning came out of it: with a weakness "after your own mistake" planted, "after the opponent's mistake" passed as
well (0.49), because the two situations often come together. In the real games the first of them is nearly
absent, so it is not the reason here.

## The result

Agreement between the halves: 0 is luck, 1 is perfect. The mark was 0.33 in both ways of halving.

| Theme | Dealt alternately | In order of time | Verdict |
|---|---|---|---|
| **after the opponent's mistake** | **0.41** | **0.38** | **passes** |
| when winning | 0.33 | 0.28 | too faint, and the second version shows nothing |
| the game after a loss | 0.25 | 0.25 | too faint |
| little time | 0.25 | 0.24 | too faint |
| late in a long game | 0.21 | 0.15 | too faint |
| too fast, with time left | 0.19 | 0.16 | not shown |
| late in a long session | 0.15 | 0.19 | not shown |
| after your own mistake | 0.11 | 0.13 | not shown |
| when losing | 0.11 | 0.14 | not shown |
| against stronger players | 0.11 | 0.10 | not shown |
| the first game | 0.11 | 0.09 | not shown |
| after a long think | 0.03 | 0.14 | not shown |
| late in your day | 0.03 | 0.00 | not shown |

"Too faint" means that there is something, but one player's games hold more luck than signal. In eight simulated worlds
without any weakness, luck alone reached 0.20 for "the game after a loss" and 0.37 for "late in a long session".
Whole games are few, so those themes are noisy. For "after the opponent's mistake" luck never got above 0.07.

**"Not shown" is about persons, not about people.** Everybody blunders more with five seconds left. That is in the
expected chance. What could not be shown is that *some players* suffer from it much more than others of their level.

### On fresh months

| | August and September 2017 | Mark |
|---|---|---|
| after the opponent's mistake | 0.41 and 0.38 | 0.33 |
| bad square (first study) | 0.43 and 0.42 | 0.33 |
| wrong capture (first study) | 0.37 and 0.39 | 0.33 |

All three hold, with intervals far above zero. So the two habits stay in the app and in the drills.

## What the theme looks like

A mistake here is a move that loses 10 points of winning chances or more. In the games of June and July:

- **44 in 100 blunders came right after a mistake of the opponent**, although only 13 in 100 decisions do. After such a
  mistake 19 in 100 moves are blunders. At other times it is 3 in 100.
- **72 in 100 of these blunders hand back everything**, or more, that the opponent had just given away.

Most of that is the same for everybody. The opponent's mistake leaves one thing that has to be seen at once, and whoever
misses it has blundered by definition. What lasts is the rest: some players miss it more often than others who play as
well as they do. The differences are small: two players in three are within about 11% of what their level explains.

## Looking for innocent explanations

Made after the result was known, so they can weaken the claim but not change the verdict. The numbers are in
[`innocent.json`](innocent.json).

- **Is it only about winning positions?** No. With chances between 35% and 85% the halves still agree by 0.31, from 85% on
  by 0.35. Both have fewer decisions, so both are lower than 0.41.
- **Is it rating, or playing much stronger or weaker opponents?** No. With rating, the gap to the opponents and speed taken
  out, the halves agree by 0.41 as before.
- **Is it something about the games?** That would show in the opponents too. It doesn't: where a player misses more, the
  opponents miss slightly less (−0.11, and −0.14 on the fresh months). The first study saw the same for blunders in general
  (−0.10). We don't know why.
- **Is it one speed?** No. It is there in bullet (0.34), blitz (0.28) and rapid (0.30).
- **Is it one of the two older habits?** No. Bad squares have nothing to do with it (−0.06). Players who blunder with captures do it a
  little less often (−0.18), perhaps because many missed gifts are captures that were not made.

## Into the app

Passing the study shows that players differ. Whether the app can tell *one* of them the right thing is another question,
with [marks of its own](PROTOCOL.md#into-the-app-rules-for-the-theme-that-passed). How much players differ was learned
from June and July and tested elsewhere, with the model in the app:

| | First model | [Model of stage 16](../better-model/README.md) | Mark |
|---|---|---|---|
| The 90% range from one half holds in the other, 496 players of August and September | 89.7% and 90.5% | 90.7% and 90.1% | at least 87% |
| Typical is typical: 14,652 blunders after a mistake in November 2026, against other times | 0.96 | 0.98 | 0.95 to 1.05 |
| The same in four rating bands | 0.91 to 0.98 | 0.95 to 1.02 | 0.90 to 1.10 |
| Scores from the phone against Lichess's scores, same games | 9% apart | 9% apart | at most 10% |

All three pass with both models, the last one without much room.

**A correction.** The last line first said 7%. That was a slip in the arithmetic, and the check had used the games of the second
test of [the app's own scores](../own-scores/README.md) in place of the last one, as the rules say. On the right
games it is 8.6% with the first model and 9.0% with the new one. So the phone finds somewhat more blunders of this
kind than Lichess does, and somebody whose games were all scored on the phone looks a little worse here than they are.

**What to expect.** The report shows it once somebody's own games count for at least as much as what is known about players in
general. That takes somewhere between 100 and 200 analysed games. Even then, most people will read "about as often as
typical". In the test, only one in ten was clearly on one side.

## What this changes

- **The report has a third habit**, after the two of the first study.
- **The app says nothing about tilt, tiredness or haste.** In these games they could not be told apart from luck for
  one person.

## Limits

- **Which games get analysed is a choice.** People may ask for analysis of the games where something odd happened.
- These are very active players from 2017. Only "typical is typical" was checked on games of 2026.
- **Sessions are guesses.** A break of an hour ends one, and games on other sites or without rating are not seen.
- The simulated warning above stays: situations overlap, and a theme can borrow from another one that was not tested.
- 13 themes were tested. The intervals are corrected for that.

## Run it again

The commands are at the top of [`when.py`](../../blundersense/when.py) and [`gifts.py`](../../blundersense/gifts.py). It
needs four whole months of 2017, about 15 GB, and 16 GB of memory. The numbers are in [`results.json`](results.json),
[`simulated.json`](simulated.json), [`fresh.json`](fresh.json), [`habits.json`](habits.json) and [`app.json`](app.json).
