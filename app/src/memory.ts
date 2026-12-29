/** What was practised and what comes back when. No page and no storage in here, only the rules. */

/** Find a good move. */
export interface Find {
  id: string;
  kind: "own" | "set";
  fen: string;
  /** Right moves, like "e2e4". Empty when the engine has to judge. */
  right: string[];
  /** How many players at this level go wrong here, 0 to 1. Null when nobody knows. */
  chance: number | null;
  /** What was played in the real game, for a position of the set. */
  played?: string;
  /** That lost 20 points or more. */
  blunder?: boolean;
  /** The rating of the set, or the day of the own game. */
  level?: number;
  date?: number;
}

/** Say yes or no to a move: is the piece safe there, or should you take? */
export interface Ask {
  id: string;
  kind: "safe" | "take";
  fen: string;
  move: string;
  yes: boolean;
  /** How the opponent goes on. */
  line: string[];
}

export type Task = Find | Ask;

export const isAsk = (task: Task): task is Ask => task.kind === "safe" || task.kind === "take";

/** A position that was practised, with everything needed to show it again. */
export interface Card {
  id: string;
  task: Task;
  /** How many reviews in a row went well. */
  step: number;
  /** The day it comes back, or null when it is done with. */
  due: number | null;
}

/** After a miss it comes back tomorrow, then after these many days as long as it goes well. */
export const GAPS = [1, 3, 8, 21, 60];

/** Days since 1970, by the visitor's own clock and calendar. */
export const dayOf = (now = new Date()): number =>
  Math.floor((now.getTime() - now.getTimezoneOffset() * 60_000) / 86_400_000);

export function answered(task: Task, right: boolean, today: number, before?: Card): Card {
  const card = { id: task.id, task };
  if (!right) return { ...card, step: 0, due: today + GAPS[0] };
  // Known from the start, so there is no reason to ask again.
  if (!before) return { ...card, step: GAPS.length, due: null };
  // Seen again by chance before its day. That says little so soon.
  if (before.due === null || before.due > today) return before;
  const step = before.step + 1;
  return { ...card, step, due: step < GAPS.length ? today + GAPS[step] : null };
}

export const dueNow = (cards: Card[], today: number): Card[] =>
  cards
    .filter(({ due }) => due !== null && due <= today)
    .sort((a, b) => a.due! - b.due! || a.id.localeCompare(b.id));

export const SESSION = 10;
/** Something new belongs into every session. */
const MOST_DUE = 6;
const MOST_OWN = 3;
const MOST_TRAINED = 4;

interface Supply {
  cards: Card[];
  /** The visitor's own blunders, the rarest first. */
  own: Find[];
  set: Find[];
  safe: Ask[];
  take: Ask[];
  /** The one drill that a running test of the training wants, or null to keep both out. */
  only?: "safe" | "take";
  today: number;
  luck?: () => number;
}

/** What to practise today: what is due, some own blunders, both drills, and the rest from the set. */
export function session({ cards, own, set, safe, take, only, today, luck = Math.random }: Supply) {
  const known = new Set(cards.map(({ id }) => id));
  const fresh = <T extends Task>(tasks: T[]) => tasks.filter(({ id }) => !known.has(id));
  const some = <T extends Task>(tasks: T[], most: number): T[] => {
    const left = fresh(tasks);
    return Array.from(
      { length: Math.min(most, left.length) },
      () => left.splice(Math.floor(luck() * left.length), 1)[0],
    );
  };
  // During a test the other drill stays away altogether, even when a position of it is due.
  const allowed = ({ kind }: Task) => !only || kind === only || kind === "own" || kind === "set";
  const due = dueNow(cards, today)
    .map(({ task }) => task)
    .filter(allowed);
  const first = due.slice(0, MOST_DUE);
  const drills = only
    ? some(only === "safe" ? safe : take, MOST_TRAINED)
    : [...some(safe, 1), ...some(take, 1)];
  const room = SESSION - first.length - drills.length;
  const mine = fresh(own).slice(0, Math.min(MOST_OWN, Math.max(0, room)));
  const rest = some(set, Math.max(0, room - mine.length));
  const mixed = [...mine, ...drills, ...rest].sort(() => luck() - 0.5);
  // With too little that is new, more of the old may come.
  return [...first, ...mixed, ...due.slice(MOST_DUE)].slice(0, SESSION);
}

/** Days in a row up to today, or up to yesterday when today is still to come. */
export function inARow(days: number[], today: number): number {
  const all = new Set(days);
  let last = all.has(today) ? today : today - 1;
  let row = 0;
  while (all.has(last--)) row++;
  return row;
}

/** Said after a session. A missed day is no reason for a word. */
export function diaryLine(days: number[], today: number): string {
  const row = inARow(days, today);
  if (row > 1) return `That makes ${row} days in a row.`;
  const all = new Set(days).size;
  return all > 1 ? `You have practised on ${all} days.` : "";
}
