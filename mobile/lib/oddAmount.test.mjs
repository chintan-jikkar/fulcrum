import assert from "node:assert/strict";
import { test } from "node:test";

import { dollars, oddAmount, oddLimit, oddRepay } from "./oddAmount.ts";

const account = (name, subtype, minor, credit = null) => ({ name, subtype, balance: { minor }, credit });
const checking = (minor) => account("Checking", "bank", minor);
const visa = (available) => account("Visa", "credit_card", 60000, { available: available === null ? null : { minor: available } });

test("dollars: padding and commas", () => {
  assert.equal(dollars(0), "$0.00");
  assert.equal(dollars(5), "$0.05");
  assert.equal(dollars(50000), "$500.00");
  assert.equal(dollars(100000), "$1,000.00");
  assert.equal(dollars(11404000), "$114,040.00");
  assert.equal(dollars(123456789), "$1,234,567.89");
});

test("more than the account holds, from $500 up", () => {
  assert.equal(oddAmount(11404000, checking(200000)), "That is $114,040.00, more than you have in Checking.");
  assert.equal(oddAmount(50000, checking(49999)), "That is $500.00, more than you have in Checking.");
  assert.equal(oddAmount(49999, checking(100)), null);
});

test("exactly the balance, or under it, is not asked", () => {
  assert.equal(oddAmount(60000, checking(60000)), null);
  assert.equal(oddAmount(2000000, checking(5000000)), null);
});

test("zero and negative balances: small amounts stay quiet", () => {
  for (const balance of [0, -5000]) {
    assert.equal(oddAmount(1200, checking(balance)), null);
    assert.equal(oddAmount(60000, account("Wallet", "cash", balance)), "That is $600.00, more than you have in Wallet.");
  }
});

test("a card with a limit: the credit left", () => {
  assert.equal(oddAmount(60000, visa(50000)), "That is $600.00, more than the credit left on Visa.");
  assert.equal(oddAmount(50000, visa(50000)), null);
  assert.equal(oddAmount(50000, visa(-100)), "That is $500.00, more than the credit left on Visa.");
  assert.equal(oddAmount(49999, visa(0)), null);
  assert.equal(oddAmount(2000000, visa(3000000)), null);
});

test("no limit or no account: only from $10,000", () => {
  for (const from of [visa(null), account("Visa", "credit_card", 0), null]) {
    assert.equal(oddAmount(999999, from), null);
    assert.equal(oddAmount(1000000, from), "That is $10,000.00.");
  }
});

test("a limit below what is owed", () => {
  assert.equal(oddLimit(500, 60000), "The limit is $5.00, but $600.00 is owed on the card.");
  assert.equal(oddLimit(60000, 60000), null);
  assert.equal(oddLimit(500, 0), null);
  assert.equal(oddLimit(500, -60000), null); // a card in credit: the API sends a negative balance
  assert.equal(oddLimit(null, 60000), null);
});

test("a repayment above what is owed is asked about, either way round", () => {
  const owesMe = { minor: 5000, display: "$50.00" };
  const iOwe = { minor: -5000, display: "-$50.00" };
  assert.equal(oddRepay("friend_repay", 5000, "Dev", owesMe), null);
  assert.equal(oddRepay("friend_repay", 5001, "Dev", owesMe), "That is $50.01, but Dev owes you $50.00.");
  assert.equal(oddRepay("friend_repay", 100, "Dev", iOwe), "Dev doesn't owe you anything.");
  assert.equal(oddRepay("repay_friend", 5000, "Dev", iOwe), null);
  assert.equal(oddRepay("repay_friend", 500000, "Dev", iOwe), "That is $5,000.00, but you owe Dev $50.00.");
  assert.equal(oddRepay("repay_friend", 100, "Dev", null), "You don't owe Dev anything.");
  assert.equal(oddRepay("lend", 999999, "Dev", null), null);
});
