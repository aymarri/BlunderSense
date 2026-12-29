/**
 * Keeps games on the visitor's own device. Nothing in here is ever sent anywhere.
 *
 * Some browsers refuse to store anything, for example in private windows. Then everything still
 * works, but has to be done again the next time.
 */
import { idOf } from "./games.ts";
import type { Kept } from "./library.ts";
import { LICHESS, type Who } from "./sites.ts";
import type { Decision } from "./types.ts";

const NAME = "blundersense";
const GAMES = "games";
const PLAYERS = "players";

interface Saved {
  /** See `keyOf`. */
  player: string;
  /** The site's own name for the game. */
  id: string;
  /** With engine scores. */
  pgn: string;
  decisions?: Decision[];
  /** Which version of the model and the chess code made these decisions. */
  by?: string;
}

export interface Visit {
  /** When this player's games were last asked for, in milliseconds. */
  asked: number;
  /** The site has older analysed games that were never read. */
  more?: boolean;
}

type Visited = Visit & { player: string };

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
    const request = indexedDB.open(NAME, 2);
    request.onupgradeneeded = ({ oldVersion }) => {
      const { result } = request;
      if (oldVersion < 1) result.createObjectStore(GAMES, { keyPath: ["player", "id"] });
      if (oldVersion < 2) result.createObjectStore(PLAYERS, { keyPath: "player" });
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
    // An old version of the app in another tab does not let go of it.
    request.onblocked = () => fail(new Error("Another tab holds the games."));
  });
  opening.catch(() => (opening = undefined));
  return opening;
}

/** Runs one transaction over both stores, or gives `otherwise` when this browser refuses. */
async function using<T>(
  mode: IDBTransactionMode,
  work: (games: IDBObjectStore, players: IDBObjectStore) => Promise<T> | T,
  otherwise: T,
): Promise<T> {
  try {
    const transaction = (await database()).transaction([GAMES, PLAYERS], mode);
    const ended = new Promise<void>((done, fail) => {
      transaction.oncomplete = () => done();
      transaction.onabort = transaction.onerror = () => fail(transaction.error);
    });
    // The work below fails first and says so. This keeps the same news from counting twice.
    ended.catch(() => {});
    const found = await work(transaction.objectStore(GAMES), transaction.objectStore(PLAYERS));
    await ended;
    return found;
  } catch {
    // See the top of this file.
    return otherwise;
  }
}

/** Every key that starts with this player. */
const all = (player: string) => IDBKeyRange.bound([player], [player, []]);

export async function save(who: Who, kept: Kept[]): Promise<void> {
  const player = keyOf(who);
  await using(
    "readwrite",
    (games) => {
      for (const { id, pgn, decisions } of kept) {
        games.put({ player, id, pgn, decisions, by: __JUDGE__ } satisfies Saved);
      }
    },
    undefined,
  );
}

/** Games from an older version of the model come without decisions, to be judged again. */
export async function savedGames(who: Who): Promise<(Omit<Kept, "decisions"> & Partial<Kept>)[]> {
  const found = await using(
    "readonly",
    (games) => settled<Saved[]>(games.getAll(all(keyOf(who)))),
    [],
  );
  return found.map(({ id, pgn, decisions, by }) => ({
    id,
    pgn,
    decisions: by === __JUDGE__ ? decisions : undefined,
  }));
}

export const lastVisit = (who: Who): Promise<Visit | undefined> =>
  using(
    "readonly",
    (_, players) => settled<Visited | undefined>(players.get(keyOf(who))),
    undefined,
  );

export const visited = (who: Who, { asked, more }: Visit): Promise<void> =>
  using(
    "readwrite",
    (_, players) => void players.put({ player: keyOf(who), asked, more } satisfies Visited),
    undefined,
  );

/** Removes everything this app ever stored here. */
export async function forgetAll(): Promise<void> {
  try {
    const transaction = (await database()).transaction([GAMES, PLAYERS], "readwrite");
    await settled(transaction.objectStore(GAMES).clear());
    await settled(transaction.objectStore(PLAYERS).clear());
  } finally {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(NAME)) localStorage.removeItem(key);
    }
  }
}

/** Everything that is kept here, as a file for the visitor. */
export async function copy(): Promise<{ text: string; games: number }> {
  const [games, players] = await using(
    "readonly",
    async (games, players) => [
      await settled<Saved[]>(games.getAll()),
      await settled<Visited[]>(players.getAll()),
    ],
    [[], []] as [Saved[], Visited[]],
  );
  // What was found in the games takes far more room than the games, and can be found again.
  const short = games.map(({ player, id, pgn }) => ({ player, id, pgn }));
  const text = JSON.stringify({ app: "BlunderSense", version: 1, games: short, players });
  return { text, games: games.length };
}

/** Adds the games of such a file. Fails when it is something else. The answer is how many. */
export async function putBack(text: string): Promise<number> {
  const { app, games, players = [] } = JSON.parse(text);
  if (app !== "BlunderSense" || !Array.isArray(games)) throw new Error("Not one of our files.");
  const fine = games.filter(
    ({ player, id, pgn }: Saved) =>
      typeof player === "string" && typeof pgn === "string" && id && idOf(pgn) === id,
  );
  const visits = (players as Visited[]).filter(
    ({ player, asked }) => typeof player === "string" && Number.isFinite(asked),
  );
  const added = await using(
    "readwrite",
    (store, visited) => {
      for (const { player, id, pgn } of fine) store.put({ player, id, pgn });
      for (const { player, asked, more } of visits) visited.put({ player, asked, more: !!more });
      return fine.length;
    },
    -1,
  );
  if (added < 0) throw new Error("This browser does not allow saving.");
  return added;
}
