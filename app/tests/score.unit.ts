import assert from "node:assert/strict";
import { test } from "node:test";
import { readScore, scores, type Setting, withScores, written } from "../src/score.ts";

const plain: Setting = { nodes: 10, again: 0, low: 0, high: 0, backwards: false, scale: 1 };
const game = (count: number, over = false) => ({
  id: "x",
  moves: Array.from({ length: count }, (_, i) => `m${i}`),
  over,
});

test("a score that is only a bound is not read, not even in part", () => {
  assert.deepEqual(readScore("info depth 9 score cp -364 nodes 5 pv a"), { kind: "cp", value: -364 });
  assert.deepEqual(readScore("info depth 9 score mate 3 nodes 5"), { kind: "mate", value: 3 });
  assert.equal(readScore("info depth 9 score cp -364 upperbound nodes 5"), null);
  assert.equal(readScore("bestmove e2e4"), null);
});

test("scores are written from White's side, whoever is to move", async () => {
  // The side to move is always 50 ahead.
  const found = await scores(game(10), async () => ({ kind: "cp", value: 50 }), plain);
  assert.deepEqual(found.slice(0, 7), Array(7).fill(null));
  assert.deepEqual(found.slice(7).map((s) => s!.value), [50, -50, 50]);
});

test("centipawns are scaled, moves to mate are not", async () => {
  const setting = { ...plain, scale: 1.2 };
  const cp = await scores(game(8), async () => ({ kind: "cp", value: 33 }), setting);
  assert.deepEqual(cp[7], { kind: "cp", value: 40 });
  const mate = await scores(game(8), async () => ({ kind: "mate", value: 3 }), setting);
  assert.deepEqual(mate[7], { kind: "mate", value: 3 });
});

test("nothing is searched after the end of a game", async () => {
  const asked: number[] = [];
  const search = async (moves: string[]) => {
    asked.push(moves.length);
    return { kind: "cp" as const, value: 0 };
  };
  await scores(game(10, true), search, plain);
  assert.deepEqual(asked, [8, 9]);
  asked.length = 0;
  await scores(game(10), search, { ...plain, backwards: true });
  assert.deepEqual(asked, [10, 9, 8]);
  asked.length = 0;
  await scores(game(5), search, plain);
  assert.deepEqual(asked, []);
});

test("only close calls of the right side get a second look", async () => {
  // White loses about 20 points with half move 10, Black with half move 13.
  const white = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -240, -240, -240, 0, 0, 0];
  const deep: number[] = [];
  const search = async (moves: string[], nodes: number) => {
    const ply = moves.length - 1;
    if (nodes === 99) deep.push(ply);
    return { kind: "cp" as const, value: ply % 2 ? white[ply] : -white[ply] };
  };
  const setting = { ...plain, again: 99, low: 0.1, high: 0.3 };
  await scores(game(16), search, setting, "white");
  assert.deepEqual(deep.splice(0), [9, 10]);
  await scores(game(16), search, setting, "black");
  assert.deepEqual(deep.splice(0), [12, 13]);
  await scores(game(16), search, setting);
  assert.deepEqual(deep.splice(0), [9, 10, 12, 13]);
});

test("scores go next to the clock times", () => {
  assert.equal(written({ kind: "cp", value: -5 }), "-0.05");
  assert.equal(written({ kind: "mate", value: -3 }), "#-3");
  const head = '[Event "Rated Blitz game"]\n';
  const moves = "\n1. e4 { [%clk 0:03:00] } 1... e5 { [%clk 0:02:59] } 1-0";
  assert.equal(
    withScores(head + moves, [null, { kind: "cp", value: 31 }]),
    `${head}[Annotator "BlunderSense"]\n` +
      "\n1. e4 { [%clk 0:03:00] } 1... e5 { [%eval 0.31] [%clk 0:02:59] } 1-0",
  );
  assert.equal(withScores(head + moves, [null]), null);
});
