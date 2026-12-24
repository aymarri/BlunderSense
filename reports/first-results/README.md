# First results: can blunders be predicted?

Every model learned from October 2026 and was tested on November 2026, which it had never seen.
A blunder is a move that throws away at least 20 percentage points of winning chances.

| | Games | Decisions |
|---|---|---|
| Learned from (October) | 69,781 | 3,055,060 |
| Tested on (November) | 37,228 | 1,609,987 |

75% of the test decisions were made by players who do not appear in the training games.

## Comparison

"Skill" is the share of the uncertainty a model removes, compared with always answering "8%, the
average". AUC is the chance that a real blunder gets a higher score than a move that was fine
(0.5 is a coin toss, 1 is perfect).

| Model | Log loss (lower is better) | Skill | AUC |
|---|---|---|---|
| Always the average | 0.2804 | 0% | 0.500 |
| Rating | 0.2769 | 1.2% | 0.586 |
| Rating and clock | 0.2723 | 2.9% | 0.624 |
| Position | 0.2477 | 11.6% | 0.757 |
| Everything, decision trees | 0.2291 | 18.3% | 0.812 |
| Everything, neural network that sees the board | 0.2300 | 18.0% | 0.811 |
| **Trees and network together** | **0.2266** | **19.2%** | **0.820** |

"Everything" means the position, both ratings, both clocks and whether either player has just made
a mistake.

## Can you trust the percentages?

Yes. In every rating band and every clock band, the predicted blunder rate was within 0.4 points of
the real one.

![When the model says 20%, blunders happen about 20% of the time](calibration.png)

| Rating | Predicted | Happened |
|---|---|---|
| under 1000 | 13.5% | 13.2% |
| 1000 to 1299 | 10.3% | 10.5% |
| 1300 to 1599 | 8.4% | 8.6% |
| 1600 to 1899 | 7.0% | 7.2% |
| 1900 to 2199 | 5.9% | 6.0% |
| 2200 and up | 4.7% | 4.8% |

It is slightly too confident at the top end: when it says 40%, the real figure is about 39%.

## What matters

- **The position matters most**, far more than rating or clock.
- **The strongest single clue is whether your opponent has just slipped.** There is suddenly
  something to find, and people miss it.
- **The clock adds little once everything else is known.** Taking it away only raises log loss from
  0.2291 to 0.2300. Taking rating away raises it to 0.2328.

The clock still looks dramatic on its own. A 2200 with under 5 seconds blunders about as often as a
1600 to 1899 player with 10 to 40 seconds. Part of the right hand side of this chart is simply the
opening, where people have lots of time and easy moves.

![Blunders by clock and rating in blitz](clock-and-rating.png)

## With Maia's definition of a blunder

The Maia papers count a loss of 10 points as a blunder instead of 20. At that threshold, on the same
two months:

| Model | AUC | Balanced accuracy |
|---|---|---|
| Rating and clock | 0.590 | 56.3% |
| Position | 0.752 | 68.9% |
| **Everything, decision trees** | **0.798** | **72.4%** |

Maia's best network [reported 71.7%](https://arxiv.org/abs/2006.01855) from similar inputs. That puts
the two in the same league, but it is not a race: the games are different, and positions where a
blunder is impossible are left out here. The network was not trained at this threshold, so adding it
would probably help. Numbers are in [`ten-points/results.json`](ten-points/results.json).

## Limits

- Only about 1 in 10 Lichess games has engine scores, and somebody chose to analyse those. These
  numbers describe analysed games, not all games.
- The model uses the engine's score of the position before the move, so it needs an engine.
- The network was still improving when training stopped after two passes over the data. It was
  trained on four CPU cores. A GPU and more data should help it.
- Other projects report higher AUC. That is not a like for like comparison: positions where a
  blunder is impossible are removed here, and those are the easiest ones to get right.

All the numbers are in [`results.json`](results.json).
