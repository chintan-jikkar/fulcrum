import assert from "node:assert/strict";
import { test } from "node:test";

import { aheadNotes, leftWords, askFor, billLine, budgetLeft, cardWords, dateText, thenStanding, underParents } from "./words.ts";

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
  assert.equal(thenStanding(-12000, "-$120.00"), "left you owing $120.00");
  assert.equal(thenStanding(4000, "$40.00"), "left them owing $40.00");
  assert.equal(thenStanding(0, "$0.00"), "left you even");
});

const m = (minor, display) => ({ minor, display });
test("cardWords never puts what is left where the debt is expected", () => {
  assert.deepEqual(cardWords(m(112634, "$1,126.34"), m(187366, "$1,873.66")), { amount: "$1,126.34 owed", sub: "$1,873.66 left to spend" });
  assert.deepEqual(cardWords(m(61474, "$614.74"), m(-1474, "-$14.74")), { amount: "$614.74 owed", sub: "$14.74 over the limit" });
  assert.deepEqual(cardWords(m(-2500, "-$25.00"), m(52500, "$525.00")), { amount: "$25.00 in credit", sub: "$525.00 left to spend" });
  assert.deepEqual(cardWords(m(0, "$0.00"), null), { amount: "$0.00", sub: null });
});

test("billLine never warns about a statement that is paid", () => {
  assert.equal(billLine(null, "due tomorrow"), "Payment due tomorrow");
  assert.equal(billLine({ left: m(32500, "$325.00") }, "due tomorrow"), "$325.00 of your statement due tomorrow");
  assert.equal(billLine({ left: m(0, "$0.00") }, "due tomorrow"), "Last statement paid");
});

test("underParents lists a subcategory once, under its parent; alone if the parent is not there", () => {
  const list = [{ id: "food", parent_id: null }, { id: "kids", parent_id: null }, { id: "school", parent_id: "kids" }, { id: "vet", parent_id: "pets" }];
  assert.deepEqual(underParents(list).map((r) => [r.item.id, r.under]), [["food", false], ["kids", false], ["school", true], ["vet", false]]);
});

test("a budget says how far over it is, not a negative left", () => {
  assert.equal(budgetLeft({ minor: 2000, display: "$20.00" }), "Left $20.00");
  assert.equal(budgetLeft({ minor: 0, display: "$0.00" }), "Left $0.00");
  assert.equal(budgetLeft({ minor: -5589, display: "-$55.89" }), "$55.89 over");
});

test("before payday says what is left or missing, and what it does not count", () => {
  assert.deepEqual(leftWords({ minor: 36700, display: "$367.00" }), { title: "Left after these", figure: "$367.00" });
  assert.deepEqual(leftWords({ minor: -8000, display: "-$80.00" }), { title: "Short by", figure: "$80.00" });
  assert.equal(aheadNotes({ due: [1], unknown: 0, on_cards: 0 }).length, 1);
  assert.deepEqual(aheadNotes({ due: [], unknown: 0, on_cards: 2 }).slice(0, 1), ["Nothing due by then"]);
  assert.deepEqual(aheadNotes({ due: [1], unknown: 1, on_cards: 2 }).slice(1), [
    "One card bill is not known, so not counted",
    "2 payments go on a card, so left out",
  ]);
});
