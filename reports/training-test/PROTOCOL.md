# Protocol: does training a habit change it?

Written before the simulation. Nobody has shown yet that the drills in this app help anybody, and the app
doesn't claim it. This is a way to find out for one person, on their own device.

## The test

1. A visitor who wants to know presses a button. From then on the app draws **one of the two drills by
   chance** and only puts that one into the daily sessions. The other habit is left alone.
2. Their games before that day are the "before". Their games after the day of the fifth session are the
   "after".
3. For each habit the app counts how many blunders were of that kind, against how many are typical in the
   same positions. The result is the change of the trained habit, divided by the change of the other one.

Drawing by chance matters: people pick a drill when that habit has just gone badly, and then it gets
better by itself. The other habit takes care of everything that changes both, like a rising rating or a
new time control.

The result is a ratio with a 90% range, found with the likelihood of both habits before and after, with
the spread of real players from stage 5 as the starting point.

## What the simulation has to show

2,000 made-up players for each case, with the numbers of real blunders and their positions from real
games. Each has their own habits, spread as in stage 5.

- **No effect:** at most 5 in 100 are told that the drill helped, with 50, 200 and 800 games on each side,
  and also when the player's general habits drift between before and after.
- **The range is honest:** with no effect, 20% fewer and 50% fewer, the true value is inside the 90%
  range for at least 87 in 100.

If that fails, the test stays out of the app.

## How many games

The simulation also says how many games on each side it takes until 8 in 10 players with a real effect of
30%, 50% and 70% fewer are told so. The app shows that number before anybody starts. If it is more than
most people will ever play, the app says that as well.
