/** Fetches a player's analysed games from Lichess. */

export const MOST_GAMES = 300;
export const LICHESS = "https://lichess.org";

/** Where this device remembers the last name. */
export const REMEMBER = "blundersense-player";

/** Something the visitor should read. Its message is shown as it is. */
export class Problem extends Error {}

/** The connection broke while games were arriving, so asking for the rest may work. */
export class BrokeOff extends Problem {}

/** Waits this many seconds and tells the visitor why. It rejects when they would rather stop. */
export type Wait = (seconds: number, why: string) => Promise<void>;

/** What Lichess asks for when it does not say how long: "wait a full minute". */
const A_MINUTE = 60;
/** How often to try again before giving up. */
const TRIES = 3;

export const validName = (name: string): boolean => /^[a-z0-9][a-z0-9_-]{1,29}$/i.test(name);

/** The name in whatever was typed or pasted: a name, "@name" or a link to a profile. */
export const nameIn = (text: string): string =>
  text.trim().replace(/^(https?:\/\/)?(www\.)?lichess\.org\/@\/([^/?#]*).*$/i, "$3").replace(/^@/, "");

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

/** Splits text that arrives in pieces into whole games. */
export class Splitter {
  #rest = "";

  add(text: string): string[] {
    this.#rest += text;
    const games: string[] = [];
    let cut: number;
    while ((cut = this.#rest.indexOf("\n[Event ", 1)) >= 0) {
      games.push(this.#rest.slice(0, cut + 1));
      this.#rest = this.#rest.slice(cut + 1);
    }
    return games;
  }

  end(): string[] {
    const last = this.#rest;
    this.#rest = "";
    return last.trim() ? [last] : [];
  }
}

/** How long a "too many requests" answer asks to wait: seconds, or a date. */
export function secondsToWait(asked: string | null, now = Date.now()): number {
  if (!asked) return A_MINUTE;
  const seconds = /^\d+$/.test(asked.trim()) ? Number(asked) : (Date.parse(asked) - now) / 1000;
  return Number.isFinite(seconds) ? Math.max(1, Math.ceil(seconds)) : A_MINUTE;
}

/** Without `wait`, a busy Lichess is a problem at once. */
async function open(
  url: string,
  player: string,
  signal?: AbortSignal,
  wait?: Wait,
): Promise<Response> {
  for (let tries = 1; ; tries++) {
    let answer: Response;
    try {
      answer = await fetch(url, { headers: { Accept: "application/x-chess-pgn" }, signal });
    } catch (error) {
      if (signal?.aborted) throw error;
      if (globalThis.navigator?.onLine === false) {
        throw new Problem("You are offline. Connect to the internet and try again.");
      }
      throw new Problem(
        "Could not reach Lichess. It may be down, or something on your side blocks it. " +
          "Try again in a moment.",
      );
    }
    if (answer.ok) return answer;
    if (answer.status === 404) {
      throw new Problem(`Lichess has no player called ${player}. Check the spelling.`);
    }
    if (answer.status !== 429) {
      throw new Problem(`Lichess answered with error ${answer.status}. Try again later.`);
    }
    if (!wait || tries > TRIES) {
      throw new Problem("Lichess is busy with too many requests. Try again in a few minutes.");
    }
    // Browsers only show this header when the site allows it, so there is a default.
    const seconds = secondsToWait(answer.headers.get("retry-after"));
    await wait(seconds, "Lichess has had too many requests and asks us to wait.");
  }
}

const tag = (game: string, name: string): string | undefined =>
  game.match(new RegExp(`^\\[${name} "(.*)"\\]`, "m"))?.[1];

/** When a game began, in milliseconds. */
export function beganAt(game: string): number | null {
  const [date, time] = [tag(game, "UTCDate"), tag(game, "UTCTime")];
  return (date && time && Date.parse(`${date.replaceAll(".", "-")}T${time}Z`)) || null;
}

/**
 * Every analysed game, newest first, handed over in small batches while the download is still
 * running. When it breaks off, it asks for the games that are still missing.
 */
export async function* analysedGames(
  player: string,
  signal?: AbortSignal,
  wait?: Wait,
  size = 6,
): AsyncGenerator<string[]> {
  const seen = new Set<string | undefined>();
  let until: number | undefined;
  for (let breaks = 1; ; breaks++) {
    const url = address(player, true, MOST_GAMES - seen.size, until);
    const answer = await open(url, player, signal, wait);
    try {
      for await (const games of batches(answer, size)) {
        // Asking again overlaps by one game, because times are only exact to the second.
        const fresh = games.filter((game) => !seen.has(tag(game, "Site")));
        for (const game of fresh) seen.add(tag(game, "Site"));
        const oldest = beganAt(games[games.length - 1]);
        if (oldest) until = oldest + 1000;
        if (fresh.length) yield fresh;
      }
      return;
    } catch (error) {
      if (!(error instanceof BrokeOff) || signal?.aborted || !wait || breaks > TRIES) throw error;
      if (seen.size >= MOST_GAMES) return;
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

/** The rating in someone's last game, for players who have nothing analysed. Only nice to have. */
export async function lastRating(player: string): Promise<number | null> {
  try {
    const answer = await open(address(player, false, 1), player);
    return ratingIn(await answer.text(), player);
  } catch {
    return null;
  }
}

export function ratingIn(game: string, player: string): number | null {
  for (const side of ["White", "Black"]) {
    if (tag(game, side)?.toLowerCase() === player.toLowerCase()) {
      return Number(tag(game, `${side}Elo`)) || null;
    }
  }
  return null;
}
