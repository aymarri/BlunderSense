/** Judges games as they arrive, while the page piles up the blunders that are found. */
import { byId, count } from "./dom.ts";
import { idOf, Problem, type Wait } from "./games.ts";
import { Judges } from "./judge.ts";
import { comparable } from "./level.ts";
import { judgedOf, type Kept, Library } from "./library.ts";
import { legend, Pile } from "./pile.ts";

export interface Reading {
  kept: Kept[];
  stopped: boolean;
  /** How many games arrived that were not here before. */
  fresh: number;
  /** Why games are missing, if some are. */
  trouble?: string;
}

/** Counts down on the page. Stopping ends the wait as well. */
export const waiting =
  (signal: AbortSignal): Wait =>
  (seconds, why) =>
    new Promise((done, fail) => {
      const until = Date.now() + seconds * 1000;
      const end = (settle: () => void) => {
        clearInterval(timer);
        signal.removeEventListener("abort", stop);
        for (const name of ["why", "countdown"]) byId(name).textContent = "";
        settle();
      };
      const stop = () => end(() => fail(signal.reason));
      const say = () => {
        // By the clock, because a phone with its screen off does not keep counting.
        const left = Math.ceil((until - Date.now()) / 1000);
        if (left <= 0) return end(done);
        byId("countdown").textContent = `Trying again in ${count(left, "second")}.`;
      };
      const timer = setInterval(say, 250);
      signal.addEventListener("abort", stop);
      byId("why").textContent = why;
      say();
    });

interface Task {
  player: string;
  /** Games that are judged already. */
  start: Kept[];
  source: (signal: AbortSignal, wait: Wait) => AsyncIterable<string[]>;
  /** Gets every batch as soon as it is judged. */
  ready?: (kept: Kept[]) => void;
}

export async function judge({ player, start, source, ready }: Task): Promise<Reading> {
  const library = new Library(start);
  const stop = new AbortController();
  const stopped = new Promise<void>((done) => stop.signal.addEventListener("abort", () => done()));
  byId("enough").onclick = () => stop.abort();
  const pile = new Pile(() => {}, true);
  pile.element.inert = true;
  byId("live").replaceChildren(pile.element, legend());
  const judges = Judges.start();
  let trouble: string | undefined;
  let fresh = 0;
  let timer = 0;
  const say = () => {
    timer = 0;
    const judged = judgedOf(library.all());
    const { decisions } = judged;
    const blunders = decisions.filter((d) => d.blunder).length;
    byId("so-far").textContent =
      `${count(start.length + fresh, "game")} judged, ${count(decisions.length, "decision")} ` +
      `looked at, ${count(blunders, "blunder")} found.`;
    pile.fill(comparable(judged).decisions);
  };
  say();
  const running = new Set<Promise<void>>();
  let failure: unknown;
  const take = async (games: string[]) => {
    const { decisions } = await (await judges).judge(player, games.join("\n"));
    if (stop.signal.aborted) return;
    const kept = games.map((pgn) => {
      const id = idOf(pgn);
      return { id, pgn, decisions: decisions.filter(({ game }) => game === id) };
    });
    for (const game of kept) library.add(game);
    ready?.(kept);
    fresh += games.length;
    // Often enough to look alive, and always once more after the last batch.
    timer ||= window.setTimeout(say, 150);
  };
  const work = async () => {
    try {
      for await (const games of source(stop.signal, waiting(stop.signal))) {
        if (stop.signal.aborted) return;
        if (!games.length) continue;
        const one: Promise<void> = take(games)
          .catch((error) => void (failure ??= error))
          .finally(() => running.delete(one));
        running.add(one);
        // The download may be faster than the judging. No need to hold all of it.
        if (running.size >= 12) await Promise.race(running);
      }
    } catch (error) {
      // What has arrived still counts, and so does what was here before.
      if (!(error instanceof Problem) || !(start.length + fresh + running.size)) throw error;
      trouble = error.message;
    }
    await Promise.all(running);
    if (failure) throw failure;
  };
  try {
    // Stopping has to work at once, whatever is still going on.
    await Promise.race([work(), stopped]);
  } catch (error) {
    if (!stop.signal.aborted) throw error;
  } finally {
    clearTimeout(timer);
    judges.then((all) => all.stop()).catch(() => {});
  }
  const kept = library.all();
  if (trouble && !judgedOf(kept).games) throw new Problem(trouble);
  return { kept, stopped: stop.signal.aborted, fresh, trouble };
}
