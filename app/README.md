# The app

Type a Lichess or chess.com name, get a report and something to practise. Everything runs in the visitor's
browser, so there is no server.

| File | What it does |
|---|---|
| `src/games.ts` | Fetches games from Lichess and cuts the stream into games |
| `src/chesscom.ts` | Fetches games from chess.com, a month at a time, and writes them the way Lichess would |
| `src/sites.ts` | What is different about the two sites: names, rules, links |
| `src/score.ts`, `src/scorer.ts` | Scores games that Lichess has not analysed, with Stockfish and the setting from [stage 10](../reports/own-scores/README.md) |
| `src/job.ts` | A run of such games that goes on while the visitor looks at other pages |
| `src/store.ts` | Keeps scored games on the device, so that nothing is scored twice |
| `tools/score-games.ts` | The same scoring for the studies, from the command line |
| `src/judge.ts`, `src/judge.worker.ts` | Shares the games between a few workers |
| `wasm/` | The Rust extractor, model and explainer, built for the browser |
| `src/wasm.ts` | Talks to it |
| `src/level.ts` | Blunders compared with a typical player, with a range |
| `src/habits.ts` | The two habits that passed [stage 5](../reports/narrow-themes/README.md), from 280 blunders on |
| `src/engine.ts`, `src/explain.ts` | Stockfish, and what it proves about a blunder |
| `src/main.ts` | Which page is on show, and reading games |
| `src/home.ts`, `src/report.ts`, `src/practice.ts`, `src/findings.ts` | The pages |
| `src/reading.ts`, `src/library.ts`, `src/store.ts` | Judges games as they arrive, and keeps them on the device |
| `src/gamespage.ts`, `src/gamepage.ts`, `src/chances.ts` | The list of games, and one game with its winning chances |
| `src/progress.ts`, `src/trend.ts` | Is the level changing? Checked in [reports/progress](../reports/progress/README.md) |
| `src/patterns.ts` | Openings and stages of the game, as plain facts |
| `src/keeping.ts` | Save a copy, open a copy, delete everything |
| `src/practising.ts`, `src/practice.ts`, `src/tasks.ts` | The daily session, and the positions and drills it is made of |
| `src/memory.ts` | When a position comes back: after 1, 3, 8, 21 and 60 days |
| `src/punish.ts` | Plays a mistake out on the board |
| `src/trial.ts`, `src/trialbox.ts` | The test of whether a drill helps one person, see [reports/training-test](../reports/training-test/README.md) |
| `src/board.ts` | The board: drag, tap or keyboard, smooth moves, four colours |
| `src/pile.ts`, `src/crowd.ts` | Blunders piled up as dots, and the hundred pawns |
| `src/check.ts` | The page at `#check`, which tries every part on the visitor's device |
| `public/model.bin` | The trained model, written by `python -m blundersense.export` |
| `public/habits.bin` | Two small models for the habits, written by `python -m blundersense.habits` |
| `public/engine/` | Stockfish 19, the small single threaded build of [Stockfish.js](https://github.com/nmrugg/stockfish.js) 19.0.2 |
| `public/practice/` | The practice positions, one small file for each level and drill, see [reports/practice](../reports/practice/README.md) |
| `public/example.pgn` | 105 real games of one player from June 2017. Names, links and openings are removed |

## How it looks

A scoresheet. Blue ballpoint is what everybody does, red pen is what is yours, yellow marker is a
range. In the dark it becomes the carbon paper underneath. Two pictures carry the idea:

- **The pile.** Every blunder is a dot, from rare on the left to common on the right. The line on each
  pile is what a typical player would have made in the same positions.
- **The crowd.** A hundred pawns are a hundred players of your rating. The ones who go wrong in a
  position fall over, and one of them is you.

The headlines are set in Besley, a Clarendon like the ones in old chess books. The first page is under
200 KB, and the model only loads when there are games to judge.

## Run it

You need Node 22 and Rust with the `wasm32-unknown-unknown` target.

```bash
npm ci
```

```bash
npm run wasm
```

```bash
npm run dev
```

## Test it

```bash
npm run unit
```

```bash
npm run build && npm run e2e
```

That uses Chromium. `E2E_BROWSER=firefox` or `E2E_BROWSER=webkit` in front picks another browser, after
`npx playwright install` has fetched it. GitHub Actions runs all three.

`tests/model.unit.ts` checks that the browser gives the same chance as Python for every decision in the
example games. The browser tests run at phone size in light and dark, and on a wide screen. They answer
in place of Lichess, so they need no network.
They also run the [axe](https://github.com/dequelabs/axe-core) accessibility rules on every page.

## Which browsers

Chrome, Edge or Firefox from June 2023 or later, or Safari 16.4 (iOS 16.4 on an iPhone). The model
and Stockfish use instructions that older versions lack. An older browser is told so.

Every change is tested in Chromium, Firefox and WebKit. WebKit is the engine inside Safari, but it is
not Safari: the tests run on Linux, and never on a real iPhone. The page at `#check` is there to find
out what a real device makes of it.

## When the download goes wrong

- **Too many requests:** it waits as long as Lichess asks, or a minute if Lichess does not say, and
  shows a countdown. After three waits it gives up.
- **The connection breaks:** it asks for the games that are still missing, up to three times. After
  that the report is made from the games that arrived, and says so.

## What is kept

Everything stays in IndexedDB on the device: the games, what was found in them, and when each player was
last read. Results carry a stamp of the model and the chess code. When either changes, the games are
judged again without a new download. If a browser refuses to store anything, the app works as before and
just forgets.

Practice keeps two more things there: when each position comes back, and on which days somebody
practised. A saved copy holds both.

## Publish it

`.github/workflows/pages.yml` builds the app and puts it on GitHub Pages after every merge to main.
It needs Settings, Pages, Source "GitHub Actions" once.

## Credits

The engine is Stockfish under the GPL v3, see [`public/engine/COPYING.txt`](public/engine/COPYING.txt).
The pieces are by Colin M.L. Burnett, taken from python-chess (GPL). The typefaces are Besley
and Instrument Sans (SIL Open Font License).
