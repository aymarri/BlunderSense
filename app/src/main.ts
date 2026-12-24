import "@fontsource-variable/instrument-sans/wdth.css";
import "./style.css";
import { Board } from "./board.ts";
import { byId, count, make } from "./dom.ts";
import { Engine } from "./engine.ts";
import { analysedGames, batches, lastRating, Problem, validName } from "./games.ts";
import { Judges } from "./judge.ts";
import { usualRating } from "./level.ts";
import pieces from "./pieces.svg?raw";
import { type Report, ownTasks, report, type Tools } from "./report.ts";
import { Strip } from "./strip.ts";
import type { Decision, Judged } from "./types.ts";
import { Rust } from "./wasm.ts";

const THEMES =
  "Many sites say you are weak at endgames, or at spotting forks. This one does not, because it is " +
  "hard to prove. We are testing 24 such weaknesses on players with hundreds of analysed games, and " +
  "only those that last will appear here.";

const VIEWS = ["home", "progress", "nothing", "report", "train"] as const;
type View = (typeof VIEWS)[number];
const REMEMBER = "blundersense-player";

let rust: Promise<Rust> | undefined;
let engine: Engine | undefined;
let latest: Report | undefined;

const ready = (): Promise<Rust> =>
  (rust ??= fetch("blundersense.wasm")
    .then((answer) => answer.arrayBuffer())
    .then(Rust.start));

async function tools(): Promise<Tools> {
  return { rust: await ready(), engine: () => (engine ??= new Engine()) };
}

function show(view: View, step = true): void {
  for (const name of VIEWS) byId(name).hidden = name !== view;
  // Practising needs the whole screen.
  for (const name of ["how", "how-link"]) byId(name).hidden = view === "train" || view === "progress";
  if (step) {
    const address = latest?.real && view !== "home" ? `?player=${latest.player}` : "./";
    history[view === "progress" ? "replaceState" : "pushState"]({ view }, "", address);
  }
  scrollTo(0, 0);
  byId(view).querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
}

addEventListener("popstate", ({ state }) => {
  const view: View = state?.view ?? "home";
  // Half finished work is not worth going back to.
  show(view !== "progress" && byId(view).childElementCount ? view : "home", false);
});

/** Judges games as they arrive, and shows the dots while it does. */
async function judge(
  player: string,
  source: (signal: AbortSignal) => AsyncIterable<string[]>,
): Promise<Judged & { stopped: boolean }> {
  const whole: Judged = { games: 0, decisions: [] };
  const stop = new AbortController();
  byId("enough").onclick = () => stop.abort();
  const strip = new Strip(() => {});
  strip.element.inert = true;
  byId("live").replaceChildren(strip.element);
  const judges = await Judges.start();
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
  try {
    const running = new Set<Promise<void>>();
    let trouble: unknown;
    for await (const games of source(stop.signal)) {
      const work = judges
        .judge(player, games.join("\n"))
        .then((found) => {
          whole.games += found.games;
          whole.decisions.push(...found.decisions);
          read += games.length;
          // Often enough to look alive, and always once more after the last batch.
          timer ||= window.setTimeout(say, 150);
        })
        .catch((error) => {
          trouble ??= error;
        })
        .finally(() => running.delete(work));
      running.add(work);
      // The download may be faster than the judging. No need to hold all of it.
      if (running.size >= 12) await Promise.race(running);
    }
    await Promise.all(running);
    if (trouble) throw trouble;
  } catch (error) {
    if (!stop.signal.aborted) throw error;
  } finally {
    clearTimeout(timer);
    judges.stop();
  }
  whole.decisions.sort((a, b) => a.date - b.date || a.ply - b.ply);
  return { ...whole, stopped: stop.signal.aborted };
}

function present(found: Report, with_: Tools): void {
  latest = found;
  byId("report").replaceChildren(...report(found, with_, (own) => void practise(own)));
  show("report");
}

async function practise(own: boolean, level?: number): Promise<void> {
  const { training, forLevel, fromOwn, nearest, LEVELS } = await import("./train.ts");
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
  byId("train").replaceChildren(
    ...training(await tools(), tasks, heading, extra, () => history.back()),
  );
  if (!again) show("train");
}

/** The rating of a player without analysed games. */
let fallback: number | null = null;

async function read(player: string): Promise<void> {
  const problem = byId("problem");
  problem.textContent = "";
  latest = undefined;
  byId("reading").textContent = `Reading the games of ${player}`;
  show("progress");
  try {
    const judged = await judge(player, (signal) => analysedGames(player, signal));
    if (judged.games) {
      present({ player, real: true, judged }, await tools());
    } else if (judged.stopped) {
      return show("home");
    } else {
      fallback = await lastRating(player);
      nothing(player);
    }
    try {
      localStorage.setItem(REMEMBER, player);
    } catch {
      // Private windows may refuse. Typing the name again is no disaster.
    }
  } catch (error) {
    show("home");
    problem.textContent =
      error instanceof Problem ? error.message : "Something went wrong while judging your games.";
    if (!(error instanceof Problem)) console.error(error);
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
  latest = undefined;
  byId("reading").textContent = "Reading the example games";
  show("progress");
  try {
    const judged = await judge("Example", async function* () {
      yield* batches(await fetch("example.pgn"), 6);
    });
    present({ player: "Example", real: false, judged }, await tools());
  } catch (error) {
    show("home");
    byId("problem").textContent = "The example could not be loaded. Try again.";
    console.error(error);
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
  const player = box.value.trim().replace(/^@/, "");
  if (validName(player)) void read(player);
  else byId("problem").textContent = "Lichess names have only letters, digits, _ and -.";
});
try {
  box.value = localStorage.getItem(REMEMBER) ?? "";
} catch {
  // Nothing remembered, nothing filled in.
}
const asked = new URLSearchParams(location.search).get("player");
if (asked && validName(asked)) {
  box.value = asked;
  void read(asked);
}

