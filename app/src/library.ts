/** A player's games on this device, together with what was found in them. */
import { beganAt, colourOf, tag } from "./games.ts";
import { type Blunder, type Decision, isBlunder, type Judged } from "./types.ts";

/** What the player of the example report is called in its games. */
export const EXAMPLE = "Example";

export interface Kept {
  id: string;
  pgn: string;
  decisions: Decision[];
}

export const judgedOf = (kept: Kept[]): Judged => ({
  games: kept.filter((k) => k.decisions.length).length,
  decisions: kept.flatMap((k) => k.decisions),
});

/** The engine on this device scored it, not the chess site. */
export const isOwn = (pgn: string): boolean => tag(pgn, "Annotator") === "BlunderSense";

/** Games by the site's name for them. When a game is there twice, the scores of the site count. */
export class Library {
  #games = new Map<string, Kept>();

  constructor(games: Kept[] = []) {
    for (const game of games) this.add(game);
  }

  has = (id: string): boolean => this.#games.has(id);

  add(game: Kept): void {
    const before = this.#games.get(game.id);
    if (before && !isOwn(before.pgn) && isOwn(game.pgn)) return;
    this.#games.set(game.id, game);
  }

  /** From the oldest to the newest. The example games only know the day, so their number decides. */
  all(): Kept[] {
    return [...this.#games.values()].sort(
      (a, b) => began(a) - began(b) || a.id.localeCompare(b.id, "en", { numeric: true }),
    );
  }
}

export const began = ({ pgn }: Kept): number => beganAt(pgn) ?? 0;

export type Result = "won" | "lost" | "drew";

/** One game the way the list shows it. */
export interface Entry {
  kept: Kept;
  began: number;
  white: boolean;
  result: Result;
  speed: Decision["speed"];
  rating: number;
  against: number;
  opening: string;
  blunders: Blunder[];
  /** Blunders a typical player would have made. Null when nobody knows. */
  expected: number | null;
}

/** An entry that can be compared with other players. */
export type Fair = Entry & { expected: number };

export const isFair = (entry: Entry): entry is Fair => entry.expected !== null;

/** Null for games that gave nothing to judge. */
export function entryOf(kept: Kept, player: string): Entry | null {
  const { pgn, decisions } = kept;
  if (!decisions.length) return null;
  const white = colourOf(pgn, player) === "white";
  const result = tag(pgn, "Result");
  const elo = (side: string) => Number(tag(pgn, `${side}Elo`) ?? 0);
  return {
    kept,
    began: began(kept),
    white,
    result: result === "1/2-1/2" ? "drew" : (result === "1-0") === white ? "won" : "lost",
    speed: decisions[0].speed,
    rating: elo(white ? "White" : "Black"),
    against: elo(white ? "Black" : "White"),
    opening: family(tag(pgn, "Opening") ?? ""),
    blunders: decisions.filter(isBlunder),
    expected: decisions[0].apart ? null : decisions.reduce((sum, d) => sum + d.chance, 0),
  };
}

/** "Sicilian Defense: Najdorf Variation" to "Sicilian Defense". chess.com has no colon there. */
export function family(opening: string): string {
  const name = opening.split(":")[0].trim();
  const kind = /^.*?\b(Defen[cs]e|Opening|Game|Gambit|Countergambit|Attack|System)\b/;
  return name.match(kind)?.[0] ?? (name === "?" ? "" : name);
}
