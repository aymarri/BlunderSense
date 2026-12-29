/** One game: the board, the winning chances, and every blunder with its reason. */
import { Board, START } from "./board.ts";
import { Chances } from "./chances.ts";
import { clock, count, day, make } from "./dom.ts";
import type { Entry } from "./library.ts";
import { commonly, fell, kindOf } from "./level.ts";
import type { Site } from "./sites.ts";
import { Told, type Tools } from "./told.ts";
import type { Step } from "./types.ts";

export const outcome = ({ result, white }: Entry): string =>
  `${result[0].toUpperCase()}${result.slice(1)} as ${white ? "White" : "Black"}`;

/** "17. Nxe5" or "17... Nxe5" */
export const numbered = (ply: number, san: string): string =>
  `${Math.floor(ply / 2) + 1}${ply % 2 ? "..." : "."} ${san}`;

/** `first` is the half move to begin with. Without it, the first blunder. */
export function gamePage(
  entry: Entry,
  site: Site | undefined,
  tools: Tools,
  first: number | undefined = entry.blunders[0]?.ply,
): HTMLElement[] {
  const { kept, white, blunders, expected } = entry;
  const steps = tools.rust.replay(kept.pgn);
  const byPly = new Map(blunders.map((b) => [b.ply, b]));
  const mine = (win: number | null) => (win === null || white ? win : 1 - win);
  const board = new Board();
  const told = new Told(board, tools);
  const facts = make("p", { class: "soft" });
  const now = make("p", { class: "now", role: "status" });
  let at = 0;

  const say = (at: number): string => {
    const step = steps[at - 1];
    if (!step) return "The start of the game";
    const win = mine(step.win);
    return [
      numbered(at - 1, step.san),
      step.clock !== null && `${clock(step.clock)} left`,
      win !== null && `your winning chances ${Math.round(100 * win)}%`,
    ]
      .filter(Boolean)
      .join(", ");
  };
  const chances = new Chances([null, ...steps.map((s) => mine(s.win))], byPly, say, go);
  const step = (text: string, by: number) =>
    make("button", { type: "button", class: "plain", onclick: () => go(at + by) }, text);
  const [back, on] = [step("Back", -1), step("Next move", 1)];
  const jumps = blunders.map((b) =>
    make(
      "button",
      { type: "button", class: kindOf(b), onclick: () => go(b.ply + 1) },
      numbered(b.ply, b.san),
    ),
  );

  function go(to: number): void {
    at = Math.min(steps.length, Math.max(0, to));
    chances.at = at;
    now.textContent = `${say(at)}.`;
    back.disabled = at === 0;
    on.disabled = at === steps.length;
    for (const [i, jump] of jumps.entries()) {
      jump.setAttribute("aria-pressed", String(blunders[i].ply + 1 === at));
    }
    const blunder = byPly.get(at - 1);
    facts.hidden = !blunder;
    if (blunder) {
      told.show(blunder);
      facts.textContent = `${fell(blunder)} ${commonly(blunder)}`;
      return;
    }
    told.hide();
    const played: Step | undefined = steps[at - 1];
    const fen = played?.fen ?? START;
    board.show({ fen, white, move: played?.uci, label: `${say(at)}: ${fen}` });
  }

  go(first === undefined ? 0 : first + 1);
  const date = kept.decisions[0].date;
  return [
    make(
      "div",
      { class: "message" },
      make("p", {}, make("a", { href: "#games" }, "All games")),
      make("h1", { tabindex: "-1" }, `${outcome(entry)}, ${tally(entry)}.`),
      make(
        "p",
        { class: "summary" },
        `${date ? `${day(date)}, ` : ""}${entry.speed}, ${entry.rating} against ${entry.against}` +
          `${entry.opening && `, ${entry.opening}`}.` +
          (expected === null ? "" : ` Typical here: ${expected.toFixed(1)} blunders.`),
      ),
      site &&
        make(
          "p",
          {},
          make(
            "a",
            {
              href: site.link({ game: kept.id, white, ply: 0 }),
              target: "_blank",
              rel: "noopener",
            },
            `Open it on ${site.title}`,
          ),
        ),
    ),
    make(
      "div",
      { class: "played" },
      board.element,
      now,
      chances.element,
      make("div", { class: "step" }, back, on),
    ),
    make(
      "div",
      { class: "reasons" },
      jumps.length > 0 && make("div", { class: "moves jumps" }, ...jumps),
      told.element,
      facts,
      board.tools,
    ),
  ];
}

/** "3 blunders" */
export const tally = ({ blunders }: Entry): string =>
  blunders.length ? count(blunders.length, "blunder") : "no blunders";
