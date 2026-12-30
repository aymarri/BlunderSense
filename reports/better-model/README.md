# Is there a better model?

The model in the app says how likely a typical player is to blunder in a position. Everything else rests on it. The
first one learned from October 2026 alone, from players rated 800 to 2200. This was the attempt to replace it.

**Short answer: yes. On 11.8 million new decisions the new model is clearly better, it is right within 0.6 points for every
rating and clock, and it is a little faster on a phone. It is in the app now.**

The candidates, the marks and the test games were [written down first](PROTOCOL.md).

## What is new

- **More and wider games.** Seven months of 2026, April to October, and players from 600 to 2600. The trees learned from 4.6
  million decisions and the network from 5.9 million, picked so that rare ratings are not drowned by common ones.
- **23 more things to look at**, all known before the move and none from an engine. For example: what the best capture wins,
  how many moves lose material at once, threats, pins, attackers near the king, and how much has gone wrong in
  this game so far.
- **The network also sees** the last move, and how often each square is attacked by each side.

## The choice

On 1.1 million decisions from the second half of the October sample:

| Candidate | Log loss (lower is better) | AUC |
|---|---|---|
| Trees with the old inputs | 0.2223 | 0.813 |
| Trees with the new inputs | 0.2166 | 0.829 |
| Network with the new inputs | 0.2134 | 0.838 |
| **Trees and network together** | **0.2126** | **0.839** |

The new inputs do most of it. A bigger network, 96 numbers wide in place of 64, was ruled out before the training: it takes
2.6 times as long as the old model, and 1.5 was the limit. [What that costs](#what-the-speed-limit-costs) is further down.

## The test

Once, on 272,528 games of November 2026 that no other step had read. "Skill" is the share of the uncertainty that a model
removes, compared with always answering "8%, the average".

| | Old model | New model |
|---|---|---|
| Log loss | 0.2250 | **0.2168** |
| Skill | 19.3% | **22.3%** |
| AUC | 0.821 | **0.840** |

| Mark | Asked for | Found | |
|---|---|---|---|
| Clearly better | 95% interval of the gain above zero | 0.0082, from 0.0081 to 0.0083 | passed |
| Right in every band | within 1 point | at most 0.58 off | passed |
| Size | under 5 MB | 2.5 MB | passed |
| Speed, in Chromium slowed down four times | at most 1.5 times as long | 0.89 times | passed |

![When the model says 20%, blunders happen about 20% of the time](calibration.png)

| Rating | Expected | Happened | Old model off by | New model off by |
|---|---|---|---|---|
| 600 to 799 | 14.5% | 15.1% | −0.4 | +0.6 |
| 800 to 999 | 12.4% | 12.6% | 0.0 | +0.2 |
| 1000 to 1199 | 10.6% | 10.7% | +0.2 | +0.1 |
| 1200 to 1399 | 9.3% | 9.4% | +0.2 | +0.2 |
| 1400 to 1599 | 8.1% | 8.3% | +0.2 | +0.2 |
| 1600 to 1799 | 7.2% | 7.3% | +0.2 | +0.2 |
| 1800 to 1999 | 6.3% | 6.5% | +0.2 | +0.2 |
| 2000 to 2199 | 5.6% | 5.7% | +0.1 | +0.1 |
| 2200 to 2399 | 4.9% | 5.0% | +0.2 | +0.1 |
| 2400 to 2599 | 4.3% | 4.4% | +0.3 | +0.1 |

The new model is not better everywhere. Under 800 and with less than five seconds left it is further off than the old one,
though within the mark. Nearly everywhere both expect slightly too few blunders. That is the next part.

## How far the model itself is off

A made-up player, mixed from random games of random people, is typical by definition. The app has to say so. With 300 or
more games it often didn't: the range around the level becomes so narrow that a small error of the model is blamed
on the player. So the range now has a third part, next to the spread between players and the luck of the games.

It was measured on the second half of the October sample, in 28 groups by rating and speed: 0.025 in log odds, which is
about 2 to 3% more or fewer blunders. Then came made-up players from the November test:

| The 90% range holds for | 300 games | 1,000 games |
|---|---|---|
| without the third part | 86% | 74% |
| **with it** | **91%** | **87%** |
| asked for | 87% | 87% |

It passes, for 1,000 games only just. **It does not hold for players rated 600 to 799:** with 1,000 games it is right for only
54% of them, because the model expects 4% too few blunders there. In all other steps of ratings it is 82% or more.

## Done again with the new model

Everything that rests on the model was repeated before it went in.

| | Before | Now | |
|---|---|---|---|
| The level's range holds, 2,109 players of July 2017 | 90% and 88% (June, 2,293 players) | 91% and 90% | [report](../app/README.md) |
| Right after the opponent's mistake: range, typical, phone | all passed | all pass | [report](../when/README.md#into-the-app) |
| Scores from the phone against Lichess's, 600 players | 0.99 | 1.01 | [report](../own-scores/README.md) |
| Games without an analysis, blunders over expected | 1.02 | 1.02, with a new part for short time, on 6,000 new games | [report](../own-scores/README.md) |
| Scores from older years, all together | 0.98 | 0.97 | [report](../own-scores/README.md) |
| What a chess.com rating means | all three speeds passed | blitz and rapid pass, **bullet fails** and is no longer compared | [report](../chess-com/README.md) |
| Python and the browser give the same chances | yes | yes | tests, on every change |

Two things did not need it. The two older habits have small models of their own, which never saw this one. And the
practice positions show no chance at all, because [that test failed](../practice/README.md) with the old model. The positions
themselves were chosen by Stockfish.

## What it costs

**A player's own level repeats a little less well.** Split everybody's games in two halves, and blundering more than expected in
one half says something about the other. On the same 2,109 players that agreement is 0.48 with the new model and 0.51 with
the old one, and the difference is not luck (0.02 to 0.04). To be equally sure about somebody takes about one game in eight more.

Two reasons are likely, and how much each of them does was not measured. The new model knows better which positions are hard, so players
with difficult games no longer look careless. That is what it is for. But it also sees how much somebody has already lost in
this game, and that explains away a little of what makes this player different.

**chess.com players lose the comparison for bullet**, see the table above.

## What the speed limit costs

The bigger network was too slow for a phone, so it could not go into the app. It was trained afterwards anyway, to see what the
limit costs. The answer is: very little. These are the same 1.1 million decisions as in the choice above.

| Candidate | Log loss | AUC |
|---|---|---|
| Network, 64 wide | 0.2134 | 0.838 |
| Network, 96 wide | 0.2130 | 0.838 |
| Trees and the 64 wide network, as in the app | 0.2126 | 0.839 |
| Trees and the 96 wide network | 0.2122 | 0.840 |

The bigger one is really better: with the trees, the gain is 0.00036, and its 95% interval goes from 0.00027 to 0.00045. But
that is small next to the 0.0097 that the model in the app gained over the trees with the old inputs. For it, the network needs 2.6
times as many numbers. The bigger network was not run on the November test, because the choice was already made.

## What it can't do

- **It can't look into your head.** Even now 78% of the uncertainty is left. Most blunders can't be seen coming.
- **Only analysed games on Lichess** taught it. For games without an analysis and for chess.com there are corrections, each
  with its own test.
- **It knows 2026.** Ratings drift, so in some years it will need new games.

The numbers are in [choose.json](choose.json), [choose-bigger.json](choose-bigger.json), [test.json](test.json), [range.json](range.json) and
[speed.json](speed.json).

## Run it again

The commands are at the top of [`train.py`](../../blundersense/train.py), [`judge.py`](../../blundersense/judge.py),
[`better.py`](../../blundersense/better.py) and [`export.py`](../../blundersense/export.py). Training takes about two
and a half hours on four CPU cores.
