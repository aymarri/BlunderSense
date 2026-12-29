/**
 * How often the app sees progress where there is none, and how often it misses it where there is.
 * The rules are in reports/progress/PROTOCOL.md.
 *
 *   node app/tools/progress-check.ts chances.json reports/progress/result.json [seed] [games ...]
 *
 * `chances.json` holds, for each band of ratings, a list of games, and for each game the chances that
 * a typical player blunders, one for each decision.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { SPREAD } from "../src/level.ts";
import { change, direction, type Sitting } from "../src/progress.ts";

const [input, output, seed = "12", ...sizes] = process.argv.slice(2);
const pools: number[][][] = JSON.parse(readFileSync(input, "utf8"));
const PLAYERS = 2000;
const GAMES = sizes.length ? sizes.map(Number) : [30, 100, 300, 1000];
const DAY = 8;

/** Mulberry32: small, fast and the same everywhere. */
let state = Number(seed);
function luck(): number {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
}
const normal = (spread: number) =>
  spread * Math.sqrt(-2 * Math.log(1 - luck())) * Math.cos(2 * Math.PI * luck());
const one = <T>(from: T[]): T => from[Math.floor(luck() * from.length)];
const shifted = (p: number, shift: number) => 1 / (1 + ((1 - p) / p) * Math.exp(-shift));

/** `moving` is the whole change in log odds, `days` the spread from day to day. */
function player(games: number, moving: number, days: number): Sitting[] {
  const pool = one(pools);
  const level = normal(SPREAD);
  let today = 0;
  return Array.from({ length: games }, (_, i) => {
    if (i % DAY === 0) today = normal(days);
    const shift = level + today + moving * (i / (games - 1) - 0.5);
    const chances = one(pool);
    const blunders = chances.reduce((sum, p) => sum + Number(luck() < shifted(p, shift)), 0);
    return { chances, blunders };
  });
}

/** In log odds, a change that gives this many times the blunders. */
function amount(ratio: number): number {
  const all = pools.flat(2);
  const sum = (shift: number) => all.reduce((s, p) => s + shifted(p, shift), 0);
  let [low, high] = [-3, 0];
  while (high - low > 1e-4) {
    const middle = (low + high) / 2;
    if (sum(middle / 2) / sum(-middle / 2) > ratio) high = middle;
    else low = middle;
  }
  return low;
}

const cases = [
  { name: "nothing changes", moving: 0, days: 0 },
  { name: "good and bad days", moving: 0, days: 0.15 },
  { name: "20% fewer at the end", moving: amount(0.8), days: 0.15 },
  { name: "40% fewer at the end", moving: amount(0.6), days: 0.15 },
];
const found = cases.map(({ name, moving, days }) => ({
  name,
  results: GAMES.map((games) => {
    const count = { fewer: 0, more: 0, same: 0 };
    for (let i = 0; i < PLAYERS; i++) count[direction(change(player(games, moving, days)))]++;
    return { games, players: PLAYERS, ...count, "no change seen": count.same / PLAYERS };
  }),
}));
writeFileSync(output, `${JSON.stringify(found, null, 2)}\n`);
for (const { name, results } of found) {
  console.log(name, results.map((r) => `${r.games}: ${r.fewer}/${r.same}/${r.more}`).join("  "));
}
