# Second study: when do people go wrong? The rules, written before looking

The [first study of narrow themes](../narrow-themes/README.md) found that *how* people go wrong lasts, and *where*
does not. This one asks *when*. It was committed before the games of June and July 2017 were read for it,
and before August and September 2017 were read at all. The strictness is the same as in the
[first protocol](../narrow-themes/PROTOCOL.md), and stricter in two places: every theme needs a second
version, and whatever passes has to pass again on fresh months.

## Data

- **First look:** every analysed, rated bullet, blitz and rapid game on Lichess in June and July 2017, for players with
  at least 200 of them.
- **Fresh test:** the same from August and September 2017.
- To know what came before a game, the start time and the result of **every** rated game of these players
  is used, analysed or not. Casual games are not in the archive.
- A **session** is a row of games in which each starts at most one hour after the one before.
- The typical player is learned from games without any studied player, as before.

## Themes

Every theme has two versions. Version A is the theme. Version B looks for the same thing in **other
decisions** or with another yardstick. Somebody who really has the habit should show both.

**Situations: do you blunder more than expected then, compared with your own level at other times?**

| # | Theme | Version A | Version B |
|---|---|---|---|
| 1 | after your own mistake | your last move lost 10 points or more | the one before your last did, and the last did not |
| 2 | after the opponent's mistake | their last move lost 10 points or more | the one before that did, and the last did not |
| 3 | when winning | your winning chances are 85% or more | they are 60% to 85%, and you are 3 points of material ahead |
| 4 | when losing | they are 35% or less | they are 35% to 60%, and you are 2 points behind |
| 5 | little time | 10% of the starting time or less is left | 10% to 40% is left, and it is under half of what the opponent has |
| 6 | late in a long game | after move 40 | moves 31 to 40 |
| 7 | the game after a loss | the game before in the session was lost | the one before that was lost, and the last was not |
| 8 | late in a long session | from the 6th game of a session on | up to the 5th game, but at least 90 minutes after the session began |
| 9 | the first game | the first game of a session | the second |
| 10 | late in your day | the last 3 hours before the quietest 6 hours of your day | the 3 hours before those |
| 11 | against stronger players | the opponent is rated 100 points higher or more | 40 to 99 points higher |

**Ways of going wrong: when you blunder, was it more often like this than expected?**

| # | Theme | Version A | Version B |
|---|---|---|---|
| 12 | too fast, with time left | at least half of the starting time is left, and the move took 1% of it or less | the same, but the move took a third or less of what that player usually takes at that stage |
| 13 | after a long think | the move took 8% of the starting time or more | it took 3 times or more of what that player usually takes at that stage |

That is 13 themes. "Stage" means moves 6 to 15, 16 to 25, 26 to 35 and later. "Usually" is the median of that
player's moves at that stage, for each speed.

### Fast moves need special care

Easy moves are played fast, and some people play everything fast. Neither is a weakness. So for themes 12
and 13:

- The typical share of fast moves is learned from **blunders of typical players in the same kind of
  position**, not from all their moves.
- The same is done for good moves, with a model of its own. Each player's deviation on good moves is
  **subtracted** from the one on blunders. What is left is "your blunders are fast, beyond how fast you
  play anyway".
- The simulation has players who play everything fast and have no such weakness. The theme may not pass for them.

## Measurement

As in the first protocol: expected chances from a model of typical players that knows rating, clocks, score,
recent mistakes, move number and piece counts. Two ways of halving each player's games, alternating and in
order of time. A deviation in log odds, against the player's own level at other times. What all studied
players share and what goes with the general level is taken out. The **opponents** in the same games are the
control. For themes about a whole game (7 to 11) the opponents get the flag of the studied player, because the
question is whether those games are different for everybody. At least 50 relevant decisions in every half.

## Pass mark

A theme passes the first look only if all of this holds:

1. At least 300 players have enough decisions for version A.
2. Own agreement of version A is at least **0.33 in both ways of halving**.
3. Its interval stays above zero in both, corrected for 13 themes (99.6%).
4. It is above the best of eight simulated worlds without any special weakness.
5. **Version B agrees:** version A in one half and version B in the other half go together, with an
   interval above zero (99.6%) in both ways of halving. At least 200 players must have enough of both.

Then it has to pass **1 to 3 again on August and September**, with the interval corrected only for the number
of themes that got that far.

**The two habits of the first study** ("bad square" and "wrong capture") are tested on August and September as well, with
marks 1 to 3. A habit that fails there is taken out of the app, and the reports say so.

The study counts only if its simulations behave: no theme passes in the worlds without special weaknesses,
nor in the world of fast players, and planted weaknesses in themes 1, 8 and 12 are found if enough players have them.

## What happens next

- What passes both gets a section in the report, with a range, and from the number of games on at which it
  is at least half signal.
- What passes only the first look is published as "did not hold up on new games".
- What fails is published too, and stays out of the app.
- If nothing passes, that is the result.

## Changes after this page was committed

- **29 December 2026, before any of these games were read.** Three details the page left open.
  "Your own level at other times" means decisions that belong to neither version of the theme. For
  themes 12 and 13, only moves count where there was time for it: half of the starting time for a fast
  move, and enough time on the clock for a long think. The match between version A and version B is
  also reduced by what the opponents share, as everywhere else.

## Into the app: rules for the theme that passed

Written on 29 December 2026, after the study above and before anything below was calculated. Only "after
the opponent's mistake" passed. The study says that players differ in it. It does not say yet that the app can tell one
person the right thing. So:

**What the app would say.** How many blunders somebody made right after a mistake of the opponent (10 points or
more), against a typical player who blunders as often as they do at other times, with a 90% range. "Other
times" are decisions where neither of the opponent's last two moves was such a mistake, as in the study.

**Learning.** How much players differ, how much blunders cling together, and how the theme goes with the general
level come from the players of June and July 2017. The chances come from the model in the app.

**Marks.** All three have to hold.

1. **The range is honest.** For the players of August and September 2017, the range from one half of the games is
   right in the other half for at least 87% of them, in both ways of halving. What all these players share is
   taken out first, because the model is from 2026 and they are not.
2. **Typical is typical.** On games of November 2026, real blunders for each expected one after an opponent's
   mistake, divided by the same number at other times, is between 0.95 and 1.05. In each of four rating bands (up
   to 1200, 1600, 2000 and above) it is between 0.90 and 1.10.
3. **Scores from the phone say the same.** On the games of the last test of
   [stage 10](../own-scores/README.md), which have scores from Lichess and from the app, that same number differs by at
   most 10% between the two.

It is shown from the point on where a player's own games count for at least as much as what is known about
players in general. If a mark fails, the theme stays out of the app.

**Changed on the same day, before anything was calculated:** the app's model takes 20 hours of computing for all these
games. So the numbers in "Learning" come from the typical player of the study, who was learned from other games of the
same months. Mark 1 is tested with the app's model as planned, on 500 of the players of August and September, drawn at
random, with about 100 games each.
