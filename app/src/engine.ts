/** Stockfish, running in the visitor's browser. */

export interface Look {
  /** Winning chances of the side to move, 0 to 1. */
  chance: number;
  line: string[];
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
  return { chance: winning(score[1], Number(score[2])), line };
}

export class Engine {
  #worker: Worker;
  #queue: Promise<unknown> = Promise.resolve();
  #hear: (line: string) => void = () => {};
  #fail: (error: Error) => void = () => {};
  #seen = new Map<string, Look>();

  constructor(path = "engine/stockfish-19-lite-single.js") {
    this.#worker = new Worker(path);
    this.#worker.onmessage = ({ data }) => typeof data === "string" && this.#hear(data);
    this.#worker.onerror = () => this.#fail(new Error("The engine could not start."));
    this.#queue = this.#talk(["uci", "setoption name Hash value 32", "isready"], (line) =>
      line === "readyok" ? true : undefined,
    );
    this.#queue.catch(() => {});
  }

  #talk<T>(commands: string[], listen: (line: string) => T | undefined): Promise<T> {
    return new Promise((done, fail) => {
      this.#fail = fail;
      this.#hear = (line) => {
        const answer = listen(line);
        if (answer !== undefined) done(answer);
      };
      for (const command of commands) this.#worker.postMessage(command);
    });
  }

  /** The best line from a position. One search at a time, the rest wait. */
  look(fen: string, depth = 14): Promise<Look> {
    const key = `${depth} ${fen}`;
    const known = this.#seen.get(key);
    if (known) return Promise.resolve(known);
    const search = this.#queue.then(() => {
      let last: Look | null = null;
      const orders = ["ucinewgame", `position fen ${fen}`, `go depth ${depth}`];
      return this.#talk(orders, (line) => {
        last = readInfo(line) ?? last;
        return line.startsWith("bestmove") ? (last ?? { chance: 0.5, line: [] }) : undefined;
      });
    });
    this.#queue = search.catch(() => {});
    return search.then((look) => {
      this.#seen.set(key, look);
      return look;
    });
  }
}
