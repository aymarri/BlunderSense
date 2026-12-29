/**
 * What the simulated players of trial-check.ts are made of: for each real game, how likely each of its
 * blunders was a bad square, and a wrong capture. Holds no names.
 *
 *   node app/tools/habit-chances.ts games.pgn out.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { Splitter, tag } from "../src/games.ts";
import { isBlunder } from "../src/types.ts";
import { Rust } from "../src/wasm.ts";

const [input, output] = process.argv.slice(2);
const file = (name: string) => readFileSync(new URL(`../public/${name}`, import.meta.url));
const rust = await Rust.start(file("blundersense.wasm"));
rust.loadModel(file("model.bin"));
rust.loadHabits(file("habits.bin"));

const splitter = new Splitter();
const games = [...splitter.add(readFileSync(input, "utf8")), ...splitter.end()];
const found = games.flatMap((pgn) => {
  const { games, decisions } = rust.games(tag(pgn, "White") ?? "", pgn);
  if (!games) return [];
  return [decisions.filter(isBlunder).map((d) => (d.habits ?? []).map(([p]) => Number(p.toFixed(4))))];
});
writeFileSync(output, JSON.stringify(found));
console.log(`${found.length} games, ${found.flat().length} blunders`);
