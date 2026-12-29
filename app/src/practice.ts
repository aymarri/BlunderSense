/** The practice pages: what to do today, and one position after the other. */
import { Board } from "./board.ts";
import { Crowd } from "./crowd.ts";
import { count, day, make } from "./dom.ts";
import { NO_ENGINE } from "./engine.ts";
import { AS_GOOD, claims, costOf, reasonFor } from "./explain.ts";
import { inHundred } from "./level.ts";
import { type Ask, type Card, dueNow, type Find, isAsk, SESSION, type Task } from "./memory.ts";
import { punish } from "./punish.ts";
import { LEVELS, nearest } from "./tasks.ts";
import type { Tools } from "./told.ts";
import type { Legal } from "./types.ts";

interface Choice {
  /** How many own blunders there are to replay. */
  own: number;
  rating: number | null;
  /** The rating comes from the visitor's games, and not from the last set. */
  measured: boolean;
  /** The games on show are the example's. */
  example: boolean;
  cards: Card[];
  today: number;
  /** Practised already today. */
  done: boolean;
  /** The drill of a running test. The other one is not to be trained then. */
  only?: Ask["kind"];
}

/** Where practising starts. `rest` goes below everything. */
export function chooser(
  { own, rating, measured, example, cards, today, done, only }: Choice,
  ...rest: HTMLElement[]
): HTMLElement[] {
  const chosen = nearest(rating ?? 1500);
  const pick = make(
    "select",
    { id: "level", onchange: () => (start.href = `#practice=${pick.value}`) },
    ...LEVELS.map((l) => make("option", { value: l, selected: l === chosen }, l)),
  );
  const start = make("a", { class: "plain", href: `#practice=${chosen}` }, "Start");
  const due = dueNow(cards, today).length;
  const parts = [
    due > 0 && `${due > 6 ? "some" : due} that you missed before`,
    own > 0 && !example && "some of your own blunders",
    `new ones for ${measured && !example ? `your rating, about ${chosen}` : `a rating of ${chosen}`}`,
    "a few quick questions about habits",
  ].filter((part) => part !== false);
  const last = parts.pop();
  const offer = (title: string, text: string, link: HTMLElement) =>
    make("div", { class: "offer" }, make("h2", {}, title), make("p", {}, text), link);
  const go = (href: string, text = "Start") => make("a", { class: "plain", href }, text);
  return [
    make("h1", { tabindex: "-1" }, done ? "Done for today." : "Today's practice"),
    make(
      "p",
      { class: "lead" },
      done
        ? "Come back tomorrow, or go on for as long as you like."
        : `${SESSION} positions, about five minutes: ${parts.join(", ")}, and ${last}.`,
    ),
    make(
      "p",
      {},
      make(
        "a",
        { class: done ? "plain" : "main", href: "#practice=today" },
        done ? "Another ten" : "Start",
      ),
    ),
    make("p", { class: "soft" }, "What you miss comes back tomorrow, then after 3, 8, 21 and 60 days."),
    ...(own > 0
      ? [
          offer(
            example ? "The example player's blunders" : "Your own blunders",
            `${count(own, "position")} from ${example ? "the example" : "your"} games: the blunders that ` +
              "fewest others would make, without the ones made in a hurry.",
            go("#practice=own"),
          ),
        ]
      : []),
    only !== "take" &&
      offer(
        "Is this piece safe there?",
        "A drill for one of the two habits that last: putting a piece where it can be won. Half of the " +
          "moves are fine.",
        go("#practice=safe"),
      ),
    only !== "safe" &&
      offer(
        "Should you take?",
        "A drill for the other one: blundering with a capture. Half of these captures are right.",
        go("#practice=take"),
      ),
    make(
      "div",
      { class: "offer" },
      make("h2", {}, "Picked for a rating"),
      make(
        "p",
        {},
        "Positions from real games that many players of this rating get wrong, each with a clear " +
          "answer that a deep search has confirmed.",
      ),
      make("div", { class: "row" }, make("label", { for: "level" }, "Rating"), pick, start),
    ),
    ...rest,
  ].filter((part) => part !== false);
}

const sentence = (text: string) => text[0].toUpperCase() + text.slice(1);
const whiteToMove = ({ fen }: { fen: string }) => fen.split(" ")[1] === "w";

interface Run {
  tasks: Task[];
  heading: string;
  /** Told once for every position, with the first answer. */
  answered: (task: Task, right: boolean) => void;
  /** More to say at the end, and it may take a moment. */
  end: () => Promise<string>;
}

export function training(tools: Tools, { tasks, heading, answered, end }: Run): HTMLElement[] {
  const { rust, engine } = tools;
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
  const say = (words: (HTMLElement | string)[], choices: HTMLElement[]) => {
    answer.replaceChildren(...words.map((w) => (typeof w === "string" ? make("p", {}, w) : w)));
    buttons.replaceChildren(...choices);
  };

  function mark(good: boolean) {
    if (results[at] === undefined) {
      results[at] = good;
      answered(tasks[at], good);
    }
    paint();
  }

  function paint() {
    pips.replaceChildren(
      ...results.map((r, i) =>
        make("i", { class: r === undefined ? (i === at ? "now" : "") : r ? "right" : "wrong" }),
      ),
    );
  }

  const put = (task: Task, move: Legal, arrow?: "good" | "bad") =>
    board.show({
      fen: move.fen,
      white: whiteToMove(task),
      move: move.uci,
      arrow,
      label: `After ${move.san}`,
    });

  const next = (): HTMLElement =>
    at + 1 < tasks.length
      ? button("Next position", () => (at++, ask(), title.scrollIntoView()), true)
      : button("Finish", () => void finish(), true);

  function ask() {
    const task = tasks[at];
    paint();
    after.replaceChildren();
    const to = `${whiteToMove(task) ? "White" : "Black"} to move`;
    place.textContent = `Position ${at + 1} of ${tasks.length}: ${to}`;
    intro.textContent = "";
    if (isAsk(task)) return question(task);
    if (task.date) intro.textContent = `From your game on ${day(task.date)}.`;
    find(task);
  }

  function find(task: Find) {
    say(
      ["Find a good move. Drag a piece, or tap it and then its square."],
      [button("Show me", () => void give(task))],
    );
    const label = `Position with ${whiteToMove(task) ? "White" : "Black"} to move`;
    const legal = rust.moves(task.fen);
    board.show({ fen: task.fen, white: whiteToMove(task), label }, legal, (m) => void check(task, m));
  }

  /** Lets the visitor play the mistake out from the other side. */
  const punishing = (move: Legal, back: () => void) =>
    button("Punish it yourself", () => {
      after.replaceChildren();
      const before = place.textContent;
      place.textContent = `You are ${whiteToMove(move) ? "White" : "Black"} now`;
      const leave = () => button("Back to the exercise", () => ((place.textContent = before), back()));
      punish(tools, { board, say, back: leave }, move.fen).catch(() => say([NO_ENGINE], [leave()]));
    });

  async function check(task: Find, move: Legal) {
    put(task, move);
    say([make("p", { class: "soft" }, `Checking ${move.san}.`)], []);
    const here = at;
    let good = task.right.includes(move.uci);
    let words = "";
    if (!good) {
      try {
        const reason = await reasonFor(engine(), rust, task.fen, move.uci);
        good = !task.right.length && reason.before - reason.after <= AS_GOOD;
        const [claim] = claims(reason.words, task.fen, move.fen);
        words = claim && claim.from === move.fen ? claim.claim.text : costOf(reason);
      } catch {
        if (here !== at) return;
        if (!task.right.length) return say([NO_ENGINE], [button("Try again", ask), next()]);
      }
    }
    if (here !== at) return;
    mark(good);
    put(task, move, good ? "good" : "bad");
    if (good) {
      say([line("good", `${move.san} is right.`)], [next()]);
      return others(task);
    }
    say(
      [line("bad", `${move.san} is not the move.`), ...(words ? [words] : [])],
      [
        button("Try again", ask),
        ...(move.over ? [] : [punishing(move, ask)]),
        button("Show me", () => void give(task)),
      ],
    );
  }

  const line = (kind: "good" | "bad", text: string, more = "") =>
    make("p", {}, make("strong", { class: kind }, `${text} `), more);

  async function give(task: Find) {
    mark(false);
    buttons.replaceChildren();
    const here = at;
    const legal = rust.moves(task.fen);
    let best = legal.find((m) => task.right.includes(m.uci));
    if (!best) {
      say([make("p", { class: "soft" }, "Stockfish is looking.")], []);
      const look = await engine()
        .look(task.fen)
        .catch(() => null);
      if (here !== at) return;
      best = legal.find((m) => m.uci === look?.line[0]);
    }
    if (best) put(task, best, "good");
    say([best ? `${best.san} is a good move here.` : NO_ENGINE], [next()]);
    others(task);
  }

  /** What others do here. Only afterwards, because before that it is a hint. */
  function others({ fen, right, chance, played, blunder, level }: Find): void {
    after.replaceChildren();
    const soft = (text: string) => make("p", { class: "soft" }, text);
    if (chance !== null) {
      crowd.show(chance, false);
      after.append(
        crowd.element,
        soft(`${sentence(inHundred(chance))} players at your level go wrong here.`),
      );
    }
    const real = rust.moves(fen).find((m) => m.uci === played);
    if (!real) return;
    const did = right.includes(real.uci)
      ? `found ${real.san}`
      : blunder
        ? `went wrong with ${real.san}`
        : `played ${real.san}, a smaller mistake`;
    after.append(soft(`In the real game, a player rated about ${level} ${did}.`));
  }

  function question(task: Ask) {
    const move = rust.moves(task.fen).find((m) => m.uci === task.move)!;
    const safe = task.kind === "safe";
    const show = () =>
      board.show({
        fen: task.fen,
        white: whiteToMove(task),
        move: task.move,
        arrow: "asked",
        label: `The move in question is ${move.san}: ${task.fen}`,
      });
    const reply = (yes: boolean) => {
      const right = yes === task.yes;
      mark(right);
      const first = rust.moves(move.fen).find((m) => m.uci === task.line[0]);
      const truth = task.yes
        ? safe
          ? `${move.san} is safe.`
          : `${move.san} is right.`
        : safe
          ? `${move.san} is not safe.`
          : `${move.san} is a mistake.`;
      const why = task.yes
        ? safe
          ? "Taking it wins nothing, and the move is good."
          : "Nothing better was there."
        : first
          ? `The answer is ${first.san}.`
          : "";
      put(task, move, task.yes ? "good" : "bad");
      say(
        [line(right ? "good" : "bad", right ? "Right." : "No.", `${truth} ${why}`)],
        [...(task.yes || move.over ? [] : [punishing(move, () => reply(yes))]), next()],
      );
    };
    show();
    say(
      [safe ? `${move.san}: is this piece safe there?` : `${move.san}: should you take?`],
      [
        button(safe ? "Yes, it is safe" : "Yes, take", () => reply(true)),
        button(safe ? "No, it can be won" : "No, leave it", () => reply(false)),
      ],
    );
  }

  async function finish() {
    const good = results.filter(Boolean).length;
    title.textContent = `You got ${good} of ${tasks.length} on the first try.`;
    const more = make("p");
    card.replaceChildren(
      pips,
      make(
        "p",
        {},
        good < tasks.length
          ? "The ones you missed come back tomorrow, and later again."
          : "Nothing missed. A higher rating might be more fun.",
      ),
      more,
      make("div", { class: "row" }, make("a", { class: "main", href: "#practice" }, "Done")),
    );
    title.focus();
    more.textContent = await end();
  }

  ask();
  return [title, card];
}
