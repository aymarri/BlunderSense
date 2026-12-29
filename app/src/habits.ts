/**
 * The two themes that lasted in stage 5 (reports/narrow-themes): how somebody blunders, compared with
 * typical blunders in the same positions. blundersense/habits.py measured the numbers here.
 */
import { chance, CLUSTER as GAMES, compare, NINETY, odds, SPREAD as LEVELS } from "./level.ts";
import type { Blunder, Decision } from "./types.ts";

/** With fewer blunders, a player's habits are more luck than signal. */
export const NEEDED = 280;

interface Kind {
  name: string;
  /** Ends the sentence "34 of your 290 blunders". */
  what: string;
  note: string;
  /** How much players really differ, in log odds. */
  spread: number;
}

const KINDS: Kind[] = [
  {
    name: "Putting a piece where it can be taken",
    what: "left the piece you just moved where it can be won",
    note: "Before you let go of a piece, look at who can take it there.",
    spread: 0.31,
  },
  {
    name: "Blundering with a capture",
    what: "were captures",
    note: "Part of this is style, because some players simply capture more often.",
    spread: 0.21,
  },
];
export const CLUSTER = 1.04;
export const SPREADS = KINDS.map(({ spread }) => spread);

export interface Habit extends Kind {
  times: number;
  expected: number;
  ratio: number;
  low: number;
  high: number;
}

/** Nothing until there are enough blunders. */
export function habits(blunders: Blunder[]): Habit[] {
  const known = blunders.flatMap((d) => (d.habits ? [d.habits] : []));
  if (known.length < NEEDED) return [];
  return KINDS.map((kind, i) => {
    const times = known.filter((h) => h[i][1]).length;
    const { expected, ratio, low, high } = compare(
      known.map((h) => h[i][0]),
      times,
      kind.spread,
      CLUSTER,
    );
    return { ...kind, times, expected, ratio, low, high };
  });
}

/** It only takes a side when the whole range is on that side. */
export function sideOf({ low, high, ratio }: Habit): string {
  const percent = Math.round(Math.abs(ratio - 1) * 100);
  if (low > 1) return `about ${percent}% more often than typical`;
  if (high < 1) return `about ${percent}% less often than typical`;
  return "about as often as typical";
}

/**
 * What passed the second study (reports/when): blunders right after a mistake of the opponent, beyond
 * how often somebody blunders at other times. blundersense/gifts.py measured the numbers here.
 */
export const GIFTS = {
  /** How much players really differ, in log odds, beside their general level. */
  spread: 0.135,
  /** How much more or less of the general level shows up there. Only 60% of it does. */
  lean: -0.4,
  /** How much these blunders hang together in one game. */
  cluster: 1.02,
};

export interface AfterGifts {
  /** Blunders right after a mistake of the opponent, and how many would be typical. */
  times: number;
  expected: number;
  ratio: number;
  low: number;
  high: number;
  /** The games say at least as much as what is known about players in general. */
  enough: boolean;
}

type Judgeable = Pick<Decision, "chance" | "blunder" | "gift">;

/** The general level and what comes on top after gifts, found together. `estimate` in gifts.py. */
export function afterGifts(decisions: Judgeable[], { spread, lean, cluster } = GIFTS): AfterGifts {
  const now = decisions.filter((d) => d.gift === 1);
  const other = decisions.filter((d) => !d.gift);
  const share = 1 + lean;
  const priors = [1 / LEVELS ** 2, 1 / spread ** 2];
  const sums = (part: Judgeable[], shift: number, together: number) => {
    let surprise = 0;
    let information = 0;
    for (const d of part) {
      const p = chance(odds(d.chance) + shift);
      surprise += Number(d.blunder) - p;
      information += p * (1 - p);
    }
    return [surprise / together, information / together];
  };
  const one = (step: number) => Math.min(1, Math.max(-1, step));
  let usual = 0;
  let extra = 0;
  for (let step = 0; ; step++) {
    const [s, i] = sums(other, usual, GAMES);
    const [t, j] = sums(now, share * usual + extra, cluster);
    const [a, b, c] = [i + share ** 2 * j + priors[0], share * j, j + priors[1]];
    const det = a * c - b * b;
    if (step === 30) {
      const there = now.map((d) => odds(d.chance) + share * usual);
      const at = (shift: number) => there.reduce((sum, z) => sum + chance(z + shift), 0);
      const expected = at(0);
      const width = NINETY * Math.sqrt(a / det);
      const ratio = (shift: number) => (expected ? at(shift) / expected : 1);
      return {
        times: now.filter((d) => d.blunder).length,
        expected,
        ratio: ratio(extra),
        low: ratio(extra - width),
        high: ratio(extra + width),
        enough: sums(now, 0, cluster)[1] >= priors[1],
      };
    }
    const first = s + share * t - usual * priors[0];
    const second = t - extra * priors[1];
    usual += one((c * first - b * second) / det);
    extra += one((a * second - b * first) / det);
  }
}
