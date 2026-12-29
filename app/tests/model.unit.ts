/** The model in the browser has to say exactly what the model in Python says. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { before, test } from "node:test";
import { recent, SHOULD_BE } from "../src/check.ts";
import { idOf } from "../src/games.ts";
import { CLUSTER, compare, level, SPREAD } from "../src/level.ts";
import { afterGifts } from "../src/habits.ts";
import { type Decision, isBlunder, type Judged } from "../src/types.ts";
import { Rust } from "../src/wasm.ts";

const file = (name: string) => readFile(new URL(name, import.meta.url));
let rust: Rust;
let pgn: string;
/** What both players of the example games did. Judging takes a while, so it happens once. */
let both: Decision[];
let example: Judged;

before(async () => {
  rust = await Rust.start(await file("../public/blundersense.wasm"));
  rust.loadModel(await file("../public/model.bin"));
  rust.loadHabits(await file("../public/habits.bin"));
  pgn = recent((await file("../public/example.pgn")).toString());
  example = rust.games("Example", pgn);
  // Names are the same in capitals and small letters.
  both = [...example.decisions, ...rust.games("OPPONENT", pgn).decisions];
});

test("every decision gets the same chance as in Python", async () => {
  const expected: Record<string, [number, boolean, boolean]> = JSON.parse(
    (await file("judged.json")).toString(),
  );
  let seen = 0;
  // Both sides of every game, so that no decision is left out.
  for (const d of both) {
    const [chance, white, blunder] = expected[`${d.game}/${d.ply}`];
    assert.ok(Math.abs(d.chance - chance) < 2e-6, `${d.game}/${d.ply}: ${d.chance} ${chance}`);
    assert.deepEqual([d.white, d.blunder], [white, blunder]);
    // Only blunders are looked at again, so the others come without their position.
    assert.deepEqual(["fen", "san", "played"].map((name) => name in d), Array(3).fill(d.blunder));
    seen++;
  }
  assert.equal(seen, Object.keys(expected).length);
  assert.ok(seen > 4000);
});

test("the self check compares with what Python says", async () => {
  const expected: Record<string, [number]> = JSON.parse((await file("judged.json")).toString());
  const ten = pgn.split(/\n(?=\[Event )/).slice(0, 10);
  const { decisions } = rust.games("Example", ten.join("\n"));
  const sum = decisions.reduce((all, d) => all + expected[`${d.game}/${d.ply}`][0], 0);
  assert.ok(Math.abs(sum - SHOULD_BE) < 0.001, `SHOULD_BE in check.ts has to be ${sum}`);
});

test("both habits are the same as in Python for every blunder", async () => {
  const expected: Record<string, [number, number][]> = JSON.parse(
    (await file("habits.json")).toString(),
  );
  const blunders = both.filter(isBlunder);
  assert.ok(blunders.every(({ habits }) => habits));
  assert.equal(blunders.length, Object.keys(expected).length);
  for (const d of blunders) {
    for (const [i, [chance, happened]] of expected[`${d.game}/${d.ply}`].entries()) {
      assert.ok(Math.abs(d.habits![i][0] - chance) < 2e-6, `${d.game}/${d.ply}`);
      assert.equal(d.habits![i][1], happened === 1);
    }
  }
});

test("the general level is the same as in Python", async () => {
  const expected = JSON.parse((await file("level.json")).toString());
  const white = both.filter((d) => d.white);
  const chances = white.map((d) => d.chance);
  const blunders = white.filter((d) => d.blunder).length;
  const found = {
    "in the app": level(white, 105),
    "with a doubt of 0.1": compare(chances, blunders, SPREAD, CLUSTER, 0.1),
  };
  for (const [which, one] of Object.entries(found)) {
    for (const name of ["expected", "ratio", "low", "high"] as const) {
      // The stored chances are rounded to six digits.
      const off = Math.abs(one[name] - expected[which][name]);
      assert.ok(off < 2e-3, `${which}, ${name}: ${one[name]}`);
    }
  }
});

test("what comes after a mistake of the opponent is the same as in Python", async () => {
  const expected = JSON.parse((await file("gifts.json")).toString());
  const marked = both.filter((d) => d.gift).map((d) => [`${d.game}/${d.ply}`, d.gift]);
  assert.deepEqual(Object.fromEntries(marked), expected.gifts);
  const found = afterGifts(both.filter((d) => d.white));
  for (const name of ["expected", "ratio", "low", "high"] as const) {
    assert.ok(Math.abs(found[name] - expected.found[name]) < 1e-4, `${name}: ${found[name]}`);
  }
});

test("scores from 2017 are brought to the size they have today", async () => {
  const old = (await file("../public/example.pgn")).toString();
  const blunders = (text: string) => rust.games("Example", text).decisions.filter((d) => d.blunder);
  // Lichess's scores were smaller then, so more moves cross the line after the conversion.
  assert.ok(blunders(old).length > blunders(pgn).length);
});

test("games look the same whether they come from the archive or from Lichess itself", () => {
  // Lichess writes the same moves under slightly different headings.
  const live = pgn
    .replaceAll('[Event "Rated game"]', '[Event "rated rapid game"]')
    .replace(/^\[Site "(.*)\/(.*)"\]/gm, '[Site "$1/game/$2"]\n[Round "-"]\n[GameId "$2"]')
    .replaceAll("[TimeControl", '[Variant "Standard"]\n[TimeControl')
    .replaceAll("\n\n[Event", "\n\n\n[Event");
  assert.notEqual(live, pgn);
  assert.deepEqual(rust.games("Example", live), example);
});

test("games of somebody else give nothing", () => {
  assert.deepEqual(rust.games("nobody", pgn), { games: 0, decisions: [] });
});

test("a damaged model is refused", async () => {
  const fresh = await Rust.start(await file("../public/blundersense.wasm"));
  assert.throws(() => fresh.loadModel(new Uint8Array(1000)), /damaged/);
  assert.throws(() => rust.loadHabits(new Uint8Array(1000)), /damaged/);
  rust.loadHabits(await file("../public/habits.bin"));
});

test("the example holds no names and no links to real games", () => {
  const names = new Set([...pgn.matchAll(/^\[(?:White|Black) "(.*)"\]/gm)].map((m) => m[1]));
  assert.deepEqual([...names].sort(), ["Example", "Opponent"]);
  for (const [, id] of pgn.matchAll(/^\[Site "https:\/\/lichess\.org\/(.*)"\]/gm)) {
    assert.match(id, /^example\d+$/);
  }
  assert.doesNotMatch(pgn, /Opening|Event "(?!Rated game)/);
});

test("a game can be looked through, and every blunder is where the report says", () => {
  const games = new Map(pgn.split(/\n(?=\[Event )/).map((game) => [idOf(game), game]));
  for (const blunder of example.decisions.filter(isBlunder).slice(0, 20)) {
    const steps = rust.replay(games.get(blunder.game)!);
    const { uci, san, win } = steps[blunder.ply];
    assert.deepEqual([uci, san], [blunder.played, blunder.san]);
    if (blunder.ply) assert.equal(steps[blunder.ply - 1].fen, blunder.fen);
    const mine = blunder.white ? win! : 1 - win!;
    assert.ok(Math.abs(mine - (blunder.before - blunder.lost)) < 1e-3, `${blunder.game} ${san}`);
  }
  assert.deepEqual(rust.replay("not a game"), []);
});
