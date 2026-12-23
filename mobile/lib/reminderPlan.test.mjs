// Run: node --test lib/reminderPlan.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

import { MAX_PENDING, plan, stale } from "./reminderPlan.ts";

const due = (id, dueOn, remindDays = 2) => ({ kind: "sub", id, name: "Gym", dueOn, remindDays, url: "/subscriptions" });
const now = new Date(2026, 11, 23, 12);

test("early and on-the-day reminders, past ones dropped, month rollover", () => {
  const p = plan([due("a", "2027-01-01")], now);
  assert.deepEqual(p.map((x) => [x.at.getDate(), x.at.getHours(), x.title]), [
    [30, 9, "Charge expected in 2 days"],
    [1, 9, "Charge expected today"],
  ]);
  assert.equal(plan([due("b", "2026-12-24")], now).length, 1); // the early one is in the past
  assert.equal(plan([due("c", "2026-12-20")], now).length, 0);
});

test("no duplicates, at most the soonest 60", () => {
  assert.equal(plan([due("a", "2027-01-01", 0), due("a", "2027-01-01", 0)], now).length, 1);
  const many = Array.from({ length: 100 }, (_, i) => due(`r${i}`, "2027-03-01", 0));
  many.push(due("soon", "2026-12-30", 0));
  const p = plan(many, now);
  assert.equal(p.length, MAX_PENDING);
  assert.match(p[0].id, /soon/);
});

test("cancels only our own stale ids", () => {
  const p = plan([due("a", "2027-01-01", 0)], now);
  assert.deepEqual(stale([p[0].id, "rem:sub:old:2026-01-01:0", "someone-else"], p), ["rem:sub:old:2026-01-01:0"]);
});
