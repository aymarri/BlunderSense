import deeper from "../../reports/trainable-positions/deeper-check.json";
import positions from "../../reports/trainable-positions/positions.json";
import { Board } from "./board.ts";
import { Crowd } from "./crowd.ts";
import { count, day, make } from "./dom.ts";
import { NO_ENGINE } from "./engine.ts";
import { AS_GOOD, claims, costOf, reasonFor } from "./explain.ts";
import { inHundred } from "./level.ts";
import type { Tools } from "./report.ts";
import type { Decision, Legal, Position } from "./types.ts";

export interface Task {
  fen: string;
  /** Where the position is from, if there is something to say about it. */
  from?: string;
  /** How common the blunder is, for after the answer. Empty when nobody knows. */
  intro: string;
  /** Moves known to be right. Empty when the engine has to judge. */
  right: string[];
  /** How likely a blunder is for the players the intro talks about. */
  chance: number | null;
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
      chance: p.chance_here / 100,
      intro: `${inHundred(p.chance_here / 100)} players rated ${level} blunder here.`,
    }));

export const fromOwn = (blunders: Decision[]): Task[] =>
  blunders.map((d) => ({
    fen: d.fen,
    right: [],
    chance: d.apart ? null : d.chance,
    from: `From your game on ${day(d.date)}.`,
    intro: d.apart ? "" : `${inHundred(d.chance)} players at your level go wrong here.`,
  }));

const sentence = (text: string) => text[0].toUpperCase() + text.slice(1);

/** Where practising starts: your own blunders, or a set for a rating. */
export function chooser(own: number, rating: number | null, example: boolean): HTMLElement[] {
  const chosen = nearest(rating ?? 1500);
  const pick = make(
    "select",
    { id: "level", onchange: () => (start.href = `#practice=${pick.value}`) },
    ...LEVELS.map((l) => make("option", { value: l, selected: l === chosen }, l)),
  );
  const start = make("a", { class: own ? "plain" : "main", href: `#practice=${chosen}` }, "Start");
  const top = LEVELS[LEVELS.length - 1];
  const far = rating !== null && Math.abs(rating - chosen) > 100;
  return [
    make("h1", { tabindex: "-1" }, "Practise"),
    make("p", { class: "lead" }, "Real positions from real games. Find a good move."),
    own > 0 &&
      make(
        "div",
        { class: "offer" },
        make("h2", {}, example ? "The example player's blunders" : "Your own blunders"),
        make(
          "p",
          {},
          `${count(own, "position")} from ${example ? "the example" : "your"} games: the blunders that ` +
            "fewest others would make, without the ones made in a hurry.",
        ),
        make("a", { class: "main", href: "#practice=own" }, "Start"),
      ),
    make(
      "div",
      { class: "offer" },
      make("h2", {}, "Picked for a rating"),
      make(
        "p",
        {},
        "Positions that many players of this rating get wrong, each with a clear answer that a deep " +
          "search has confirmed.",
      ),
      far && make("p", {}, `There is no set for ${rating} yet. ${rating > top ? top : chosen} is the nearest.`),
      make("div", { class: "row" }, make("label", { for: "level" }, "Rating"), pick, start),
    ),
  ].filter((e) => e !== false);
}

export function training({ rust, engine }: Tools, tasks: Task[], heading: string): HTMLElement[] {
  const board = new Board();
  const crowd = new Crowd();
  const pips = make("div", { class: "pips", "aria-hidden": "true" });
  const title = make("h1", { tabindex: "-1" }, heading);
  const place = make("h2");
  const intro = make("p");
  const answer = make("div", { class: "answer", role: "status" });
  const buttons = make("div", { class: "row" });
  const after = make("div", { class: "others" });
  const inside = [
    make("div", { class: "words" }, pips, place, intro),
    make("div", { class: "play" }, board.element),
    make("div", { class: "after" }, answer, buttons, after, board.tools),
  ];
  const card = make("div", { class: "task" }, ...inside);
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
    intro.textContent = task.from ?? "";
    after.replaceChildren();
    answer.replaceChildren(
      make("p", {}, "Find a good move. Drag a piece, or tap it and then its square."),
    );
    buttons.replaceChildren(button("Show me", () => give(task)));
    const legal = rust.moves(task.fen);
    const label = `Position with ${white ? "White" : "Black"} to move`;
    board.show({ fen: task.fen, white, label }, legal, (move) => check(task, move));
  }

  const next = (): HTMLElement =>
    at + 1 < tasks.length
      ? button("Next position", () => (at++, ask(), title.scrollIntoView()), true)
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
      others(task);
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
    others(task);
    buttons.replaceChildren(next());
  }

  /** Who else gets it wrong. Only afterwards, because before that it is a hint. */
  function others(task: Task): void {
    after.replaceChildren();
    if (task.chance !== null) {
      crowd.show(task.chance, false);
      after.append(crowd.element, make("p", { class: "soft" }, sentence(task.intro)));
    }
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
          inside[0].prepend(pips);
          card.replaceChildren(...inside);
          ask();
        }),
        make("a", { class: "main", href: "#practice" }, "Done"),
      ),
    );
    title.focus();
  }

  ask();
  return [title, card];
}
