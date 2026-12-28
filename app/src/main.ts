import "@fontsource-variable/besley/wght.css";
import "@fontsource-variable/instrument-sans/wght.css";
import "./style.css";
import { boardColour } from "./board.ts";
import { checkPage } from "./check.ts";
import { byId, count, make } from "./dom.ts";
import { Engine } from "./engine.ts";
import { findings } from "./findings.ts";
import {
  analysedGames,
  batches,
  lastRating,
  nameIn,
  Problem,
  REMEMBER,
  validName,
  type Wait,
} from "./games.ts";
import { contrast } from "./home.ts";
import { file, Judges } from "./judge.ts";
import { usualRating } from "./level.ts";
import pieces from "./pieces.svg?raw";
import { legend, Pile } from "./pile.ts";
import { chooser, forLevel, fromOwn, nearest, training } from "./practice.ts";
import { ownTasks, type Report, report, type Tools } from "./report.ts";
import type { Decision, Judged } from "./types.ts";
import { canRun, Rust } from "./wasm.ts";

const TOO_OLD =
  "This browser is too old for BlunderSense. It needs one from 2023 or later. On an iPhone or iPad " +
  "that means iOS 16.4.";

const VIEWS = ["home", "reading", "nothing", "report", "practice", "findings", "check"] as const;
type View = (typeof VIEWS)[number];
/** Which tab is lit. Reading games ends in the report. */
const TAB: Partial<Record<View, string>> = { reading: "report", nothing: "report" };

let rust: Promise<Rust> | undefined;
let engine: Engine | undefined;
/** The report on show, or a player who has nothing to show. */
let latest: Report | undefined;
let empty: { player: string; rating: number | null } | undefined;

const ready = (): Promise<Rust> => {
  rust ??= file("blundersense.wasm").then(Rust.start);
  // A failed download may work the next time.
  rust.catch(() => (rust = undefined));
  return rust;
};

/** Trying again does not help an old browser, so that has to be said. */
function check(): void {
  if (!canRun()) throw new Problem(TOO_OLD);
}

/** Back to the first page, with the reason. */
function sorry(error: unknown, otherwise: string): void {
  history.replaceState(null, "", "./");
  show("home");
  const known = error instanceof Problem;
  byId("problem").textContent = known ? error.message : otherwise;
  if (!known) console.error(error);
}

async function tools(): Promise<Tools> {
  check();
  return {
    rust: await ready(),
    engine: () => (engine && !engine.dead ? engine : (engine = new Engine())),
  };
}

function show(view: View): void {
  for (const name of VIEWS) byId(name).hidden = name !== view;
  const tab = TAB[view] ?? view;
  const known = byId<HTMLAnchorElement>("report-tab");
  known.hidden = !latest && !empty && tab !== "report";
  if (latest) known.href = latest.real ? `#player=${latest.player}` : "#example";
  else if (empty) known.href = `#player=${empty.player}`;
  for (const link of document.querySelectorAll<HTMLElement>("[data-tab]")) {
    if (link.dataset.tab === tab) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  scrollTo(0, 0);
  byId(view).querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
}

/** Gives up on the games being read, because the visitor went somewhere else. */
let leave = () => {};

/** Starts a new reading. The answer says whether the visitor is still waiting for it. */
function begin(title: string): () => boolean {
  let here = true;
  leave = () => {
    here = false;
    byId("enough").click();
  };
  latest = empty = undefined;
  byId("problem").textContent = "";
  byId("reading-title").textContent = title;
  show("reading");
  return () => here;
}

interface Reading extends Judged {
  stopped: boolean;
  /** What went wrong half way, if some games did arrive. */
  trouble?: string;
}

/** Counts down on the page. Stopping ends the wait as well. */
const waiting =
  (signal: AbortSignal): Wait =>
  (seconds, why) =>
    new Promise((done, fail) => {
      const until = Date.now() + seconds * 1000;
      const end = (settle: () => void) => {
        clearInterval(timer);
        signal.removeEventListener("abort", stop);
        for (const name of ["why", "countdown"]) byId(name).textContent = "";
        settle();
      };
      const stop = () => end(() => fail(signal.reason));
      const say = () => {
        // By the clock, because a phone with its screen off does not keep counting.
        const left = Math.ceil((until - Date.now()) / 1000);
        if (left <= 0) return end(done);
        byId("countdown").textContent = `Trying again in ${count(left, "second")}.`;
      };
      const timer = setInterval(say, 250);
      signal.addEventListener("abort", stop);
      byId("why").textContent = why;
      say();
    });

/** Judges games as they arrive, and piles up the blunders while it does. */
async function judge(
  player: string,
  source: (signal: AbortSignal, wait: Wait) => AsyncIterable<string[]>,
): Promise<Reading> {
  check();
  const whole: Judged = { games: 0, decisions: [] };
  const stop = new AbortController();
  const stopped = new Promise<void>((done) => stop.signal.addEventListener("abort", () => done()));
  byId("enough").onclick = () => stop.abort();
  const pile = new Pile(() => {}, true);
  pile.element.inert = true;
  byId("live").replaceChildren(pile.element, legend());
  const judges = Judges.start();
  let trouble: string | undefined;
  let read = 0;
  let timer = 0;
  const say = () => {
    timer = 0;
    const blunders = whole.decisions.filter((d) => d.blunder).length;
    byId("so-far").textContent =
      `${count(read, "game")} judged, ${count(whole.decisions.length, "decision")} ` +
      `looked at, ${count(blunders, "blunder")} found.`;
    pile.fill(whole.decisions);
  };
  say();
  const running = new Set<Promise<void>>();
  let failure: unknown;
  const take = async (games: string[]) => {
    const found = await (await judges).judge(player, games.join("\n"));
    if (stop.signal.aborted) return;
    whole.games += found.games;
    whole.decisions.push(...found.decisions);
    read += games.length;
    // Often enough to look alive, and always once more after the last batch.
    timer ||= window.setTimeout(say, 150);
  };
  const work = async () => {
    try {
      for await (const games of source(stop.signal, waiting(stop.signal))) {
        if (stop.signal.aborted) return;
        const one: Promise<void> = take(games)
          .catch((error) => void (failure ??= error))
          .finally(() => running.delete(one));
        running.add(one);
        // The download may be faster than the judging. No need to hold all of it.
        if (running.size >= 12) await Promise.race(running);
      }
    } catch (error) {
      // What has arrived still counts.
      if (!(error instanceof Problem) || !(read + running.size)) throw error;
      trouble = error.message;
    }
    await Promise.all(running);
    if (failure) throw failure;
  };
  try {
    // Stopping has to work at once, whatever is still going on.
    await Promise.race([work(), stopped]);
  } catch (error) {
    if (!stop.signal.aborted) throw error;
  } finally {
    clearTimeout(timer);
    judges.then((all) => all.stop()).catch(() => {});
  }
  if (trouble && !whole.games) throw new Problem(trouble);
  whole.decisions.sort((a, b) => a.date - b.date || a.ply - b.ply);
  return { ...whole, stopped: stop.signal.aborted, trouble };
}

function present(found: Report, with_: Tools): void {
  latest = found;
  byId("report").replaceChildren(...report(found, with_));
  show("report");
}

async function read(player: string): Promise<void> {
  const here = begin(`Reading the games of ${player}`);
  try {
    const judged = await judge(player, (signal, wait) => analysedGames(player, signal, wait));
    if (!here()) return;
    if (judged.games) {
      const with_ = await tools();
      if (!here()) return;
      present({ player, real: true, judged, trouble: judged.trouble }, with_);
    } else if (judged.stopped) {
      history.replaceState(null, "", "./");
      return show("home");
    } else {
      const rating = await lastRating(player);
      if (!here()) return;
      nothing(player, rating);
    }
    try {
      localStorage.setItem(REMEMBER, player);
    } catch {
      // Private windows may refuse. Typing the name again is no disaster.
    }
  } catch (error) {
    if (!here()) return;
    sorry(error, "Something went wrong while judging your games.");
  }
}

function nothing(player: string, rating: number | null): void {
  empty = { player, rating };
  byId("nothing").replaceChildren(
    make("h1", { tabindex: "-1" }, `${player} has no analysed games yet.`),
    make(
      "p",
      { class: "lead" },
      "BlunderSense uses the computer analysis on Lichess, and Lichess only analyses a game when " +
        "somebody asks for it.",
    ),
    make(
      "p",
      {},
      "Open one of your finished games there and request a computer analysis. After about 15 to 20 " +
        "games, come back for a first answer. Bullet, blitz and rapid games count, if they are rated.",
    ),
    make("p", {}, "You can practise already. These positions are picked by rating, not by your games."),
    make(
      "div",
      { class: "row" },
      make(
        "a",
        { class: "main", href: "#practice=set" },
        rating ? "Practise positions for my rating" : "Practise positions",
      ),
      make("a", { class: "plain", href: "#example" }, "See an example report"),
    ),
  );
  show("nothing");
}

async function example(): Promise<void> {
  const here = begin("Reading the example games");
  try {
    const judged = await judge("Example", async function* () {
      yield* batches(new Response(await file("example.pgn")), 6);
    });
    const with_ = await tools();
    if (!here()) return;
    if (!judged.games) {
      history.replaceState(null, "", "./");
      return show("home");
    }
    present({ player: "Example", real: false, judged }, with_);
  } catch (error) {
    if (!here()) return;
    sorry(error, "The example could not be loaded. Try again.");
  }
}

/** The page to choose on, or a session: "own", "set" for the nearest rating, or a rating. */
async function practise(what: string | null): Promise<void> {
  const decisions: Decision[] = latest?.judged.decisions ?? [];
  const rating = usualRating(decisions) ?? empty?.rating ?? null;
  const own = ownTasks(decisions.filter((d) => d.blunder));
  const wanted = what === "own" && own.length ? own : null;
  if (!what || (what === "own" && !wanted)) {
    byId("practice").replaceChildren(...chooser(own.length, rating, latest?.real === false));
    return show("practice");
  }
  const level = nearest(Number(what) || (rating ?? 1500));
  const tasks = wanted ? fromOwn(wanted) : forLevel(level);
  const heading = wanted ? "Your own blunders, once more" : `Positions for ${level}`;
  const asked = location.hash;
  try {
    const with_ = await tools();
    if (location.hash !== asked) return;
    byId("practice").replaceChildren(...training(with_, tasks, heading));
    show("practice");
  } catch (error) {
    sorry(error, "The practice page could not be loaded. Try again.");
  }
}

/**
 * Everything after the # says which page this is. That part of an address is never sent to a server,
 * so a name in it stays on the device.
 */
function route(): void {
  const [page, value = null] = location.hash.slice(1).split("=");
  leave();
  leave = () => {};
  if (page === "player" && value && validName(value)) {
    byId<HTMLInputElement>("player").value = value;
    if (latest?.real && latest.player === value) return show("report");
    if (empty?.player === value) return show("nothing");
    return void read(value);
  }
  if (page === "example") return latest?.real === false ? show("report") : void example();
  if (page === "practice") return void practise(value);
  if (page === "findings" || page === "check") {
    byId(page).replaceChildren(...(page === "check" ? checkPage() : findings()));
    return show(page);
  }
  show("home");
}

boardColour();
byId("pieces").innerHTML = pieces;
byId("pieces").hidden = false;
byId("contrast").replaceChildren(...contrast());
const box = byId<HTMLInputElement>("player");
byId("ask").addEventListener("submit", (event) => {
  event.preventDefault();
  const player = nameIn(box.value);
  if (!validName(player)) {
    byId("problem").textContent = "Lichess names have 2 to 30 letters, digits, _ or -.";
    return;
  }
  // Asking again means reading again, because there may be new games.
  latest = empty = undefined;
  const page = `#player=${player}`;
  if (location.hash === page) route();
  else location.hash = page;
});
try {
  box.value = localStorage.getItem(REMEMBER) ?? "";
} catch {
  // Nothing remembered, nothing filled in.
}
addEventListener("hashchange", route);
route();
