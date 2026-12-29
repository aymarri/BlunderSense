/** The model in the browser has to say exactly what the model in Python says. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { before, test } from "node:test";
import { recent, SHOULD_BE } from "../src/check.ts";
import { level } from "../src/level.ts";
import { Rust } from "../src/wasm.ts";

const file = (name: string) => readFile(new URL(name, import.meta.url));
let rust: Rust;
let pgn: string;

before(async () => {
  rust = await Rust.start(await file("../public/blundersense.wasm"));
  rust.loadModel(await file("../public/model.bin"));
  rust.loadHabits(await file("../public/habits.bin"));
  pgn = recent((await file("../public/example.pgn")).toString());
});

test("every decision gets the same chance as in Python", async () => {
  const expected: Record<string, [number, boolean, boolean]> = JSON.parse(
    (await file("judged.json")).toString(),
  );
  let seen = 0;
  // Both sides of every game, so that no decision is left out.
  for (const player of ["Example", "OPPONENT"]) {
    for (const d of rust.games(player, pgn).decisions) {
      const [chance, white, blunder] = expected[`${d.game}/${d.ply}`];
      assert.ok(Math.abs(d.chance - chance) < 2e-6, `${d.game}/${d.ply}: ${d.chance} ${chance}`);
      assert.deepEqual([d.white, d.blunder], [white, blunder]);
      seen++;
    }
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
  const all = ["Example", "Opponent"].flatMap((player) => rust.games(player, pgn).decisions);
  assert.ok(all.every((d) => d.blunder === Boolean(d.habits)));
  const blunders = all.filter((d) => d.blunder);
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
  const both = ["Example", "Opponent"].flatMap((player) => rust.games(player, pgn).decisions);
  const found = level(both.filter((d) => d.white), 105);
  for (const name of ["expected", "ratio", "low", "high"] as const) {
    // The stored chances are rounded to six digits.
    assert.ok(Math.abs(found[name] - expected[name]) < 2e-3, `${name}: ${found[name]}`);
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
  assert.deepEqual(rust.games("Example", live), rust.games("Example", pgn));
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
