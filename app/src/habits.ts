/**
 * The two themes that lasted in stage 5 (reports/narrow-themes): how somebody blunders, compared with
 * typical blunders in the same positions. blundersense/habits.py measured the numbers here.
 */
import { compare } from "./level.ts";
import type { Blunder } from "./types.ts";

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
