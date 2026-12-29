/** The openings and stages of the game in which the blunders happened. Counts, and nothing more. */
import { make, whole } from "./dom.ts";
import type { Entry } from "./library.ts";
import type { Decision } from "./types.ts";

/** Fewer games in one opening say nothing at all. */
const FEWEST = 5;
const MOST = 8;
const PHASES = ["First ten moves", "Middlegame", "Endgame"];

interface Row {
  name: string;
  games?: number;
  blunders: number;
  expected: number;
}

export function phases(decisions: Decision[]): Row[] {
  return PHASES.map((name, phase) => {
    const some = decisions.filter((d) => d.phase === phase);
    return {
      name,
      blunders: some.filter((d) => d.blunder).length,
      expected: some.reduce((sum, d) => sum + d.chance, 0),
    };
  });
}

/** The most played openings, one for each colour, because they are different games. */
export function openings(entries: Entry[]): Row[] {
  const found = new Map<string, Required<Row>>();
  for (const { opening, white, blunders, expected } of entries) {
    if (!opening) continue;
    const name = `${opening}, ${white ? "White" : "Black"}`;
    const row = found.get(name) ?? { name, games: 0, blunders: 0, expected: 0 };
    row.games++;
    row.blunders += blunders.length;
    row.expected += expected;
    found.set(name, row);
  }
  return [...found.values()]
    .filter(({ games }) => games >= FEWEST)
    .sort((a, b) => b.games - a.games)
    .slice(0, MOST);
}

function table(title: string, rows: Row[]): HTMLElement {
  const games = rows.some((r) => r.games !== undefined);
  const heads = [title, ...(games ? ["Games"] : []), "Blunders", "Typical"];
  return make(
    "table",
    {},
    make("thead", {}, make("tr", {}, ...heads.map((head) => make("th", { scope: "col" }, head)))),
    make(
      "tbody",
      {},
      ...rows.map(({ name, games: played, blunders, expected }) =>
        make(
          "tr",
          {},
          make("th", { scope: "row" }, name),
          played !== undefined && make("td", {}, whole(played)),
          make("td", {}, whole(blunders)),
          make("td", {}, whole(expected)),
        ),
      ),
    ),
  );
}

export function patterns(entries: Entry[]): HTMLElement[] {
  const often = openings(entries);
  return [
    table(
      "Stage of the game",
      phases(entries.flatMap(({ kept }) => kept.decisions)),
    ),
    ...(often.length ? [table("Opening", often)] : []),
    make(
      "p",
      {},
      "These are counts, not weaknesses. When we tested kinds of position like endgames, a player's " +
        "numbers in one half of the games said next to nothing about the other half. Openings were not " +
        "tested.",
    ),
  ];
}
