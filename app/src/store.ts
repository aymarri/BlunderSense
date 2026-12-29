/**
 * Keeps games on the visitor's own device. Nothing in here is ever sent anywhere.
 *
 * Some browsers refuse to store anything, for example in private windows. Then everything still
 * works, but has to be done again the next time.
 */
import { LICHESS, type Who } from "./sites.ts";

const NAME = "blundersense";
const GAMES = "games";

export interface Saved {
  /** See `keyOf`. */
  player: string;
  /** The site's own name for the game. */
  id: string;
  /** With engine scores. */
  pgn: string;
}

/** Names on Lichess stand alone, the way older versions saved them. In small letters, because the
 * chess sites do not care either. */
const keyOf = ({ site, name }: Who): string =>
  (site === LICHESS ? name : `${site.key}=${name}`).toLowerCase();

const settled = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((done, fail) => {
    request.onsuccess = () => done(request.result);
    request.onerror = () => fail(request.error);
  });

let opening: Promise<IDBDatabase> | undefined;

function database(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((done, fail) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(GAMES, { keyPath: ["player", "id"] });
    };
    request.onsuccess = () => {
      const found = request.result;
      // Another tab wants to delete or renew it. Holding on would block that tab.
      found.onversionchange = () => {
        found.close();
        opening = undefined;
      };
      done(found);
    };
    request.onerror = () => fail(request.error);
  });
  opening.catch(() => (opening = undefined));
  return opening;
}

const games = async (mode: IDBTransactionMode): Promise<IDBObjectStore> =>
  (await database()).transaction(GAMES, mode).objectStore(GAMES);

/** Every key that starts with this player. */
const all = (player: string) => IDBKeyRange.bound([player], [player, []]);

export async function save(who: Who, id: string, pgn: string): Promise<void> {
  try {
    const game: Saved = { player: keyOf(who), id, pgn };
    await settled((await games("readwrite")).put(game));
  } catch {
    // See the top of this file.
  }
}

export async function savedGames(who: Who): Promise<Saved[]> {
  try {
    return await settled((await games("readonly")).getAll(all(keyOf(who))));
  } catch {
    return [];
  }
}

/** Removes everything this app ever stored here. */
export async function forgetAll(): Promise<void> {
  try {
    await settled((await games("readwrite")).clear());
  } finally {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(NAME)) localStorage.removeItem(key);
    }
  }
}
