import { Board } from "./board.ts";
import { Crowd } from "./crowd.ts";
import { clock, count, day, make } from "./dom.ts";
import { type Engine, NO_ENGINE } from "./engine.ts";
import { claims, reasonFor, stops, type Stop } from "./explain.ts";
import { type Habit, habits, NEEDED, sideOf } from "./habits.ts";
import {
  comparable,
  inHundred,
  type Level,
  level,
  rare,
  strength,
  usualRating,
  verdict,
} from "./level.ts";
import { legend, Pile } from "./pile.ts";
import type { Decision, Judged } from "./types.ts";
import type { Site, Who } from "./sites.ts";
import type { Rust } from "./wasm.ts";

export interface Report {
  /** Nobody for the example, whose games cannot be opened anywhere. */
  who?: Who;
  judged: Judged;
  /** Why some games are missing, if they are. */
  trouble?: string;
  /** Scores more games on this device. */
  more?: () => void;
}

export interface Tools {
  rust: Rust;
  engine: () => Engine;
}

export function report(shown: Report, tools: Tools): HTMLElement[] {
  const { who, trouble, more: grow } = shown;
  const judged = comparable(shown.judged);
  const { decisions, games } = judged;
  if (!games && shown.judged.games) return uncompared(shown, tools);
  const found = level(decisions, games);
  const blunders = decisions.filter((d) => d.blunder);
  const rating = usualRating(decisions);
  const panel = blunderPanel(tools, who?.site);
  const pile = new Pile((blunder, place, of, byHand) => {
    panel.show(blunder, place, of);
    // On a phone the blunder is further down, so a tapped dot brings it up.
    if (byHand) panel.element.scrollIntoView({ block: "nearest" });
  });
  panel.step = (by) => pile.choose(pile.place + by);
  pile.fill(decisions);
  if (blunders.length) queueMicrotask(() => pile.choose(0));
  const own = ownTasks(blunders).length;
  const mine = blunders.filter(rare).length;
  const habit = habits(blunders);
  const scoreMore = (kind: string) =>
    grow &&
    make("button", { type: "button", class: `${kind} grow`, onclick: grow }, "Score more games here");

  return [
    make(
      "div",
      { class: "message" },
      make("h1", { tabindex: "-1" }, `${verdict(found, !!who)}.`),
      trouble && make("p", { class: "problem" }, trouble),
      ...(blunders.length ? [pile.element, legend()] : []),
      make("p", { class: "summary" }, summary(found, who, rating)),
      make(
        "p",
        { class: "next" },
        !found.enough && scoreMore("main"),
        make(
          "a",
          {
            class: found.enough || !grow ? "main" : "plain",
            href: own ? "#practice=own" : "#practice=set",
          },
          own > 1
            ? `Replay your ${own} rarest blunders`
            : own
              ? "Replay your rarest blunder"
              : "Practise positions for my rating",
        ),
      ),
    ),
    make(
      "div",
      { class: "details" },
      more(
        "How sure is this?",
        found.enough ? shortRange(found) : "Not yet",
        ...(found.enough ? [scale(found), range(found)] : [notYet(found)]),
        found.enough && scoreMore("plain"),
      ),
      blunders.length > 0 &&
        more(
          "Rare or common?",
          `${mine} rare, ${blunders.length - mine} common`,
          sides(judged),
          make(
            "p",
            {},
            "Everybody has a few rare blunders, so one of them proves little. What counts is having " +
              "more than the line in the picture, which is what a typical player would have made.",
          ),
        ),
      blunders.length > 0 &&
        more(
          "How you go wrong",
          habit.length ? "Two habits" : "Too early",
          ...ways(blunders, habit),
        ),
      more(
        "What this is based on",
        count(games, "game"),
        ...basis(judged, who),
        leftOut(shown.judged),
      ),
    ),
    ...(blunders.length ? [panel.element] : []),
  ];
}

const STUDY = "https://github.com/aymarri/BlunderSense/tree/main/reports/chess-com";

/** The speeds in which nobody knows what a rating on chess.com means for the model. */
function apart({ decisions }: Judged): { speeds: string; games: number } | null {
  const some = decisions.filter((d) => d.apart);
  if (!some.length) return null;
  const names = ["bullet", "blitz", "rapid"].filter((name) => some.some((d) => d.speed === name));
  return {
    speeds: names.join(" and ").replace(" and ", names.length > 2 ? ", " : " and "),
    games: new Set(some.map((d) => d.game)).size,
  };
}

const why = (speeds: string): (string | HTMLElement)[] => [
  "To compare you with others, the app has to know what your rating means on Lichess. For " +
    `${speeds} on chess.com, our test could not say that well enough. `,
  make("a", { href: STUDY, target: "_blank", rel: "noopener" }, "What we measured"),
];

function leftOut(judged: Judged): HTMLElement | false {
  const some = apart(judged);
  return (
    !!some &&
    make("p", {}, `${count(some.games, "more game")} are not counted here. `, ...why(some.speeds))
  );
}

/** For games that no other player can be compared with: the blunders alone, the worst first. */
function uncompared({ who, judged, trouble, more: grow }: Report, tools: Tools): HTMLElement[] {
  const blunders = judged.decisions.filter((d) => d.blunder).sort((a, b) => b.lost - a.lost);
  const panel = blunderPanel(tools, who?.site, ["Worse", "Less bad"]);
  let at = 0;
  panel.step = (by) => {
    at = Math.min(blunders.length - 1, Math.max(0, at + by));
    panel.show(blunders[at], at, blunders.length);
  };
  if (blunders.length) queueMicrotask(() => panel.step(0));
  return [
    make(
      "div",
      { class: "message" },
      make(
        "h1",
        { tabindex: "-1" },
        `${count(blunders.length, "blunder")} in ${count(judged.games, "game")}.`,
      ),
      trouble && make("p", { class: "problem" }, trouble),
      make("p", { class: "summary" }, "Whether that is a lot for your level, this page can't say."),
      make("p", {}, ...why(apart(judged)!.speeds)),
      make(
        "p",
        { class: "next" },
        make(
          "a",
          { class: "main", href: blunders.length ? "#practice=own" : "#practice=set" },
          blunders.length ? "Replay your worst blunders" : "Practise positions for my rating",
        ),
        grow &&
          make("button", { type: "button", class: "plain grow", onclick: grow }, "Score more games here"),
      ),
    ),
    ...(blunders.length ? [panel.element] : []),
  ];
}

/** One line that says it all, and opens for the rest. */
const more = (
  title: string,
  short: string,
  ...inside: (HTMLElement | false | undefined)[]
): HTMLElement =>
  make(
    "details",
    {},
    make("summary", {}, make("h2", {}, title), make("span", {}, short)),
    make("div", {}, ...inside),
  );

function summary(found: Level, player: Who | undefined, rating: number | null): string {
  const who = player ? player.name : "The example player";
  const where = `${who} made ${count(found.blunders, "blunder")} in ${count(found.games, "game")}`;
  return (
    `${where}. The lines mark a typical ${rating && Math.round(rating / 10) * 10} player in the same ` +
    `positions: about ${Math.round(found.expected)}.`
  );
}

function basis({ decisions, games }: Judged, who?: Who): (HTMLElement | false)[] {
  const speeds = ["bullet", "blitz", "rapid"].flatMap((speed) => {
    const some = new Set(decisions.filter((d) => d.speed === speed).map((d) => d.game)).size;
    return some ? [`${some} ${speed}`] : [];
  });
  const dates = decisions.map((d) => d.date).filter(Boolean);
  const [first, last] = [Math.min(...dates), Math.max(...dates)];
  const when = first === last ? `on ${day(first)}` : `from ${day(first)} to ${day(last)}`;
  return [
    make(
      "p",
      {},
      `${count(games, "game")} ${dates.length ? when : ""}: ${speeds.join(", ")}. That is ` +
        `${count(decisions.length, "decision")} where a blunder was possible.`,
    ),
    ...translated(decisions),
    earlier(decisions),
    who
      ? sources(decisions, games)
      : make(
          "p",
          {},
          "These are real games from 2017 with the names removed. On this page, “you” is that player.",
        ),
  ];
}

/** Ratings on chess.com mean something else, in every speed. */
function translated(decisions: Decision[]): HTMLElement[] {
  const pairs = (["bullet", "blitz", "rapid"] as const).flatMap((speed) => {
    const some = decisions.filter((d) => d.speed === speed && d.strength);
    const [here, there] = [usualRating(some), strength(some)];
    return here && there ? [`${here} in ${speed} is like ${Math.round(there / 10) * 10}`] : [];
  });
  if (!pairs.length) return [];
  return [
    make(
      "p",
      {},
      "The model knows ratings on Lichess, so yours were converted. Players with these chess.com " +
        `ratings blunder about as often as those on Lichess: ${pairs.join(", ")}.`,
    ),
  ];
}

/**
 * From the first day to the last, players with the same rating blundered this many percent more
 * often than those the model learned from. Measured in reports/own-scores.
 */
const EARLIER = { first: 20201201, last: 20221204, more: 8 };

function earlier(decisions: Decision[]): HTMLElement | false {
  const { first, last, more } = EARLIER;
  // Whether the same is true on chess.com is not known.
  const some = decisions.filter((d) => !d.strength && d.date >= first && d.date <= last);
  const games = new Set(some.map(({ game }) => game)).size;
  return (
    games > 0 &&
    make(
      "p",
      {},
      "“Typical” means a player of 2026 with the same rating. In 2021 and 2022, players with the same " +
        `rating blundered about ${more}% more often, so ${count(games, "game")} from then may look a ` +
        "little too bad here.",
    )
  );
}

/** Who scored the games. The two engines are close, but not the same. */
function sources(decisions: Decision[], games: number): HTMLElement {
  const own = new Set(decisions.filter((d) => d.own).map((d) => d.game)).size;
  const theirs = "Lichess analysed them because somebody asked for it.";
  const ours =
    "Stockfish scored them on this device. It is a smaller engine with less time than the one Lichess " +
    "uses, and the numbers here allow for that.";
  if (!own) return make("p", {}, theirs);
  if (own === games) return make("p", {}, ours);
  return make(
    "p",
    {},
    `${count(games - own, "game")}: ${theirs} ${count(own, "game")}: ${ours}`,
  );
}

const left = (ratio: number): number =>
  Math.min(100, Math.max(0, 50 + 50 * Math.log2(Math.max(ratio, 0.01))));

/** The two habits that can be told apart from luck. */
function ways(blunders: Decision[], found: Habit[]): HTMLElement[] {
  if (!found.length) {
    const text =
      "Of 24 weaknesses we tested, only two last from one half of a player's games to the other: " +
      `putting a piece where it can be taken, and blundering with a capture. It takes about ${NEEDED} ` +
      `blunders to tell them apart from luck. These games have ${blunders.length}, so this report ` +
      "says nothing about them yet.";
    return [make("p", {}, text)];
  }
  return found.flatMap((habit) => [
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

/** "-5% to +12%" */
export function shortRange({ low, high }: Pick<Range, "low" | "high">): string {
  const say = (ratio: number) => {
    const percent = Math.round((ratio - 1) * 100);
    return percent > 0 ? `+${percent}%` : `${percent}%`.replace("-", "\u2212");
  };
  return `${say(low)} to ${say(high)}`;
}

const range = (found: Level): HTMLElement =>
  make(
    "p",
    { class: "soft" },
    `${rangeWords(found)}: that is the range these games allow, and it is right 9 times out of 10. ` +
      "More games make it narrower.",
  );

const notYet = (found: Level): HTMLElement =>
  make(
    "p",
    {},
    "With this few games, luck still counts for more than skill. About " +
      `${count(found.missing, "more game")} would be enough to compare you with other players.`,
  );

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

/** Fewer seconds than this, and it was the clock that went wrong. Same as in stage 3. */
const ENOUGH_TIME = 30;

/**
 * The ten blunders that fewest others would make, leaving out those made in a hurry. Where nobody
 * can be compared, the ten worst.
 */
export function ownTasks(blunders: Decision[], most = 10): Decision[] {
  const calm = blunders.filter((d) => d.clock >= ENOUGH_TIME);
  const fair = calm.filter((d) => !d.apart).sort((a, b) => a.chance - b.chance);
  return (fair.length ? fair : calm.sort((a, b) => b.lost - a.lost)).slice(0, most);
}

interface Panel {
  element: HTMLElement;
  show(blunder: Decision, place: number, of: number): void;
  step: (by: number) => void;
}

/** One blunder: the board, how common it is, and why it was bad. */
function blunderPanel(
  { rust, engine }: Tools,
  site?: Site,
  [before, after] = ["Rarer", "More common"],
): Panel {
  const board = new Board();
  const crowd = new Crowd();
  const place = make("p", { class: "soft" });
  const title = make("h2");
  const common = make("p");
  const facts = make("p", { class: "soft" });
  const told = make("div", { class: "told", role: "status" });
  const step = (text: string, by: number) =>
    make("button", { type: "button", class: "plain", onclick: () => panel.step(by) }, text);
  const back = step(before, -1);
  const on = step(after, 1);
  const element = make(
    "div",
    { class: "blunder" },
    make("div", { class: "head" }, title, place),
    board.element,
    make("div", { class: "step" }, back, on),
    told,
    crowd.element,
    common,
    facts,
    board.tools,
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
    show(blunder, at, of) {
      current = blunder;
      picture(blunder);
      for (const known of [crowd.element, common]) known.toggleAttribute("hidden", !!blunder.apart);
      crowd.show(blunder.chance);
      title.textContent = blunder.san;
      place.textContent = `${day(blunder.date)}, blunder ${at + 1} of ${of}`;
      common.textContent = `${commonly(blunder.chance)} at your level go wrong here.`;
      const from = Math.round(100 * blunder.before);
      const to = Math.max(0, Math.round(100 * (blunder.before - blunder.lost)));
      facts.replaceChildren(
        `You had ${clock(blunder.clock)} left. Your winning chances fell from ${from}% to ${to}%. `,
      );
      if (site) {
        const href = site.link(blunder);
        facts.append(make("a", { href, target: "_blank", rel: "noopener" }, "Open the game"));
      }
      back.disabled = at === 0;
      on.disabled = at === of - 1;
      told.replaceChildren(make("p", { class: "soft" }, "Stockfish is looking for the reason."));
      // Sliding past many blunders should not queue a search for each of them.
      setTimeout(() => current === blunder && explain(blunder), 250);
    },
  };
  return panel;
}

/** "About 3 in 100 players", never "0 in 100". */
const commonly = (chance: number): string => {
  const said = inHundred(chance);
  return `${/^\d/.test(said) ? "About " : said[0].toUpperCase()}${/^\d/.test(said) ? said : said.slice(1)} players`;
};
