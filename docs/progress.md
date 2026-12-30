# Progress

What is done, what is next, and the choices made on the way. Updated with every stage. The goals and
how each could fail are in [plan.md](plan.md).

## Where things stand

| Stage | What | State |
|---|---|---|
| 1 to 7 | Model, studies, explanations and the first app | done |
| 8 | Solid ground | done |
| 9 | Redesign | done |
| 10 | Any game, not only analysed ones | done |
| 11 | chess.com | done |
| 12 | Your games and your progress | done |
| 13 | Training that is worth doing | done |
| 14 | More explanations, just as true | done, at the second try |
| 15 | Second study: when do people go wrong? | done |
| 16 | A better model | done |
| 17 | Finish it properly | done |

## Rules that hold for every stage

- Pass marks are written down and pushed before anybody looks at a result.
- A test that fails is published. What it tested stays out of the app, or the app says what it cannot
  do.
- No names in tables, reports, tests or commits. The app sends nothing about a visitor anywhere, except
  the request to the chess site for their games.
- No server, no accounts, no paid services, no tracking.

## Not proven

- **The live download from Lichess.** Lichess refuses the machines this is built on. The tests answer in
  its place, with real games in the same format.
- **Real iPhones.** WebKit, the engine inside Safari, is tested. Safari itself is not.
- **chess.com from a real phone.** Its games were downloaded from here, but not through the app in a browser:
  the browser on this machine is stopped by a check for robots, and that was not worked around. `#check` tries it
  on any device.
- **Firefox failed twice in CI, both times in the same test**: once "Page crashed", once a page that did
  not go on. 40 repeats of that test and 5 of the whole Firefox run (165 tests) went well. The test
  changed the window size half way, and Firefox's renderer without a window complains about that. Tests
  now get their size from the start. That this was the cause is likely but not proven.
- **Firefox without a window can crash when a page is left while the engine still loads.** It stopped two CI runs in a row, at the
  same line of one test. Measured there: 8 crashes in 160 tries at that line, and none in 160 when the test waits for the
  engine first. So the test waits now. Whether a normal Firefox can crash like that is not known.

## Stage 8: solid ground

- The browser tests run in Chromium, Firefox and WebKit, side by side.
- `#check` tries every part of the app on the visitor's own device: chess code, model, engine, storage,
  Lichess and chess.com. It fits on one phone screen and never shows a name.
- Errors say what is wrong: offline, no such player, too many requests, broken download.

Choices:

- **Waiting.** Lichess asks for "a full minute" after too many requests. Browsers only show how long a
  site wants when that site allows it, so a minute is the default and a shorter or longer time wins.
- **Going on instead of starting over.** A broken download asks only for games older than the last one
  that arrived.
- **The self check uses the remembered name** for its one request to Lichess, because that is exactly the
  request a report makes. Without a name it asks for one public game.
- **The blind test is dropped.** Goal 4 has no result, and nothing claims that the model beats a person.

## Stage 9: redesign

- A new design, phone first: Home, Report, Practice and Findings. Games joins them in stage 12.
- The report says its message in the first screen: one sentence, one picture, one next step. The rest
  opens on demand.
- A new board: drag, tap or keyboard, smooth moves, turning, four colours.

Choices:

- **A scoresheet, not a dashboard.** Blue ballpoint for everybody, red pen for yours, yellow marker for
  a range. The colours always mean the same thing.
- **The crowd of a hundred pawns** turns "3 in 100" into something you can see. Rare against common is
  the idea of the whole project, so it gets the boldest picture.
- **The line on the pile** is the sum of the chances in that pile. So the picture and the number next to
  it come from the same calculation.
- **No Games tab yet**, because there would be nothing behind it.
- **Every page has its own address** after the `#`, so the back button works everywhere. That part of an
  address is never sent to a server.

## Stage 10: any game

- Games without engine scores are scored on the visitor's own device, with Stockfish. They can watch the
  report grow, pause, look at the rest of the app, and nothing is scored twice.
- Lichess's scores come first where they exist. The report says how many games came from where.
- **The first test failed**, and it is [published](../reports/own-scores/README.md). It showed that Lichess
  has changed the size of its scores several times since 2017. So the levels in the app were off for
  games from most other times. Now every score is converted by the date of its game.
- **The second test failed too**, because the small engine behaves differently in bullet. The third and last
  one passed on 600 new players: the same number of blunders over expected as with Lichess's scores, within 1%.
- The conversion of older scores needed two studies. The first had too few games, and three of eight
  periods failed. In the second, with 1,000 more games for each, all eight passed.
- Players of 2021 and 2022 blundered about 7% more often than players with the same rating today. The
  report says so to anyone with games from then.
- Games that nobody had analysed are no different: 1.01 times the expected blunders, which is within luck.

Choices:

- **A fixed number of positions, not of seconds.** A slow phone takes longer but finds the same blunders.
- **A second look only where it matters**: at the visitor's own moves that lose 8 to 40 points of winning
  chances.
- **40 games in one go**, newest first. That is enough for a first answer and takes minutes, not an hour.
- **Periods, not months.** Lichess's scores change on certain days and stay the same in between. Eight
  periods can be measured well, 116 months can't.
- **A game analysed years later** gets the wrong factor, because the file does not say when it was
  analysed. The app can't know.

## Stage 11: chess.com

- The app takes chess.com names. It reads the monthly archives from the newest one back and scores the games
  on the device, because chess.com hands out no engine scores.
- A rating there means something else, so it was [measured](../reports/chess-com/README.md) on 8,800 public games
  of 2,072 players. A 1000 in rapid on chess.com blunders about as often as a 1270 on Lichess
  (1340 with the model of stage 16).
- **Bullet and rapid passed. Blitz failed at first**: between 600 and 1000 it was off by 1.07 blunders in 100
  decisions, and 1 was allowed. For a few hours the app showed blitz games from there without a comparison.
- **Blitz passed the second and last try**, with a curve in place of a line, on 3,000 games of 1,552 new players. It
  was off by 0.4 at most.

Choices:

- **By blunders, not by asking.** Players who tell their rating on both sites are not like everybody else. What
  matters here is only which players blunder equally often.
- **The app's own engine scored the study too**, so the conversion fits what visitors will get.
- **No second standard for blitz.** It missed one mark of three by very little and stayed out all the same, until it
  passed on new players. The rules for that try said that there won't be a third.

## Stage 12: your games and your progress

- Games, engine scores and results are kept on the device (IndexedDB). The next visit only asks for games
  since the last one. One button deletes everything, and a copy can be saved and opened elsewhere.
- **Games**: every game with its blunders against the expected number, and filters. One game opens with
  the board, the winning chances over time, and every blunder with its explanation.
- **Progress**: whether the level changes over the games, with a range. It passed
  [its simulation](../reports/progress/README.md), with 1,000 games only just.
- **What you play**: openings and stages of the game, as plain facts and never as weaknesses.

Choices:

- **A week of overlap.** Somebody may ask Lichess to analyse a game days after it was played, so a new
  visit also looks at the week before the last one.
- **At least 60 games for progress.** With fewer, even a big step is noticed less than one time in ten.
- **At most the newest 1,000 games for progress.** The simulation was not run for more.
- **What was found is thrown away when the model changes**, and the games are judged again. Old and new
  numbers must not be mixed.
- **A copy holds the games but not the results.** They take far more room, and can be made again.
- **Deleting needs a second tap**, because scoring the games again can take hours.
- **Some browsers delete such storage** after a week or more without a visit. The app says so next to the
  button for a copy.

## Stage 13: training

- **A daily session of ten**: positions that were missed before, then blunders of the last games, then new
  ones from the set for your rating. Right answers come back after 1, 3, 8, 21 and 60 days, wrong ones the
  next day.
- **Two drills**, one for each habit: "Is this piece safe there?" and "Should you take?". Half of the
  answers are yes, and nothing you can see without thinking gives them away.
- **Playing it out.** After a wrong answer you can play the other side and punish it.
- **A test for one person** of whether a drill helps, with
  [its own simulation](../reports/training-test/README.md).

- **3,050 checked positions** from 800 to 2400 and 1,920 drill questions, all from real games.
  [How they were made and tested](../reports/practice/README.md).
- **One test failed**: how many players go wrong in each position. For 2000 it was off by 10 points, and 8 was
  the mark. So the app doesn't say it. It shows what the player in the real game did.

Choices:

- **Only the file for your level is loaded**, so a visit costs a few dozen KB and not the whole set.
- **The days in a row are shown, but nothing happens when they end.** No reminders and no warnings.
- **The test shows its result once**, after five sessions and 200 more games. Somebody who looks after every
  game finds an effect in the end, even if there is none.
- **The example player's blunders never become your exercises.**

## Stage 14: more explanations, just as true

- New reasons: a pawn that falls, material that falls some moves later, and threats that can't be met.
- One short sentence, and "Show me why" for the rest: a second sentence and the moves on the board.
- The better move gets a sentence too, when it can be proven. All 289 in the last test were right.
- [Tested twice](../reports/explanations/README.md). The first test failed: 94.5% of the claims were true, and the mark is
  95%. The second passed with 95.6%, on 3,000 other blunders.
- The goal of explaining half of all blunders was missed. It is 40%.

Choices:

- **Fewer explanations, not a lower mark.** Material that falls later has to come to three points now. That costs
  about 5 blunders in 100 their explanation.
- **Discovered attacks and skewers are off**, though the app used to name them. Both were under 90% in the new tests.
- **A second look.** One search is not enough for the harder reasons. A second one, a move further on, has to agree
  before the app says anything.

## Stage 15: when do people go wrong?

- **One of 13 themes passed**, on June and July 2017 and again on August and September:
  [going wrong right after the opponent did](../reports/when/README.md). Tilt, tiredness and haste could not be shown for
  single players.
- **The two habits of stage 5 held up** on the fresh months, so they stay in the app and in the drills.
- **The report has a third habit.** It passed three checks of its own first.

Choices:

- **Every theme had to show itself twice**, in two sets of decisions that don't overlap. "When winning" agreed by 0.33
  between the halves, and its second version by nothing at all.
- **The checks for the app were written after the study**, but before anything in them was calculated. The study could not
  answer whether one person can be told.
- **No drill for the third habit.** A drill asks about one position, and this habit is about noticing that there is a question.
  Your own blunders in practice do that already.

## Stage 16: a better model

- **The new model clearly beats the first one**, tested once on 11.8 million decisions of November 2026. It removes 22.3% of the
  uncertainty instead of 19.3%, is within 0.6 points in every rating and clock band, takes 2.5 MB and is a bit faster on a phone.
  [Results](../reports/better-model/README.md).
- **It learned from seven months and from ratings 600 to 2600**, and looks at 23 more things in each position.
- **Everything that rests on it was tested again.** Two of these tests failed at first, and both got one new try on
  games that nobody had used:
  - Games without an analysis, with under 10 seconds left: the correction has a part for short time now.
  - chess.com ratings in bullet and rapid: both got a curve. Rapid passed on new players. Bullet failed for ratings under 600, so the app
    shows chess.com bullet without a comparison now.
- **The range of your level has a third part**, for how far the model itself can be off. Without it, somebody with 1,000 games
  would be blamed for the model's own small error.

Choices:

- **Trees and a network together**, because that was the best of four on a separate part of the data. Most of the gain comes from the new
  inputs.
- **A bigger network was ruled out before the training**: it takes 2.6 times as long, and 1.5 was the limit. It was trained later
  just to compare, and is only a little better: log loss 0.2122 against 0.2126.
- **Your own level repeats a little less well** with the new model, 0.48 against 0.51 between two halves of a player's games. That is
  the price for chances that are closer to the truth, and the ranges in the report allow for it.
- **Results kept from before are judged again** when you open the app, so nobody mixes numbers of two models.

## Stage 17: finished properly

- **A page of findings** in the app: what holds up and what failed, with charts drawn from the files the studies wrote.
- **A picture of your result** to save or share. It is drawn on the device, and has a name on it only if you type one.
- **It works without a connection** after the first visit and can be put on the home screen. A new version is fetched as soon as
  there is one, so nobody stays on an old one.
- **README with pictures**, and docs that match the code.
- **Four players walked through the app** on a phone size: with no games, 5, 50 and 1,000. With 1,000 it takes about 20 seconds in
  all on this machine, 25 with a page slowed down four times, and 30 MB of memory. Coming back takes one to two seconds. A real phone will
  be slower.

Choices:

- **The findings say what failed as loudly as what worked.** That is what makes the rest worth believing.
- **The app tells players under 800 with 200 games or more that their range is too narrow.** The test of stage 16 showed it.
- **The picture is never sent anywhere by the app.** Sharing goes through the menu of the phone.
