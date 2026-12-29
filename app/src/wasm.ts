import type { Bare } from "./score.ts";
import type { Explained, Judged, Legal, Step } from "./types.ts";

interface Door {
  memory: WebAssembly.Memory;
  room(length: number): number;
  load(at: number, length: number): number;
  load_habits(at: number, length: number): number;
  ask(at: number, length: number): number;
}

/** A function that does nothing but add four numbers at a time, the newest thing this app needs. */
const FOUR_AT_A_TIME = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15,
  253, 98, 11,
]);

/** Whether this browser is new enough for the Rust code and the engine. */
export const canRun = (): boolean => WebAssembly.validate(FOUR_AT_A_TIME);

/** The Rust code: reading games, the model, legal moves and explanations. */
export class Rust {
  #door: Door;

  constructor(door: Door) {
    this.#door = door;
  }

  static async start(wasm: BufferSource): Promise<Rust> {
    const { instance } = await WebAssembly.instantiate(wasm, {});
    return new Rust(instance.exports as unknown as Door);
  }

  #put(bytes: Uint8Array): [number, number] {
    const at = this.#door.room(bytes.length);
    // The memory can move when it grows, so look it up again every time.
    new Uint8Array(this.#door.memory.buffer, at, bytes.length).set(bytes);
    return [at, bytes.length];
  }

  loadModel(bytes: Uint8Array): void {
    if (!this.#door.load(...this.#put(bytes))) throw new Error("The model file is damaged.");
  }

  /** The two small models of stage 5. Goes after `loadModel`. */
  loadHabits(bytes: Uint8Array): void {
    if (!this.#door.load_habits(...this.#put(bytes))) throw new Error("The habits file is damaged.");
  }

  #ask<T>(request: object): T {
    const at = this.#door.ask(...this.#put(new TextEncoder().encode(JSON.stringify(request))));
    const { buffer } = this.#door.memory;
    const length = new DataView(buffer).getUint32(at, true);
    return JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, at + 4, length))) as T;
  }

  games(player: string, pgn: string): Judged {
    return this.#ask({ do: "games", player, pgn });
  }

  /** Games without engine scores, as moves for the engine. */
  bare(pgn: string): Bare[] {
    return this.#ask({ do: "bare", pgn });
  }

  /** Every move of one game. */
  replay(pgn: string): Step[] {
    return this.#ask<Step[] | null>({ do: "replay", pgn }) ?? [];
  }

  moves(fen: string): Legal[] {
    return this.#ask<Legal[] | null>({ do: "moves", fen }) ?? [];
  }

  explain(question: {
    fen: string;
    played: string;
    best: string[];
    reply: string[];
    before?: number;
    after?: number;
    proof?: { wrong: string[] | null; missed: string[] | null };
  }): Explained | null {
    return this.#ask({ do: "explain", ...question });
  }
}
