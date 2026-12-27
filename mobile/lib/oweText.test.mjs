import assert from "node:assert/strict";
import { test } from "node:test";

import { oweText } from "./oweText.ts";

const m = (minor, display) => ({ minor, display });
const row = (occurred_on, memo, change, position_after, voided = false) => ({ occurred_on, memo, change, position_after, voided });
// newest first
const rows = [
  row("2026-12-20", "", m(-1500, "-$15.00"), m(2400, "$24.00")),
  row("2026-12-10", "Internet", m(3900, "$39.00"), m(3900, "$39.00")),
  row("2026-12-09", "typo", m(9900, "$99.00"), m(0, "$0.00"), true),
  row("2026-12-01", "Repaid", m(-500, "-$5.00"), m(0, "$0.00")),
  row("2026-11-01", "Lunch", m(500, "$5.00"), m(500, "$5.00")),
];

test("says the total and only what came after you were last even, oldest first", () => {
  assert.equal(oweText(m(2400, "$24.00"), rows), "You owe me $24.00.\n+ $39.00  Internet, Dec 10, 2026\n- $15.00  Paid back, Dec 20, 2026");
});

test("reads the other way round when the user owes", () => {
  assert.equal(oweText(m(-4600, "-$46.00"), [row("2026-12-26", "Tickets", m(-4600, "-$46.00"), m(-4600, "-$46.00"))]), "I owe you $46.00.\n+ $46.00  Tickets, Dec 26, 2026");
});

test("nothing owed, nothing to send", () => assert.equal(oweText(m(0, "$0.00"), rows), null));
