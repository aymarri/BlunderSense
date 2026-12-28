import "@fontsource-variable/instrument-sans/wdth.css";
import "./style.css";
import { Board } from "./board.ts";
import { checkPage } from "./check.ts";
import { byId, count, make } from "./dom.ts";
import { Engine } from "./engine.ts";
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
import { NEEDED } from "./habits.ts";
import { file, Judges } from "./judge.ts";
import { usualRating } from "./level.ts";
import pieces from "./pieces.svg?raw";
import { type Report, ownTasks, report, type Tools } from "./report.ts";
import { Strip } from "./strip.ts";
import { forLevel, fromOwn, LEVELS, nearest, training } from "./train.ts";
import type { Decision, Judged } from "./types.ts";
import { canRun, Rust } from "./wasm.ts";

const THEMES =
  "Many sites say you are weak at endgames, or at spotting forks. We tested 24 such weaknesses on " +
  "1,177 players with at least 200 analysed games each. Only two lasted: putting a piece where it can " +
  "be taken, and blundering with a capture. Your report shows those two once there are about " +
  `${NEEDED} blunders to go by, and stays quiet about the rest.`;

const TOO_OLD =
  "This browser is too old for BlunderSense. It needs one from 2023 or later. On an iPhone or iPad " +
  "that means iOS 16.4.";

const VIEWS = ["home", "progress", "nothing", "report", "train", "check"] as const;
type View = (typeof VIEWS)[number];

let rust: Promise<Rust> | undefined;
let engine: Engine | undefined;
let latest: Report | undefined;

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

function show(view: View, step = true): void {
  for (const name of VIEWS) byId(name).hidden = name !== view;
  // Practising needs the whole screen.
  const busy = ["train", "progress", "check"].includes(view);
  for (const name of ["how", "how-link"]) byId(name).hidden = busy;
  if (step) {
    // Behind the # because that part of an address is never sent to a server.
    const address = latest?.real && view !== "home" ? `#player=${latest.player}` : "./";
    history[view === "progress" ? "replaceState" : "pushState"]({ view }, "", address);
  }
  scrollTo(0, 0);
  byId(view).querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
}

addEventListener("popstate", ({ state }) => {
  // Without a state it is a link within the page, or an address typed by hand.
  leave();
  if (!state) return readAsked();
  const view: View = state.view;
  // Half finished work is not worth going back to.
  show(view !== "progress" && byId(view).childElementCount ? view : "home", false);
});

/** Gives up on the games being read, because the visitor went somewhere else. */
let leave = () => {};

/** Starts a new reading. The answer says whether the visitor is still waiting for it. */
function begin(title: string): () => boolean {
  leave();
  let here = true;
  leave = () => {
    here = false;
    byId("enough").click();
  };
  latest = undefined;
  byId("problem").textContent = "";
  byId("reading").textContent = title;
  show("progress");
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

/** Judges games as they arrive, and shows the dots while it does. */
async function judge(
  player: string,
  source: (signal: AbortSignal, wait: Wait) => AsyncIterable<string[]>,
): Promise<Reading> {
  check();
  const whole: Judged = { games: 0, decisions: [] };
  const stop = new AbortController();
  const stopped = new Promise<void>((done) => stop.signal.addEventListener("abort", () => done()));
  byId("enough").onclick = () => stop.abort();
  const strip = new Strip(() => {});
  strip.element.inert = true;
  byId("live").replaceChildren(strip.element);
  const judges = Judges.start();
  let trouble: string | undefined;
  let read = 0;
  let timer = 0;
  const say = () => {
    timer = 0;
    const blunders = whole.decisions.filter((d) => d.blunder);
    byId("so-far").textContent =
      `${count(read, "game")} judged, ${count(whole.decisions.length, "decision")} ` +
      `looked at, ${count(blunders.length, "blunder")} found.`;
    strip.fill(blunders);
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
  byId("report").replaceChildren(...report(found, with_, (own) => void practise(own)));
  show("report");
}

async function practise(own: boolean, level?: number): Promise<void> {
  const decisions: Decision[] = latest?.judged.decisions ?? [];
  const rating = usualRating(decisions) ?? fallback;
  const chosen = level ?? nearest(rating ?? 1600);
  const far = !level && rating && Math.abs(rating - chosen) > 100;
  const tasks = own ? fromOwn(ownTasks(decisions.filter((d) => d.blunder))) : forLevel(chosen);
  const again = byId("train").hidden === false;
  const pick = make(
    "select",
    { id: "level", onchange: () => void practise(false, Number(pick.value)) },
    ...LEVELS.map((l) => make("option", { value: l, selected: l === chosen }, l)),
  );
  const nearby = `There is no set for ${rating} yet. This is the nearest one.`;
  const extra = own
    ? null
    : make(
        "div",
        {},
        far && make("p", {}, nearby),
        make("p", {}, make("label", { for: "level" }, "Rating "), pick),
      );
  const heading = own ? "Your own blunders, once more" : `Positions for ${chosen}`;
  try {
    const with_ = await tools();
    byId("train").replaceChildren(
      ...training(with_, tasks, heading, extra, () => history.back()),
    );
    if (!again) show("train");
  } catch (error) {
    sorry(error, "The practice page could not be loaded. Try again.");
  }
}

/** The rating of a player without analysed games. */
let fallback: number | null = null;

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
      return show("home");
    } else {
      fallback = await lastRating(player);
      if (!here()) return;
      nothing(player);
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

function nothing(player: string): void {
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
        "button",
        { type: "button", class: "main", onclick: () => void practise(false) },
        fallback ? "Practise positions for my rating" : "Practise positions",
      ),
      make(
        "button",
        { type: "button", class: "plain", onclick: () => void example() },
        "See an example report",
      ),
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
    if (!judged.games) return show("home");
    present({ player: "Example", real: false, judged }, with_);
  } catch (error) {
    if (!here()) return;
    sorry(error, "The example could not be loaded. Try again.");
  }
}

/** Two real positions from the example games, to show what this is about. */
function contrast(): void {
  const cases = [
    {
      tone: "shared",
      number: "50 in 100",
      text: "players rated 1500 go wrong here. White took aim with Bf4 and allowed mate in one.",
      fen: "r3r1k1/1bpp1ppp/pn6/2p1P3/2P5/1PN3Pq/P4P2/R1BQR1K1 w - - 1 17",
      move: "c1f4",
      white: true,
    },
    {
      tone: "yours",
      number: "1 in 200",
      text: "go wrong here. Black walked into mate with Kh6, which nearly everyone avoids.",
      fen: "2r5/R5kp/6p1/8/3P1pPP/5P2/2p2K2/8 b - - 3 43",
      move: "g7h6",
      white: false,
    },
  ];
  byId("contrast").replaceChildren(
    ...cases.map(({ tone, number, text, fen, move, white }) => {
      const board = new Board();
      board.show({ fen, white, move, arrow: "bad", label: `A position where ${number} blunder` });
      return make(
        "div",
        { class: tone },
        board.element,
        make("p", {}, make("strong", {}, number), text),
      );
    }),
  );
}

byId("pieces").innerHTML = pieces;
byId("pieces").hidden = false;
byId("themes-note").textContent = THEMES;
contrast();
history.replaceState({ view: "home" }, "");
byId("example").onclick = () => void example();
const box = byId<HTMLInputElement>("player");
byId("ask").addEventListener("submit", (event) => {
  event.preventDefault();
  const player = nameIn(box.value);
  if (validName(player)) void read(player);
  else byId("problem").textContent = "Lichess names have 2 to 30 letters, digits, _ or -.";
});
try {
  box.value = localStorage.getItem(REMEMBER) ?? "";
} catch {
  // Nothing remembered, nothing filled in.
}

/** Starts right away when the address names a player, or asks for the self check. */
function readAsked(): void {
  if (location.hash === "#check") {
    history.replaceState({ view: "check" }, "");
    byId("check").replaceChildren(...checkPage());
    return show("check", false);
  }
  const asked = new URLSearchParams(location.hash.slice(1)).get("player");
  if (!asked || !validName(asked)) return;
  box.value = asked;
  void read(asked);
}
readAsked();

