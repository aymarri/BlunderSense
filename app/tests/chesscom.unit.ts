import assert from "node:assert/strict";
import { test } from "node:test";
import { asLichess, type Game, gamesOf, openingIn } from "../src/chesscom.ts";
import { idOf, Problem, tag } from "../src/games.ts";

const OPENING = "https://www.chess.com/openings/Italian-Game-Two-Knights-Defense-4.Ng5";

/** A game the way chess.com hands it out, without anybody's real name. */
const game = (id: number, more: Partial<Game> = {}): Game => ({
  url: `https://www.chess.com/game/live/${id}`,
  pgn: [
    '[Event "Live Chess"]',
    '[Site "Chess.com"]',
    '[White "Tester"]',
    '[Black "Someone"]',
    '[Result "1-0"]',
    '[CurrentPosition "8/8/8/8/8/8/8/8 w - - 0 1"]',
    '[ECO "C57"]',
    `[ECOUrl "${OPENING}"]`,
    '[UTCDate "2026.12.21"]',
    '[UTCTime "15:13:01"]',
    '[WhiteElo "860"]',
    '[BlackElo "844"]',
    '[TimeControl "300"]',
    '[Termination "Tester won by checkmate"]',
    "",
    "1. e4 {[%clk 0:04:59.9]} 1... e5 {[%clk 0:04:56.5]} 1-0",
  ].join("\n"),
  rules: "chess",
  rated: true,
  time_class: "blitz",
  time_control: "300",
  ...more,
});

test("a game is written the way Lichess writes it", () => {
  const text = asLichess(game(7))!;
  assert.equal(tag(text, "Event"), "Rated Blitz game");
  assert.equal(idOf(text), "7");
  assert.equal(tag(text, "TimeControl"), "300+0");
  assert.equal(tag(text, "WhiteElo"), "860");
  assert.equal(tag(text, "Opening"), "Italian Game Two Knights Defense");
  assert.equal(tag(text, "Termination"), undefined);
  assert.match(text, /^1\. e4 \{\[%clk 0:04:59\.9\]\} 1\.\.\. e5/m);
  assert.equal(tag(asLichess(game(7, { time_control: "180+2" }))!, "TimeControl"), "180+2");
});

test("only rated games with the usual rules and a clock count", () => {
  const others: Partial<Game>[] = [
    { rated: false },
    { rules: "chess960" },
    { time_class: "daily", time_control: "1/259200" },
    { pgn: undefined },
  ];
  for (const other of others) assert.equal(asLichess(game(1, other)), null);
});

test("openings are named without their moves", () => {
  assert.equal(openingIn(OPENING), "Italian Game Two Knights Defense");
  const sharp = "https://www.chess.com/openings/Queens-Pawn-Opening-Chigorin-Variation-2...Nf6-3.Nf3";
  assert.equal(openingIn(sharp), "Queens Pawn Opening Chigorin Variation");
  assert.equal(openingIn("https://www.chess.com/openings/Scotch-Game"), "Scotch Game");
  assert.equal(openingIn(""), "");
});

/** Answers instead of chess.com, and notes what was asked and when. */
async function read(answers: Record<string, () => Response>, most = 300, since?: number) {
  const usual = globalThis.fetch;
  const asked: string[] = [];
  const waits: number[] = [];
  const ids: string[] = [];
  let open = 0;
  let error: unknown;
  globalThis.fetch = async (url) => {
    assert.equal(++open, 1, "one request at a time");
    asked.push(String(url).replace("https://api.chess.com/pub/player/", ""));
    await new Promise((done) => setTimeout(done, 1));
    open--;
    return answers[asked.at(-1)!]?.() ?? new Response("", { status: 404 });
  };
  try {
    const wait = async (seconds: number) => void waits.push(seconds);
    for await (const games of gamesOf("Tester", { most, since, wait })) ids.push(...games.map(idOf));
  } catch (caught) {
    error = caught;
  } finally {
    globalThis.fetch = usual;
  }
  return { asked, waits, ids, error };
}

const json = (what: object) => () => new Response(JSON.stringify(what));
const month = (name: string) => `http://api.chess.com/pub/player/tester/games/2026/${name}`;

test("months are read one after the other, the newest games first", async () => {
  const answers = {
    "tester/games/archives": json({ archives: ["10", "11", "12"].map(month) }),
    "tester/games/2026/12": json({ games: [game(5), game(6, { rated: false }), game(7)] }),
    "tester/games/2026/11": json({ games: [game(3), game(4)] }),
    "tester/games/2026/10": json({ games: [game(1), game(2)] }),
  };
  const all = await read(answers);
  assert.equal(all.error, undefined);
  assert.deepEqual(all.ids, ["7", "5", "4", "3", "2", "1"]);
  const some = await read(answers, 3);
  assert.deepEqual(some.ids, ["7", "5", "4"]);
  assert.equal(some.asked.length, 3, "October was not needed");
});

test("who comes back only gets what is new", async () => {
  const pgn = game(1).pgn!.replace("2026.12.21", "2026.12.03");
  const answers = {
    "tester/games/archives": json({ archives: ["10", "11", "12"].map(month) }),
    "tester/games/2026/12": json({ games: [game(4, { pgn }), game(5)] }),
  };
  const some = await read(answers, 300, Date.UTC(2026, 11, 10));
  assert.deepEqual([some.error, some.ids, some.asked.length], [undefined, ["5"], 2]);
});

test("an unknown player and a busy site are explained", async () => {
  const nobody = await read({});
  assert.ok(nobody.error instanceof Problem);
  assert.match(nobody.error.message, /chess\.com has no player called Tester/);
  let times = 0;
  const busy = () =>
    times++ ? new Response('{"archives":[]}') : new Response("", { status: 429 });
  const later = await read({ "tester/games/archives": busy });
  assert.deepEqual([later.error, later.waits, later.ids], [undefined, [60], []]);
});

test("half a month is asked for again, and given up after a while", async () => {
  let times = 0;
  const answers = {
    "tester/games/archives": json({ archives: [month("12")] }),
    "tester/games/2026/12": () =>
      new Response(times++ ? JSON.stringify({ games: [game(1)] }) : '{"games": [{"ur'),
  };
  const found = await read(answers);
  assert.deepEqual([found.error, found.waits, found.ids], [undefined, [2], ["1"]]);
  const never = await read({ ...answers, "tester/games/2026/12": () => new Response("{") });
  assert.match(String(never.error), /broke off/);
  assert.equal(never.asked.length, 5);
});
