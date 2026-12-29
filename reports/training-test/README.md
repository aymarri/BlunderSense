# Does training a habit change it?

Nobody has shown yet that the two drills help, and the app doesn't claim it. It offers a test for one
person instead. The rules were written first, in [PROTOCOL.md](PROTOCOL.md).

## The test

The app draws one of the two drills by chance. The daily practice then has only that drill. After five
sessions on five days, the app waits for 200 more judged games and compares both habits before and after.
The other habit takes care of everything that changes both.

The result comes once. Somebody who looks after every game, and stops when it looks good, finds an effect
in the end even if there is none.

## Does the test itself work?

2,000 made-up players for each line, built from the blunders of 1,987 real games. A drift moves both
habits of a player by a random amount between before and after.

| Games before and after | Real effect | Told that it helped | True value inside the 90% range |
| ---: | --- | ---: | ---: |
| 50 | none | 4.7% | 91.9% |
| 200 | none | 4.6% | 90.7% |
| 800 | none | 5.0% | 90.5% |
| 50 | none, with drift | 4.9% | 92.1% |
| 200 | none, with drift | 4.0% | 92.1% |
| 800 | none, with drift | 5.0% | 90.4% |
| 50 | 20% fewer | 12.8% | 93.0% |
| 200 | 20% fewer | 20.9% | 92.6% |
| 800 | 20% fewer | 54.4% | 92.1% |
| 50 | 50% fewer | 37.4% | 94.8% |
| 200 | 50% fewer | 80.6% | 92.9% |
| 800 | 50% fewer | 99.8% | 93.4% |

The pass marks were at most 5% false alarms and at least 87% inside the range. All cases pass, two of
them just so: 4.95% both times.

## How many games it needs

To notice the effect in 8 of 10 cases, on each side:

| Real effect | Games before, and again after |
| --- | ---: |
| 70% fewer | about 90 |
| 50% fewer | about 200 |
| 30% fewer | about 700 |

So the app looks after 200 games, and says that a smaller effect will often be missed.

## What this does not show

- That the drills work. Only real players can show that.
- A drift that hits just the trained habit looks like an effect. Drawing the drill by chance makes that
  as likely to help as to harm, but it is in the numbers of a single person.
- The made-up players have the typical number of blunders in each game.

`node app/tools/habit-chances.ts` and `node app/tools/trial-check.ts` make these numbers again.
