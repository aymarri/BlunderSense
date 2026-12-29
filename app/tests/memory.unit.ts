import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Ask,
  answered,
  type Card,
  dayOf,
  diaryLine,
  dueNow,
  type Find,
  GAPS,
  inARow,
  SESSION,
  session,
} from "../src/memory.ts";

const find = (id: string, kind: "own" | "set" = "set"): Find => ({
  id,
  kind,
  fen: id,
  right: [],
  chance: 0.3,
});
const ask = (id: string, kind: "safe" | "take"): Ask => ({
  id,
  kind,
  fen: id,
  move: "e2e4",
  yes: true,
  line: [],
});

test("what was missed comes back tomorrow, then after longer and longer gaps", () => {
  let card = answered(find("a"), false, 100);
  assert.equal(card.due, 101);
  const days = [];
  while (card.due !== null) {
    days.push(card.due);
    card = answered(card.task, true, card.due, card);
  }
  assert.deepEqual(days, [101, 104, 112, 133, 193]);
  assert.equal(days.length, GAPS.length);
});

test("missing it again starts from the beginning", () => {
  const card: Card = { id: "a", task: find("a"), step: 3, due: 50 };
  assert.deepEqual(answered(card.task, false, 50, card), { ...card, step: 0, due: 51 });
});

test("known at once means it never comes back, and practising early changes nothing", () => {
  assert.equal(answered(find("a"), true, 100).due, null);
  const card: Card = { id: "a", task: find("a"), step: 1, due: 110 };
  assert.equal(answered(card.task, true, 105, card), card);
});

test("the longest overdue comes first", () => {
  const cards = [5, 3, 9, null].map((due, i) => ({ id: `${i}`, task: find(`${i}`), step: 0, due }));
  assert.deepEqual(
    dueNow(cards, 5).map(({ id }) => id),
    ["1", "0"],
  );
});

const many = <T>(count: number, one: (id: string) => T, name: string) =>
  Array.from({ length: count }, (_, i) => one(`${name}${i}`));
const supply = {
  own: many(20, (id) => find(id, "own"), "own"),
  set: many(50, (id) => find(id), "set"),
  safe: many(50, (id) => ask(id, "safe"), "safe"),
  take: many(50, (id) => ask(id, "take"), "take"),
  today: 100,
};
const kinds = (tasks: { kind: string }[]) =>
  Object.fromEntries(
    ["own", "set", "safe", "take"].map((k) => [k, tasks.filter(({ kind }) => kind === k).length]),
  );

test("a session has ten different positions, some of every kind", () => {
  const tasks = session({ cards: [], ...supply });
  assert.equal(new Set(tasks.map(({ id }) => id)).size, SESSION);
  assert.deepEqual(kinds(tasks), { own: 3, set: 5, safe: 1, take: 1 });
});

test("what is due comes first, and something new is always there", () => {
  const cards = many(15, (id) => ({ id, task: find(id), step: 0, due: 99 }), "old");
  const tasks = session({ cards, ...supply });
  assert.ok(tasks.slice(0, 6).every(({ id }) => id.startsWith("old")));
  assert.equal(tasks.filter(({ id }) => id.startsWith("old")).length, 6);
  // Without anything new, more of the old.
  const none = { own: [], set: [], safe: [], take: [], today: 100 };
  assert.equal(session({ cards, ...none }).length, SESSION);
});

test("what is known already does not come again as something new", () => {
  const cards = supply.own.map((task) => ({ id: task.id, task, step: 5, due: null }));
  assert.equal(kinds(session({ cards, ...supply })).own, 0);
});

test("during a test the other drill stays away, even when it is due", () => {
  const cards = [{ id: "old", task: ask("old", "take"), step: 0, due: 90 }];
  const tasks = session({ cards, ...supply, only: "safe" });
  assert.deepEqual(kinds(tasks), { own: 3, set: 3, safe: 4, take: 0 });
});

test("days in a row, without a word about the missed ones", () => {
  assert.equal(inARow([98, 99, 100], 100), 3);
  assert.equal(inARow([98, 99], 100), 2);
  assert.equal(inARow([97, 98], 100), 0);
  assert.equal(diaryLine([98, 99, 100], 100), "That makes 3 days in a row.");
  assert.equal(diaryLine([90, 91, 100], 100), "You have practised on 3 days.");
  assert.equal(diaryLine([100], 100), "");
});

test("a day starts at the visitor's midnight", () => {
  const late = new Date(2026, 11, 29, 23, 59);
  assert.equal(dayOf(new Date(2026, 11, 30, 0, 1)) - dayOf(late), 1);
  assert.equal(dayOf(new Date(2026, 11, 29, 0, 1)), dayOf(late));
});
