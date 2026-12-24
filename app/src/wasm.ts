import type { Explained, Judged, Legal } from "./types.ts";

interface Door {
  memory: WebAssembly.Memory;
  room(length: number): number;
  load(at: number, length: number): number;
  ask(at: number, length: number): number;
}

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

  #ask<T>(request: object): T {
    const at = this.#door.ask(...this.#put(new TextEncoder().encode(JSON.stringify(request))));
    const { buffer } = this.#door.memory;
    const length = new DataView(buffer).getUint32(at, true);
    return JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, at + 4, length))) as T;
  }

  games(player: string, pgn: string): Judged {
    return this.#ask({ do: "games", player, pgn });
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
  }): Explained | null {
    return this.#ask({ do: "explain", ...question });
  }
}
