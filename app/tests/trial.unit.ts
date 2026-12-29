import assert from "node:assert/strict";
import { test } from "node:test";
import type { Kept } from "../src/library.ts";
import { AFTER, effect, outcome, SESSIONS, type Trial, trainedOnce } from "../src/trial.ts";
import type { Decision } from "../src/types.ts";

const count = (blunders: number, share: number, times: number) => ({
  chances: Array.from({ length: blunders }, () => share),
  times,
});

test("half as many of the trained kind, and the other kind stays", () => {
  const before = [count(4000, 0.2, 800), count(4000, 0.4, 1600)];
  const after = [count(4000, 0.2, 400), count(4000, 0.4, 1600)];
  const { ratio, low, high } = effect(before, after, 0);
  assert.ok(Math.abs(ratio - 0.5) < 0.02, `${ratio}`);
  assert.ok(low < ratio && ratio < high && high < 1);
});

test("what changes both is not the drill", () => {
  // Both fall by the same odds.
  const fallen = (p: number) => p / 2 / (p / 2 + 1 - p);
  const before = [count(4000, 0.2, 800), count(4000, 0.4, 1600)];
  const after = [count(4000, 0.2, 4000 * fallen(0.2)), count(4000, 0.4, 4000 * fallen(0.4))];
  const { ratio, low, high } = effect(before, after, 1);
  assert.ok(Math.abs(ratio - 1) < 0.03, `${ratio}`);
  assert.ok(low < 1 && high > 1);
});

test("few games give a wide range, and none do not break it", () => {
  const { low, high } = effect([count(5, 0.2, 1), count(5, 0.4, 2)], [count(5, 0.2, 1), count(5, 0.4, 2)], 0);
  assert.ok(low < 0.6 && high > 1.4);
  const none = effect([count(0, 0, 0), count(0, 0, 0)], [count(1, 0.2, 0), count(1, 0.4, 0)], 0);
  assert.ok(Number.isFinite(none.low) && none.low < none.high);
});

test("five sessions take five days", () => {
  let trial: Trial = { player: "player=Nobody", drill: 0, started: 0, sessions: 0 };
  trial = trainedOnce(trainedOnce(trial, 10), 10);
  assert.equal(trial.sessions, 1);
  for (let day = 11; day < 10 + SESSIONS; day++) {
    assert.equal(trial.trained, undefined);
    trial = trainedOnce(trial, day, 777);
  }
  assert.equal(trial.trained, 777);
  assert.equal(trainedOnce(trial, 99, 888).trained, 777);
});

test("the result comes once there are enough games, and later games do not change it", () => {
  const game = (day: number, i: number, wrong: boolean): Kept => ({
    id: `${day}-${i}`,
    pgn: `[UTCDate "2026.12.${String(day).padStart(2, "0")}"]\n[UTCTime "10:00:00"]\n\n1. e4 *`,
    decisions: [
      {
        blunder: true,
        habits: [
          [0.2, wrong],
          [0.4, i % 5 < 2],
        ],
      } as unknown as Decision,
    ],
  });
  const games = (day: number, many: number, wrong: (i: number) => boolean) =>
    Array.from({ length: many }, (_, i) => game(day, i, wrong(i)));
  const at = (day: number) => Date.UTC(2026, 11, day);
  const trial: Trial = { player: "", drill: 0, started: at(5), trained: at(10), sessions: 5 };
  const before = games(1, 300, (i) => i % 5 === 0);
  const between = games(7, 100, () => true);
  const after = games(12, AFTER, (i) => i % 10 === 0);
  assert.deepEqual(outcome([...before, ...between, ...after.slice(1)], trial), { after: AFTER - 1 });
  const { effect } = outcome([...before, ...between, ...after], trial);
  assert.ok(effect!.ratio < 0.9 && effect!.ratio > 0.4, `${effect!.ratio}`);
  const later = games(20, 500, () => true);
  assert.deepEqual(outcome([...before, ...between, ...after, ...later], trial).effect, effect);
});
