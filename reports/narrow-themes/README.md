# Do narrow themes last?

The [first study](../persistence/README.md) found that broad themes such as "endgames" are close to
noise after a few dozen games. Two things could have been wrong with it: the themes were too broad,
or there were too few games. This study changes both. It tests 24 narrow themes on players with at
least 200 analysed games.

**Short answer: two of 24 do. Some players keep putting a piece where it can be taken, and some keep
blundering with a capture. Three more themes are real but too faint to tell one person about. For
forks, pins, back ranks and endgames, nothing could be shown.**

## How it was tested

The themes, the data, the measurement and the pass mark were [written down first](PROTOCOL.md),
before any result was seen.

- **Games.** All analysed bullet, blitz and rapid games on Lichess from June and July 2017: 1,177
  players with at least 200 of them, 340,580 games and 16 million decisions.
- **The typical player** was learned from other people's games. It knows whether a theme is on the
  board, so a theme cannot look special just because it is hard for everybody.
- **Two halves.** Each player's games were split in two, and in two ways: dealt alternately, and in
  order of time. A real weakness shows up in both halves.
- **Opponents as the control.** They sat at the same boards. What a player's opponents share comes
  from the kind of positions that player gets, and is taken off.

To pass, a theme had to agree by at least 0.33 in both ways of halving. Below that, a player's games
hold more luck than signal, and telling somebody "this is your weakness" would mostly be wrong.

## Would this test notice a real weakness?

Tried on simulated players first, on the same real positions:

- **Nobody has a special weakness:** in eight tries, no theme passed.
- **Some have a planted one:** both planted themes that enough players have were found, at 0.72 to
  0.77. The third, missed knight forks, came up often enough for only 110 players.

## The result

![Agreement between two halves of a player's games, for each narrow theme](themes.png)

The numbers are agreement between the halves: 0 is pure luck, 1 is perfect. The chart shows the
lower of the two ways of halving. For comparison, the general level reaches 0.73.

**Passed**

| Theme | Dealt alternately | In order of time | Players |
|---|---|---|---|
| wrong capture | 0.45 | 0.42 | 1,155 |
| bad square | 0.45 | 0.40 | 1,155 |

- **Bad square:** the piece you just moved can now be won. It happens in about 13 of 100 blunders.
  For most players it is between 10 and 15.
- **Wrong capture:** the blunder was itself a capture. That is about 21 of 100 blunders, and between
  18 and 24 for most players.

**Real, but too faint to tell one person about**

| Theme | Dealt alternately | In order of time | Players |
|---|---|---|---|
| free material | 0.28 | 0.24 | 1,160 |
| ignored threat | 0.23 | 0.16 | 1,155 |
| piece under attack | 0.12 | 0.14 | 1,161 |

**Not shown** (15): other fork to find, pinned piece, weak back rank, after a trade, time to take
back, rook endgame, minor piece endgame, dangerous passed pawn, opposite castling, king in the
centre, uncovered piece, walked into a knight fork, walked into another fork, walked into mate,
walked into a back rank mate.

**Too rare to judge** (4): knight fork to find, knight fork against you, pawn endgame, queen
endgame. Even among these very active players, fewer than 300 had 50 such decisions in each half.

"Not shown" does not mean that nobody has the weakness. It means that 200 games are not enough to
see it.

## Looking for innocent explanations

These checks were made after the result was known. They can weaken a claim, but they did not change
any verdict. All of them are in [`innocent.json`](innocent.json).

- **Are the two themes one?** No. A player's bad squares in one half say little about their wrong
  captures in the other (0.17).
- **Is it just rating or speed?** No. With both taken out, 0.46 becomes 0.45 for bad squares, and
  0.45 becomes 0.44 for wrong captures.
- **Do some players simply capture more?** Partly, yes. Players differ in how often they capture on
  good moves too, and that explains part of "wrong capture": without it, 0.45 falls to 0.34. So the
  honest sentence is "your blunders are captures more often than usual". It is not "you are bad at
  judging captures".

## What this changes

- **The two themes go into the app**, once a player has enough blunders to make them more signal
  than luck. That takes about 280 of them, which is roughly 200 analysed games.
- **Forks, pins, back ranks and endgames stay out.** After a few dozen games, a claim about them
  would be mostly luck.
- **What lasts is how people go wrong, not where.** Both themes that passed describe the bad move
  itself. None of the 16 kinds of position did.

## Mistakes caught along the way

- **A theme that looked real in a world without themes.** In a trial with simulated players, "weak
  back rank" came out as "real but too faint" although nobody had such a weakness. A player's
  general level leaks a little into some themes. So a faint theme now also has to beat the best of
  eight worlds where only luck is at work. This was added before any real result was seen.
- **A check that could not succeed.** The first planted weakness was missed knight forks, but few
  players have enough of those to be judged at all. A second one was planted in other forks.

## Limits

- **Which games get analysed is a choice.** People ask for analysis of some games and not others.
  The opponents correct part of that, not all.
- These are very active players from 2017. Others may differ.
- A theme is "the opponent now has a fork", worked out by simple rules on the board, not by an
  engine. A fuzzy rule makes a real weakness look fainter.
- The two ways of halving use the same games. A [test on two other months](../when/README.md#on-fresh-months) came later,
  and both themes held up in it.
- 200 games are a lot for a person, but still few for a rare theme.

## Run it again

The commands are at the top of [`narrow.py`](../../blundersense/narrow.py). The archives are 3.5 and
3.7 GB. It needs about 16 GB of memory.

The extra checks come from `scripts/check_passed_themes.py`, and `scripts/check_themes.py` compares
the themes with a second version. All the numbers are in [`results.json`](results.json) and
[`simulated.json`](simulated.json).
