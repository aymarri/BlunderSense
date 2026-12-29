/**
 * Does a drill change the habit it is about? For one person: one of the two habits is trained, the
 * other one is not, and both are counted before and after. reports/training-test checks the numbers.
 */
import { CLUSTER, SPREADS } from "./habits.ts";
import { began, type Kept } from "./library.ts";
import { isBlunder } from "./types.ts";

/** Hardly any opinion about how large the effect of a drill can be. */
const EFFECT = 1.5;
const NINETY = 1.645;

/** A running test, as it is kept on the device. */
export interface Trial {
  /** Whose games are compared, like "player=Name". */
  player: string;
  /** The drill that was drawn: 0 for the bad square, 1 for the wrong capture. */
  drill: 0 | 1;
  /** When it began, in milliseconds. Games before that are the "before". */
  started: number;
  sessions: number;
  /** The day of the last one, see dayOf. */
  last?: number;
  /** When enough sessions were done. Games from then on are the "after". */
  trained?: number;
}

export const DRILLS = ["safe", "take"] as const;
/** This many sessions come before the games count. */
export const SESSIONS = 5;

/** The result comes once, after this many games. */
export const AFTER = 200;
/** The latest games from before, at most. */
export const BEFORE = 500;

/** Blunders of one time: how likely each was of this kind, and how many were. */
export interface Count {
  chances: number[];
  times: number;
}

export interface Effect {
  /** Blunders of the trained kind afterwards, compared with how many there would have been. */
  ratio: number;
  low: number;
  high: number;
}

const odds = (p: number) => Math.log(p / (1 - p));
const chance = (z: number) => 1 / (1 + Math.exp(-z));
const sure = (p: number) => Math.min(Math.max(p, 1e-4), 1 - 1e-4);

/** The player's own shift, how far it moved, and how sure that is, all in log odds. */
function move(before: Count, after: Count, spread: number) {
  const priors = [1 / spread ** 2, 1 / EFFECT ** 2];
  const [first, second] = [before, after].map(({ chances }) => chances.map((p) => odds(sure(p))));
  const sums = (z: number[], shift: number) => {
    let [sum, information] = [0, 0];
    for (const one of z) {
      const p = chance(one + shift);
      sum += p;
      information += p * (1 - p);
    }
    return [sum, information / CLUSTER];
  };
  let [own, moved, spreadOfMove] = [0, 0, EFFECT];
  for (let step = 0; step < 40; step++) {
    const [sum1, information1] = sums(first, own);
    const [sum2, information2] = sums(second, own + moved);
    const off2 = (after.times - sum2) / CLUSTER;
    const up = (before.times - sum1) / CLUSTER + off2 - own * priors[0];
    const tilt = off2 - moved * priors[1];
    const [p, q, r] = [information1 + information2 + priors[0], information2, information2 + priors[1]];
    const size = p * r - q * q;
    const steps = [(r * up - q * tilt) / size, (p * tilt - q * up) / size];
    own += Math.min(1, Math.max(-1, steps[0]));
    moved += Math.min(1, Math.max(-1, steps[1]));
    spreadOfMove = Math.sqrt(p / size);
    if (Math.abs(steps[0]) + Math.abs(steps[1]) < 1e-9) break;
  }
  return { own, moved, spread: spreadOfMove, after: second };
}

/** `trained` is 0 for the bad square, and 1 for the wrong capture. */
export function effect(before: Count[], after: Count[], trained: 0 | 1): Effect {
  const [one, other] = [trained, 1 - trained].map((k) => move(before[k], after[k], SPREADS[k]));
  const found = one.moved - other.moved;
  const wide = NINETY * Math.hypot(one.spread, other.spread);
  /** Without the drill, this habit would have moved like the other one. */
  const usual = one.own + other.moved;
  const all = (shift: number) => one.after.reduce((sum, z) => sum + chance(z + shift), 0);
  const against = (more: number) => all(usual + more) / all(usual);
  return { ratio: against(found), low: against(found - wide), high: against(found + wide) };
}

/** Counts both habits in some games. */
function counted(kept: Kept[]): Count[] {
  const known = kept.flatMap(({ decisions }) =>
    decisions.filter(isBlunder).flatMap(({ habits }) => (habits ? [habits] : [])),
  );
  return DRILLS.map((_, kind) => ({
    chances: known.map((both) => both[kind][0]),
    times: known.filter((both) => both[kind][1]).length,
  }));
}

/** How many games there are since the training, and what came of it once there are enough. */
export function outcome(kept: Kept[], trial: Trial): { after: number; effect?: Effect } {
  const judged = kept.filter(({ decisions }) => decisions.length);
  const before = judged.filter((game) => began(game) < trial.started).slice(-BEFORE);
  const later = judged.filter((game) => trial.trained && began(game) >= trial.trained);
  if (later.length < AFTER) return { after: later.length };
  return {
    after: AFTER,
    effect: effect(counted(before), counted(later.slice(0, AFTER)), trial.drill),
  };
}

/** After a session of the day. Only one a day counts, so the five of them take five days. */
export function trainedOnce(trial: Trial, today: number, now = Date.now()): Trial {
  if (trial.trained || trial.last === today) return trial;
  const sessions = trial.sessions + 1;
  return { ...trial, sessions, last: today, trained: sessions >= SESSIONS ? now : undefined };
}
