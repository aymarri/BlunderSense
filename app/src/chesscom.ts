/**
 * Fetches a player's games from chess.com. It hands them out month by month, so they are read one
 * month after the other, newest first, and rewritten the way Lichess writes games.
 */
import { beganAt, BrokeOff, open, tag, TRIES, type Wish } from "./games.ts";

const API = "https://api.chess.com/pub/player";

/** The parts of a game that matter here. */
export interface Game {
  url: string;
  pgn?: string;
  rules: string;
  rated: boolean;
  time_class: string;
  time_control: string;
}

const SPEEDS: Record<string, string> = { bullet: "Bullet", blitz: "Blitz", rapid: "Rapid" };
/** What to take over from chess.com's own lines. The others hold names or are of no use. */
const KEPT = ["UTCDate", "UTCTime", "White", "Black", "Result", "WhiteElo", "BlackElo", "ECO"];

/** ".../openings/Italian-Game-Two-Knights-Defense-4.Ng5" to "Italian Game Two Knights Defense". */
export const openingIn = (address: string): string =>
  (address.split("/").pop() ?? "")
    .replace(/-?\d.*$/, "")
    .replace(/\.{3}.*$/, "")
    .replaceAll("-", " ")
    .trim();

/** Null for games that do not count: unrated, other rules, daily, or without moves. */
export function asLichess({ url, pgn, rules, rated, ...game }: Game): string | null {
  const speed = SPEEDS[game.time_class];
  if (!pgn || !rated || rules !== "chess" || !speed) return null;
  const moves = pgn.slice(pgn.indexOf("\n\n")).trim();
  const [base, more = "0"] = game.time_control.split("+");
  const lines: [string, string | undefined][] = [
    ["Event", `Rated ${speed} game`],
    ["Site", url],
    ...KEPT.map((name): [string, string | undefined] => [name, tag(pgn, name)]),
    ["Opening", openingIn(tag(pgn, "ECOUrl") ?? "") || undefined],
    ["TimeControl", `${base}+${more}`],
  ];
  const head = lines.filter(([, value]) => value).map(([name, value]) => `[${name} "${value}"]`);
  return `${head.join("\n")}\n\n${moves}\n\n`;
}

/** Games, newest first, handed over in small batches. */
export async function* gamesOf(
  player: string,
  { most, since = 0, signal, wait, size = 6 }: Omit<Wish, "analysed" | "until">,
): AsyncGenerator<string[]> {
  const ask = async <T>(url: string): Promise<T> => {
    const missing = `chess.com has no player called ${player}. Check the spelling.`;
    const asked = { site: "chess.com", missing, signal, wait };
    for (let tries = 1; ; tries++) {
      const answer = await open(url, "application/json", asked);
      try {
        return await answer.json();
      } catch (error) {
        if (signal?.aborted) throw error;
        // A month arrives as a whole or not at all.
        if (!wait || tries > TRIES) {
          throw new BrokeOff("The download from chess.com broke off. Try again.");
        }
        await wait(2 * tries, "The download broke off.");
      }
    }
  };
  // Its addresses only know small letters.
  const { archives } = await ask<{ archives: string[] }>(
    `${API}/${encodeURIComponent(player.toLowerCase())}/games/archives`,
  );
  let left = most;
  for (const month of archives.reverse()) {
    // ".../2026/11" ends when December begins, and months count from 0 here.
    const [year, number] = month.split("/").slice(-2).map(Number);
    if (left <= 0 || Date.UTC(year, number) <= since) return;
    const { games } = await ask<{ games: Game[] }>(month.replace(/^http:/, "https:"));
    const found = games
      .reverse()
      .map(asLichess)
      .filter((pgn) => pgn !== null)
      .filter((pgn) => (beganAt(pgn) ?? since) >= since)
      .slice(0, left);
    left -= found.length;
    for (let i = 0; i < found.length; i += size) yield found.slice(i, i + size);
  }
}
