/** The two chess sites, and who somebody is on them. */
import * as chesscom from "./chesscom.ts";
import type { Wish } from "./games.ts";
import * as lichess from "./lichess.ts";
import type { Decision } from "./types.ts";

export interface Site {
  /** As it stands in addresses and in what is kept on the device. */
  key: "player" | "chesscom";
  title: string;
  /** Hands out its own engine scores for some games. */
  scores: boolean;
  names: RegExp;
  /** What names look like, for somebody who typed something else. */
  rule: string;
  /** Finds the name in the address of a profile. */
  profile: RegExp;
  games: (player: string, wish: Wish) => AsyncIterable<string[]>;
  /** Where to see the game of a blunder. */
  link: (blunder: Pick<Decision, "game" | "white" | "ply">) => string;
}

export const LICHESS: Site = {
  key: "player",
  title: "Lichess",
  scores: true,
  names: /^[a-z0-9][a-z0-9_-]{1,29}$/i,
  rule: "Lichess names have 2 to 30 letters, digits, _ or -.",
  profile: /^(?:https?:\/\/)?(?:www\.)?lichess\.org\/@\/([^/?#]*).*$/i,
  games: lichess.gamesOf,
  link: ({ game, white, ply }) => `${lichess.LICHESS}/${game}${white ? "" : "/black"}#${ply + 1}`,
};

export const CHESS_COM: Site = {
  key: "chesscom",
  title: "chess.com",
  scores: false,
  names: /^[a-z0-9_-]{3,25}$/i,
  rule: "chess.com names have 3 to 25 letters, digits, _ or -.",
  profile: /^(?:https?:\/\/)?(?:www\.)?chess\.com\/(?:member|stats\/[a-z/]+)\/([^/?#]*).*$/i,
  games: chesscom.gamesOf,
  link: ({ game }) => `https://www.chess.com/game/live/${game}`,
};

export const SITES = [LICHESS, CHESS_COM];

export interface Who {
  site: Site;
  name: string;
}

export const same = (a?: Who, b?: Who): boolean =>
  !!a && !!b && a.site === b.site && a.name.toLowerCase() === b.name.toLowerCase();

/** The name in whatever was typed or pasted: a name, "@name" or a link to a profile. A link also says
 * which site it is. */
export function whoIn(text: string, site: Site): Who {
  const typed = text.trim();
  for (const other of SITES) {
    const name = typed.match(other.profile)?.[1];
    if (name !== undefined) return { site: other, name };
  }
  return { site, name: typed.replace(/^@/, "") };
}

export const valid = ({ site, name }: Who): boolean => site.names.test(name);

/** "player=Name", for addresses and for the memory of this device. */
export const written = ({ site, name }: Who): string => `${site.key}=${name}`;

/** Older versions of the app remembered only a name, and that was one on Lichess. */
export function readWho(text: string): Who | undefined {
  const [first, name] = text.split("=");
  const site = SITES.find(({ key }) => key === first);
  const who = name === undefined ? { site: LICHESS, name: first } : site && { site, name };
  return who && valid(who) ? who : undefined;
}

/** Where this device remembers the last name. */
const REMEMBER = "blundersense-player";

export function remembered(): Who | undefined {
  try {
    return readWho(localStorage.getItem(REMEMBER) ?? "");
  } catch {
    // Private windows may refuse. Typing the name again is no disaster.
    return undefined;
  }
}

export function remember(who: Who): void {
  try {
    localStorage.setItem(REMEMBER, written(who));
  } catch {
    // See above.
  }
}
