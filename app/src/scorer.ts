/**
 * Scores games with Stockfish on the visitor's own device, several at a time and in the order they
 * are given. It can be paused and stopped at any moment. What is finished stays finished.
 */
import { Engine } from "./engine.ts";
import { type Bare, HASH, scores, SETTING, withScores } from "./score.ts";

export interface Waiting {
  pgn: string;
  bare: Bare;
  /** Whose moves count. Only these get the second look. */
  side: "white" | "black";
}

export interface Progress {
  done: number;
  total: number;
  /** Seconds until the last game is done, once there is something to go by. */
  left: number | null;
  paused: boolean;
}

/** Thrown inside a game that is given up because of `stop`. */
class Stopped extends Error {}

/** Leaves room for the page and the rest of the phone. Every engine takes about 60 MB of memory. */
export function lanes(cores = navigator.hardwareConcurrency || 2): number {
  const { deviceMemory = 8 } = navigator as { deviceMemory?: number };
  return deviceMemory <= 2 ? 1 : Math.max(1, Math.min(3, cores - 2));
}

export class Scorer {
  #queue: Waiting[] = [];
  #done = 0;
  #total = 0;
  /** Half moves in all games, in the finished ones, and those looked at in the running ones. */
  #planned = 0;
  #finished = 0;
  #parts = new Map<Bare, number>();
  /** Milliseconds spent before the last pause, and when the current stretch began. */
  #busy = 0;
  #since: number | null = null;
  #stopped = false;
  #wake: (() => void)[] = [];
  #lock?: WakeLockSentinel;
  #ready: (pgn: string) => Promise<void>;
  #change: (progress: Progress) => void;
  #lanes: number;

  /** `ready` gets every finished game, `change` hears about everything. */
  constructor(
    ready: (pgn: string) => Promise<void>,
    change: (progress: Progress) => void,
    count = lanes(),
  ) {
    this.#ready = ready;
    this.#change = change;
    this.#lanes = count;
  }

  get progress(): Progress {
    const spent = this.#busy + (this.#since === null ? 0 : performance.now() - this.#since);
    const reached = [...this.#parts.values()].reduce((sum, part) => sum + part, this.#finished);
    return {
      done: this.#done,
      total: this.#total,
      left: reached ? (spent / 1000 / reached) * (this.#planned - reached) : null,
      paused: this.#since === null,
    };
  }

  /** Ends when every game is scored or `stop` is called. Fails when the engine does not work. */
  async run(games: Waiting[]): Promise<void> {
    this.#queue = [...games];
    this.#total = games.length;
    this.#planned = games.reduce((sum, { bare }) => sum + bare.moves.length, 0);
    this.#since = performance.now();
    document.addEventListener("visibilitychange", this.#stayAwake);
    this.#stayAwake();
    this.#change(this.progress);
    try {
      const count = Math.min(this.#lanes, games.length);
      await Promise.all(Array.from({ length: count }, () => this.#lane()));
    } catch (error) {
      this.stop();
      throw error;
    } finally {
      document.removeEventListener("visibilitychange", this.#stayAwake);
      this.pause();
    }
  }

  pause(): void {
    if (this.#since === null) return;
    this.#busy += performance.now() - this.#since;
    this.#since = null;
    void this.#lock?.release();
    this.#lock = undefined;
    this.#change(this.progress);
  }

  resume(): void {
    if (this.#since !== null || this.#stopped) return;
    this.#since = performance.now();
    this.#stayAwake();
    for (const go of this.#wake.splice(0)) go();
    this.#change(this.progress);
  }

  stop(): void {
    this.#stopped = true;
    for (const go of this.#wake.splice(0)) go();
  }

  /** A phone that locks its screen also stops the engine. */
  #stayAwake = (): void => {
    if (document.visibilityState !== "visible" || this.#since === null || this.#stopped) return;
    // Not every browser has this, and saving power may forbid it. Then the visitor has to tap.
    navigator.wakeLock?.request("screen").then(
      (lock) => {
        if (this.#since === null || this.#stopped) void lock.release();
        else this.#lock = lock;
      },
      () => {},
    );
  };

  async #lane(): Promise<void> {
    let engine = new Engine(HASH);
    try {
      for (let next = this.#queue.shift(); next; next = this.#queue.shift()) {
        const { pgn, bare, side } = next;
        const attempt = async () => {
          this.#parts.set(bare, 0);
          await engine.newGame();
          const look = (moves: string[], nodes: number) => this.#look(engine, bare, moves, nodes);
          return scores(bare, look, SETTING, side);
        };
        const found = await attempt().catch((error) => {
          if (error instanceof Stopped || !engine.dead) throw error;
          // One crash can happen. A second one in the same game means it does not work here.
          engine = new Engine(HASH);
          return attempt();
        });
        const text = withScores(pgn, found);
        if (text) await this.#ready(text);
        this.#parts.delete(bare);
        this.#finished += bare.moves.length;
        this.#done++;
        this.#change(this.progress);
      }
    } catch (error) {
      if (!(error instanceof Stopped)) throw error;
    } finally {
      engine.stop();
    }
  }

  async #look(engine: Engine, bare: Bare, moves: string[], nodes: number) {
    if (this.#since === null && !this.#stopped) {
      await new Promise<void>((go) => this.#wake.push(go));
    }
    if (this.#stopped) throw new Stopped();
    const score = await engine.score(moves, nodes);
    this.#parts.set(bare, Math.min(bare.moves.length, (this.#parts.get(bare) ?? 0) + 1));
    return score;
  }
}
