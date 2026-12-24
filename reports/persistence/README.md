# Do weaknesses last?

Coaching apps tell you things like "you are weak in endgames". Would that still be true in your
next thirty games, or was it luck? This study checks.

**Short answer: your general level is real and it lasts. Single themes, measured over a normal
number of games, are close to noise.**

## How it was tested

1. A model learned what typical players do from 3.8 million decisions.
2. 3,500 *other* players with at least 40 analysed games each were compared with it. That gives
   blunders over expected: did they blunder more than a typical player of the same rating, in the
   same positions, with the same time left?
3. Each player's games were split into two halves. If a weakness is real, both halves show it.

The games are from Lichess, 30 April to 18 May 2017: 198,325 games and 5.4 million decisions.

## Result 1: the general level lasts

Players who blundered more than expected in one half did so in the other half too. The agreement
was 0.64, where 0 is pure luck and 1 is perfect.

It also helps to predict the future. Learning one number per player from their earlier games cut
the error on their *later* games by 0.47% (95% interval 0.40% to 0.54%). That sounds small, but
knowing the clock is worth about the same in the [first results](../first-results/README.md).

In plain terms, two players with the same rating can easily differ by a quarter in how often they
blunder.

## Result 2: single themes barely do

Here each theme is compared with the same player's own general level. The question is no longer
"do they blunder a lot?" but "do they blunder more *here* than everywhere else?".

(A mate threat against you is too rare to include in the chart.)

![Agreement between halves: 0.64 for general level, 0.03 to 0.16 for single themes](themes.png)

| Learned from earlier games | Error removed on later games |
|---|---|
| General level | 0.47% |
| Eleven themes on top of that | 0.01% |

Five themes agree slightly more than luck would allow: time trouble, opponent just slipped, clearly
winning, plenty of time and, only just, full board. So themes are probably not pure fiction. But the
differences are small, and with about 27 games in each half they cannot be measured well enough to
help anyone.

## What this changes

- **A few dozen games are enough for your general level, not for themes.** On these numbers, about
  13 analysed games already make the general level more signal than luck. A theme like endgames
  needs roughly 250 to 600.
- **The app must stay quiet about a theme until it has the games to back it up.** Saying "not
  enough evidence yet" is a feature.
- **Broad themes may be the wrong ones.** "Endgame" mixes many skills. Narrower ideas, such as
  missed knight forks or back rank mates, should be tested the same way.

## Mistakes caught along the way

The first version of this study gave a much more exciting answer: "after your own mistake" had an
agreement of 0.47. It was wrong. Each of these now has a test that fails if the mistake returns.

- **Subtracting percentages.** A player who is slightly worse at everything loses more points where
  blunders are common, so those themes looked like special weaknesses. In simulated players with no
  special weakness at all, the old method still reported an agreement above 0.6.
- **Clusters.** One chaotic game can hold four blunders. Treating them as separate evidence made
  themes look more personal than they are.
- **Shared habits.** Very active players differ from everyone else as a group. That is not personal
  either, so it is now removed first.

## Limits

- **Which games get analysed is a choice.** Someone who only analyses losses looks blunder prone.
  To check, the study also looks at their opponents, who would then look unusually accurate. That
  link exists but is weak (-0.08), so it can explain a small part of result 1, not most of it.
- "General level" is whatever rating misses. It could be style, a rating that lags behind, or habits
  such as playing while tired. This study cannot tell them apart.
- It covers 19 days of 2017. A recent month has far more players, but needs a 30 GB download.
- The "games needed" figures are estimates from the size of the differences found here, not something
  tested directly. Testing them needs players with hundreds of analysed games.

## Run it again

The archive is 3.6 GB. The first 2 GB contains the same games, and the extractor copes with a file
that stops early.

```bash
curl --create-dirs -r 0-2015000000 -o data/raw/2017-05/part.pgn.zst https://database.lichess.org/standard/lichess_db_standard_rated_2017-05.pgn.zst
```

```bash
extractor/target/release/blundersense-extractor data/raw/2017-05 --out data/rows/2017-05.parquet
```

```bash
python -m blundersense.persistence --rows data/rows/2017-05.parquet --out reports/persistence
```

All the numbers are in [`results.json`](results.json).
