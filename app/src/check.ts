/**
 * The page at #check. It tries every part of the app on this device and says what works, all on one
 * screen, so that one screenshot is enough to find a problem. It never shows a name.
 */
import { make } from "./dom.ts";
import { Engine } from "./engine.ts";
import { address, LICHESS, REMEMBER, validName } from "./games.ts";
import { file, Judges } from "./judge.ts";
import { canRun, Rust } from "./wasm.ts";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
/** The sum of all chances in the first ten example games, as Python has it. A test compares them. */
export const SHOULD_BE = 28.992;
/**
 * The example games as if they were played in October 2026. Scores from 2017 are converted, and this
 * compares the model with Python, not the conversion.
 */
export const recent = (pgn: string): string =>
  pgn.replaceAll('[UTCDate "2017.06.', '[UTCDate "2026.10.');
/** Any analysed game will do, for visitors who never typed a name. */
const SOME_GAME = "MUrlD8jS";
const PATIENCE = 20_000;

interface Part {
  name: string;
  /** Answers with a short fact, or fails with a reason. */
  run: () => Promise<string>;
}

const megabytes = (bytes: number): string =>
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${(bytes / 1e6).toFixed(1)} MB`;

async function chess(): Promise<string> {
  if (!canRun()) throw new Error("This browser is too old. It needs one from 2023 or later.");
  const bytes = await file("blundersense.wasm");
  const moves = (await Rust.start(bytes)).moves(START).length;
  if (moves !== 20) throw new Error(`It finds ${moves} first moves instead of 20.`);
  return megabytes(bytes.byteLength);
}

async function model(): Promise<string> {
  const pgn = new TextDecoder().decode(await file("example.pgn"));
  const games = recent(pgn).split(/\n(?=\[Event )/).slice(0, 10);
  const judges = await Judges.start();
  try {
    const began = performance.now();
    const { decisions } = await judges.judge("Example", games.join("\n"));
    const each = decisions.length / ((performance.now() - began) / 1000);
    const sum = decisions.reduce((all, d) => all + d.chance, 0);
    if (Math.abs(sum - SHOULD_BE) > 0.01) {
      throw new Error(`Its numbers are off: ${sum.toFixed(3)} instead of ${SHOULD_BE}.`);
    }
    return `${Math.round(each).toLocaleString("en-GB")} moves a second, ${judges.size} worker${judges.size === 1 ? "" : "s"}`;
  } finally {
    judges.stop();
  }
}

async function engine(): Promise<string> {
  const stockfish = new Engine();
  try {
    await stockfish.look(START, 1);
    const began = performance.now();
    const { nodes } = await stockfish.look(
      "r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P1B2/2PBPN2/PP1N1PPP/R2QK2R w KQ - 0 8",
      14,
    );
    const speed = nodes / ((performance.now() - began) / 1000);
    if (!nodes) throw new Error("It started but gave no answer.");
    return `${Math.round(speed / 1000).toLocaleString("en-GB")} thousand positions a second`;
  } finally {
    stockfish.stop();
  }
}

/** Writes something, reads it back and removes it again. */
async function storage(): Promise<string> {
  const name = "blundersense-check";
  localStorage.setItem(name, "1");
  localStorage.removeItem(name);
  const settled = <T>(request: IDBRequest<T>) =>
    new Promise<T>((done, fail) => {
      request.onsuccess = () => done(request.result);
      request.onerror = () => fail(request.error);
    });
  const opening = indexedDB.open(name, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore("things");
  const database = await settled(opening);
  const things = () => database.transaction("things", "readwrite").objectStore("things");
  await settled(things().put(new Uint8Array([1, 2, 3]), "one"));
  const back = await settled(things().get("one") as IDBRequest<Uint8Array>);
  database.close();
  await settled(indexedDB.deleteDatabase(name));
  if (back?.length !== 3) throw new Error("What was saved did not come back.");
  const { quota } = (await navigator.storage?.estimate?.()) ?? {};
  return quota ? `room for ${megabytes(quota)}` : "saving works";
}

/** Fetches with a reason in plain words when it fails. */
async function ask(url: string, accept: string): Promise<string> {
  let answer: Response;
  try {
    answer = await fetch(url, { headers: { Accept: accept }, cache: "no-store" });
  } catch {
    throw new Error(
      navigator.onLine === false
        ? "You are offline."
        : "No connection. It is down, or something here blocks it.",
    );
  }
  if (answer.status === 429) throw new Error("Too many requests. Wait a minute, then run it again.");
  if (!answer.ok) throw new Error(`It answered with error ${answer.status}.`);
  return answer.text();
}

/** The same request as for a report, but for one game. The name is used, never shown. */
async function lichess(): Promise<string> {
  let player = "";
  try {
    player = localStorage.getItem(REMEMBER) ?? "";
  } catch {
    // Then any game will do.
  }
  const own = validName(player);
  const url = own
    ? address(player, false, 1)
    : `${LICHESS}/game/export/${SOME_GAME}?clocks=true&evals=true`;
  const text = await ask(url, "application/x-chess-pgn");
  if (!text.includes("[Event ")) throw new Error("It answered, but without a game.");
  if (own) return "one of your games arrived";
  if (!text.includes("%eval") || !text.includes("%clk")) {
    throw new Error("A game arrived, but without its analysis or clocks.");
  }
  return "a game arrived with its analysis";
}

async function chessCom(): Promise<string> {
  const text = await ask("https://api.chess.com/pub/puzzle", "application/json");
  if (!text.includes('"pgn"')) throw new Error("It answered, but not with what was asked.");
  return "it answers";
}

const PARTS: Part[] = [
  { name: "Chess code", run: chess },
  { name: "Model", run: model },
  { name: "Engine", run: engine },
  { name: "Storage", run: storage },
  { name: "Lichess", run: lichess },
  { name: "chess.com", run: chessCom },
];

/** "Safari 26.1 on iPhone, iOS 18.6", as far as the browser tells. */
export function browserIn(agent: string): string {
  const known: [string, RegExp][] = [
    ["Edge", /(?:EdgiOS|EdgA|Edg)\/([\d.]+)/],
    ["Samsung Internet", /SamsungBrowser\/([\d.]+)/],
    ["Opera", /(?:OPR|OPT)\/([\d.]+)/],
    ["Firefox", /(?:FxiOS|Firefox)\/([\d.]+)/],
    ["Chrome", /(?:CriOS|HeadlessChrome|Chrome)\/([\d.]+)/],
    ["Safari", /Version\/([\d.]+).*Safari/],
  ];
  const [name, version] = known
    .map(([name, pattern]) => [name, agent.match(pattern)?.[1]] as const)
    .find(([, version]) => version) ?? ["Unknown browser", ""];
  const ios = agent.match(/(iPhone|iPad).*? OS ([\d_]+)/);
  const android = agent.match(/Android ([\d.]+)/);
  const system = ios
    ? `${ios[1]}, iOS ${ios[2].replaceAll("_", ".")}`
    : android
      ? `Android ${android[1]}`
      : (["Windows", "Mac", "Linux"].find((s) => agent.includes(s)) ?? "an unknown system");
  // The first two numbers say enough: "143.0", not "143.0.7499.40".
  return `${[name, version?.split(".").slice(0, 2).join(".")].filter(Boolean).join(" ")} on ${system}`;
}

const inTime = <T>(work: Promise<T>): Promise<T> =>
  Promise.race([
    work,
    new Promise<never>((_, fail) =>
      setTimeout(() => fail(new Error(`No answer after ${PATIENCE / 1000} seconds.`)), PATIENCE),
    ),
  ]);

export function checkPage(): HTMLElement[] {
  const title = make("h1", { tabindex: "-1" }, "Does it work here?");
  const list = make("ul", { class: "checks" });
  const sum = make("p", { class: "lead", role: "status" });
  const again = make("button", { type: "button", class: "plain", onclick: () => void run() });
  again.textContent = "Run it again";
  const { hardwareConcurrency: cores } = navigator;
  const memory = (navigator as { deviceMemory?: number }).deviceMemory;
  const about = [
    browserIn(navigator.userAgent),
    cores && `${cores} cores`,
    memory && `${memory} GB memory`,
    `screen ${innerWidth} by ${innerHeight}`,
    `app version ${__BUILD__}`,
  ];

  async function run() {
    again.disabled = true;
    sum.textContent = "Trying every part.";
    const rows = PARTS.map(({ name }) => {
      const mark = make("i", { "aria-hidden": "true" });
      const fact = make("span", {}, "waiting");
      const time = make("small");
      const row = make("li", {}, mark, make("div", {}, make("strong", {}, name), fact), time);
      return { row, mark, fact, time };
    });
    list.replaceChildren(...rows.map(({ row }) => row));
    let broken = 0;
    // One after the other, so that they do not slow each other down.
    for (const [i, part] of PARTS.entries()) {
      const { row, mark, fact, time } = rows[i];
      row.className = "now";
      fact.textContent = "trying";
      const began = performance.now();
      try {
        fact.textContent = await inTime(part.run());
        row.className = "fine";
        mark.textContent = "✓";
      } catch (error) {
        broken++;
        fact.textContent = error instanceof Error && error.message ? error.message : String(error);
        row.className = "broken";
        mark.textContent = "✗";
      }
      const took = performance.now() - began;
      time.textContent = took < 1000 ? `${Math.round(took)} ms` : `${(took / 1000).toFixed(1)} s`;
    }
    sum.textContent = broken
      ? `${broken} of ${PARTS.length} parts ${broken === 1 ? "has" : "have"} a problem.`
      : `All ${PARTS.length} parts work.`;
    again.disabled = false;
  }
  void run();
  return [title, sum, list, make("p", { class: "soft" }, about.filter(Boolean).join(", ")), again];
}
