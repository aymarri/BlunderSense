# Progress

What is done, what is next, and the choices made on the way. Updated with every stage. The goals and
how each could fail are in [plan.md](plan.md).

## Where things stand

| Stage | What | State |
|---|---|---|
| 1 to 7 | Model, studies, explanations and the first app | done |
| 8 | Solid ground | done |
| 9 | Redesign | next |
| 10 | Any game, not only analysed ones | |
| 11 | chess.com | |
| 12 | Your games and your progress | |
| 13 | Training that is worth doing | |
| 14 | More explanations, just as true | |
| 15 | Second study: when do people go wrong? | |
| 16 | A better model | |
| 17 | Finish it properly | |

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
