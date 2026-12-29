/**
 * Gives a game the engine scores it is missing, in the same form as Lichess writes them, so that
 * everything after this treats both kinds the same.
 *
 * Every position gets a fixed number of nodes and never a fixed time. A slow phone then needs
 * longer but finds the same blunders. reports/own-scores tests these settings, using this file.
 */

/** The moves of a game without scores, as the Rust code lists them. */
export interface Bare {
  id: string;
  moves: string[];
  /** The last move ended the game. */
  over: boolean;
}

/** From White's side: centipawns, or moves to mate. */
export interface Score {
  kind: "cp" | "mate";
  value: number;
}

/** Reads one "info" line. Scores that are only a bound are not a result yet. */
export function readScore(line: string): Score | null {
  if (/\b(lower|upper)bound\b/.test(line)) return null;
  const score = line.match(/^info .*\bscore (cp|mate) (-?\d+)/);
  return score && { kind: score[1] as Score["kind"], value: Number(score[2]) };
}

/** Scores the position after these moves, from the side to move. */
export type Search = (moves: string[], nodes: number) => Promise<Score>;

export interface Setting {
  /** Nodes for every position. */
  nodes: number;
  /** Nodes for a second look at both sides of a move that loses between `low` and `high`. */
  again: number;
  low: number;
  high: number;
  /** From the last position to the first, so that the engine already knows what comes next. */
  backwards: boolean;
  /** What to multiply centipawns with. This engine's numbers are smaller than those on Lichess. */
  scale: number;
}

/** Chosen in reports/own-scores: the cheapest that is close enough to Lichess. */
export const SETTING: Setting = {
  nodes: 10_000,
  again: 80_000,
  low: 0.1,
  high: 0.35,
  backwards: true,
  scale: 1.17,
};

/** Megabytes that an engine may use to remember positions. */
export const HASH = 16;

/** The model starts at half move 10 and wants to know what the two moves before it lost. */
const FIRST = 7;

/** Winning chances from a score, the same curve as Lichess and picks.py. Mates count as 1000. */
export function winning({ kind, value }: Score): number {
  const points = kind === "mate" ? (value > 0 ? 1000 : -1000) : value;
  return 1 / (1 + Math.exp(-0.00368208 * Math.min(1000, Math.max(-1000, points))));
}

/** What an engine is told before each game and for each position. */
export const NEW_GAME = "ucinewgame";
export const orders = (moves: string[], nodes: number): string[] => [
  `position startpos moves ${moves.join(" ")}`,
  `go nodes ${nodes}`,
];

/**
 * The score after every half move, or null where none is needed. `side` says whose moves get the
 * second look.
 */
export async function scores(
  game: Bare,
  search: Search,
  setting: Setting,
  side: "white" | "black" | "both" = "both",
): Promise<(Score | null)[]> {
  const found: (Score | null)[] = game.moves.map(() => null);
  const last = game.moves.length - (game.over ? 2 : 1);
  const look = async (ply: number, nodes: number) => {
    const { kind, value } = await search(game.moves.slice(0, ply + 1), nodes);
    const size = kind === "cp" ? Math.round(value * setting.scale) : value;
    // After an even half move Black is to move, and engines speak for the side to move.
    found[ply] = { kind, value: ply % 2 ? size : -size || 0 };
  };
  const plies = Array.from({ length: Math.max(0, last - FIRST + 1) }, (_, i) => FIRST + i);
  if (setting.backwards) plies.reverse();
  for (const ply of plies) await look(ply, setting.nodes);
  if (!setting.again) return found;

  const deeper = new Set<number>();
  for (const ply of plies) {
    const [before, after] = [found[ply - 1], found[ply]];
    const white = ply % 2 === 0;
    if (!before || !after || side === (white ? "black" : "white")) continue;
    const lost = (winning(before) - winning(after)) * (white ? 1 : -1);
    if (lost > setting.low && lost < setting.high) deeper.add(ply).add(ply - 1);
  }
  for (const ply of plies) if (deeper.has(ply)) await look(ply, setting.again);
  return found;
}

export const written = ({ kind, value }: Score): string =>
  kind === "mate" ? `#${value}` : (value / 100).toFixed(2);

/** Tells the Rust code whose scores these are, because the two kinds are not quite the same. */
const SIGNED = '[Annotator "BlunderSense"]';

/** Puts the scores next to the clock times. Null when the two do not line up. */
export function withScores(pgn: string, found: (Score | null)[]): string | null {
  let ply = 0;
  const text = pgn.replace(/\[%clk /g, (clock) => {
    const score = found[ply++];
    return score ? `[%eval ${written(score)}] ${clock}` : clock;
  });
  return ply === found.length ? text.replace("\n", `\n${SIGNED}\n`) : null;
}
