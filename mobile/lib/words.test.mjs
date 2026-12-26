import assert from "node:assert/strict";
import { test } from "node:test";

import { askFor, dateText, thenStanding } from "./words.ts";

test("dateText names the month and always says the year", () => {
  assert.equal(dateText("2027-01-02"), "Jan 2, 2027");
  assert.equal(dateText("2026-12-31"), "Dec 31, 2026");
});

test("askFor reads as a sentence for every account field", () => {
  assert.equal(askFor("Into"), "Choose where the money went");
  assert.equal(askFor("Paid from"), "Choose what paid");
  assert.equal(askFor("Card"), "Choose the card");
});

test("thenStanding says who owed whom, with no minus sign", () => {
  assert.equal(thenStanding(-12000, "-$120.00"), "then you owed $120.00");
  assert.equal(thenStanding(4000, "$40.00"), "then they owed you $40.00");
  assert.equal(thenStanding(0, "$0.00"), "then settled up");
});
