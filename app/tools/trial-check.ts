/**
 * How often the training test says that a drill helped when it did not, and how many games it takes to
 * see that it did. The rules are in reports/training-test/PROTOCOL.md.
 *
 *   node app/tools/trial-check.ts habit-chances.json reports/training-test/result.json [seed]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { SPREADS } from "../src/habits.ts";
import { type Count, effect } from "../src/trial.ts";

const [input, output, seed = "13"] = process.argv.slice(2);
/** For each game its blunders, and for each of those the chance of both kinds. */
const pool: number[][][] = JSON.parse(readFileSync(input, "utf8"));
const PLAYERS = 2000;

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
const shifted = (p: number, shift: number) => 1 / (1 + ((1 - p) / p) * Math.exp(-shift));

function period(games: number, shifts: number[]): Count[] {
  const blunders = Array.from({ length: games }, () => pool[Math.floor(luck() * pool.length)]).flat();
  return shifts.map((shift, kind) => {
    const chances = blunders.map((both) => Math.min(Math.max(both[kind], 1e-4), 1 - 1e-4));
    return { chances, times: chances.filter((p) => luck() < shifted(p, shift)).length };
  });
}

interface Case {
  /** The trained kind of blunder happens this many times as often. */
  effect: number;
  /** How far both habits wander off by themselves, in log odds. */
  drift: number;
}

function run(games: number, { effect: real, drift }: Case) {
  const said = { helped: 0, harmed: 0, inside: 0 };
  for (let i = 0; i < PLAYERS; i++) {
    const trained = luck() < 0.5 ? 0 : 1;
    const own = SPREADS.map(normal);
    // Whatever changes both, for example a new time control, has nothing to do with the drill.
    const both = normal(drift);
    const before = period(games, own);
    const moved = own.map((shift) => shift + both);
    // The effect is a ratio of blunders, so it is turned into log odds for this player's positions.
    const after = period(games, moved);
    const chances = after[trained].chances;
    const usual = chances.reduce((sum, p) => sum + shifted(p, moved[trained]), 0);
    let [low, high] = [-6, 0];
    while (high - low > 1e-4) {
      const middle = (low + high) / 2;
      const now = chances.reduce((sum, p) => sum + shifted(p, moved[trained] + middle), 0);
      if (now / usual > real) high = middle;
      else low = middle;
    }
    if (real < 1) {
      const shift = moved[trained] + low;
      after[trained] = { chances, times: chances.filter((p) => luck() < shifted(p, shift)).length };
    }
    const found = effect(before, after, trained);
    said.helped += Number(found.high < 1);
    said.harmed += Number(found.low > 1);
    said.inside += Number(found.low <= real && real <= found.high);
  }
  const share = (n: number) => n / PLAYERS;
  return { helped: share(said.helped), harmed: share(said.harmed), "true value in range": share(said.inside) };
}

const checks = [50, 200, 800].flatMap((games) =>
  [
    { effect: 1, drift: 0 },
    { effect: 1, drift: 0.3 },
    { effect: 0.8, drift: 0 },
    { effect: 0.5, drift: 0 },
  ].map((one) => ({ games, ...one, ...run(games, one) })),
);
console.table(checks);
const power = [0.7, 0.5, 0.3].map((real) => ({
  effect: real,
  noticed: [50, 100, 150, 200, 300, 400, 600, 800, 1200].map((games) => ({
    games,
    share: run(games, { effect: real, drift: 0 }).helped,
  })),
}));
for (const { effect, noticed } of power) {
  console.log(effect, noticed.map(({ games, share }) => `${games}: ${share}`).join("  "));
}
writeFileSync(output, `${JSON.stringify({ seed: Number(seed), checks, power }, null, 2)}\n`);
