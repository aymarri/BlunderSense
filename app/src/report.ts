import { Board } from "./board.ts";
import { clock, count, day, make } from "./dom.ts";
import { type Engine, NO_ENGINE } from "./engine.ts";
import { claims, reasonFor, stops, type Stop } from "./explain.ts";
import { type Habit, habits, NEEDED, sideOf } from "./habits.ts";
import { inHundred, type Level, level, rare, usualRating, verdict } from "./level.ts";
import { Strip } from "./strip.ts";
import type { Decision, Judged } from "./types.ts";
import type { Rust } from "./wasm.ts";

export interface Report {
  player: string;
  /** False for the example, whose games cannot be opened on Lichess. */
  real: boolean;
  judged: Judged;
  /** Why some games are missing, if they are. */
  trouble?: string;
}

export interface Tools {
  rust: Rust;
  engine: () => Engine;
}

export function report(
  { player, real, judged, trouble }: Report,
  tools: Tools,
  train: (own: boolean) => void,
): HTMLElement[] {
  const found = level(judged.decisions, judged.games);
  const blunders = judged.decisions.filter((d) => d.blunder);
  const rating = usualRating(judged.decisions);
  const panel = blunderPanel(tools, real);
  const strip = new Strip((blunder, place, of) => panel.show(blunder, place, of));
  panel.step = (by) => strip.choose(strip.place + by);
  strip.fill(blunders);
  if (blunders.length) queueMicrotask(() => strip.choose(0));

  return [
    make("h1", { tabindex: "-1" }, `${verdict(found, real)}.`),
    make("p", { class: "lead" }, summary(found, player, real, rating)),
    ...(trouble
      ? [make("p", { class: "problem" }, "The download broke off, so some games may be missing.")]
      : []),
    ...(real
      ? []
      : [
          make(
            "p",
            { class: "soft" },
            "These are real games from 2017 with the names removed. Below, \"you\" is the player.",
          ),
        ]),
    ...(found.enough ? [scale(found), range(found)] : [notYet(found, real)]),
    ...(blunders.length
      ? [make("h2", {}, "Rare blunders and common ones"), sides(judged), strip.element, panel.element]
      : []),
    ...(blunders.length ? [make("h2", {}, "How you go wrong"), ...ways(blunders)] : []),
    make("h2", {}, "Practise"),
    ...practise(blunders, rating, train),
  ];
}

function summary(found: Level, player: string, real: boolean, rating: number | null): string {
  const who = real ? player : "The example player";
  const where = `${who} made ${count(found.blunders, "blunder")} in ${count(found.games, "analysed game")}`;
  return (
    `${where}, with a rating around ${rating && Math.round(rating / 10) * 10}. In the same ` +
    `positions with the same time left, a typical player of that rating would have made about ` +
    `${Math.round(found.expected)}.`
  );
}

const left = (ratio: number): number =>
  Math.min(100, Math.max(0, 50 + 50 * Math.log2(Math.max(ratio, 0.01))));

/** The two habits that can be told apart from luck. */
function ways(blunders: Decision[]): HTMLElement[] {
  const found = habits(blunders);
  if (!found.length) {
    const text =
      "Of 24 weaknesses we tested, only two last from one half of a player's games to the other: " +
      `putting a piece where it can be taken, and blundering with a capture. It takes about ${NEEDED} ` +
      `blunders to tell them apart from luck. These games have ${blunders.length}, so this report ` +
      "says nothing about them yet.";
    return [make("p", {}, text)];
  }
  return found.flatMap((habit: Habit) => [
    make("h3", {}, `${habit.name}: ${sideOf(habit)}`),
    make(
      "p",
      {},
      `${habit.times} of your ${blunders.length} blunders ${habit.what}. In the same positions, about ` +
        `${Math.round(habit.expected)} would be typical. ${habit.low > 1 ? habit.note : ""}`,
    ),
    scale(habit),
    make("p", { class: "soft" }, `${rangeWords(habit)}.`),
  ]);
}

type Range = Pick<Level, "ratio" | "low" | "high">;

function scale(found: Range): HTMLElement {
  const [low, high] = [left(found.low), left(found.high)];
  return make(
    "div",
    { class: "scale", role: "img", "aria-label": rangeWords(found) },
    make("i", { class: "rail" }),
    make("i", { class: "range", style: `left:${low}%;width:${high - low}%` }),
    make("i", { class: "typical" }),
    make("i", { class: "here", style: `left:${left(found.ratio)}%` }),
    make("span", {}, "Half as often"),
    make("span", { class: "middle" }, "Typical"),
    make("span", { class: "right" }, "Twice as often"),
  );
}

export function rangeWords({ low, high }: Range): string {
  const percent = (ratio: number) => Math.round(Math.abs(ratio - 1) * 100);
  const say = (ratio: number) =>
    percent(ratio) ? `${percent(ratio)}% ${ratio < 1 ? "less" : "more"} often` : "just as often";
  return `Between ${say(low)} and ${say(high)} ${percent(high) ? "than" : "as"} typical`;
}

const range = (found: Level): HTMLElement =>
  make(
    "p",
    { class: "soft" },
    `${rangeWords(found)}: that is the range these games allow, and it is right 9 times out of 10. ` +
      "More analysed games make it narrower.",
  );

function notYet(found: Level, real: boolean): HTMLElement {
  const more = `About ${count(found.missing, "more analysed game")} would be enough to compare you with other players.`;
  return make(
    "p",
    {},
    `With this few games, luck still counts for more than skill. ${more} `,
    real && "On Lichess, open a finished game and ask for a computer analysis.",
  );
}

function sides({ decisions }: Judged): HTMLElement {
  const blunders = decisions.filter((d) => d.blunder);
  const typical = (few: boolean) =>
    Math.round(decisions.filter((d) => rare(d) === few).reduce((sum, d) => sum + d.chance, 0));
  const mine = blunders.filter(rare).length;
  return make(
    "div",
    { class: "sides" },
    make(
      "p",
      { class: "yours" },
      make("strong", {}, mine),
      `where fewer than 10 in 100 players at your level go wrong. Typical: about ${typical(true)}.`,
    ),
    make(
      "p",
      { class: "shared" },
      make("strong", {}, blunders.length - mine),
      `where 10 in 100 or more do. Typical: about ${typical(false)}.`,
    ),
  );
}

function practise(
  blunders: Decision[],
  rating: number | null,
  train: (own: boolean) => void,
): HTMLElement[] {
  const own = ownTasks(blunders).length;
  return [
    make(
      "p",
      {},
      own
        ? `Play ${own === 1 ? "a position" : `${own} positions`} of your own again` +
            `${own === 1 ? "" : ", the ones that fewest others get wrong"}. ` +
            "Or take a set picked for your rating."
        : "Take a set of positions picked for your rating.",
    ),
    make(
      "div",
      { class: "row" },
      own &&
        make(
          "button",
          { type: "button", class: "main", onclick: () => train(true) },
          "Practise my own blunders",
        ),
      make(
        "button",
        { type: "button", class: own ? "plain" : "main", onclick: () => train(false) },
        rating ? "Practise positions for my rating" : "Practise positions",
      ),
    ),
  ];
}

/** Fewer seconds than this, and it was the clock that went wrong. Same as in stage 3. */
const ENOUGH_TIME = 30;

/** The ten blunders that fewest others would make, leaving out those made in a hurry. */
export function ownTasks(blunders: Decision[], most = 10): Decision[] {
  const calm = blunders.filter((d) => d.clock >= ENOUGH_TIME);
  return calm.sort((a, b) => a.chance - b.chance).slice(0, most);
}

interface Panel {
  element: HTMLElement;
  show(blunder: Decision, place: number, of: number): void;
  step: (by: number) => void;
}

/** One blunder: the board, how common it is, and why it was bad. */
function blunderPanel({ rust, engine }: Tools, real: boolean): Panel {
  const board = new Board();
  const title = make("h3");
  const facts = make("p");
  const told = make("div", { class: "told", role: "status" });
  const back = make(
    "button",
    { type: "button", class: "plain", onclick: () => panel.step(-1) },
    "Rarer",
  );
  const on = make(
    "button",
    { type: "button", class: "plain", onclick: () => panel.step(1) },
    "More common",
  );
  const element = make(
    "div",
    { class: "blunder" },
    title,
    facts,
    board.element,
    told,
    make("div", { class: "step" }, back, on),
  );
  let current: Decision | null = null;

  const picture = (blunder: Decision) =>
    board.show({
      fen: blunder.fen,
      white: blunder.white,
      move: blunder.played,
      arrow: "bad",
      label: `The position before ${blunder.san}: ${blunder.fen}`,
    });

  async function explain(blunder: Decision) {
    try {
      const reason = await reasonFor(engine(), rust, blunder.fen, blunder.played);
      if (current !== blunder) return;
      const afterwards = rust.moves(blunder.fen).find((m) => m.uci === blunder.played)!.fen;
      const said = claims(reason.words, blunder.fen, afterwards);
      const best = reason.best && `The engine prefers ${reason.best.san}.`;
      told.replaceChildren();
      if (!said.length) {
        told.append(
          make("p", {}, best, " There is no one-line reason here that the engine can prove."),
        );
        return;
      }
      const buttons: HTMLElement[] = [];
      const press = (chosen: HTMLElement) => {
        for (const b of buttons) b.setAttribute("aria-pressed", String(b === chosen));
      };
      const start = make(
        "button",
        { type: "button", "aria-pressed": "true", onclick: () => (press(start), picture(blunder)) },
        "The blunder",
      );
      buttons.push(start);
      for (const [i, { claim, from }] of said.entries()) {
        const steps = stops(rust, from, claim.line).map((stop: Stop) => {
          const button: HTMLElement = make(
            "button",
            {
              type: "button",
              "aria-pressed": "false",
              onclick: () => {
                press(button);
                board.show({
                  fen: stop.fen,
                  white: blunder.white,
                  move: stop.uci,
                  label: `After ${stop.san}: ${stop.fen}`,
                });
              },
            },
            stop.san,
          );
          buttons.push(button);
          return button;
        });
        told.append(
          make("p", {}, claim.text),
          make("div", { class: "moves" }, i === 0 && start, ...steps),
        );
      }
      if (best && !reason.words?.missed) told.append(make("p", { class: "soft" }, best));
    } catch {
      if (current === blunder) {
        told.replaceChildren(make("p", {}, NO_ENGINE));
      }
    }
  }

  const panel: Panel = {
    element,
    step: () => {},
    show(blunder, place, of) {
      current = blunder;
      picture(blunder);
      title.textContent = `${blunder.san} on ${day(blunder.date)}`;
      const from = Math.round(100 * blunder.before);
      const to = Math.max(0, Math.round(100 * (blunder.before - blunder.lost)));
      const common = inHundred(blunder.chance);
      facts.replaceChildren(
        `${common[0].toUpperCase()}${common.slice(1)} players at your level go wrong here. ` +
          `You had ${clock(blunder.clock)} left, and your winning chances fell from ${from}% to ${to}%. `,
      );
      if (real) {
        const side = blunder.white ? "" : "/black";
        const link = `https://lichess.org/${blunder.game}${side}#${blunder.ply + 1}`;
        facts.append(make("a", { href: link, target: "_blank", rel: "noopener" }, "Open the game"));
      }
      back.disabled = place === 0;
      on.disabled = place === of - 1;
      told.replaceChildren(make("p", { class: "soft" }, "Stockfish is looking for the reason."));
      // Sliding past many blunders should not queue a search for each of them.
      setTimeout(() => current === blunder && explain(blunder), 250);
    },
  };
  return panel;
}
