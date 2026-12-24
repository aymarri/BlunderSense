# Stage 5: the rules, written before looking

Do narrow themes last from one half of a player's games to the other? This page fixes the themes,
the data, the measurement and the pass mark. It was committed before any result was seen. The code
was built and debugged on simulated outcomes only. Anything that had to change later is listed at
the bottom, with the reason.

## Data

- Every analysed, rated bullet, blitz and rapid game on Lichess in **June and July 2017**. From June
  2017 on, the archives have clock times for the whole month.
- **Studied players** have at least **200 analysed games** in that period. If fewer than 1,000 players
  reach that, the next month is added, and so on. That choice depends only on the count of players.
- **The typical player** is learned from a random sample of games in which neither side is a studied
  player.
- As before, a blunder loses at least 20 points of win probability, and positions where that is
  impossible are dropped.

## Themes

"Wins material" means at least the exchange (2 points) after all captures on that square, counted
with pawn 1, knight and bishop 3, rook 5, queen 9. A "fork" is a move to a square where the piece
cannot be won, attacking at least two of: the king, a piece worth more than the forking piece, or an
undefended piece. Pawns do not count as targets.

**Situations: do you blunder more than expected when this is on the board?** All of them are known
before you move.

| Theme | Meaning |
|---|---|
| free material | you have a capture that wins material |
| knight fork to find | you have a knight fork |
| other fork to find | you have a fork with another piece or a pawn |
| knight fork against you | the opponent would have a knight fork if you passed |
| piece under attack | the opponent would win material by a capture if you passed |
| pinned piece | one of your pieces, not a pawn, is pinned to your king |
| weak back rank | your king is on its first rank with no safe square in front, and the opponent has a rook or queen |
| after a trade | the last two moves were captures on the same square |
| time to take back | the opponent just captured, and it was not the end of such a trade |
| rook endgame | only rooks and pawns are left, with rooks on both sides |
| pawn endgame | only pawns are left |
| minor piece endgame | only bishops, knights and pawns are left |
| queen endgame | only queens and pawns are left, with queens on both sides |
| dangerous passed pawn | the opponent has a passed pawn within two steps of queening |
| opposite castling | kings on opposite wings with queens on the board |
| king in the centre | your king is on the d or e file after move 12, with queens on the board |

**Ways of going wrong: when you do blunder, is it more often like this than expected?** Only
blunders count here, so a player's general level cannot get in the way.

| Theme | Meaning |
|---|---|
| bad square | the piece you moved can now be won |
| ignored threat | another piece can be won, and it could have been won before your move too |
| uncovered piece | another piece can be won, and it was safe before your move |
| walked into a knight fork | the opponent now has a knight fork |
| walked into another fork | the opponent now has a fork with another piece or a pawn |
| walked into mate | the opponent now has mate in one |
| walked into a back rank mate | the same, by a rook or queen along your first rank |
| wrong capture | the blunder was itself a capture |

That is 24 themes.

## Measurement

1. A model of the typical player gives the expected chance of a blunder for every decision. It knows
   rating, clocks, the engine's score, recent mistakes, piece counts and **every situation above**, so
   a theme cannot look special just because it is hard for everybody. For the ways of going wrong,
   one model per theme gives the expected share among blunders in the same kind of position.
2. Each player's games are cut into two halves without splitting a game, in two ways: dealt
   alternately, and in order of time.
3. In each half, a player's deviation is actual minus expected, in log odds. For situations it is
   measured against that player's own level elsewhere in the same half.
4. Whatever all studied players share is removed. So is whatever goes with a player's general level,
   because general level does not weigh equally in every situation.
5. **Agreement** is the correlation between the two halves across players. Only players with at least
   50 relevant decisions in each half count.
6. **The opponents are the control.** They sat at the same boards. If a player's deviation in one half
   also predicts their opponents' deviation in the other, the theme belongs to the kind of positions
   that player gets, not to the player. That part is subtracted (never added, if it is negative).
   What is left is the **own agreement**.

## Pass mark

A theme passes only if all of this holds:

1. At least 300 players have enough relevant decisions.
2. Own agreement is at least **0.33 in both ways of halving**. At that point a player's full set of
   games is at least half signal, which is the least we should ask before telling somebody they have
   a weakness.
3. The interval around own agreement stays above zero in both ways of halving. The level is
   corrected for testing 24 themes: 95% becomes 99.8%.

The study itself counts only if it also passes these checks:

- **Players with no special weakness.** Real positions, simulated results, with general levels that
  differ, that weigh less in hard positions, and with chaotic games. No theme may pass.
- **Players with a planted weakness.** The same with one real weakness added. It must be found.

## What happens next

- Themes that pass go into the app, for players with enough games to make them at least half signal.
- Themes that are clearly above zero but below 0.33 are published as "real but too faint to tell one
  person about". They do not go into the app.
- If nothing passes, that is published, and the app reports the general level and the stage 3
  positions only.

## Changes after this page was committed

- **24 December 2026, before any real result.** The simulated players with a planted weakness now have
  one in "other fork to find" as well. So far it was "knight fork to find" and "ignored threat". A
  trial on a quarter of the data, with simulated results only, showed that knight forks may be on the
  board too rarely for 300 players. Then no result could pass, and the check would say nothing.
  Every planted theme that enough players have must be found.
- **24 December 2026, before any real result.** A theme now also has to beat luck to be called
  "real but too faint". In simulations where nobody has a special weakness, "piece under attack" and
  "weak back rank" still showed an agreement of about 0.06 on average, because a player's general
  level cannot be removed completely. In 1 of 8 trial runs "weak back rank" stayed above zero in both
  ways of halving, so it would have been called real. The trial used positions from June only.
  So the simulation without special weaknesses now runs 8 times, and a theme whose agreement is not
  above the highest of those runs, in both ways of halving, counts as not shown. The pass mark of
  0.33 is far above these values and stays as it is. This rule can only make a verdict stricter.
