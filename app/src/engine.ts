/** Stockfish, running in the visitor's browser. */
import { at } from "./files.ts";
import { NEW_GAME, orders, readScore, type Score, winning } from "./score.ts";

export interface Look {
  /** Winning chances of the side to move, 0 to 1. */
  chance: number;
  line: string[];
  /** Positions looked at, which says how fast this device is. */
  nodes: number;
}

export function readInfo(text: string): Look | null {
  const score = readScore(text);
  if (!score) return null;
  const line = text.match(/ pv (.+)$/)?.[1].trim().split(" ") ?? [];
  const nodes = Number(text.match(/ nodes (\d+)/)?.[1] ?? 0);
  return { chance: winning(score), line, nodes };
}

export const NO_ENGINE =
  "The engine could not start here. Check your connection, then try again.";

/** The longest one search may take, in milliseconds. Only slow phones ever get there. */
const PATIENCE = 10_000;

/** An engine that says nothing for this long has crashed. Even slow phones speak up more often. */
const SILENCE = 60_000;

/** Loaded here and not in the engine's worker, where a failed download goes unnoticed. */
const programs = new Map<string, Promise<Blob>>();
function program(path: string): Promise<Blob> {
  const known = programs.get(path);
  if (known) return known;
  const loading = fetch(at(`${path}.wasm`)).then(async (answer) => {
    if (!answer.ok) throw new Error(`The engine is missing: error ${answer.status}.`);
    return new Blob([await answer.arrayBuffer()], { type: "application/wasm" });
  });
  programs.set(path, loading);
  // It may work the next time.
  loading.catch(() => programs.delete(path));
  return loading;
}

export class Engine {
  /** True once it has failed. It will not recover, but a new one may work. */
  dead = false;
  #worker?: Worker;
  #queue: Promise<unknown>;
  #hear: (line: string) => void = () => {};
  #fail: (error: Error) => void = () => {};
  #seen = new Map<string, Look>();

  /** `hash` is how many megabytes it may use to remember positions. */
  constructor(hash = 32, path = "engine/stockfish-19-lite-single") {
    this.#queue = this.#start(path, hash);
    this.#queue.catch(() => {});
  }

  async #start(path: string, hash: number): Promise<void> {
    try {
      const address = URL.createObjectURL(await program(path));
      this.#worker = new Worker(`${at(`${path}.js`)}#${encodeURIComponent(address)}`);
      this.#worker.onmessage = ({ data }) => typeof data === "string" && this.#hear(data);
      this.#worker.onerror = () => this.#die();
      await this.#talk(["uci", `setoption name Hash value ${hash}`, "isready"], (line) =>
        line === "readyok" ? true : undefined,
      );
      URL.revokeObjectURL(address);
    } catch (error) {
      this.#die();
      throw error;
    }
  }

  stop(): void {
    this.#die();
  }

  #die(): void {
    this.dead = true;
    this.#worker?.terminate();
    this.#fail(new Error("The engine stopped."));
  }

  #talk<T>(commands: string[], listen: (line: string) => T | undefined): Promise<T> {
    if (this.dead) return Promise.reject(new Error("The engine stopped."));
    let watch = 0;
    const talk = new Promise<T>((done, fail) => {
      const wait = () => {
        clearTimeout(watch);
        const since = Date.now();
        // A phone that slept in between stopped the engine too, so that does not count as silence.
        const slept = () => Date.now() - since > 1.5 * SILENCE;
        watch = window.setTimeout(() => (slept() ? wait() : this.#die()), SILENCE);
      };
      this.#fail = fail;
      this.#hear = (line) => {
        wait();
        const answer = listen(line);
        if (answer !== undefined) done(answer);
      };
      wait();
      for (const command of commands) this.#worker!.postMessage(command);
    });
    return talk.finally(() => clearTimeout(watch));
  }

  /** One talk at a time, the rest wait. */
  #next<T>(commands: string[], listen: (line: string) => T | undefined): Promise<T> {
    const talk = this.#queue.then(() => this.#talk(commands, listen));
    this.#queue = talk.catch(() => {});
    return talk;
  }

  /** Forgets the last game, so that a score never depends on what came before it. */
  newGame(): Promise<unknown> {
    return this.#next([NEW_GAME, "isready"], (line) => line === "readyok" || undefined);
  }

  /** The score after these moves for the side to move, always with the same number of nodes. */
  score(moves: string[], nodes: number): Promise<Score> {
    let last: Score = { kind: "cp", value: 0 };
    return this.#next(orders(moves, nodes), (line) => {
      last = readScore(line) ?? last;
      return line.startsWith("bestmove") ? last : undefined;
    });
  }

  /** The best line from a position. */
  look(fen: string, depth = 14): Promise<Look> {
    const key = `${depth} ${fen}`;
    const known = this.#seen.get(key);
    if (known) return Promise.resolve(known);
    let last: Look | null = null;
    const search = [NEW_GAME, `position fen ${fen}`, `go depth ${depth} movetime ${PATIENCE}`];
    return this.#next(search, (line) => {
      last = readInfo(line) ?? last;
      return line.startsWith("bestmove") ? (last ?? { chance: 0.5, line: [], nodes: 0 }) : undefined;
    }).then((look) => {
      this.#seen.set(key, look);
      return look;
    });
  }
}
