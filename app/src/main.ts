import "@fontsource-variable/besley/wght.css";
import "@fontsource-variable/instrument-sans/wght.css";
import "./style.css";
import { boardColour } from "./board.ts";
import { checkPage } from "./check.ts";
import { byId, count, make } from "./dom.ts";
import { Engine } from "./engine.ts";
import { findings } from "./findings.ts";
import {
  batches,
  colourOf,
  gamesOf,
  idOf,
  MOST_GAMES,
  nameIn,
  Problem,
  REMEMBER,
  validName,
  type Wait,
} from "./games.ts";
import { contrast } from "./home.ts";
import { Job, status, strip, worth } from "./job.ts";
import { file, Judges } from "./judge.ts";
import { level, usualRating } from "./level.ts";
import pieces from "./pieces.svg?raw";
import { legend, Pile } from "./pile.ts";
import { chooser, forLevel, fromOwn, nearest, training } from "./practice.ts";
import { ownTasks, type Report, report, type Tools } from "./report.ts";
import type { Waiting } from "./scorer.ts";
import { forgetAll, savedGames } from "./store.ts";
import type { Decision, Judged } from "./types.ts";
import { canRun, Rust } from "./wasm.ts";

const TOO_OLD =
  "This browser is too old for BlunderSense. It needs one from 2023 or later. On an iPhone or iPad " +
  "that means iOS 16.4.";

const VIEWS = [
  "home",
  "reading",
  "scoring",
  "nothing",
  "report",
  "practice",
  "findings",
  "check",
] as const;
type View = (typeof VIEWS)[number];
/** Which tab is lit. Reading games ends in the report. */
const TAB: Partial<Record<View, string>> = {
  reading: "report",
  scoring: "report",
  nothing: "report",
};

let rust: Promise<Rust> | undefined;
let engine: Engine | undefined;
/** The report on show, or a player who has nothing to show. */
let latest: Report | undefined;
let empty: { player: string } | undefined;
/** Games being scored on this device. It goes on while the visitor looks at other pages. */
let job: Job | undefined;
const MISSING = "The download broke off, so some games may be missing.";
/** How many games to score in one go. Enough for a first answer, and minutes on a phone. */
const A_GO = 40;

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
  known.hidden = !latest && !empty && !job && tab !== "report";
  if (latest) known.href = latest.real ? `#player=${latest.player}` : "#example";
  else if (empty ?? job) known.href = `#player=${(empty ?? job)!.player}`;
  for (const link of document.querySelectorAll<HTMLElement>("[data-tab]")) {
    if (link.dataset.tab === tab) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  tellJob();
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
  endJob();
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
  return { ...whole, stopped: stop.signal.aborted, trouble: trouble && MISSING };
}

function display(found: Report, with_: Tools): void {
  latest = found;
  byId("report").replaceChildren(...report(found, with_));
  show("report");
}

/** Analysed games first, because they cost nothing. This device scores more when they are too few. */
async function read(player: string): Promise<void> {
  const here = begin(`Reading the games of ${player}`);
  try {
    const kept = await savedGames(player);
    const judged = await judge(player, async function* (signal, wait) {
      const seen = new Set<string>();
      for await (const games of gamesOf(player, { analysed: true, most: MOST_GAMES, signal, wait })) {
        for (const game of games) seen.add(idOf(game));
        yield games;
      }
      // Lichess may have analysed a game since it was scored here. Then its scores count.
      const own = kept.filter(({ id }) => !seen.has(id));
      if (own.length) yield own.map(({ pgn }) => pgn);
    });
    if (!here()) return;
    remember(player);
    const enough = level(judged.decisions, judged.games).enough;
    if (enough || (judged.stopped && judged.games)) return await present(player, judged, here);
    if (judged.stopped) {
      history.replaceState(null, "", "./");
      return show("home");
    }
    await scoreMore(player, judged, here);
  } catch (error) {
    if (!here()) return;
    sorry(error, "Something went wrong while judging your games.");
  }
}

function remember(player: string): void {
  try {
    localStorage.setItem(REMEMBER, player);
  } catch {
    // Private windows may refuse. Typing the name again is no disaster.
  }
}

async function present(player: string, judged: Judged & { trouble?: string }, here = () => true) {
  const with_ = await tools();
  if (!here()) return;
  const more = () => {
    const still = begin(`Looking for more games of ${player}`);
    scoreMore(player, judged, still).catch((error) => {
      if (still()) sorry(error, "Something went wrong while looking for more games.");
    });
  };
  display({ player, real: true, judged, trouble: judged.trouble, more }, with_);
}

/** The newest games without scores, until there are enough for one go. */
async function unscored(player: string, known: Set<string>, signal: AbortSignal, wait: Wait) {
  const { rust } = await tools();
  const found: Waiting[] = [];
  for await (const games of gamesOf(player, { analysed: false, most: MOST_GAMES, signal, wait })) {
    for (const pgn of games) {
      if (known.has(idOf(pgn))) continue;
      const [bare] = rust.bare(pgn);
      const side = colourOf(pgn, player);
      if (bare && worth(bare)) found.push({ pgn, bare, side });
      if (found.length === A_GO) return found;
    }
  }
  return found;
}

/** Scores the next games here and shows how it goes, until the visitor asks for the report. */
async function scoreMore(player: string, judged: Judged, here: () => boolean): Promise<void> {
  const stop = new AbortController();
  byId("enough").onclick = () => stop.abort();
  byId("so-far").textContent = "Looking for games that nobody has analysed yet.";
  const saved = (await savedGames(player)).map(({ id }) => id);
  const known = new Set([...saved, ...judged.decisions.map(({ game }) => game)]);
  let trouble: string | undefined;
  const games = await unscored(player, known, stop.signal, waiting(stop.signal)).catch((error) => {
    if (stop.signal.aborted) return [];
    // Without more games, the ones that are there still make a report.
    if (!judged.games || !(error instanceof Problem)) throw error;
    trouble = "Lichess did not hand over more games just now. Try again in a few minutes.";
    return [];
  });
  if (!here()) return;
  if (!games.length) {
    if (judged.games) return present(player, { ...judged, trouble }, here);
    return nothing(player);
  }
  const pile = new Pile(() => {}, true);
  pile.element.inert = true;
  byId("growing").replaceChildren(pile.element, legend());
  const mine = new Job(player, judged, Judges.start(1), (now) => {
    if (job !== now) return;
    pile.fill(now.judged.decisions);
    byId("status").textContent = status(now);
    byId("pause").textContent = now.progress.paused ? "Go on" : "Pause";
    byId<HTMLButtonElement>("look").disabled = !now.judged.games;
    tellJob();
    if (now.over && !byId("scoring").hidden) {
      job = undefined;
      if (now.judged.games) void present(player, { ...now.judged, trouble: now.trouble });
      else sorry(new Problem(now.trouble ?? "No game could be scored."), "");
    }
  });
  job = mine;
  byId("look").onclick = () => void present(player, snapshot(mine));
  byId("pause").onclick = mine.pause;
  show("scoring");
  void mine.run(games);
}

/** The report must not change under the eyes of a reader. */
const snapshot = ({ judged: { games, decisions } }: Job): Judged => ({
  games,
  decisions: [...decisions],
});

function endJob(): void {
  const ended = job;
  job = undefined;
  ended?.stop();
  tellJob();
}

/** A job that goes on would only fill the place again. */
async function forget(): Promise<void> {
  endJob();
  await forgetAll();
  byId<HTMLInputElement>("player").value = "";
  boardColour();
}

/** The strip at the edge of every page, except where the job has the page to itself. */
function tellJob(): void {
  const box = byId("job");
  const running = job;
  box.hidden = !running || !byId("scoring").hidden || !byId("reading").hidden;
  if (!running || box.hidden) return;
  const renew = () => void present(running.player, snapshot(running));
  box.replaceChildren(...strip(running, latest?.judged.games ?? 0, renew, endJob));
}

function nothing(player: string): void {
  empty = { player };
  byId("nothing").replaceChildren(
    make("h1", { tabindex: "-1" }, `${player} has no games to read yet.`),
    make(
      "p",
      { class: "lead" },
      "BlunderSense reads rated bullet, blitz and rapid games on Lichess. After about 15 of them, come " +
        "back for a first answer.",
    ),
    make("p", {}, "You can practise already. These positions are picked by rating, not by your games."),
    make(
      "div",
      { class: "row" },
      make("a", { class: "main", href: "#practice=set" }, "Practise positions"),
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
    display({ player: "Example", real: false, judged }, with_);
  } catch (error) {
    if (!here()) return;
    sorry(error, "The example could not be loaded. Try again.");
  }
}

/** The page to choose on, or a session: "own", "set" for the nearest rating, or a rating. */
async function practise(what: string | null): Promise<void> {
  const decisions: Decision[] = latest?.judged.decisions ?? [];
  const rating = usualRating(decisions);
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
    if (job?.player === value && !job.over) return show("scoring");
    return void read(value);
  }
  if (page === "example") return latest?.real === false ? show("report") : void example();
  if (page === "practice") return void practise(value);
  if (page === "findings" || page === "check") {
    byId(page).replaceChildren(...(page === "check" ? checkPage() : findings(forget)));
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
