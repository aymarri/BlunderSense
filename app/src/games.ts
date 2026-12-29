/** What both chess sites have in common: asking them for games, and reading the first lines of one. */

export const MOST_GAMES = 300;

/** Something the visitor should read. Its message is shown as it is. */
export class Problem extends Error {}

/** The connection broke while games were arriving, so asking for the rest may work. */
export class BrokeOff extends Problem {}

/** Waits this many seconds and tells the visitor why. It rejects when they would rather stop. */
export type Wait = (seconds: number, why: string) => Promise<void>;

export interface Wish {
  /** Only games that the site has analysed. */
  analysed: boolean;
  most: number;
  /** Only games that began after or before this, in milliseconds. */
  since?: number;
  until?: number;
  signal?: AbortSignal;
  wait?: Wait;
  size?: number;
}

/** What a site means when it does not say how long: Lichess asks for "a full minute". */
const A_MINUTE = 60;
/** How often to try again before giving up. */
export const TRIES = 3;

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

interface Asked {
  site: string;
  /** What to say when there is nothing at this address. */
  missing: string;
  signal?: AbortSignal;
  /** Without it, a busy site is a problem at once. */
  wait?: Wait;
}

/** Asks a chess site for something, with a plain reason when that fails. */
export async function open(
  url: string,
  accept: string,
  { site, missing, signal, wait }: Asked,
): Promise<Response> {
  for (let tries = 1; ; tries++) {
    let answer: Response;
    try {
      answer = await fetch(url, { headers: { Accept: accept }, signal });
    } catch (error) {
      if (signal?.aborted) throw error;
      if (globalThis.navigator?.onLine === false) {
        throw new Problem("You are offline. Connect to the internet and try again.");
      }
      throw new Problem(
        `Could not reach ${site}. It may be down, or something on your side blocks it. ` +
          "Try again in a moment.",
      );
    }
    if (answer.ok) return answer;
    if (answer.status === 404) throw new Problem(missing);
    if (answer.status !== 429) {
      throw new Problem(`${site} answered with error ${answer.status}. Try again later.`);
    }
    if (!wait || tries > TRIES) {
      throw new Problem(`${site} is busy with too many requests. Try again in a few minutes.`);
    }
    // Browsers only show this header when the site allows it, so there is a default.
    const seconds = secondsToWait(answer.headers.get("retry-after"));
    await wait(seconds, `${site} has had too many requests and asks us to wait.`);
  }
}

export const tag = (game: string, name: string): string | undefined =>
  game.match(new RegExp(`^\\[${name} "(.*)"\\]`, "m"))?.[1];

/** When a game began, in milliseconds. The example games only know the day. */
export function beganAt(game: string): number | null {
  const [date, time = "00:00:00"] = [tag(game, "UTCDate"), tag(game, "UTCTime")];
  return (date && Date.parse(`${date.replaceAll(".", "-")}T${time}Z`)) || null;
}

/** The site's own name for a game: the end of its address. */
export const idOf = (game: string): string => tag(game, "Site")?.split("/").pop() ?? "";

/** Which side a player had. Names are the same in capitals and small letters. */
export function colourOf(pgn: string, player: string): "white" | "black" {
  const white = tag(pgn, "White") ?? "";
  return white.toLowerCase() === player.toLowerCase() ? "white" : "black";
}
