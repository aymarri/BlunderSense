# Can the app's numbers be trusted?

The app has to say the same things as the studies, and its range has to be honest. This page checks
both.

**Short answer: yes. The browser gives the same chances as Python, and the range for a player's
general level is right 88 to 90% of the time, against a promise of 90%.**

## The same model

The model was trained in Python. In the browser it runs as Rust. On all decisions in the 105 example
games, the two agree to six digits. A test repeats this on every change.

## The range

The app says something like "between 5% less and 12% more often than typical" and claims to be right
9 times out of 10. To check, 2,293 players with at least 16 analysed games were taken from the first
week of June 2017, 1.9 million decisions. Half of each player's games gave the range. The other half
showed whether it held.

| Players | Games dealt alternately | Later games |
|---|---|---|
| All | 89.5% | 88.3% |
| Up to 25 games | 90.1% | 87.9% |
| Over 60 games | 89.3% | 87.3% |

Later games are slightly harder, because people change. The app says "9 times out of 10" for both.

Two numbers go into the range, and both were measured on the same players:

- **Players of one rating differ by 0.27 in log odds.** [Stage 2](../persistence/README.md) found
  0.245 on other players. That is why the app needs about 14 analysed games before it says anything.
- **Blunders come in clusters.** They make a game worth 1.14 times less than independent moves.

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
extractor/target/release/blundersense-extractor data/raw/2017-06 --out data/rows/2017-06.parquet
```

```bash
python -m blundersense.level --rows data/rows/2017-06.parquet --out reports/app
```

The numbers are in [`level.json`](level.json).
