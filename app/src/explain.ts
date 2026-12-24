/** Puts the engine's two lines and the Rust explainer together. */
import type { Engine } from "./engine.ts";
import type { Claim, Explained, Legal } from "./types.ts";
import type { Rust } from "./wasm.ts";

export interface Reason {
  /** Winning chances of the player with the best move, and after the move played. 0 to 1. */
  before: number;
  after: number;
  best: Legal | undefined;
  words: Explained | null;
}

export async function reasonFor(
  engine: Engine,
  rust: Rust,
  fen: string,
  played: string,
): Promise<Reason> {
  const legal = rust.moves(fen);
  const move = legal.find((m) => m.uci === played);
  if (!move) throw new Error(`${played} is not a legal move.`);
  const best = await engine.look(fen);
  const reply = move.over
    ? { chance: move.check ? 0 : 0.5, line: [] }
    : await engine.look(move.fen);
  const [before, after] = [best.chance, 1 - reply.chance];
  return {
    before,
    after,
    best: legal.find((m) => m.uci === best.line[0]),
    words: rust.explain({ fen, played, best: best.line, reply: reply.line, before, after }),
  };
}

export interface Stop {
  san: string;
  uci: string;
  fen: string;
}

/** The position after each move of a claim, so that it can be stepped through. */
export function stops(rust: Rust, fen: string, line: string[]): Stop[] {
  const found: Stop[] = [];
  let now = fen;
  for (const san of line) {
    const move = rust.moves(now).find((m) => m.san === san);
    if (!move) break;
    found.push({ san, uci: move.uci, fen: move.fen });
    now = move.fen;
  }
  return found;
}

/** What went wrong and what was missed, each with the position its line starts from. */
export function claims(
  words: Explained | null,
  fen: string,
  afterwards: string,
): { claim: Claim; from: string }[] {
  const found = [];
  if (words?.wrong) found.push({ claim: words.wrong, from: afterwards });
  if (words?.missed) found.push({ claim: words.missed, from: fen });
  return found;
}
