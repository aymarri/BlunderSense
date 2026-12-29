/**
 * Is somebody's level changing over their games? The level is the one from level.ts, a shift in log
 * odds against a typical player. Here it may move along a line from the first game to the last.
 * reports/progress tests how often this sees a change where there is none.
 */
import { CLUSTER, SPREAD } from "./level.ts";

/** How far the level usually moves between the middle and either end, in log odds. A guess that keeps
 * a few lucky games from looking like progress. */
const DRIFT = 0.15;
const NINETY = 1.645;

/** With fewer games even a big change is seen less than one time in ten. */
export const FEWEST = 60;
/** With more games, ordinary good and bad days start to look like a change. */
export const MOST = 1000;

/** One game: the chance that a typical player blunders, for every decision, and how often it happened. */
export interface Sitting {
  chances: number[];
  blunders: number;
}

export interface Change {
  /** Blunders at the end compared with the start: 1 is the same, 0.8 a fifth fewer. 90% range. */
  ratio: number;
  low: number;
  high: number;
  /** The level against a typical player at five places from start to end, each with its 90% range. */
  line: Level[];
}

export interface Level {
  ratio: number;
  low: number;
  high: number;
}

const PLACES = [-1, -0.5, 0, 0.5, 1];

const odds = (p: number) => Math.log(p / (1 - p));
const chance = (z: number) => 1 / (1 + Math.exp(-z));
const sure = (p: number) => Math.min(Math.max(p, 1e-6), 1 - 1e-6);

/** `sittings` from the oldest game to the newest. */
export function change(sittings: Sitting[]): Change {
  const last = sittings.length - 1;
  const games = sittings.map(({ chances, blunders }, i) => ({
    base: chances.map((c) => odds(sure(c))),
    blunders,
    at: last ? (2 * i) / last - 1 : 0,
  }));
  const priors = [1 / SPREAD ** 2, 1 / DRIFT ** 2];
  let [a, b] = [0, 0];
  let curve = [priors[0], 0, priors[1]];
  for (let step = 0; step < 30; step++) {
    let [up, tilt] = [-a * priors[0], -b * priors[1]];
    curve = [priors[0], 0, priors[1]];
    for (const { base, blunders, at } of games) {
      let sum = 0;
      let information = 0;
      for (const z of base) {
        const p = chance(z + a + b * at);
        sum += p;
        information += p * (1 - p);
      }
      const off = (blunders - sum) / CLUSTER;
      information /= CLUSTER;
      up += off;
      tilt += off * at;
      curve[0] += information;
      curve[1] += information * at;
      curve[2] += information * at * at;
    }
    const [p, q, r] = curve;
    const size = p * r - q * q;
    const [da, db] = [(r * up - q * tilt) / size, (p * tilt - q * up) / size];
    a += Math.min(1, Math.max(-1, da));
    b += Math.min(1, Math.max(-1, db));
    if (Math.abs(da) + Math.abs(db) < 1e-9) break;
  }
  const [p, q, r] = curve;
  const wide = NINETY * Math.sqrt(p / (p * r - q * q));
  /** Blunders with this shift, compared with a typical player in all of these positions. */
  const all = games.flatMap(({ base }) => base);
  const typical = all.reduce((sum, z) => sum + chance(z), 0) || 1;
  const against = (shift: number) => all.reduce((sum, z) => sum + chance(z + shift), 0) / typical;
  const line = PLACES.map((at) => {
    const spread = NINETY * Math.sqrt((r - 2 * q * at + p * at * at) / (p * r - q * q));
    const shift = a + b * at;
    return { ratio: against(shift), low: against(shift - spread), high: against(shift + spread) };
  });
  /** The end compared with the start, both around the same middle. */
  const step = (half: number) => against(a + half) / against(a - half);
  return { ratio: step(b), low: step(b - wide), high: step(b + wide), line };
}

/** Only takes a side when the whole range is on that side. */
export const direction = ({ low, high }: Change): "fewer" | "more" | "same" =>
  high < 1 ? "fewer" : low > 1 ? "more" : "same";
