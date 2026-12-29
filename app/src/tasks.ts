/** Where the practice positions come from: files that are only loaded when somebody wants them. */
import { at } from "./files.ts";
import { Problem } from "./games.ts";
import type { Ask, Find } from "./memory.ts";
import type { Blunder } from "./types.ts";

export const LEVELS = [800, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2400];

export const nearest = (rating: number): number =>
  LEVELS.reduce((best, l) => (Math.abs(l - rating) < Math.abs(best - rating) ? l : best));

/** The drills come in three groups of ratings, with their borders here. */
const groupOf = (rating: number): number => (rating < 1400 ? 0 : rating < 1800 ? 1 : 2);

const files = new Map<string, Promise<unknown>>();

function load<T>(name: string): Promise<T> {
  const known = files.get(name);
  if (known) return known as Promise<T>;
  const loading = fetch(at(`practice/${name}.json`))
    .then((answer) => {
      if (!answer.ok) throw new Error(String(answer.status));
      return answer.json() as Promise<T>;
    })
    .catch(() => {
      files.delete(name);
      throw new Problem("The positions could not be loaded. Check your connection and try again.");
    });
  files.set(name, loading);
  return loading;
}

export async function setFor(level: number): Promise<Find[]> {
  const rows = await load<[string, string[], string, 0 | 1][]>(String(level));
  return rows.map(([fen, right, played, blunder]) => ({
    id: fen,
    kind: "set",
    fen,
    right,
    // The model is off by up to 10 points for these, see reports/practice.
    chance: null,
    played,
    blunder: !!blunder,
    level,
  }));
}

export async function drillFor(kind: "safe" | "take", rating: number): Promise<Ask[]> {
  const rows = await load<[string, string, boolean, string[]][]>(`${kind}-${groupOf(rating)}`);
  return rows.map(([fen, move, yes, line]) => ({
    id: `${kind} ${move} ${fen}`,
    kind,
    fen,
    move,
    yes,
    line,
  }));
}

export const fromOwn = (blunders: Blunder[]): Find[] =>
  blunders.map(({ fen, chance, apart, date }) => ({
    id: fen,
    kind: "own",
    fen,
    right: [],
    chance: apart ? null : chance,
    date,
  }));
