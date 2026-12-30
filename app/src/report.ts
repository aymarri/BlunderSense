import { Board } from "./board.ts";
import { Crowd } from "./crowd.ts";
import { clock, count, day, make, whole } from "./dom.ts";
import { giftHabit, type Habit, habits, NEEDED, sideOf } from "./habits.ts";
import {
  commonly,
  comparable,
  EARLIER,
  fell,
  isEarlier,
  type Level,
  level,
  rare,
  strength,
  usualRating,
  verdict,
} from "./level.ts";
import { type Entry, EXAMPLE, entryOf, isFair, judgedOf, type Kept } from "./library.ts";
import { patterns } from "./patterns.ts";
import { legend, Pile } from "./pile.ts";
import type { Who } from "./sites.ts";
import { Told, type Tools } from "./told.ts";
import { trend } from "./trend.ts";
import { type Blunder, type Decision, isBlunder, type Judged } from "./types.ts";

export interface Report {
  /** Nobody for the example, whose games cannot be opened anywhere. */
  who?: Who;
  /** From the oldest to the newest. */
  kept: Kept[];
  /** Why some games are missing, if they are. */
  trouble?: string;
  /** Scores more games on this device. */
  more?: () => void;
  /** Reads older games that the site has analysed, if there are any. */
  older?: () => void;
}

/** What the lists and charts need to know about every game, from the oldest to the newest. */
export const entriesOf = ({ who, kept }: Report): Entry[] =>
  kept.flatMap((game) => entryOf(game, who?.name ?? EXAMPLE) ?? []);

export function report(shown: Report, tools: Tools): HTMLElement[] {
  const { who, kept, trouble, more: grow, older } = shown;
  const every = judgedOf(kept);
  const judged = comparable(every);
  const { decisions, games } = judged;
  if (!games && every.games) return uncompared(shown, tools);
  const entries = entriesOf(shown).filter(isFair);
  const change = trend(entries);
  const found = level(decisions, games);
  const blunders = decisions.filter(isBlunder);
  const rating = usualRating(decisions);
  const panel = blunderPanel(tools);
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
  const lasting = [...habits(blunders), giftHabit(decisions)].filter((habit) => habit !== null);
  const scoreMore = (kind: string) =>
    grow &&
    make("button", { type: "button", class: `${kind} grow`, onclick: grow }, "Score more games here");
  const readOlder =
    older &&
    make("button", { type: "button", class: "plain", onclick: older }, "Read older analysed games");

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
        ...(found.enough ? [scale(found), range(found, strength(judged.decisions))] : [notYet(found)]),
        found.enough &&
          (grow || older) &&
          make("p", { class: "next" }, readOlder, scoreMore("plain")),
      ),
      more("Are you getting better?", change.short, ...change.inside),
      blunders.length > 0 &&
        more(
          "Rare or common?",
          `${whole(mine)} rare, ${whole(blunders.length - mine)} common`,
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
          lasting.length ? count(lasting.length, "habit") : "Too early",
          ...ways(blunders, lasting),
        ),
      blunders.length > 0 &&
        more("Where they happen", "Openings and stages", ...patterns(entries)),
      more("What this is based on", count(games, "game"), ...basis(judged, who), leftOut(every)),
      found.enough && who && picture(decisions, found, who.name),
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
function uncompared({ kept, trouble, more: grow }: Report, tools: Tools): HTMLElement[] {
  const judged = judgedOf(kept);
  const blunders = judged.decisions.filter(isBlunder).sort((a, b) => b.lost - a.lost);
  const panel = blunderPanel(tools, ["Worse", "Less bad"]);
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

/** Only drawn when somebody opens it. */
function picture(decisions: Decision[], found: Level, name: string): HTMLElement {
  const box = more("A picture of this", "To save or share");
  const inside = box.lastElementChild!;
  box.addEventListener("toggle", async () => {
    if (inside.childElementCount) return;
    try {
      const { sharing } = await import("./picture.ts");
      inside.replaceChildren(await sharing(decisions, found, name));
    } catch {
      inside.replaceChildren(make("p", {}, "The picture could not be drawn here."));
    }
  });
  return box;
}

function summary(found: Level, player: Who | undefined, rating: number | null): string {
  const who = player ? player.name : "The example player";
  const where = `${who} made ${count(found.blunders, "blunder")} in ${count(found.games, "game")}`;
  return (
    `${where}. The lines mark a typical ${rating && Math.round(rating / 10) * 10} player in the same ` +
    `positions: about ${whole(found.expected)}.`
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

function earlier(decisions: Decision[]): HTMLElement | false {
  const { more } = EARLIER;
  const games = new Set(decisions.filter(isEarlier).map(({ game }) => game)).size;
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

/** The habits that can be told apart from luck. Nothing is said about one that needs more games. */
function ways(blunders: Blunder[], found: Habit[]): HTMLElement[] {
  const few = blunders.length < NEEDED;
  const intro = "Of 37 weaknesses we tested, only three last from one half of a player's games to the other";
  const wait = `about ${NEEDED} blunders to be told apart from luck. These games have ${blunders.length}`;
  return [
    make(
      "p",
      {},
      found.length
        ? `${intro}.`
        : `${intro}: putting a piece where it can be taken, blundering with a capture, and going wrong ` +
            `right after the opponent did. They take ${wait}, so this report says nothing about them yet.`,
    ),
    ...found.flatMap((habit) => [
      make("h3", {}, `${habit.name}: ${sideOf(habit)}`),
      make("p", {}, `${habit.text} ${habit.low > 1 ? habit.note : ""}`),
      scale(habit),
      make("p", { class: "soft" }, `${rangeWords(habit)}.`),
    ]),
    ...(found.length && few
      ? [
          make(
            "p",
            { class: "soft" },
            `The other two, putting a piece where it can be taken and blundering with a capture, take ${wait}.`,
          ),
        ]
      : []),
  ];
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

/** With many games the model's own error counts, and it is larger for low ratings. */
const tooNarrow = (rating: number | null, { games }: Level): boolean =>
  rating !== null && rating < 800 && games >= 200;

const range = (found: Level, rating: number | null): HTMLElement =>
  make(
    "p",
    { class: "soft" },
    `${rangeWords(found)}: that is the range these games allow, ` +
      (tooNarrow(rating, found)
        ? "but for you it is too narrow. Under a rating of 800 the model expects a little too few blunders, " +
          "and with this many games that shows. A few percent more than typical mean nothing."
        : "and it is right 9 times out of 10. More games make it narrower."),
  );

const notYet = (found: Level): HTMLElement =>
  make(
    "p",
    {},
    "With this few games, luck still counts for more than skill. About " +
      `${count(found.missing, "more game")} would be enough to compare you with other players.`,
  );

function sides({ decisions }: Judged): HTMLElement {
  const blunders = decisions.filter(isBlunder);
  const typical = (few: boolean) =>
    whole(decisions.filter((d) => rare(d) === few).reduce((sum, d) => sum + d.chance, 0));
  const mine = blunders.filter(rare).length;
  return make(
    "div",
    { class: "sides" },
    make(
      "p",
      { class: "yours" },
      make("strong", {}, whole(mine)),
      `where fewer than 10 in 100 players at your level go wrong. Typical: about ${typical(true)}.`,
    ),
    make(
      "p",
      { class: "shared" },
      make("strong", {}, whole(blunders.length - mine)),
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
export function ownTasks(blunders: Blunder[], most = 10): Blunder[] {
  const calm = blunders.filter((d) => d.clock >= ENOUGH_TIME);
  const fair = calm.filter((d) => !d.apart).sort((a, b) => a.chance - b.chance);
  return (fair.length ? fair : calm.sort((a, b) => b.lost - a.lost)).slice(0, most);
}

interface Panel {
  element: HTMLElement;
  show(blunder: Blunder, place: number, of: number): void;
  step: (by: number) => void;
}

/** One blunder: the board, how common it is, and why it was bad. */
function blunderPanel(tools: Tools, [before, after] = ["Rarer", "More common"]): Panel {
  const board = new Board();
  const told = new Told(board, tools);
  const crowd = new Crowd();
  const place = make("p", { class: "soft" });
  const title = make("h2");
  const common = make("p");
  const facts = make("p", { class: "soft" });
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
    told.element,
    crowd.element,
    common,
    facts,
    board.tools,
  );
  const panel: Panel = {
    element,
    step: () => {},
    show(blunder, at, of) {
      told.show(blunder);
      for (const known of [crowd.element, common]) known.toggleAttribute("hidden", !!blunder.apart);
      crowd.show(blunder.chance);
      title.textContent = blunder.san;
      place.textContent = `${day(blunder.date)}, blunder ${whole(at + 1)} of ${whole(of)}`;
      common.textContent = commonly(blunder);
      facts.replaceChildren(
        `You had ${clock(blunder.clock)} left. ${fell(blunder)} `,
        make("a", { href: `#game=${blunder.game}/${blunder.ply}` }, "See the whole game"),
      );
      back.disabled = at === 0;
      on.disabled = at === of - 1;
    },
  };
  return panel;
}
