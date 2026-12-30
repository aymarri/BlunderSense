# Can the app's numbers be trusted?

The app has to say the same things as the studies, and its range has to be honest. This page checks
both.

**Short answer: yes. The browser gives the same chances as Python, and the range for a player's
general level is right about 90% of the time, against a promise of 90%.**

## The same model

The model was trained in Python. In the browser it runs as Rust. On all decisions in the 105 example
games, the two agree to six digits. A test repeats this on every change.

## The range

The app says something like "between 5% less and 12% more often than typical" and claims to be right
9 times out of 10. To check, 2,109 players with at least 16 analysed games were taken from the first
week of July 2017, 1.5 million decisions. Half of each player's games gave the range. The other half
showed whether it held.

| Players | Games dealt alternately | Later games |
|---|---|---|
| All | 91.5% | 89.8% |
| Up to 25 games | 91.0% | 89.7% |
| Over 60 games | 91.0% | 88.0% |

Later games are slightly harder, because people change. The app says "9 times out of 10" for both. The first model had
the same check on 2,293 players of June 2017, with 89.5% and 88.3%.

Three numbers go into the range:

- **Players of one rating differ by 0.27 in log odds.** That was measured with the first model. With the
  [new one](../better-model/README.md) it is 0.22, because it explains more by the positions. The larger number was kept, so the
  ranges are a little wider than they have to be.
- **Blunders come in clusters.** They made a game worth 1.14 times less than independent moves. With the new model
  there is next to nothing left of that, and it was kept for the same reason.
- **The model itself can be off**, by 0.025 in log odds. That only matters with several hundred games, and it has
  [a check of its own](../better-model/README.md#how-far-the-model-itself-is-off).

## The two habits

[Stage 5](../narrow-themes/README.md) found two habits that last: putting a piece where it can be taken,
and blundering with a capture. The app compares them with typical blunders in the same positions. It
says nothing below 280 blunders, which is where the study says a player's own games outweigh luck.

- **It learned from today's players.** Two small models learned from 251,873 blunders of October 2026. A
  first version learned from 2017. It expected a bad square in 12.2% of blunders, and players of 2026 do
  that in 9.8%, so the app would have flattered nearly everybody.
- **The typical shares come true.** On 129,838 blunders of November 2026 they are right within 0.3
  points in each of four rating bands.
- **The ranges hold.** On 1,172 players of the stage 5 study, the range from half of the games was right
  in the other half 89 to 90% of the time. It promises 90%.
- **They hold on other months too.** August and September 2017 were read later for [another
  study](../when/README.md#on-fresh-months), and both habits passed there as well.
- **What this cannot show:** those players are from 2017. Nobody from 2026 with 200 analysed games has
  been checked. "Blundering with a capture" is partly style, and the app says so.

The numbers are in [`habits.json`](habits.json). A third habit, blunders right after a mistake of the opponent, has its
[own page](../when/README.md#into-the-app).

## Speed

A report for 312 games took 5 seconds on a computer with four cores, and 15 seconds with only one of
them. Downloading the games from Lichess comes on top.

## Limits

- **The games are from 2017 and the model is from 2026.** Ratings meant something slightly different
  then, so whatever all these players had in common was removed first. The check says that the *range*
  is right, not that "typical" sits in exactly the right place for every rating in 2026.
- **Who asks for analysis is a choice.** Someone who only analyses losses will look worse than they
  are. Stage 2 found this effect, but it was small.
- **The download from Lichess could not be tried from the machine where the app was built.** Lichess
  refuses requests from data centres. The tests use real games in the same format instead.

## Run it again

```bash
extractor/target/release/blundersense-extractor data/raw/2017-07 --out data/rows/2017-07.parquet
```

```bash
python -m blundersense.level --rows data/rows/2017-07.parquet --out reports/app
```

The numbers are in [`level.json`](level.json).
