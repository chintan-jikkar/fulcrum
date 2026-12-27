import assert from "node:assert/strict";
import { test } from "node:test";

import { lastAnswer, typedAfter, typedText } from "./alreadyCounted.ts";

const accounts = [
  { id: "a", name: "Checking", balance_set_on: "2026-12-25" },
  { id: "b", name: "Visa", balance_set_on: "2026-12-20" },
  { id: "c", name: "Wallet", balance_set_on: null },
];
const ids = (day, ...chosen) => typedAfter(accounts, [{ day, ids: chosen }]).map((t) => t.id);

test("only chosen accounts whose balance was set after the day", () => {
  assert.deepEqual(ids("2026-12-19", "a", "b"), ["a", "b"]);
  assert.deepEqual(ids("2026-12-20", "a", "b"), ["a"]); // the same day is not asked
  assert.deepEqual(ids("2026-12-25", "a"), []);
  assert.deepEqual(ids("2026-12-01", "c", undefined), []);
});

test("any one of several entries is enough", () => {
  const found = typedAfter(accounts, [{ day: "2026-12-30", ids: ["a"] }, { day: "2026-12-01", ids: ["a", null] }]);
  assert.deepEqual(found.map((t) => t.id), ["a"]);
});

test("the question names the accounts and dates", () => {
  const two = typedAfter(accounts, [{ day: "2026-12-01", ids: ["a", "b"] }]);
  assert.equal(typedText(two.slice(0, 1)), "You set Checking's balance on Dec 25, after this date.");
  assert.equal(typedText(two), "You set Checking's balance on Dec 25 and Visa's on Dec 20, after this date.");
});

test("the last answer is used only when every account agrees", () => {
  const two = [{ id: "a" }, { id: "b" }];
  assert.equal(lastAnswer(two, { a: true, b: true }), true);
  assert.equal(lastAnswer(two, { a: false, b: false }), false);
  assert.equal(lastAnswer(two, { a: true, b: false }), null);
  assert.equal(lastAnswer(two, { a: true }), null);
  assert.equal(lastAnswer([], {}), null);
});
