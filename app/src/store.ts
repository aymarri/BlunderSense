/**
 * Keeps games on the visitor's own device. Nothing in here is ever sent anywhere.
 *
 * Some browsers refuse to store anything, for example in private windows. Then everything still
 * works, but has to be done again the next time.
 */
import { idOf } from "./games.ts";
import type { Kept } from "./library.ts";
import type { Card } from "./memory.ts";
import { LICHESS, type Who } from "./sites.ts";
import type { Trial } from "./trial.ts";
import type { Decision } from "./types.ts";

const NAME = "blundersense";
const GAMES = "games";
const PLAYERS = "players";
const CARDS = "cards";
const DIARY = "diary";
const STORES = [GAMES, PLAYERS, CARDS, DIARY];
/** The diary is one single thing, kept under its own name. */
const THE_DIARY = "diary";

/** The days on which somebody practised, and the test of the training if one is running. */
export interface Diary {
  days: number[];
  trial?: Trial;
  /** The rating of the last set, for those whose games are not here. */
  level?: number;
}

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
    const request = indexedDB.open(NAME, 3);
    request.onupgradeneeded = ({ oldVersion }) => {
      const { result } = request;
      if (oldVersion < 1) result.createObjectStore(GAMES, { keyPath: ["player", "id"] });
      if (oldVersion < 2) result.createObjectStore(PLAYERS, { keyPath: "player" });
      if (oldVersion < 3) {
        result.createObjectStore(CARDS, { keyPath: "id" });
        result.createObjectStore(DIARY);
      }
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

/** Runs one transaction over everything, or gives `otherwise` when this browser refuses. */
async function using<T>(
  mode: IDBTransactionMode,
  work: (store: (name: string) => IDBObjectStore) => Promise<T> | T,
  otherwise: T,
): Promise<T> {
  try {
    const transaction = (await database()).transaction(STORES, mode);
    const ended = new Promise<void>((done, fail) => {
      transaction.oncomplete = () => done();
      transaction.onabort = transaction.onerror = () => fail(transaction.error);
    });
    // The work below fails first and says so. This keeps the same news from counting twice.
    ended.catch(() => {});
    const found = await work((name) => transaction.objectStore(name));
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
    (store) => {
      for (const { id, pgn, decisions } of kept) {
        store(GAMES).put({ player, id, pgn, decisions, by: __JUDGE__ } satisfies Saved);
      }
    },
    undefined,
  );
}

/** Games from an older version of the model come without decisions, to be judged again. */
export async function savedGames(who: Who): Promise<(Omit<Kept, "decisions"> & Partial<Kept>)[]> {
  const found = await using(
    "readonly",
    (store) => settled<Saved[]>(store(GAMES).getAll(all(keyOf(who)))),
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
    (store) => settled<Visited | undefined>(store(PLAYERS).get(keyOf(who))),
    undefined,
  );

export const visited = (who: Who, { asked, more }: Visit): Promise<void> =>
  using(
    "readwrite",
    (store) => void store(PLAYERS).put({ player: keyOf(who), asked, more } satisfies Visited),
    undefined,
  );

export const cards = (): Promise<Card[]> =>
  using("readonly", (store) => settled<Card[]>(store(CARDS).getAll()), []);

export const saveCard = (card: Card): Promise<void> =>
  using("readwrite", (store) => void store(CARDS).put(card), undefined);

export const diary = async (): Promise<Diary> =>
  (await using(
    "readonly",
    (store) => settled<Diary | undefined>(store(DIARY).get(THE_DIARY)),
    undefined,
  )) ?? { days: [] };

export const saveDiary = (now: Diary): Promise<void> =>
  using("readwrite", (store) => void store(DIARY).put(now, THE_DIARY), undefined);

/** Removes everything this app ever stored here. */
export async function forgetAll(): Promise<void> {
  try {
    const transaction = (await database()).transaction(STORES, "readwrite");
    await Promise.all(STORES.map((name) => settled(transaction.objectStore(name).clear())));
  } finally {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(NAME)) localStorage.removeItem(key);
    }
  }
}

interface Copy {
  app: string;
  version: number;
  games: Pick<Saved, "player" | "id" | "pgn">[];
  players?: Visited[];
  cards?: Card[];
  diary?: Diary;
}

/** Everything that is kept here, as a file for the visitor. */
export async function copy(): Promise<{ text: string; games: number; cards: number }> {
  const none = { games: [] as Saved[], players: [] as Visited[], cards: [] as Card[] };
  const found = await using(
    "readonly",
    async (store) => ({
      games: await settled<Saved[]>(store(GAMES).getAll()),
      players: await settled<Visited[]>(store(PLAYERS).getAll()),
      cards: await settled<Card[]>(store(CARDS).getAll()),
      diary: await settled<Diary | undefined>(store(DIARY).get(THE_DIARY)),
    }),
    none,
  );
  // What was found in the games takes far more room than the games, and can be found again.
  const games = found.games.map(({ player, id, pgn }) => ({ player, id, pgn }));
  const text = JSON.stringify({ app: "BlunderSense", version: 2, ...found, games } satisfies Copy);
  return { text, games: games.length, cards: found.cards.length };
}

const fineCard = (card: Card): boolean =>
  typeof card?.id === "string" &&
  card.task?.id === card.id &&
  typeof card.task.fen === "string" &&
  Number.isFinite(card.step) &&
  (card.due === null || Number.isFinite(card.due));

const fineTrial = (trial?: Trial): Trial | undefined =>
  trial &&
  typeof trial.player === "string" &&
  (trial.drill === 0 || trial.drill === 1) &&
  [trial.started, trial.sessions, trial.trained ?? 0].every(Number.isFinite)
    ? trial
    : undefined;

/** Adds what is in such a file. Fails when it is something else. The answer is how many games. */
export async function putBack(text: string): Promise<number> {
  const found: Copy = JSON.parse(text);
  if (found.app !== "BlunderSense" || !Array.isArray(found.games)) {
    throw new Error("Not one of our files.");
  }
  const games = found.games.filter(
    ({ player, id, pgn }) =>
      typeof player === "string" && typeof pgn === "string" && id && idOf(pgn) === id,
  );
  const visits = (found.players ?? []).filter(
    ({ player, asked }) => typeof player === "string" && Number.isFinite(asked),
  );
  const days = (found.diary?.days ?? []).filter(Number.isInteger);
  const now = await diary();
  // What was practised here stays as it is, because the file may be older.
  const here = new Set((await cards()).map(({ id }) => id));
  const fresh = (found.cards ?? []).filter((card) => fineCard(card) && !here.has(card.id));
  const added = await using(
    "readwrite",
    (store) => {
      for (const { player, id, pgn } of games) store(GAMES).put({ player, id, pgn });
      for (const { player, asked, more } of visits) store(PLAYERS).put({ player, asked, more: !!more });
      for (const card of fresh) store(CARDS).put(card);
      const all = [...new Set([...now.days, ...days])].sort((a, b) => a - b);
      const trial = now.trial ?? fineTrial(found.diary?.trial);
      store(DIARY).put({ ...now, days: all, trial } satisfies Diary, THE_DIARY);
      return games.length;
    },
    -1,
  );
  if (added < 0) throw new Error("This browser does not allow saving.");
  return added;
}
