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
2.6 times as long as the old model, and 1.5 was the limit.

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

[RANGE]

## Done again with the new model

Everything that rests on the model was repeated before it went in.

[AGAIN]

[BIG]

## What it can't do

- **It can't look into your head.** Even now 78% of the uncertainty is left. Most blunders can't be seen coming.
- **Only analysed games on Lichess** taught it. For games without an analysis and for chess.com there are corrections, each
  with its own test.
- **It knows 2026.** Ratings drift, so in some years it will need new games.

The numbers are in [choose.json](choose.json), [test.json](test.json), [range.json](range.json) and
[speed.json](speed.json).

## Run it again

The commands are at the top of [`train.py`](../../blundersense/train.py), [`judge.py`](../../blundersense/judge.py),
[`better.py`](../../blundersense/better.py) and [`export.py`](../../blundersense/export.py). Training takes about two
and a half hours on four CPU cores.
