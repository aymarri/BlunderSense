/** Fetches a player's games from Lichess. */
import { beganAt, BrokeOff, idOf, MOST_GAMES, open, Splitter, TRIES, type Wish } from "./games.ts";

export const LICHESS = "https://lichess.org";

/** `until` is a time in milliseconds: only games that began before it. */
export function address(
  player: string,
  analysed = true,
  max = MOST_GAMES,
  until?: number,
): string {
  const query = new URLSearchParams({
    max: String(max),
    rated: "true",
    perfType: "bullet,blitz,rapid",
    clocks: "true",
    evals: "true",
    opening: "false",
  });
  if (analysed) query.set("analysed", "true");
  if (until) query.set("until", String(until));
  return `${LICHESS}/api/games/user/${encodeURIComponent(player)}?${query}`;
}

/**
 * Games, newest first, handed over in small batches while the download is still running. When it
 * breaks off, it asks for the games that are still missing.
 */
export async function* gamesOf(
  player: string,
  { analysed, most, signal, wait, size = 6 }: Wish,
): AsyncGenerator<string[]> {
  const seen = new Set<string>();
  let until: number | undefined;
  for (let breaks = 1; ; breaks++) {
    const url = address(player, analysed, most - seen.size, until);
    const answer = await open(url, "application/x-chess-pgn", {
      site: "Lichess",
      missing: `Lichess has no player called ${player}. Check the spelling.`,
      signal,
      wait,
    });
    try {
      for await (const games of batches(answer, size)) {
        // Asking again overlaps by one game, because times are only exact to the second.
        const fresh = games.filter((game) => !seen.has(idOf(game)));
        for (const game of fresh) seen.add(idOf(game));
        const oldest = beganAt(games[games.length - 1]);
        if (oldest) until = oldest + 1000;
        if (fresh.length) yield fresh;
      }
      return;
    } catch (error) {
      if (!(error instanceof BrokeOff) || signal?.aborted || !wait || breaks > TRIES) throw error;
      if (seen.size >= most) return;
      await wait(2 * breaks, "The download broke off.");
    }
  }
}

export async function* batches(answer: Response, size: number): AsyncGenerator<string[]> {
  const splitter = new Splitter();
  let ready: string[] = [];
  if (!answer.body) return;
  // Decoding by hand: a TextDecoderStream drops text that has arrived when the connection breaks.
  const reader = answer.body.getReader();
  const decoder = new TextDecoder();
  while (true) {
    const part = await reader.read().catch(() => null);
    if (part) ready.push(...splitter.add(decoder.decode(part.value, { stream: !part.done })));
    if (part?.done) ready.push(...splitter.end());
    // Whole games count even when the rest never comes. Half a game does not.
    while (ready.length >= size || ((!part || part.done) && ready.length)) {
      yield ready.slice(0, size);
      ready = ready.slice(size);
    }
    if (!part) throw new BrokeOff("The download from Lichess broke off. Try again.");
    if (part.done) return;
  }
}
