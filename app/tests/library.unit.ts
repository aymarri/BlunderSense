import assert from "node:assert/strict";
import { test } from "node:test";
import { numbered } from "../src/gamepage.ts";
import { commonly, comparable, kindOf } from "../src/level.ts";
import { entryOf, family, isFair, judgedOf, type Kept, Library } from "../src/library.ts";
import { openings, phases } from "../src/patterns.ts";
import { change, direction, FEWEST, type Sitting } from "../src/progress.ts";
import type { Decision } from "../src/types.ts";

interface Made {
  minute?: number;
  own?: boolean;
  opening?: string;
  white?: boolean;
  result?: string;
  decisions?: Partial<Decision>[];
}

function made(id: string, { minute = 0, own, opening, white = true, ...more }: Made = {}): Kept {
  const [one, two] = white ? ["Tester", "Somebody"] : ["Somebody", "Tester"];
  const pgn = [
    `[Event "Rated Blitz game"]\n[Site "https://lichess.org/${id}"]`,
    `[White "${one}"]\n[Black "${two}"]\n[Result "${more.result ?? "1-0"}"]`,
    `[UTCDate "2026.11.03"]\n[UTCTime "12:${String(minute).padStart(2, "0")}:00"]`,
    `[WhiteElo "1500"]\n[BlackElo "1600"]`,
    opening && `[Opening "${opening}"]`,
    own && '[Annotator "BlunderSense"]',
    "\n1. e4 e5 *\n",
  ];
  const decisions = (more.decisions ?? [{}]).map((d) => ({
    game: id,
    chance: 0.1,
    blunder: false,
    speed: "blitz",
    phase: 1,
    ...d,
  }));
  return { id, pgn: pgn.filter(Boolean).join("\n"), decisions: decisions as Decision[] };
}

test("games are kept once, in the order they were played, and the site's scores win", () => {
  const library = new Library([made("b", { minute: 9 }), made("a", { minute: 3, own: true })]);
  library.add(made("a", { minute: 3 }));
  library.add(made("b", { minute: 9, own: true }));
  library.add(made("c", { minute: 1, decisions: [] }));
  assert.deepEqual(library.all().map(({ id }) => id), ["c", "a", "b"]);
  assert.ok(library.all().every(({ pgn }) => !pgn.includes("Annotator")));
  assert.equal(judgedOf(library.all()).games, 2, "a game without decisions does not count");
});

test("a game is told from the player's side", () => {
  const of = (more: Made) => entryOf(made("a", more), "tester")!;
  const lost = of({ white: false, opening: "Sicilian Defense: Najdorf Variation" });
  assert.deepEqual(
    [lost.result, lost.white, lost.rating, lost.against, lost.opening],
    ["lost", false, 1600, 1500, "Sicilian Defense"],
  );
  assert.equal(of({}).result, "won");
  assert.equal(of({ result: "1/2-1/2" }).result, "drew");
  assert.equal(of({ white: false, result: "0-1" }).result, "won");
  assert.equal(entryOf(made("a", { decisions: [] }), "Tester"), null);
});

test("games that nobody can be compared in have no typical number and no rare blunders", () => {
  const blunder = { blunder: true, chance: 0.01 };
  const fair = made("a", { decisions: [blunder, {}] });
  const other = made("b", { decisions: [{ ...blunder, apart: true, game: "b" }] });
  const entries = [fair, other].map((k) => entryOf(k, "Tester")!);
  assert.deepEqual(entries.map(isFair), [true, false]);
  assert.deepEqual(entries.map(({ blunders }) => kindOf(blunders[0])), ["yours", "apart"]);
  assert.equal(commonly(other.decisions[0]), "");
  const judged = comparable(judgedOf([fair, other]));
  assert.deepEqual([judged.games, judged.decisions.length], [1, 2]);
});

test("both sites' names of an opening become its family", () => {
  assert.equal(family("Queen's Gambit Declined: Exchange Variation"), "Queen's Gambit");
  assert.equal(family("Italian Game Two Knights Defense"), "Italian Game");
  assert.equal(family("Sicilian Defense Alapin Variation"), "Sicilian Defense");
  assert.equal(family("Ruy Lopez"), "Ruy Lopez");
  assert.equal(family("?"), "");
});

test("openings and stages are counted, for each colour, and rare openings are left out", () => {
  const blunder = { blunder: true, chance: 0.3, phase: 2 as const };
  const kept = [
    ...Array.from({ length: 5 }, (_, i) =>
      made(`w${i}`, { opening: "Italian Game", decisions: [{}, blunder] }),
    ),
    ...Array.from({ length: 4 }, (_, i) => made(`b${i}`, { opening: "Italian Game", white: false })),
  ];
  const [row, ...rest] = openings(kept.map((k) => entryOf(k, "Tester")!).filter(isFair));
  assert.deepEqual([row.name, row.games, row.blunders], ["Italian Game, White", 5, 5]);
  assert.ok(Math.abs(row.expected - 2) < 1e-9);
  assert.equal(rest.length, 0);
  const stages = phases(kept.flatMap(({ decisions }) => decisions));
  assert.deepEqual(stages.map(({ blunders }) => blunders), [0, 0, 5]);
});

test("moves are numbered the way chess books do it", () => {
  assert.equal(numbered(0, "e4"), "1. e4");
  assert.equal(numbered(33, "Nxe5"), "17... Nxe5");
});

/** Games with a tenth of a chance everywhere and this many blunders in each. */
const sittings = (n: number, blunders: (part: number) => number): Sitting[] =>
  Array.from({ length: n }, (_, i) => ({
    chances: Array<number>(30).fill(0.1),
    blunders: blunders(i / (n - 1)),
  }));

test("change is seen when it is large, and not where there is none", () => {
  const same = change(sittings(200, () => 3));
  assert.equal(direction(same), "same");
  assert.ok(Math.abs(same.ratio - 1) < 0.01);
  const fewer = change(sittings(200, (part) => (part < 0.5 ? 4 : 2)));
  assert.equal(direction(fewer), "fewer");
  assert.ok(fewer.line[0].ratio > 1.1 && fewer.line.at(-1)!.ratio < 0.9);
  assert.equal(direction(change(sittings(200, (part) => (part < 0.5 ? 2 : 4)))), "more");
  assert.ok(FEWEST >= 60);
});

test("the range of the level is widest at both ends", () => {
  const wide = change(sittings(100, () => 3)).line.map(({ low, high }) => high - low);
  assert.ok(wide[0] > wide[2] && wide[4] > wide[2], String(wide));
});
