/**
 * How often someone blunders compared with a typical player of the same rating, in the same
 * positions, with the same time left.
 *
 * The answer is one number in log odds with a range around it. It starts from what is known about
 * players in general (most are near typical) and moves away only as far as the games justify.
 * blundersense/level.py holds the same calculation and checks it on real players.
 */
import type { Decision, Judged } from "./types.ts";

/** How much players of one rating really differ, in log odds. Measured in reports/app. */
export const SPREAD = 0.27;
/** Blunders come in clusters, so games say less than independent moves would. */
export const CLUSTER = 1.14;
/**
 * How far the model itself is off for a whole group of players, in log odds. Without it, somebody
 * with 1,000 games would get the blame for that. Measured in reports/better-model.
 */
const DOUBT = 0.025;
/** Half the width of a 90% range, in standard deviations. */
export const NINETY = 1.645;

export interface Level {
  games: number;
  blunders: number;
  /** Blunders a typical player would have made. */
  expected: number;
  /** Blunders compared with typical: 1 is the same, 0.8 is a fifth fewer. With a 90% range. */
  ratio: number;
  low: number;
  high: number;
  /** True once the games say more than luck does. */
  enough: boolean;
  /** Roughly how many more analysed games it takes to get there. */
  missing: number;
}

/** Log odds. */
export const odds = (p: number): number => {
  const inside = Math.min(Math.max(p, 1e-6), 1 - 1e-6);
  return Math.log(inside / (1 - inside));
};
export const chance = (z: number): number => 1 / (1 + Math.exp(-z));

/**
 * Compares what happened with what was likely. `chances` has a typical player's chance each time and
 * `actual` counts how often it came true. The ratio of 1 is typical, and the range is 90% wide.
 * `doubt` is how far the chances themselves may be off, all in the same direction.
 */
export function compare(
  chances: number[],
  actual: number,
  spread: number,
  cluster: number,
  doubt = 0,
) {
  const base = chances.map(odds);
  const expected = chances.reduce((sum, c) => sum + c, 0);
  const prior = 1 / (spread ** 2 + doubt ** 2);
  const at = (shift: number) => {
    let sum = 0;
    let information = 0;
    for (const z of base) {
      const p = chance(z + shift);
      sum += p;
      information += p * (1 - p);
    }
    return { sum, information: information / cluster };
  };
  let shift = 0;
  for (let step = 0; step < 30; step++) {
    const { sum, information } = at(shift);
    const slope = (actual - sum) / cluster - shift * prior;
    shift += Math.min(1, Math.max(-1, slope / (information + prior)));
  }
  // Of the shift, this much is the player's own. The rest may be the model's error.
  const share = spread ** 2 * prior;
  const width =
    NINETY * Math.sqrt(share ** 2 / (at(shift).information + prior) + share * doubt ** 2);
  shift *= share;
  const ratio = (s: number) => (expected > 0 ? at(s).sum / expected : 1);
  return {
    expected,
    ratio: ratio(shift),
    low: ratio(shift - width),
    high: ratio(shift + width),
    prior: 1 / spread ** 2,
    typical: at(0).information,
  };
}

/** Without the games that cannot be compared with those of other players. */
export function comparable(judged: Judged): Judged {
  const decisions = judged.decisions.filter((d) => !d.apart);
  if (decisions.length === judged.decisions.length) return judged;
  return { games: new Set(decisions.map((d) => d.game)).size, decisions };
}

export function level(decisions: Decision[], games: number): Level {
  const blunders = decisions.filter((d) => d.blunder).length;
  const chances = decisions.map((d) => d.chance);
  const { prior, typical, ...found } = compare(chances, blunders, SPREAD, CLUSTER, DOUBT);
  return {
    games,
    blunders,
    ...found,
    enough: typical >= prior,
    missing: games ? Math.max(1, Math.ceil((prior - typical) / (typical / games))) : 14,
  };
}

/** The verdict in words. It only takes a side when the whole range is on that side. */
export function verdict(found: Level, you = true): string {
  if (!found.enough) return "Too early to say";
  const who = you ? "You blunder" : "This player blunders";
  const others = `others at ${you ? "your" : "this"} level`;
  const percent = Math.round(Math.abs(found.ratio - 1) * 100);
  if (found.high < 1) return `${who} about ${percent}% less often than ${others}`;
  if (found.low > 1) return `${who} about ${percent}% more often than ${others}`;
  return `${who} about as often as ${others}`;
}

/** Below this chance, a blunder is one that few players at the same level would make. */
export const RARE = 0.1;

export const rare = (d: Decision): boolean => !d.apart && d.chance < RARE;

/** The colour of a blunder: red for a rare one, blue for a common one, grey when nobody knows. */
export const kindOf = (d: Decision): "yours" | "shared" | "apart" =>
  d.apart ? "apart" : rare(d) ? "yours" : "shared";

/** "3 in 100", never "0 in 100". */
export function inHundred(chance: number): string {
  const n = Math.round(chance * 100);
  return n < 1 ? "fewer than 1 in 100" : `${n} in 100`;
}

/** The player's usual rating: the middle one, which a single odd game cannot move. */
export function usualRating(
  decisions: Decision[],
  of: (d: Decision) => number = (d) => d.rating,
): number | null {
  const byGame = new Map(decisions.map((d) => [d.game, of(d)]));
  const ratings = [...byGame.values()].sort((a, b) => a - b);
  return ratings.length ? ratings[ratings.length >> 1] : null;
}

/** "About 3 in 100 players at your level go wrong here.", never "0 in 100". */
export function commonly({ chance, apart }: Pick<Decision, "chance" | "apart">): string {
  if (apart) return "";
  const said = inHundred(chance);
  const start = /^\d/.test(said) ? `About ${said}` : said[0].toUpperCase() + said.slice(1);
  return `${start} players at your level go wrong here.`;
}

export function fell({ before, lost }: Pick<Decision, "before" | "lost">): string {
  const [from, to] = [before, Math.max(0, before - lost)].map((c) => Math.round(100 * c));
  return `Your winning chances fell from ${from}% to ${to}%.`;
}

/** The same on Lichess, where the model and the practice positions come from. */
export const strength = (decisions: Decision[]): number | null =>
  usualRating(decisions, (d) => d.strength ?? d.rating);

/**
 * From the first day to the last, players with the same rating blundered this many percent more
 * often than those the model learned from. Measured in reports/own-scores.
 */
export const EARLIER = { first: 20201201, last: 20221204, more: 8 };

/** Whether the same is true on chess.com is not known. */
export const isEarlier = ({ date, strength }: Decision): boolean =>
  !strength && date >= EARLIER.first && date <= EARLIER.last;
