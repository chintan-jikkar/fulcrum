import assert from "node:assert/strict";
import { test } from "node:test";

import { periods } from "./periods.ts";

const by = (today) => Object.fromEntries(periods(today).map((p) => [p.key, `${p.label} ${p.start} ${p.end}`]));

test("whole calendar months, three together ending with this one, and the year", () => {
  assert.deepEqual(by("2026-12-26"), {
    now: "This month 2026-12-01 2026-12-31",
    m1: "November 2026-11-01 2026-11-30",
    m2: "October 2026-10-01 2026-10-31",
    m3: "September 2026-09-01 2026-09-30",
    three: "Last 3 months 2026-10-01 2026-12-31",
    year: "2026 2026-01-01 2026-12-31",
    last: "2025 2025-01-01 2025-12-31",
  });
});

test("goes back over New Year, naming the other year, and knows leap years", () => {
  const p = by("2028-03-31");
  assert.equal(p.m1, "February 2028-02-01 2028-02-29");
  assert.equal(p.m3, "December 2027 2027-12-01 2027-12-31");
  assert.equal(p.three, "Last 3 months 2028-01-01 2028-03-31");
});
