# Stage 12: the rules for "are you getting better?"

The app shows whether a player's level changes over their games. It is easy to see change where there
is only luck, so this page fixes how it is measured and when it may be shown. It was pushed before
the simulation was run.

## What the app measures

Every decision has a chance that a typical player of the same rating blunders there. The level is how
much more or less often the player really blunders, as a shift in log odds. Over time this shift may
move along a straight line, from the first game to the last, with every game the same step apart:

`shift = a + b * t`, with t from -1 to 1.

Both a and b start from what is likely: a has a spread of 0.27, as in the report today, and b one
of 0.15. Blunders come in clusters, so games count for less than independent moves would (1.14, also
as today). The change from start to end is 2b, shown with its 90% range. The app only says that
something changed when the whole range is on one side of zero.

The comparison is with players of the rating the visitor had at that time. Somebody whose rating goes
up and who stays "typical" did get better. So the rating at the start and the end stands next to it.

## The simulation

Made-up players with real positions: the chances of real decisions, taken game by game from Lichess
games of 2026. Each player has a level drawn with a spread of 0.27. Whether they blunder is drawn
from it. The calculation is the app's own code, `app/src/progress.ts`. 2,000 players for each case.

1. **Nothing changes.** The level stays the same. With 30, 100, 300 and 1,000 games.
2. **Good and bad days.** The level stays the same on average, but each day it is off by a random
   amount with a spread of 0.15, with 8 games a day. That is harder, and closer to real life.

**Pass mark:** in every one of these eight cases, at least 90% of the players are told that no change
can be seen.

Published without a pass mark: how often a player is noticed who really blunders 20% or 40% less at the
end than at the start, for each number of games. If fewer than one in ten of the second kind is
noticed with 30 games, the page says "too few games" up to the number where it is at least that.

If the pass mark fails, the range is made wider until it holds on one set of simulated players, and the
test is repeated once with new ones.
