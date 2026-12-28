/** Stockfish, running in the visitor's browser. */

export interface Look {
  /** Winning chances of the side to move, 0 to 1. */
  chance: number;
  line: string[];
  /** Positions looked at, which says how fast this device is. */
  nodes: number;
}

/** Same curve as Lichess and as picks.py: centipawns to winning chances. A mate counts as 1000. */
export function winning(kind: string, value: number): number {
  const points = kind === "mate" ? (value > 0 ? 1000 : -1000) : value;
  return 1 / (1 + Math.exp(-0.00368208 * Math.min(1000, Math.max(-1000, points))));
}

/** Reads one "info" line. Scores that are only a bound are not a result yet. */
export function readInfo(text: string): Look | null {
  const score = text.match(/^info .*\bscore (cp|mate) (-?\d+)/);
  if (!score || /\b(lower|upper)bound\b/.test(text)) return null;
  const line = text.match(/ pv (.+)$/)?.[1].trim().split(" ") ?? [];
  const nodes = Number(text.match(/ nodes (\d+)/)?.[1] ?? 0);
  return { chance: winning(score[1], Number(score[2])), line, nodes };
}

export const NO_ENGINE =
  "The engine could not start here. Check your connection, then try again.";

/** The longest one search may take, in milliseconds. Only slow phones ever get there. */
const PATIENCE = 10_000;

/** An engine that says nothing for this long has crashed. Even slow phones speak up more often. */
const SILENCE = 60_000;

export class Engine {
  /** True once it has failed. It will not recover, but a new one may work. */
  dead = false;
  #worker?: Worker;
  #queue: Promise<unknown>;
  #hear: (line: string) => void = () => {};
  #fail: (error: Error) => void = () => {};
  #seen = new Map<string, Look>();

  constructor(path = "engine/stockfish-19-lite-single") {
    this.#queue = this.#start(path);
    this.#queue.catch(() => {});
  }

  /** Loads the engine here and not in its worker, where a failed download goes unnoticed. */
  async #start(path: string): Promise<void> {
    try {
      const answer = await fetch(`${path}.wasm`);
      if (!answer.ok) throw new Error(`The engine is missing: error ${answer.status}.`);
      const bytes = new Blob([await answer.arrayBuffer()], { type: "application/wasm" });
      const address = URL.createObjectURL(bytes);
      this.#worker = new Worker(`${path}.js#${encodeURIComponent(address)}`);
      this.#worker.onmessage = ({ data }) => typeof data === "string" && this.#hear(data);
      this.#worker.onerror = () => this.#die();
      await this.#talk(["uci", "setoption name Hash value 32", "isready"], (line) =>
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
        watch = window.setTimeout(() => this.#die(), SILENCE);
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

  /** The best line from a position. One search at a time, the rest wait. */
  look(fen: string, depth = 14): Promise<Look> {
    const key = `${depth} ${fen}`;
    const known = this.#seen.get(key);
    if (known) return Promise.resolve(known);
    const search = this.#queue.then(() => {
      let last: Look | null = null;
      const orders = ["ucinewgame", `position fen ${fen}`, `go depth ${depth} movetime ${PATIENCE}`];
      return this.#talk(orders, (line) => {
        last = readInfo(line) ?? last;
        return line.startsWith("bestmove") ? (last ?? { chance: 0.5, line: [], nodes: 0 }) : undefined;
      });
    });
    this.#queue = search.catch(() => {});
    return search.then((look) => {
      this.#seen.set(key, look);
      return look;
    });
  }
}
