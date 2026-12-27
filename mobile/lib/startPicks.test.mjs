import assert from "node:assert/strict";
import { test } from "node:test";

import { accountsOf, keepPicks, startPicks } from "./startPicks.ts";
import { TEMPLATES } from "./templates.ts";

const spec = (id) => TEMPLATES.find((t) => t.id === id);
const account = (id, subtype, extra) => ({ id, subtype, is_active: true, ...extra });
const accounts = [
  account("chk", "bank"),
  account("sav", "bank"),
  account("visa", "credit_card"),
  account("old", "bank", { is_active: false }),
];
const leg = (account_id, subtype, minor) => ({ account_id, subtype, amount: { minor } });
const spend = (from, category, extra) => ({
  template: "spend",
  voided_at: null,
  category: category ? { id: category } : null,
  legs: [leg(from, "bank", -100), leg("world", "world", 100)],
  ...extra,
});
const moved = (template, from, to) => ({ template, voided_at: null, category: null, legs: [leg(from, "bank", -100), leg(to, "bank", 100)] });
const picks = (id, txns, accts = accounts, categories = ["food", "fun"]) => startPicks(spec(id), txns, accts, categories);
const none = { a: "", b: "", category: "" };

test("the last one used of that template, newest first", () => {
  assert.deepEqual(picks("spend", [spend("sav", "fun"), spend("chk", "food")]), { a: "sav", b: "", category: "fun" });
});

test("voided entries and other templates are skipped", () => {
  const txns = [spend("chk", "food", { voided_at: "2026-12-25" }), moved("transfer", "chk", "sav"), spend("sav", "fun")];
  assert.deepEqual(picks("spend", txns), { a: "sav", b: "", category: "fun" });
});

test("an archived account or a removed category is not used", () => {
  assert.deepEqual(picks("spend", [spend("old", "gone")]), none);
});

test("the only account allowed is picked", () => {
  assert.equal(picks("income", [], [account("chk", "bank"), account("visa", "credit_card")]).a, "chk");
  assert.deepEqual(picks("transfer", [], [account("chk", "bank")]), { ...none, a: "chk" });
});

test("two accounts and no history stays empty", () => {
  assert.deepEqual(picks("transfer", []), none);
});

test("a transfer never guesses where the money goes, even with one account left to choose", () => {
  assert.deepEqual(picks("transfer", [moved("transfer", "sav", "chk")]), { a: "sav", b: "", category: "" });
  assert.deepEqual(picks("transfer", [moved("transfer", "chk", "chk")]), { a: "chk", b: "", category: "" });
});

test("a card's linked bank wins over the one last used", () => {
  const card = (bank) => account("visa", "credit_card", { credit: { linked_bank_id: bank } });
  const paid = { template: "card_payment", voided_at: null, category: null, legs: [leg("chk", "bank", -100), leg("visa", "credit_card", 100)] };
  const banks = accounts.filter((x) => x.id !== "visa");
  assert.deepEqual(picks("card_payment", [paid], [...banks, card("sav")]), { a: "visa", b: "sav", category: "" });
  assert.equal(picks("card_payment", [paid], [...banks, card("old")]).b, "chk");
  assert.equal(picks("card_payment", [], [...banks, card("sav")]).b, "sav"); // the sole card
});

test("a refund starts without a category", () => {
  const refund = { ...spend("sav", "food"), template: "refund" };
  assert.deepEqual(picks("refund", [refund]), { ...none, a: "sav" });
});

test("nothing at all", () => {
  assert.deepEqual(picks("spend", [], [], []), none);
});

test("accountsOf: a card payment is card first, others money out then in", () => {
  const legs = [leg("chk", "bank", -5), leg("visa", "credit_card", 5)];
  assert.deepEqual(accountsOf({ template: "card_payment", legs }, spec("card_payment")), { a: "visa", b: "chk" });
  assert.deepEqual(accountsOf({ template: "transfer", legs }, spec("transfer")), { a: "chk", b: "visa" });
});

test("changing the type keeps what fits and asks for the rest", () => {
  const keep = (id, now, categories = ["food"]) => keepPicks(spec(id), { ...none, ...now }, accounts, categories);
  // The loan from the purse that was really a purchase: same account, category asked for.
  assert.deepEqual(keep("spend", { a: "chk" }), { a: "chk", b: "", category: "" });
  assert.deepEqual(keep("refund", { a: "visa", category: "food" }), { a: "visa", b: "", category: "food" });
  // Income cannot go into a card, and a food category is not an income one.
  assert.deepEqual(keep("income", { a: "visa", category: "food" }, ["pay"]), none);
  // A spend from the bank that was really a card payment: the bank is what paid.
  assert.deepEqual(keep("card_payment", { a: "chk" }), { a: "", b: "chk", category: "" });
  assert.deepEqual(keep("spend", { a: "old" }), none);
});
