/** Puts the practice pages together: what is there to train with, and what is kept of it. */
import { make } from "./dom.ts";
import { strength } from "./level.ts";
import { judgedOf, type Kept } from "./library.ts";
import {
  answered,
  type Card,
  dayOf,
  diaryLine,
  dueNow,
  SESSION,
  session,
  type Task,
} from "./memory.ts";
import { chooser, training } from "./practice.ts";
import { ownTasks } from "./report.ts";
import { type Who, written } from "./sites.ts";
import { cards, diary, saveCard, saveDiary, savedGames } from "./store.ts";
import { drillFor, fromOwn, nearest, setFor } from "./tasks.ts";
import type { Tools } from "./told.ts";
import { DRILLS, trainedOnce } from "./trial.ts";
import { trialBox } from "./trialbox.ts";
import { isBlunder } from "./types.ts";

export interface Visitor {
  /** Nobody for the example, and for those who have never read their games. */
  who?: Who;
  /** Only given when a report is open. Otherwise the games come from the last visit. */
  kept?: Kept[];
}

/** More of the visitor's own blunders than one session needs, because some were practised before. */
const OWN = 60;

const some = <T>(from: T[], most: number): T[] => {
  const left = [...from];
  return Array.from(
    { length: Math.min(most, left.length) },
    () => left.splice(Math.floor(Math.random() * left.length), 1)[0],
  );
};

/** `what` is one of the pages: nothing to choose, "today", "own", "set", "safe", "take" or a rating. */
export async function practising(
  what: string | null,
  { who, kept }: Visitor,
  tools: () => Promise<Tools>,
  again: () => void,
): Promise<HTMLElement[]> {
  const [known, before, saved] = await Promise.all([
    cards(),
    diary(),
    kept ?? (who ? savedGames(who) : []),
  ]);
  const games = (saved as Partial<Kept>[]).filter((game): game is Kept => !!game.decisions);
  const { decisions } = judgedOf(games);
  const rating = strength(decisions);
  const today = dayOf();
  const mine = decisions.filter(isBlunder);
  // The test compares habits with other players, so it needs games where that is possible.
  const fair = games.filter(({ decisions }) => !decisions[0]?.apart);
  const own = ownTasks(mine).length;
  const { trial } = before;
  // Somebody else's blunders are not the visitor's own, so they don't come back another day.
  const example = !who && !!kept;

  const drill = what === "safe" || what === "take" ? what : null;
  if (!what || (what === "own" && !own)) {
    const change = (next: typeof trial) => void saveDiary({ ...before, trial: next }).then(again);
    return chooser(
      {
        own,
        rating: rating ?? before.level ?? null,
        measured: rating !== null,
        example,
        cards: known,
        today,
        done: before.days.includes(today),
        only: trial && DRILLS[trial.drill],
      },
      trialBox({ diary: before, player: who && written(who), kept: fair, change }),
      make(
        "p",
        { class: "soft" },
        "All of this is kept on this device only. Under Findings you can take a copy or delete it.",
      ),
    );
  }

  const usual = rating ?? before.level ?? 1500;
  const level = nearest(Number(what) || usual);
  let tasks: (Task & { date?: number })[];
  let heading: string;
  if (what === "today") {
    const only = trial && DRILLS[trial.drill];
    const [set, safe, take] = await Promise.all([
      setFor(level),
      only === "take" ? [] : drillFor("safe", usual),
      only === "safe" ? [] : drillFor("take", usual),
    ]);
    const ours = example ? [] : fromOwn(ownTasks(mine, OWN));
    const all = { cards: known, own: ours, set, safe, take, only, today };
    tasks = session(all);
    heading = "Today's practice";
  } else if (what === "own") {
    tasks = fromOwn(ownTasks(mine));
    if (example) for (const task of tasks) delete task.date;
    heading = example ? "The example player's blunders" : "Your own blunders, once more";
  } else if (drill) {
    const all = await drillFor(drill, usual);
    tasks = some(fresh(all, known), SESSION);
    heading = drill === "safe" ? "Is this piece safe there?" : "Should you take?";
  } else {
    tasks = some(fresh(await setFor(level), known), SESSION);
    heading = `Positions for ${level}`;
    if (Number(what)) await saveDiary({ ...before, level });
  }

  const cardOf = new Map(known.map((card) => [card.id, card]));
  return training(await tools(), {
    tasks,
    heading,
    answered(task, right) {
      if (example && task.kind === "own") return;
      const card = answered(task, right, today, cardOf.get(task.id));
      cardOf.set(card.id, card);
      void saveCard(card);
    },
    async end() {
      const now = await diary();
      const days = now.days.includes(today) ? now.days : [...now.days, today];
      const trial = now.trial && what === "today" ? trainedOnce(now.trial, today) : now.trial;
      await saveDiary({ ...now, days, trial });
      const left = dueNow([...cardOf.values()], today + 1).length;
      return [diaryLine(days, today), left && `${left} for tomorrow so far.`].filter(Boolean).join(" ");
    },
  });
}

/** Not practised yet, unless that leaves too few. */
function fresh<T extends Task>(tasks: T[], known: Card[]): T[] {
  const seen = new Set(known.map(({ id }) => id));
  const left = tasks.filter(({ id }) => !seen.has(id));
  return left.length >= SESSION ? left : tasks;
}
