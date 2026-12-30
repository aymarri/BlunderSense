import assert from "node:assert/strict";
import { test } from "node:test";
import { journeys, pieces } from "../src/board.ts";
import { browserIn } from "../src/check.ts";
import { fallen } from "../src/crowd.ts";
import { readInfo } from "../src/engine.ts";
import { winning } from "../src/score.ts";
import { costOf } from "../src/explain.ts";
import { beganAt, BrokeOff, colourOf, secondsToWait, Splitter } from "../src/games.ts";
import { giftHabit, habits, NEEDED, sideOf } from "../src/habits.ts";
import { inHundred, level, rare, strength, usualRating, verdict } from "../src/level.ts";
import { address, batches, gamesOf } from "../src/lichess.ts";
import { headline, wrapped } from "../src/picture.ts";
import { EDGES, heap, pileOf, typical } from "../src/pile.ts";
import { rangeWords, shortRange } from "../src/report.ts";
import { CHESS_COM, LICHESS, readWho, valid, whoIn, written } from "../src/sites.ts";
import type { Blunder, Decision } from "../src/types.ts";

const game = (id: number) => `[Event "Rated game"]\n[Site "https://lichess.org/g${id}"]\n\n1. e4 *\n\n`;

test("games are cut apart wherever the download happens to break", () => {
  const text = [1, 2, 3].map(game).join("");
  for (const size of [1, 7, 50, 1000]) {
    const splitter = new Splitter();
    const found: string[] = [];
    for (let i = 0; i < text.length; i += size) found.push(...splitter.add(text.slice(i, i + size)));
    found.push(...splitter.end());
    assert.equal(found.length, 3, `pieces of ${size}`);
    assert.equal(found.join(""), text);
  }
});

test("batches lose no game, even from an empty answer", async () => {
  const read = async (text: string) => {
    const sizes: number[] = [];
    for await (const games of batches(new Response(text), 2)) sizes.push(games.length);
    return sizes;
  };
  assert.deepEqual(await read([1, 2, 3, 4, 5].map(game).join("")), [2, 2, 1]);
  assert.deepEqual(await read(""), []);
});

const breaksAfter = (text: string) => {
  let sent = false;
  return new ReadableStream({
    pull(control) {
      if (sent) return control.error(new TypeError("network error"));
      sent = true;
      control.enqueue(new TextEncoder().encode(text));
    },
  });
};

test("a download that breaks off is reported as that, after the whole games it brought", async () => {
  let count = 0;
  await assert.rejects(async () => {
    const answer = new Response(breaksAfter(game(1) + game(2) + game(3).slice(0, 20)));
    for await (const games of batches(answer, 6)) count += games.length;
  }, BrokeOff);
  assert.equal(count, 2);
});

/** Answers instead of Lichess, one after the other, and notes what was asked. */
async function asking(answers: (() => Response)[]) {
  const usual = globalThis.fetch;
  const asked: URL[] = [];
  const waits: [number, string][] = [];
  const names: string[] = [];
  globalThis.fetch = async (url) => {
    asked.push(new URL(String(url)));
    return answers.shift()!();
  };
  let error: unknown;
  try {
    const wait = async (seconds: number, why: string) => void waits.push([seconds, why]);
    const wish = { analysed: true, most: 300, wait };
    for await (const games of gamesOf("Tester", wish)) {
      names.push(...games.map((g) => g.match(/lichess\.org\/(\w+)/)![1]));
    }
  } catch (caught) {
    error = caught;
  } finally {
    globalThis.fetch = usual;
  }
  return { asked, waits, names, error };
}

/** A game that began this many minutes after noon. */
const timed = (id: number, minute: number) =>
  game(id).replace(
    "\n\n",
    `\n[UTCDate "2026.11.03"]\n[UTCTime "12:${String(minute).padStart(2, "0")}:00"]\n\n`,
  );

test("a download that breaks off goes on where it stopped, without games twice", async () => {
  const { asked, waits, names, error } = await asking([
    () => new Response(breaksAfter(timed(5, 50) + timed(4, 40) + timed(3, 30).slice(0, 30))),
    () => new Response(timed(4, 40) + timed(3, 30) + timed(2, 20)),
  ]);
  assert.equal(error, undefined);
  assert.deepEqual(names, ["g5", "g4", "g3", "g2"]);
  assert.equal(asked[0].searchParams.get("until"), null);
  assert.equal(asked[1].searchParams.get("until"), String(Date.UTC(2026, 10, 3, 12, 40, 1)));
  assert.equal(asked[1].searchParams.get("max"), "298");
  assert.deepEqual(waits, [[2, "The download broke off."]]);
});

test("a connection that keeps breaking is given up, and never asked for ever", async () => {
  const { asked, error } = await asking(Array(9).fill(() => new Response(breaksAfter(""))));
  assert.ok(error instanceof BrokeOff);
  assert.equal(asked.length, 4);
});

test("a busy Lichess is asked again after as long as it wants", async () => {
  const busy = (after?: string) => () =>
    new Response("", { status: 429, headers: after ? { "retry-after": after } : {} });
  const { waits, names } = await asking([busy("7"), busy(), () => new Response(game(1))]);
  assert.deepEqual(
    waits.map(([seconds]) => seconds),
    [7, 60],
  );
  assert.deepEqual(names, ["g1"]);
  const stubborn = await asking(Array(9).fill(busy("1")));
  assert.equal(stubborn.asked.length, 4);
  assert.match(String(stubborn.error), /busy/);
});

test("the time to wait can be seconds, a date, or missing", () => {
  const now = Date.UTC(2026, 0, 1);
  assert.equal(secondsToWait("90", now), 90);
  assert.equal(secondsToWait(new Date(now + 30_000).toUTCString(), now), 30);
  assert.equal(secondsToWait(new Date(now - 30_000).toUTCString(), now), 1);
  for (const nothing of [null, "", "soon"]) assert.equal(secondsToWait(nothing, now), 60);
});

test("the start of a game is read in universal time", () => {
  assert.equal(beganAt(timed(1, 5)), Date.UTC(2026, 10, 3, 12, 5));
  assert.equal(beganAt(game(1)), null);
});

test("the request asks for rated, analysed games with scores and clocks", () => {
  const url = new URL(address("Some_One", { analysed: true, most: 300, since: 5000 }));
  assert.equal(url.origin + url.pathname, "https://lichess.org/api/games/user/Some_One");
  for (const name of ["rated", "analysed", "evals", "clocks"]) {
    assert.equal(url.searchParams.get(name), "true", name);
  }
  assert.equal(url.searchParams.get("perfType"), "bullet,blitz,rapid");
  assert.equal(url.searchParams.get("since"), "5000");
});

test("only names that a site allows are sent to it", () => {
  const fine = (site: typeof LICHESS, name: string) => valid({ site, name });
  for (const site of [LICHESS, CHESS_COM]) {
    for (const good of ["abc", "Some-One_9"]) assert.ok(fine(site, good), good);
    for (const bad of ["", "a", "a b", "../x", "a?b", "x".repeat(31)]) assert.ok(!fine(site, bad), bad);
  }
});

test("addresses and memory say who somebody is, and on which site", () => {
  for (const who of [{ site: LICHESS, name: "Anna" }, { site: CHESS_COM, name: "Anna" }]) {
    assert.deepEqual(readWho(written(who)), who);
  }
  assert.equal(written({ site: CHESS_COM, name: "Anna" }), "chesscom=Anna");
  // What older versions of the app remembered.
  assert.deepEqual(readWho("Anna"), { site: LICHESS, name: "Anna" });
  for (const bad of ["", "practice=own", "chesscom=a b", "player="]) assert.equal(readWho(bad), undefined);
});

test("the player's side is found whatever the capitals", () => {
  const text = '[White "Anna"]\n[Black "Ben"]\n[WhiteElo "1500"]\n';
  assert.equal(colourOf(text, "anna"), "white");
  assert.equal(colourOf(text, "BEN"), "black");
});

test("engine lines are read, and bounds are ignored", () => {
  const line = "info depth 14 seldepth 27 multipv 1 score cp 100 nodes 4 nps 4 time 1 pv f3e5 f8e8";
  assert.deepEqual(readInfo(line)!.line, ["f3e5", "f8e8"]);
  assert.ok(Math.abs(readInfo(line)!.chance - 0.591) < 0.001);
  assert.equal(readInfo(line.replace("cp 100", "cp 100 lowerbound")), null);
  assert.equal(readInfo("info depth 5 currmove e2e4 currmovenumber 1"), null);
  assert.equal(readInfo(line)!.nodes, 4);
  const mated = { chance: winning({ kind: "cp", value: -1000 }), line: [], nodes: 0 };
  assert.deepEqual(readInfo("info depth 0 score mate 0"), mated);
  assert.ok(winning({ kind: "mate", value: 3 }) > 0.97 && winning({ kind: "mate", value: -3 }) < 0.03);
});

/** Games of 25 decisions where a typical player blunders 6 times in 100. */
function decisions(games: number, blundersPerGame: number): Decision[] {
  let owed = 0;
  return Array.from({ length: games * 25 }, (_, i) => {
    if (i % 25 === 0) owed += blundersPerGame;
    const blunder = owed >= 1;
    if (blunder) owed--;
    return { game: `g${Math.floor(i / 25)}`, chance: 0.06, blunder, rating: 1500 + i } as Decision;
  });
}

test("a typical player is called typical", () => {
  const found = level(decisions(100, 1.5), 100);
  assert.ok(Math.abs(found.ratio - 1) < 0.02);
  assert.ok(found.low < 1 && found.high > 1 && found.enough);
  assert.equal(verdict(found), "You blunder about as often as others at your level");
  assert.match(verdict(found, false), /^This player blunders .* this level$/);
});

test("a clear difference is reported, but pulled towards typical", () => {
  const often = level(decisions(150, 2.25), 150);
  assert.ok(often.ratio > 1.2 && often.ratio < 1.5, String(often.ratio));
  assert.match(verdict(often), /more often/);
  const seldom = level(decisions(150, 0.75), 150);
  assert.ok(seldom.ratio > 0.5 && seldom.ratio < 0.8, String(seldom.ratio));
  assert.match(verdict(seldom), /less often/);
});

test("a few games never give a verdict, however wild they are", () => {
  const found = level(decisions(5, 6), 5);
  assert.equal(found.enough, false);
  assert.ok(found.missing >= 5 && found.missing <= 20, String(found.missing));
  assert.equal(verdict(found), "Too early to say");
});

test("more games make the range narrower", () => {
  const width = (n: number) => {
    const found = level(decisions(n, 1.5), n);
    return found.high - found.low;
  };
  assert.ok(width(20) > width(80) && width(80) > width(300));
});

test("nothing at all does not break the numbers", () => {
  const found = level([], 0);
  assert.equal(found.ratio, 1);
  assert.equal(found.enough, false);
  assert.ok(Number.isFinite(found.missing));
  assert.equal(usualRating([]), null);
  assert.equal(strength([]), null);
});

test("ratings from chess.com count as what they mean on Lichess", () => {
  const some = decisions(3, 1).map((d) => ({ ...d, rating: 900, strength: 1250 }));
  assert.equal(usualRating(some), 900);
  assert.equal(strength(some), 1250);
  assert.equal(strength(decisions(3, 1)), usualRating(decisions(3, 1)));
});

test("rare chances are never shown as zero", () => {
  assert.equal(inHundred(0.004), "fewer than 1 in 100");
  assert.equal(inHundred(0.304), "30 in 100");
});

test("a name is found in whatever was pasted, and a link says which site it is", () => {
  const on = (site: typeof LICHESS, name: string) => ({ site, name });
  const links = ["https://lichess.org/@/Some_Name", "lichess.org/@/Some_Name/all?page=2"];
  for (const text of links) assert.deepEqual(whoIn(text, CHESS_COM), on(LICHESS, "Some_Name"));
  const others = ["https://www.chess.com/member/Some_Name", "chess.com/stats/live/rapid/Some_Name/0"];
  for (const text of others) assert.deepEqual(whoIn(text, LICHESS), on(CHESS_COM, "Some_Name"));
  for (const text of ["@Some_Name", "  Some_Name "]) {
    assert.deepEqual(whoIn(text, CHESS_COM), on(CHESS_COM, "Some_Name"));
  }
  assert.equal(valid(whoIn("https://lichess.org/abcdefgh", LICHESS)), false);
});

test("the range reads well, also when one end is exactly typical", () => {
  const words = (low: number, high: number) => rangeWords({ ...level([], 0), low, high });
  assert.equal(words(0.95, 1.12), "Between 5% less often and 12% more often than typical");
  assert.equal(words(1, 1.12), "Between just as often and 12% more often than typical");
  assert.equal(words(0.8, 1), "Between 20% less often and just as often as typical");
});

test("a wrong move is never said to raise the winning chances", () => {
  assert.equal(costOf({ before: 0.6, after: 0.41 }), "Your winning chances would go from 60% to 41%.");
  for (const after of [0.56, 0.6, 0.7]) assert.match(costOf({ before: 0.6, after }), /a deeper search/);
});

test("habits stay quiet until there is enough to go by, and then take a side only when sure", () => {
  const blunders = (n: number, bad: number, taken: number) =>
    Array.from({ length: n }, (_, i) => ({
      blunder: true,
      habits: [
        [0.1, i < bad],
        [0.2, i < taken],
      ],
    })) as unknown as Blunder[];
  assert.deepEqual(habits(blunders(NEEDED - 1, 100, 100)), []);
  const [square, capture] = habits(blunders(400, 72, 82));
  assert.match(sideOf(square), /^about \d+% more often than typical$/);
  assert.equal(sideOf(capture), "about as often as typical");
  const said = "72 of your 400 blunders left the piece you just moved where it can be won. ";
  assert.equal(square.text, `${said}In the same positions, about 40 would be typical.`);
  // Pulled towards typical, because most players are near it.
  assert.ok(square.ratio > 1.2 && square.ratio < 72 / 40);
  assert.match(sideOf(habits(blunders(400, 14, 80))[0]), /less often/);
});

test("blunders after a mistake of the opponent are compared with the player's own level", () => {
  // One decision in five comes after a mistake, and there a typical player blunders 15 times in 100.
  const player = (games: number, after: number, otherwise: number) =>
    Array.from({ length: games * 25 }, (_, i) => {
      const gift = i % 5 === 0;
      const [chance, often] = gift ? [0.15, after] : [0.08, otherwise];
      // Evenly spread, so that no luck is involved.
      const turn = gift ? i / 5 : i - Math.ceil(i / 5);
      const blunder = Math.floor((turn + 1) * often) > Math.floor(turn * often);
      return { chance, blunder, ...(gift && { gift: 1 }) };
    }) as unknown as Decision[];
  assert.equal(giftHabit(player(40, 0.15, 0.08)), null);
  const typical = giftHabit(player(400, 0.15, 0.08))!;
  assert.equal(sideOf(typical), "about as often as typical");
  assert.ok(typical.low < 1 && typical.high > 1);
  assert.match(sideOf(giftHabit(player(400, 0.25, 0.08))!), /more often/);
  // Somebody who goes wrong more often everywhere has no habit of this kind.
  assert.ok(giftHabit(player(400, 0.17, 0.1))!.low < 1);
});

test("the browser and its version are named", () => {
  const webkit = "AppleWebKit/605.1.15 (KHTML, like Gecko)";
  const phone = `Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) ${webkit}`;
  const cases = {
    [`${phone} Version/26.1 Mobile/15E148 Safari/604.1`]: "Safari 26.1 on iPhone, iOS 18.6",
    [`${phone} CriOS/143.0.7499.40 Mobile/15E148 Safari/604.1`]: "Chrome 143.0 on iPhone, iOS 18.6",
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36":
      "Chrome 143.0 on Android 10",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0":
      "Firefox 146.0 on Windows",
    "something else": "Unknown browser on an unknown system",
  };
  for (const [agent, name] of Object.entries(cases)) assert.equal(browserIn(agent), name);
});

test("pieces travel the way they moved", () => {
  const steps = (before: string, after: string, move?: string) =>
    [...journeys(pieces(before), pieces(after), move)]
      .filter(([to, from]) => to !== from)
      .map(([to, from]) => `${from}${to}`)
      .sort();
  assert.deepEqual(steps("4k3/8/8/8/8/8/8/4K2R", "4k3/8/8/8/8/8/8/5RK1", "e1g1"), ["e1g1", "h1f1"]);
  // Two rooks could have gone there. The move says which one did.
  assert.deepEqual(steps("8/8/8/8/8/8/8/R6R", "8/8/8/8/8/8/8/R2R4", "h1d1"), ["h1d1"]);
  assert.deepEqual(steps("8/P7/8/8/8/8/8/8", "Q7/8/8/8/8/8/8/8", "a7a8q"), ["a7a8"]);
  assert.deepEqual(steps("8/8/8/3p4/4P3/8/8/8", "8/8/8/3P4/8/8/8/8", "e4d5"), ["e4d5"]);
});

test("a pile is rare or common, never both", () => {
  const sides = Array.from({ length: 999 }, (_, i) => (i + 1) / 1000).map((chance) => ({
    pile: pileOf(chance),
    rare: rare({ chance } as Decision),
  }));
  for (let pile = 0; pile <= EDGES.length; pile++) {
    const kinds = new Set(sides.filter((s) => s.pile === pile).map((s) => s.rare));
    assert.equal(kinds.size, 1, `pile ${pile}`);
  }
});

test("the lines in the picture add up to a typical player", () => {
  const all = [0.005, 0.03, 0.1, 0.45, 0.45].map((chance) => ({ chance }) as Decision);
  const sums = typical(all);
  assert.ok(Math.abs(sums.reduce((a, b) => a + b) - 1.035) < 1e-9);
  assert.equal(sums[7], 0.9);
});

test("at least one pawn falls, and never more than all", () => {
  assert.deepEqual([0.001, 0.034, 0.5, 1.2].map(fallen), [1, 3, 50, 100]);
});

test("the short range has signs", () => {
  assert.equal(shortRange({ low: 0.95, high: 1.12 }), "\u22125% to +12%");
  assert.equal(shortRange({ low: 1, high: 1.3 }), "0% to +30%");
});

test("dots in a pile never touch the next pile or leave the room", () => {
  for (const n of [1, 40, 400, 4000]) {
    const chances = Array.from({ length: n }, (_, i) => (i % 40) / 100);
    const room = { width: 900, tallest: 500, gap: 18, radii: [17, 3] as [number, number] };
    const { dots, each, radius, height } = heap(chances, [n / 8], room);
    assert.equal(dots.length, n);
    assert.ok(height <= 500 + 1e-9);
    for (const { x, y, column } of dots) {
      const left = column * (each + 18);
      assert.ok(x - radius >= left - 1 && x + radius <= left + each + 1, `${n}: ${x} in ${column}`);
      assert.ok(y <= 0 && y - radius >= -500 - 2 * radius);
    }
  }
});

test("a picture speaks for whoever shows it", () => {
  const found = { ...level([], 0), ratio: 0.77, low: 0.6, high: 0.95 };
  assert.equal(headline(found), "I blunder about 23% less often than others at my level.");
  assert.match(headline(found, "Anna"), /^Anna blunders about 23% less often than others at this/);
  assert.match(headline({ ...found, high: 1.1 }), /about as often as/);
  const lines = wrapped("one two three four", 9, (text) => text.length);
  assert.deepEqual(lines, ["one two", "three", "four"]);
});
