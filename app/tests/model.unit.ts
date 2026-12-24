/** The model in the browser has to say exactly what the model in Python says. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { before, test } from "node:test";
import { Rust } from "../src/wasm.ts";

const file = (name: string) => readFile(new URL(name, import.meta.url));
let rust: Rust;
let pgn: string;

before(async () => {
  rust = await Rust.start(await file("../public/blundersense.wasm"));
  rust.loadModel(await file("../public/model.bin"));
  pgn = (await file("../public/example.pgn")).toString();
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

test("games of somebody else give nothing", () => {
  assert.deepEqual(rust.games("nobody", pgn), { games: 0, decisions: [] });
});

test("a damaged model is refused", async () => {
  const fresh = await Rust.start(await file("../public/blundersense.wasm"));
  assert.throws(() => fresh.loadModel(new Uint8Array(1000)), /damaged/);
});

test("the example holds no names and no links to real games", () => {
  const names = new Set([...pgn.matchAll(/^\[(?:White|Black) "(.*)"\]/gm)].map((m) => m[1]));
  assert.deepEqual([...names].sort(), ["Example", "Opponent"]);
  for (const [, id] of pgn.matchAll(/^\[Site "https:\/\/lichess\.org\/(.*)"\]/gm)) {
    assert.match(id, /^example\d+$/);
  }
  assert.doesNotMatch(pgn, /Opening|Event "(?!Rated game)/);
});
