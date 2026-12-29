/** What the Rust code answers. The Rust side of these is extractor/src/web.rs. */

export interface Decision {
  game: string;
  /** 20261130 */
  date: number;
  /** Half moves played before this one. */
  ply: number;
  white: boolean;
  rating: number;
  /** What that rating means on Lichess. Only for games from chess.com. */
  strength?: number;
  /** Nobody knows what that rating means for the model, so `chance` means nothing here. */
  apart?: boolean;
  speed: "bullet" | "blitz" | "rapid";
  /** Seconds left on the clock. */
  clock: number;
  /** Winning chances before the move, and how much of them it threw away. Both 0 to 1. */
  before: number;
  lost: number;
  /** Chance that a typical player of this rating blunders here. */
  chance: number;
  blunder: boolean;
  /** 0 for the first ten moves, 2 for endgames, 1 for everything between. */
  phase: 0 | 1 | 2;
  /** The scores come from the engine on this device, not from Lichess. */
  own?: boolean;
  /** The opponent went wrong with their last move (1), or with the one before (2). */
  gift?: 1 | 2;
}

/** Only blunders are looked at again, so only they come with their position. */
export interface Blunder extends Decision {
  blunder: true;
  /**
   * The two themes that passed stage 5: a bad square, and a wrong capture. How likely each was in
   * this position, and whether it happened.
   */
  habits?: [number, boolean][];
  fen: string;
  played: string;
  san: string;
}

export const isBlunder = (d: Decision): d is Blunder => d.blunder;

export interface Judged {
  games: number;
  decisions: Decision[];
}

export interface Legal {
  uci: string;
  san: string;
  fen: string;
  check: boolean;
  over: boolean;
}

/** One half move of a game that is looked through. */
export interface Step {
  uci: string;
  san: string;
  /** The position after it. */
  fen: string;
  /** White's winning chances after it, and seconds left. */
  win: number | null;
  clock: number | null;
}

export interface Claim {
  kind: string;
  /** One short sentence. */
  text: string;
  /** More about it, for those who ask why. */
  detail?: string | null;
  /** The moves that prove it, in SAN. */
  line: string[];
  squares: string[];
}

export interface Explained {
  played: string;
  best: string | null;
  wrong?: Claim | null;
  missed?: Claim | null;
  /** What the better move does about it. */
  cure?: string | null;
  /** Positions to look at first, when more could be said about them. */
  look?: { wrong?: string | null; missed?: string | null };
}
