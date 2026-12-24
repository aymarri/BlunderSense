import deeper from "../../reports/trainable-positions/deeper-check.json";
import positions from "../../reports/trainable-positions/positions.json";
import { Board } from "./board.ts";
import { day, make } from "./dom.ts";
import { NO_ENGINE } from "./engine.ts";
import { AS_GOOD, claims, costOf, reasonFor } from "./explain.ts";
import { inHundred } from "./level.ts";
import type { Tools } from "./report.ts";
import type { Decision, Legal, Position } from "./types.ts";

export interface Task {
  fen: string;
  intro: string;
  /** Moves known to be right. Empty when the engine has to judge. */
  right: string[];
}

/** A deeper search found a second answer, or none that is clear, so these are left out. */
const doubtful = new Set(deeper.doubtful.map((d) => d.fen));
const sound = (positions.positions as Position[]).filter((p) => !doubtful.has(p.fen));

export const LEVELS = [...new Set(sound.map((p) => p.level))].sort((a, b) => a - b);

export const nearest = (rating: number): number =>
  LEVELS.reduce((best, l) => (Math.abs(l - rating) < Math.abs(best - rating) ? l : best));

export const forLevel = (level: number): Task[] =>
  sound
    .filter((p) => p.level === level)
    .map((p) => ({
      fen: p.fen,
      right: p.right,
      intro: `${inHundred(p.chance_here / 100)} players rated ${level} blunder here.`,
    }));

export const fromOwn = (blunders: Decision[]): Task[] =>
  blunders.map((d) => ({
    fen: d.fen,
    right: [],
    intro: `From your game on ${day(d.date)}. ${sentence(inHundred(d.chance))} players at your level go wrong here.`,
  }));

const sentence = (text: string) => text[0].toUpperCase() + text.slice(1);

export function training(
  { rust, engine }: Tools,
  tasks: Task[],
  heading: string,
  extra: HTMLElement | null,
  finish: () => void,
): HTMLElement[] {
  const board = new Board();
  const pips = make("div", { class: "pips", "aria-hidden": "true" });
  const title = make("h1", { tabindex: "-1" }, heading);
  const place = make("h2");
  const intro = make("p");
  const answer = make("div", { class: "answer", role: "status" });
  const buttons = make("div", { class: "row" });
  const card = make("div", { class: "task" }, pips, place, intro, board.element, answer, buttons);
  const results: (boolean | undefined)[] = tasks.map(() => undefined);
  let at = 0;

  const button = (text: string, act: () => void, main = false) =>
    make("button", { type: "button", class: main ? "main" : "plain", onclick: act }, text);

  function mark(good: boolean) {
    results[at] ??= good;
    paint();
  }

  function paint() {
    pips.replaceChildren(
      ...results.map((r, i) =>
        make("i", { class: r === undefined ? (i === at ? "now" : "") : r ? "right" : "wrong" }),
      ),
    );
  }

  function ask() {
    const task = tasks[at];
    const white = task.fen.split(" ")[1] === "w";
    paint();
    place.textContent = `Position ${at + 1} of ${tasks.length}: ${white ? "White" : "Black"} to move`;
    intro.textContent = sentence(task.intro);
    answer.replaceChildren(
      make("p", {}, "Find a good move. Tap a piece, then the square it goes to."),
    );
    buttons.replaceChildren(button("Show me", () => give(task)));
    const legal = rust.moves(task.fen);
    const label = `Position with ${white ? "White" : "Black"} to move`;
    board.show({ fen: task.fen, white, label }, legal, (move) => check(task, move));
  }

  const next = (): HTMLElement =>
    at + 1 < tasks.length
      ? button("Next position", () => (at++, ask(), card.scrollIntoView()), true)
      : button("Finish", end, true);

  const put = (task: Task, move: Legal, arrow?: "good" | "bad") =>
    board.show({
      fen: move.fen,
      white: task.fen.split(" ")[1] === "w",
      move: move.uci,
      arrow,
      label: `After ${move.san}`,
    });

  async function check(task: Task, move: Legal) {
    put(task, move);
    answer.replaceChildren(make("p", { class: "soft" }, `Checking ${move.san}.`));
    buttons.replaceChildren();
    const here = at;
    let good = task.right.includes(move.san);
    let words: HTMLElement[] = [];
    if (!good) {
      try {
        const reason = await reasonFor(engine(), rust, task.fen, move.uci);
        good = !task.right.length && reason.before - reason.after <= AS_GOOD;
        const [claim] = claims(reason.words, task.fen, move.fen);
        words = [
          make("p", {}, claim && claim.from === move.fen ? claim.claim.text : costOf(reason)),
        ];
      } catch {
        if (!task.right.length) {
          answer.replaceChildren(make("p", {}, NO_ENGINE));
          buttons.replaceChildren(button("Try again", ask), next());
          return;
        }
      }
    }
    if (here !== at) return;
    mark(good);
    put(task, move, good ? "good" : "bad");
    if (good) {
      answer.replaceChildren(
        make("p", {}, make("strong", { class: "good" }, `${move.san} is right. `)),
      );
      buttons.replaceChildren(next());
    } else {
      answer.replaceChildren(
        make("p", {}, make("strong", { class: "bad" }, `${move.san} is not the move. `)),
        ...words,
      );
      buttons.replaceChildren(button("Try again", ask), button("Show me", () => give(task)));
    }
  }

  async function give(task: Task) {
    mark(false);
    buttons.replaceChildren();
    const legal = rust.moves(task.fen);
    let best = legal.find((m) => task.right.includes(m.san));
    if (!best) {
      answer.replaceChildren(make("p", { class: "soft" }, "Stockfish is looking."));
      const look = await engine()
        .look(task.fen)
        .catch(() => null);
      best = legal.find((m) => m.uci === look?.line[0]);
    }
    if (best) put(task, best, "good");
    const text = best ? `${best.san} is a good move here.` : NO_ENGINE;
    answer.replaceChildren(make("p", {}, text));
    buttons.replaceChildren(next());
  }

  function end() {
    const good = results.filter(Boolean).length;
    title.textContent = `You found ${good} of ${tasks.length} on the first try.`;
    card.replaceChildren(
      pips,
      make(
        "p",
        {},
        good < tasks.length
          ? "The ones you missed are worth another try in a few days."
          : "Nothing missed. Try a higher rating next, or come back after a few more games.",
      ),
      make(
        "div",
        { class: "row" },
        button("Go again", () => {
          results.fill(undefined);
          at = 0;
          title.textContent = heading;
          card.replaceChildren(pips, place, intro, board.element, answer, buttons);
          ask();
        }),
        button("Back", finish, true),
      ),
    );
    title.focus();
  }

  ask();
  return extra ? [title, extra, card] : [title, card];
}
