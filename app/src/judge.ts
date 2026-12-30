import { at } from "./files.ts";
import type { Judged } from "./types.ts";

export const file = async (name: string): Promise<ArrayBuffer> => {
  const answer = await fetch(at(name));
  if (!answer.ok) throw new Error(`Could not load ${name}.`);
  return answer.arrayBuffer();
};

/** Workers that share the games between them. */
export class Judges {
  #idle: Worker[] = [];
  #waiting: ((worker: Worker) => void)[] = [];
  #all: Worker[] = [];

  get size(): number {
    return this.#all.length;
  }

  /** One core stays free for the page itself. More than four would only cost memory. */
  static async start(
    count = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)),
  ): Promise<Judges> {
    const names = ["blundersense.wasm", "model.bin", "habits.bin"];
    const [wasm, model, habits] = await Promise.all(names.map(file));
    const judges = new Judges();
    const workers = Array.from(
      { length: count },
      () => new Worker(new URL("./judge.worker.ts", import.meta.url), { type: "module" }),
    );
    judges.#all = workers;
    judges.#idle = await Promise.all(
      workers.map(async (worker) => {
        await reply(worker, { wasm, model, habits });
        return worker;
      }),
    );
    return judges;
  }

  async judge(player: string, pgn: string): Promise<Judged> {
    const worker =
      this.#idle.pop() ?? (await new Promise<Worker>((take) => this.#waiting.push(take)));
    try {
      return (await reply(worker, { player, pgn })).judged!;
    } finally {
      const next = this.#waiting.shift();
      if (next) next(worker);
      else this.#idle.push(worker);
    }
  }

  stop(): void {
    for (const worker of this.#all) worker.terminate();
  }
}

function reply(worker: Worker, message: object): Promise<{ judged?: Judged }> {
  return new Promise((done, fail) => {
    worker.onmessage = ({ data }) => (data.error ? fail(new Error(data.error)) : done(data));
    worker.onerror = (event) => fail(new Error(event.message || "A worker stopped."));
    worker.postMessage(message);
  });
}
