/** Fetches a player's analysed games from Lichess. */

export const MOST_GAMES = 300;
const LICHESS = "https://lichess.org";

export class Problem extends Error {}

export const validName = (name: string): boolean => /^[a-z0-9][a-z0-9_-]{1,29}$/i.test(name);

/** The name in whatever was typed or pasted: a name, "@name" or a link to a profile. */
export const nameIn = (text: string): string =>
  text.trim().replace(/^(https?:\/\/)?(www\.)?lichess\.org\/@\/([^/?#]*).*$/i, "$3").replace(/^@/, "");

export function address(player: string, analysed = true, max = MOST_GAMES): string {
  const query = new URLSearchParams({
    max: String(max),
    rated: "true",
    perfType: "bullet,blitz,rapid",
    clocks: "true",
    evals: "true",
    opening: "false",
  });
  if (analysed) query.set("analysed", "true");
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

async function open(url: string, player: string, signal?: AbortSignal): Promise<Response> {
  let answer: Response;
  try {
    answer = await fetch(url, { headers: { Accept: "application/x-chess-pgn" }, signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Problem("Could not reach Lichess. Check your connection and try again.");
  }
  if (answer.status === 404) {
    throw new Problem(`Lichess has no player called ${player}. Check the spelling.`);
  }
  if (answer.status === 429) {
    throw new Problem("Lichess is busy with earlier requests. Wait a minute and try again.");
  }
  if (!answer.ok) throw new Problem(`Lichess answered with error ${answer.status}. Try again later.`);
  return answer;
}

/** Every analysed game, handed over in small batches while the download is still running. */
export async function* analysedGames(
  player: string,
  signal?: AbortSignal,
  size = 6,
): AsyncGenerator<string[]> {
  const answer = await open(address(player), player, signal);
  yield* batches(answer, size);
}

export async function* batches(answer: Response, size: number): AsyncGenerator<string[]> {
  const splitter = new Splitter();
  let ready: string[] = [];
  if (!answer.body) return;
  // Decoding by hand: a TextDecoderStream drops text that has arrived when the connection breaks.
  const reader = answer.body.getReader();
  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read().catch(() => {
      throw new Problem("The download from Lichess broke off. Try again.");
    });
    ready.push(...splitter.add(decoder.decode(value, { stream: !done })));
    if (done) ready.push(...splitter.end());
    while (ready.length >= size || (done && ready.length)) {
      yield ready.slice(0, size);
      ready = ready.slice(size);
    }
    if (done) return;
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
  const tag = (name: string) => game.match(new RegExp(`^\\[${name} "(.*)"\\]`, "m"))?.[1];
  for (const side of ["White", "Black"]) {
    if (tag(side)?.toLowerCase() === player.toLowerCase()) return Number(tag(`${side}Elo`)) || null;
  }
  return null;
}
