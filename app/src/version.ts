/** Keeps everybody on the newest version, and the app working without a connection. */

/** Written by vite.config.ts next to the app. */
interface Published {
  version: string;
  /** Everything the app may ever ask for. */
  files: string[];
}

const TRIED = "blundersense-version";
let old: Published | undefined;

/** Nothing without a connection. */
async function published(): Promise<Published | undefined> {
  try {
    const signal = AbortSignal.timeout(5000);
    const answer = await fetch("files.json", { cache: "no-store", signal });
    return answer.ok ? await answer.json() : undefined;
  } catch {
    return undefined;
  }
}

/** Loads the new version. Only once for each, because an old one is better than an endless circle. */
function renew({ version }: Published): void {
  try {
    if (sessionStorage.getItem(TRIED) === version) return;
    sessionStorage.setItem(TRIED, version);
  } catch {
    return;
  }
  location.reload();
}

/** Looks for a new version now and whenever the visitor comes back to this tab. While something is
 * going on, the new version waits for the next page. */
export function keepUp(busy: () => boolean): void {
  if (!import.meta.env.PROD) return;
  const look = async () => {
    const now = await published();
    if (!now) return;
    old = now.version === __BUILD__ ? undefined : now;
    if (old && !busy()) renew(old);
  };
  void look();
  document.addEventListener("visibilitychange", () => document.hidden || void look());
  addEventListener("hashchange", () => old && !busy() && renew(old));
  // Some private windows have no such thing.
  navigator.serviceWorker?.register("sw.js").catch(() => {});
}

/** Fetches what is still missing for a visit without a connection. That is a few megabytes, so it waits
 * for the first report, and it leaves people alone who save data. */
export async function stock(): Promise<void> {
  const { connection } = navigator as { connection?: { saveData?: boolean } };
  if (!import.meta.env.PROD || !navigator.serviceWorker || connection?.saveData) return;
  const now = await published();
  if (now?.version !== __BUILD__) return;
  const { active } = await navigator.serviceWorker.ready;
  active?.postMessage(now.files);
}
