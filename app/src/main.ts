import "@fontsource-variable/besley/wght.css";
import "@fontsource-variable/instrument-sans/wght.css";
import "./style.css";
import { boardColour } from "./board.ts";
import { checkPage } from "./check.ts";
import { byId, count, make } from "./dom.ts";
import { Engine } from "./engine.ts";
import { findings } from "./findings.ts";
import { gamePage } from "./gamepage.ts";
import { colourOf, idOf, MOST_GAMES, Problem, type Wait } from "./games.ts";
import { gamesPage } from "./gamespage.ts";
import { contrast } from "./home.ts";
import { Job, status, Strip, worth } from "./job.ts";
import { file, Judges } from "./judge.ts";
import { keeping } from "./keeping.ts";
import { comparable, level, strength } from "./level.ts";
import { began, EXAMPLE, isOwn, judgedOf, type Kept } from "./library.ts";
import { batches } from "./lichess.ts";
import pieces from "./pieces.svg?raw";
import { legend, Pile } from "./pile.ts";
import { judge, waiting } from "./reading.ts";
import { entriesOf, ownTasks, type Report, report } from "./report.ts";
import type { Waiting } from "./scorer.ts";
import {
  LICHESS,
  readWho,
  remember,
  remembered,
  same,
  type Site,
  SITES,
  valid,
  type Who,
  whoIn,
  written,
} from "./sites.ts";
import { forgetAll, lastVisit, save, savedGames, visited } from "./store.ts";
import type { Tools } from "./told.ts";
import { type Decision, isBlunder } from "./types.ts";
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
  "games",
  "game",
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
  game: "games",
};

let rust: Promise<Rust> | undefined;
let engine: Engine | undefined;
/** The report on show, or a player who has nothing to show. */
let latest: Report | undefined;
let empty: Who | undefined;
/** How far down the list of games the visitor was, for coming back from one of them. */
let listed = 0;
/** Games being scored on this device. It goes on while the visitor looks at other pages. */
let job: Job | undefined;
const MISSING = "The download broke off, so some games may be missing.";
/** How many games to score in one go. Enough for a first answer, and minutes on a phone. */
const A_GO = 40;
/** Somebody may have asked Lichess to analyse a game some days after it was played. */
const A_WEEK = 7 * 24 * 60 * 60 * 1000;
/** Enough for everybody who comes back after a while. */
const MOST_NEW = 1000;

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
  if (!byId("games").hidden) listed = scrollY;
  const back = view === "games" && !byId("game").hidden;
  for (const name of VIEWS) byId(name).hidden = name !== view;
  tellTabs(TAB[view] ?? view);
  tellJob();
  scrollTo({ top: back ? listed : 0, behavior: "instant" });
  byId(view).querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
}

function tellTabs(tab?: string): void {
  const known = byId<HTMLAnchorElement>("report-tab");
  known.hidden = !latest && !empty && !job && tab !== "report";
  const who = latest ? latest.who : (empty ?? job?.who);
  if (who || latest) known.href = who ? `#${written(who)}` : "#example";
  byId("games-tab").hidden = !latest;
  for (const link of document.querySelectorAll<HTMLElement>("[data-tab]")) {
    if (link.dataset.tab === tab) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

/** Gives up on the games being read, because the visitor went somewhere else. */
let leave = () => {};

interface Turn {
  /** Whether the visitor is still waiting for it. */
  here: () => boolean;
  /** Says when the visitor has seen enough, which can be before anything has started. */
  stop: AbortSignal;
}

function begin(title: string): Turn {
  let here = true;
  const enough = new AbortController();
  byId("enough").onclick = () => enough.abort();
  leave = () => {
    here = false;
    enough.abort();
  };
  latest = empty = undefined;
  endJob();
  byId("problem").textContent = "";
  byId("reading-title").textContent = title;
  show("reading");
  return { here: () => here, stop: enough.signal };
}

/** Stopped before there was anything to show. */
function home(): void {
  history.replaceState(null, "", "./");
  show("home");
}

/** Makes a new report the one on show, on whichever of its pages the visitor is. */
function display(found: Report, with_: Tools): void {
  latest = found;
  const { who } = found;
  byId("report").replaceChildren(...report(found, with_));
  byId("games").replaceChildren(...gamesPage(entriesOf(found).reverse(), keeping(forget, renewed)));
  const now = location.hash.slice(1);
  const page = who ? written(who) : "example";
  const mine = now.includes("=") && who ? same(readWho(now), who) : now === page;
  if (mine || now === "games" || now.startsWith("game=")) route();
  else location.hash = page;
}

/** Games kept here, then new ones that the site has analysed, because they cost nothing. This device
 * scores more when they are too few. */
async function read(who: Who): Promise<void> {
  const turn = begin(`Reading the games of ${who.name}`);
  const { here, stop } = turn;
  try {
    check();
    const [saved, visit] = await Promise.all([savedGames(who), lastVisit(who)]);
    const start = saved.filter((game): game is Kept => !!game.decisions);
    const done = new Set(start.filter(({ pgn }) => !isOwn(pgn)).map(({ id }) => id));
    const asked = Date.now();
    let arrived = 0;
    const most = visit ? MOST_NEW : MOST_GAMES;
    const { stopped, trouble, ...reading } = await judge({
      player: who.name,
      start,
      stop,
      ready: (kept) => void save(who, kept),
      async *source(wait) {
        const again = saved.filter(({ decisions }) => !decisions).map(({ pgn }) => pgn);
        for (let i = 0; i < again.length; i += 6) yield again.slice(i, i + 6);
        if (!who.site.scores) return;
        const since = visit && visit.asked - A_WEEK;
        const wish = { analysed: true, most, since, signal: stop, wait };
        for await (const games of who.site.games(who.name, wish)) {
          arrived += games.length;
          yield games.filter((game) => !done.has(idOf(game)));
        }
      },
    });
    if (!here()) return;
    const more = visit?.more || arrived >= most;
    if (!stopped && !trouble) await visited(who, { asked, more });
    const { kept } = reading;
    const judged = judgedOf(kept);
    const fair = comparable(judged);
    // Games that cannot be compared never say enough, however many there are.
    const enough = level(fair.decisions, fair.games).enough || (judged.games && !fair.games);
    if (enough || (stopped && judged.games)) {
      const missing = arrived ? MISSING : `${trouble} These are the games from last time.`;
      await present(who, kept, trouble && missing, here);
      if (!stopped && !trouble && kept.some(({ pgn }) => isOwn(pgn))) await scoreNew(who, kept);
      return;
    }
    if (stopped) return home();
    await scoreMore(who, kept, turn);
  } catch (error) {
    if (!here()) return;
    sorry(error, "Something went wrong while judging your games.");
  }
}

/** Reads analysed games from before the oldest one that is here. */
async function readOlder(who: Who, start: Kept[]): Promise<void> {
  const { here, stop } = begin(`Reading older games of ${who.name}`);
  try {
    const until = Math.min(...start.filter(({ pgn }) => !isOwn(pgn)).map(began));
    const { kept, fresh, stopped, trouble } = await judge({
      player: who.name,
      start,
      stop,
      ready: (kept) => void save(who, kept),
      source: (wait) =>
        who.site.games(who.name, { analysed: true, most: MOST_GAMES, until, signal: stop, wait }),
    });
    if (!here()) return;
    const visit = await lastVisit(who);
    if (visit && !stopped && !trouble) await visited(who, { ...visit, more: fresh >= MOST_GAMES });
    await present(who, kept, trouble && MISSING, here);
  } catch (error) {
    if (here()) sorry(error, "Something went wrong while reading older games.");
  }
}

async function present(who: Who, kept: Kept[], trouble?: string, here = () => true) {
  const [with_, visit] = await Promise.all([tools(), lastVisit(who)]);
  if (!here()) return;
  remember(who);
  const more = () => {
    const turn = begin(`Looking for more games of ${who.name}`);
    scoreMore(who, kept, turn).catch((error) => {
      if (turn.here()) sorry(error, "Something went wrong while looking for more games.");
    });
  };
  const older = visit?.more ? () => void readOlder(who, kept) : undefined;
  display({ who, kept, trouble, more, older }, with_);
}

/** The newest games without scores, until there are enough for one go. */
async function unscored(
  { site, name }: Who,
  kept: Kept[],
  wish: { since?: number; signal?: AbortSignal; wait?: Wait },
): Promise<Waiting[]> {
  const { rust } = await tools();
  const known = new Set(kept.map(({ id }) => id));
  const found: Waiting[] = [];
  const most = known.size + MOST_GAMES;
  for await (const games of site.games(name, { analysed: false, most, ...wish })) {
    for (const pgn of games) {
      if (known.has(idOf(pgn))) continue;
      known.add(idOf(pgn));
      const [bare] = rust.bare(pgn);
      const side = colourOf(pgn, name);
      if (bare && worth(bare)) found.push({ pgn, bare, side });
      if (found.length === A_GO) return found;
    }
    byId("so-far").textContent = `${count(found.length, "game")} to score so far.`;
  }
  return found;
}

/** Scores the next games here and shows how it goes, until the visitor asks for the report. */
async function scoreMore(who: Who, kept: Kept[], { here, stop }: Turn): Promise<void> {
  const { title } = who.site;
  const { games: judged } = judgedOf(kept);
  byId("so-far").textContent = "Looking for games without engine scores.";
  let trouble: string | undefined;
  const wish = { signal: stop, wait: waiting(stop) };
  const games = await unscored(who, kept, wish).catch((error) => {
    if (stop.aborted) return [];
    // Without more games, the ones that are there still make a report.
    if (!judged || !(error instanceof Problem)) throw error;
    trouble = `${title} did not hand over more games just now. Try again in a few minutes.`;
    return [];
  });
  if (!here()) return;
  if (!games.length) {
    if (judged) return present(who, kept, trouble, here);
    return stop.aborted ? home() : nothing(who);
  }
  remember(who);
  score(who, kept, games);
  show("scoring");
}

/** Somebody who comes back wants to see the latest games too. The report is on show already, so this
 * goes on beside it, and without a word when it does not work. */
async function scoreNew(who: Who, kept: Kept[]): Promise<void> {
  const shown = latest;
  const since = Math.max(...kept.map(began)) + 1000;
  const games = await unscored(who, kept, { since }).catch(() => []);
  if (games.length && latest === shown && !job) score(who, kept, games);
}

function score(who: Who, kept: Kept[], games: Waiting[]): void {
  const pile = new Pile(() => {}, true);
  pile.element.inert = true;
  byId("growing").replaceChildren(pile.element, legend());
  byId("why-here").textContent = who.site.scores
    ? "Nobody asked Lichess to analyse these, so Stockfish does it here, newest first."
    : `${who.site.title} does not hand out engine scores, so Stockfish works them out here, newest first.`;
  const mine = new Job(who, kept, Judges.start(1), (now) => {
    if (job !== now) return;
    const { judged } = now;
    pile.fill(comparable(judged).decisions);
    byId("status").textContent = status(now);
    byId("pause").textContent = now.progress.paused ? "Go on" : "Pause";
    byId<HTMLButtonElement>("look").disabled = !judged.games;
    tellJob();
    if (now.over && !byId("scoring").hidden) {
      job = undefined;
      if (judged.games) void present(who, now.kept, now.trouble);
      else sorry(new Problem(now.trouble ?? "No game could be scored."), "");
    }
  });
  job = mine;
  byId("look").onclick = () => void present(who, mine.kept);
  byId("pause").onclick = mine.pause;
  void mine.run(games);
}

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
  fill({ site: LICHESS, name: "" });
  boardColour();
  latest = empty = undefined;
  tellTabs();
  byId("games").replaceChildren(
    make("h1", { tabindex: "-1" }, "Nothing is kept here any more."),
    make("a", { class: "main", href: "#" }, "Back to the first page"),
  );
  byId("games").querySelector("h1")!.focus();
}

/** Games came in from a file, so what is on show is out of date. */
function renewed(): void {
  if (latest?.who) latest = undefined;
  tellTabs();
}

const strip = new Strip(byId("job"), (now) => void present(now.who, now.kept), endJob);

/** The strip at the edge of every page, except where the job has the page to itself. */
function tellJob(): void {
  const box = byId("job");
  const running = job;
  box.hidden = !running || !byId("scoring").hidden || !byId("reading").hidden;
  if (!running || box.hidden) return;
  strip.tell(running, judgedOf(latest?.kept ?? []).games);
}

function nothing(who: Who): void {
  empty = who;
  byId("nothing").replaceChildren(
    make("h1", { tabindex: "-1" }, `${who.name} has no games to read yet.`),
    make(
      "p",
      { class: "lead" },
      `BlunderSense reads rated bullet, blitz and rapid games on ${who.site.title}. After about 15 of ` +
        "them, come back for a first answer.",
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
  const { here, stop } = begin("Reading the example games");
  try {
    check();
    const { kept } = await judge({
      player: EXAMPLE,
      start: [],
      stop,
      source: async function* () {
        yield* batches(new Response(await file("example.pgn")), 6);
      },
    });
    const with_ = await tools();
    if (!here()) return;
    if (!kept.length) return home();
    display({ kept }, with_);
  } catch (error) {
    if (!here()) return;
    sorry(error, "The example could not be loaded. Try again.");
  }
}

/** The list of games, or one of them, like "abcdefgh/34" for the 34th half move. On a fresh start they
 * belong to the last player. */
async function lookAt(what: string | null): Promise<void> {
  if (!latest) {
    const who = job?.who ?? remembered();
    if (who) return read(who);
    history.replaceState(null, "", "./");
    return show("home");
  }
  const found = latest;
  const [id, ply] = (what ?? "").split("/");
  const entry = entriesOf(found).find(({ kept }) => kept.id === id);
  if (!entry) return show("games");
  const with_ = await tools();
  if (latest !== found) return;
  byId("game").replaceChildren(...gamePage(entry, found.who?.site, with_, ply ? Number(ply) : undefined));
  show("game");
}

/** The page to choose on, or a session: "own", "set" for the nearest rating, or a rating. */
async function practise(what: string | null): Promise<void> {
  const asked = location.hash;
  try {
    // The positions are only loaded by those who want them.
    const { chooser, forLevel, fromOwn, nearest, training } = await import("./practice.ts");
    const decisions: Decision[] = judgedOf(latest?.kept ?? []).decisions;
    const rating = strength(decisions);
    const own = ownTasks(decisions.filter(isBlunder));
    const wanted = what === "own" && own.length ? own : null;
    let page: HTMLElement[];
    if (!what || (what === "own" && !wanted)) {
      page = chooser(own.length, rating, !!latest && !latest.who);
    } else {
      const level = nearest(Number(what) || (rating ?? 1500));
      const tasks = wanted ? fromOwn(wanted) : forLevel(level);
      const heading = wanted ? "Your own blunders, once more" : `Positions for ${level}`;
      page = training(await tools(), tasks, heading);
    }
    if (location.hash !== asked) return;
    byId("practice").replaceChildren(...page);
    show("practice");
  } catch (error) {
    sorry(error, "The practice page could not be loaded. Try again.");
  }
}

const chosenSite = (): Site =>
  SITES.find(({ key }) => byId<HTMLInputElement>(`site-${key}`).checked) ?? LICHESS;

const askFor = (site: Site) => (byId("whose").textContent = `Your ${site.title} name`);

/** Puts a name in the form on the first page. */
function fill({ site, name }: Who): void {
  byId<HTMLInputElement>(`site-${site.key}`).checked = true;
  byId<HTMLInputElement>("player").value = name;
  askFor(site);
}

/**
 * Everything after the # says which page this is. That part of an address is never sent to a server,
 * so a name in it stays on the device.
 */
function route(): void {
  const [page, value = null] = location.hash.slice(1).split("=");
  leave();
  leave = () => {};
  const who = value === null ? undefined : readWho(`${page}=${value}`);
  if (who) {
    fill(who);
    if (same(latest?.who, who)) return show("report");
    if (same(empty, who)) return show("nothing");
    if (same(job?.who, who) && !job?.over) return show("scoring");
    return void read(who);
  }
  if (page === "example") return latest && !latest.who ? show("report") : void example();
  if (page === "practice") return void practise(value);
  if (page === "games" || page === "game") return void lookAt(value);
  if (page === "findings") {
    byId(page).replaceChildren(...findings(keeping(forget, renewed)));
    return show(page);
  }
  if (page === "check") {
    byId(page).replaceChildren(...checkPage());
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
  const who = whoIn(box.value, chosenSite());
  if (!valid(who)) {
    byId("problem").textContent = who.site.rule;
    return;
  }
  // Asking again means reading again, because there may be new games.
  latest = empty = undefined;
  const page = `#${written(who)}`;
  if (location.hash === page) route();
  else location.hash = page;
});
for (const site of SITES) byId(`site-${site.key}`).addEventListener("change", () => askFor(site));
fill(remembered() ?? { site: LICHESS, name: "" });
addEventListener("hashchange", route);
route();
