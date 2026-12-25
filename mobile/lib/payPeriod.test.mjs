import assert from "node:assert/strict";
import { test } from "node:test";

import { periodOf } from "./payPeriod.ts";

const is = (args, start, end, paid) => assert.deepEqual(periodOf(...args), { start, end, paid });
const two = (today, lag = 0, holdback = 0) => ["2026-01-05", today, "biweekly", lag, holdback];

test("on the anchor", () => is(two("2026-01-05"), "2026-01-05", "2026-01-18", "2026-01-18"));
test("the last day of a period", () => is(two("2026-01-18"), "2026-01-05", "2026-01-18", "2026-01-18"));
test("the day before the anchor", () => is(two("2026-01-04"), "2025-12-22", "2026-01-04", "2026-01-04"));
test("weekly", () => is(["2026-01-05", "2026-01-14", "weekly", 0, 0], "2026-01-12", "2026-01-18", "2026-01-18"));
test("days until payday", () => is(two("2026-01-20", 5), "2026-01-19", "2026-02-01", "2026-02-06"));
test("a period held back", () => is(two("2026-01-20", 5, 1), "2026-01-19", "2026-02-01", "2026-02-20"));
test("across a year end", () => is(two("2026-12-25", 5), "2026-12-21", "2027-01-03", "2027-01-08"));
test("across a daylight-saving change", () => is(two("2026-03-08", 1), "2026-03-02", "2026-03-15", "2026-03-16"));
