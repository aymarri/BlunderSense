# Stage 11: the rules, written before looking

The model learned from Lichess games. Its idea of "a player rated 1500" is a Lichess 1500. On
chess.com the same number means another strength, and not by the same amount in bullet, blitz and
rapid. This page fixes how we find out what a chess.com rating means for the model, and when the
result is good enough to compare a visitor with other players of their rating. It was pushed before
any of these games had engine scores.

## Data

Public games from the chess.com data service, one request at a time. No name, no game and no address
leaves the machine or goes into this repository, only sums.

- Players: drawn at random from the public player lists of 28 countries. Two large ones, the United
  States and India, have no list there. For each player one random month of 2026 is read.
- Games: rated standard bullet, blitz and rapid, with clock times, not longer than what Lichess calls
  rapid. Speeds are the ones chess.com uses: under 3 minutes is bullet, under 10 is blitz, counted as
  the starting time plus 40 times the increment.
- If a rating band stays short of games, opponents of players in that band are added the same way.

Two sets, with no player in both:

| Set | Size | Used for |
|---|---|---|
| single games | at most 2 for each player and speed, about 1,600 for each speed, spread over the ratings as evenly as the sample allows | half of the players: learning the conversion. The other half: testing it |
| whole players | about 250 players with 16 games in their month | whether the 90% range holds |

All games are scored with the app's own engine, setting and correction from stage 10, unchanged.

## The conversion

For each speed, a straight line from a chess.com rating to the Lichess rating with which the model
expects the blunders that really happened. It is found by trying: the model judges every game with
ratings moved by -600 to +1000 points, and in each band of ratings the shift with the best likelihood
is taken. The line goes through these bands, weighted by how sure each one is. The 95% interval
comes from drawing the players again and again.

## Pass marks

On the test half and the whole players, for each speed on its own:

1. **Sure enough.** The 95% interval of the conversion is no wider than 150 points to either side, at
   600, 1000, 1400 and 1800.
2. **Right for the speed.** Blunders divided by expected blunders is between 0.95 and 1.05.
3. **Right in every band.** In every band of 400 rating points with at least 300 blunders, the expected
   and the real number are within 1 blunder in 100 decisions of each other.

And for all speeds together:

4. Blunders divided by expected blunders is between 0.97 and 1.03.
5. **Range.** The 90% range from one half of a player's games holds for the other half for at least 87%
   of the whole players.

A speed that fails 1, 2 or 3 is shown without a comparison to other players: its blunders can be
replayed, but they do not count for the level. If 4 or 5 fails, that goes for all three speeds. The
report then says why.

## Changes

1. **Fitting the line.** It is found in one step from all decisions of a speed, with the likelihood of
   the line itself, instead of first a shift for each band and then a line through the shifts. The
   result means the same, and a band with few games cannot pull at it. Changed before any game of
   this sample had engine scores.
2. **Which correction.** For a moment there were two in stage 10, one for the engine alone and one for games that nobody
   had asked an engine about. With a part for bullet, the first one is right for both. The app uses it for every game
   it scores itself, and so does this study. Written down before any game of this sample had engine scores.
3. **More players.** The first draw had too few games of stronger players. So 1,200 opponents rated
   1200 or more were added, as the section on data allows, and the sets were drawn again.

## Second round, only for blitz

Bullet and rapid passed. Blitz failed the third mark: between 600 and 1000, the real number was 1.07 in 100
lower than expected, and 1 is allowed. So the app went online with no comparison for blitz games from
chess.com. This is one more try, written down before any of its games had engine scores. There won't be a third
one.

**What went wrong.** In all three speeds the line expected too few blunders below 600 and too many between 600
and 1800. A straight line is the wrong shape. With `x = (rating - 1200) / 400`, a curve `a + b x + c x²` predicts
players that were left out better than a line does, in all three speeds. The gain is small.

**What is tested.** One curve for blitz, learned from every blitz game of the first round:

    326.0 - 74.7 x - 23.4 x²

At 600, 1000, 1400 and 1800, the players' luck moves it by 40 points at most, so mark 1 holds.

**The new sample.** About 3,000 blitz games, at most 2 for each player, spread over the same five bands. Nobody
from the first round plays in them. They are players who were downloaded for the first round and not used, and
opponents of players from the first round. Twice as many games as before are tested, so that a good curve doesn't
fail because of bad luck.

**Pass marks.** 2 and 3 from above, unchanged. If both hold, blitz gets this curve. If not, it stays without a
comparison. Bullet and rapid keep their lines, because those are the ones that were tested.
