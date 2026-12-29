/**
 * Scoring a player's games on this device while the visitor does something else. Finished games are
 * kept, so the next visit does not start from nothing.
 */
import { make } from "./dom.ts";
import { NO_ENGINE } from "./engine.ts";
import { idOf } from "./games.ts";
import type { Judges } from "./judge.ts";
import type { Bare } from "./score.ts";
import { type Progress, Scorer, type Waiting } from "./scorer.ts";
import type { Who } from "./sites.ts";
import { save } from "./store.ts";
import { judgedOf, type Kept, Library } from "./library.ts";
import type { Judged } from "./types.ts";

/** Shorter games end before the model has anything to say. */
const SHORTEST = 12;

export const worth = ({ moves }: Bare): boolean => moves.length >= SHORTEST;

export class Job {
  readonly who: Who;
  /** Grows while the job runs: the games it began with and every new one. */
  #library: Library;
  progress: Progress = { done: 0, total: 0, left: null, paused: false };
  over = false;
  trouble?: string;
  #scorer?: Scorer;
  #judges: Promise<Judges>;
  #change: (job: Job) => void;

  constructor(who: Who, start: Kept[], judges: Promise<Judges>, change: (job: Job) => void) {
    this.who = who;
    this.#library = new Library(start);
    this.#judges = judges;
    this.#change = change;
  }

  get kept(): Kept[] {
    return this.#library.all();
  }

  get judged(): Judged {
    return judgedOf(this.kept);
  }

  async run(games: Waiting[]): Promise<void> {
    const ready = async (pgn: string) => {
      const { decisions } = await (await this.#judges).judge(this.who.name, pgn);
      const game = { id: idOf(pgn), pgn, decisions };
      await save(this.who, [game]);
      this.#library.add(game);
    };
    this.#scorer = new Scorer(ready, (progress) => {
      this.progress = progress;
      this.#change(this);
    });
    try {
      await this.#scorer.run(games);
    } catch (error) {
      console.warn(error);
      this.trouble = NO_ENGINE;
    } finally {
      this.over = true;
      this.#judges.then((all) => all.stop()).catch(() => {});
      this.#change(this);
    }
  }

  pause = (): void => (this.progress.paused ? this.#scorer?.resume() : this.#scorer?.pause());
  stop = (): void => this.#scorer?.stop();
}

/** "about 3 minutes left", never to the second, because nobody can know that. */
export function timeLeft(seconds: number | null): string {
  if (seconds === null) return "working out how long it takes";
  if (seconds < 50) return "less than a minute left";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `about ${minutes} minute${minutes === 1 ? "" : "s"} left`;
  const hours = Math.round(minutes / 6) / 10;
  return `about ${hours} hour${hours === 1 ? "" : "s"} left`;
}

export function status({ progress: { done, total, left, paused }, over, trouble }: Job): string {
  if (trouble && over) return trouble;
  const so = `${done} of ${total} games scored`;
  if (over) return done === total ? `All ${total} games are scored.` : `Stopped. ${so}.`;
  return paused ? `Paused. ${so}.` : `${so}, ${timeLeft(left)}.`;
}

/** The strip that stays in sight on every page while a job runs. `shown` is how many games the
 * report on show has, and `renew` shows the rest. */
export function strip(job: Job, shown: number, renew: () => void, close: () => void): HTMLElement[] {
  const fresh = job.judged.games - shown;
  const button = (text: string, onclick: () => void, kind = "quiet") =>
    make("button", { type: "button", class: kind, onclick }, text);
  return [
    make("p", {}, status(job)),
    make(
      "div",
      { class: "row" },
      fresh > 0 && button(`Add ${fresh} to the report`, renew, "quiet strong"),
      !job.over && button(job.progress.paused ? "Go on" : "Pause", job.pause),
      job.over ? button("Close", close) : button("Stop", job.stop),
    ),
  ];
}
