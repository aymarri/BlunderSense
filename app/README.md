# The app

Type a Lichess name, get a report and something to practise. Everything runs in the visitor's
browser, so there is no server.

| File | What it does |
|---|---|
| `src/games.ts` | Fetches analysed games from Lichess and cuts the stream into games |
| `src/judge.ts`, `src/judge.worker.ts` | Shares the games between a few workers |
| `wasm/` | The Rust extractor, model and explainer, built for the browser |
| `src/wasm.ts` | Talks to it |
| `src/level.ts` | Blunders compared with a typical player, with a range |
| `src/habits.ts` | The two habits that passed [stage 5](../reports/narrow-themes/README.md), from 280 blunders on |
| `src/engine.ts`, `src/explain.ts` | Stockfish, and what it proves about a blunder |
| `src/strip.ts`, `src/board.ts` | The dots and the board |
| `src/report.ts`, `src/train.ts`, `src/main.ts` | The pages |
| `public/model.bin` | The trained model, written by `python -m blundersense.export` |
| `public/habits.bin` | Two small models for the habits, written by `python -m blundersense.habits` |
| `public/engine/` | Stockfish 19, the small single threaded build of [Stockfish.js](https://github.com/nmrugg/stockfish.js) 19.0.2 |
| `public/example.pgn` | 105 real games of one player from June 2017. Names, links and openings are removed |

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

`tests/model.unit.ts` checks that the browser gives the same chance as Python for every decision in the
example games. The browser tests run at phone size in light and dark, and on a wide screen. They answer
in place of Lichess, so they need no network.
They also run the [axe](https://github.com/dequelabs/axe-core) accessibility rules on every page.

## Which browsers

Chrome, Edge or Firefox from June 2023 or later, or Safari 16.4 (iOS 16.4 on an iPhone). The model
and Stockfish use instructions that older versions lack. An older browser is told so. All tests run
in Chromium. The app has never been tried in Safari or Firefox themselves.

## Publish it

`.github/workflows/pages.yml` builds the app and puts it on GitHub Pages after every merge to main.
It needs Settings, Pages, Source "GitHub Actions" once.

## Credits

The engine is Stockfish under the GPL v3, see [`public/engine/COPYING.txt`](public/engine/COPYING.txt).
The pieces are by Colin M.L. Burnett, taken from python-chess (GPL). The typeface is Instrument Sans
(SIL Open Font License).
