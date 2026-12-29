/** Puts the engine's two lines and the Rust explainer together. */
import type { Engine } from "./engine.ts";
import type { Claim, Explained, Legal } from "./types.ts";
import type { Rust } from "./wasm.ts";

export interface Reason {
  /** Winning chances of the player with the best move, and after the move played. 0 to 1. */
  before: number;
  after: number;
  best: Legal | undefined;
  /** How the opponent goes on after the move played. */
  reply: string[];
  words: Explained | null;
}

/** Moves within this much of the best one are right too. Same as in stage 3. */
export const AS_GOOD = 0.05;

/** Deep enough for the words to hold up. Tested in reports/explanations. */
const DEPTH = 16;

/** What a wrong move costs, when there is nothing simpler to say about it. */
export function costOf({ before, after }: Pick<Reason, "before" | "after">): string {
  // The set was checked by a slower search, which can see more than the engine in the browser.
  if (before - after <= AS_GOOD) {
    return "The small engine in this app sees little wrong with it, but a deeper search found something clearly better.";
  }
  const [from, to] = [before, after].map((c) => Math.round(100 * c));
  return `Your winning chances would go from ${from}% to ${to}%.`;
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
  const best = await engine.look(fen, DEPTH);
  const reply = move.over
    ? { chance: move.check ? 0 : 0.5, line: [], nodes: 0 }
    : await engine.look(move.fen, DEPTH);
  const [before, after] = [best.chance, 1 - reply.chance];
  const question = { fen, played, best: best.line, reply: reply.line, before, after };
  let words = rust.explain(question);
  // Some reasons are only said when a look from a little further on agrees.
  const wanted = words?.look;
  if (wanted?.wrong || wanted?.missed) {
    const from = async (place?: string | null) =>
      place ? (await engine.look(place, DEPTH)).line : null;
    const proof = { wrong: await from(wanted.wrong), missed: await from(wanted.missed) };
    words = rust.explain({ ...question, proof });
  }
  return {
    before,
    after,
    best: legal.find((m) => m.uci === best.line[0]),
    reply: reply.line,
    words,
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
