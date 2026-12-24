// Run: node --test lib/card.test.mjs  (published test card numbers only)
import assert from "node:assert/strict";
import { test } from "node:test";

import { digits, expiry, grouped, luhn } from "./card.ts";

test("luhn accepts test numbers, rejects typos and wrong lengths", () => {
  for (const n of ["4242424242424242", "5555555555554444", "378282246310005"]) assert.ok(luhn(n), n);
  for (const n of ["4242424242424241", "4242", "", "42424242424242424242", "abcd424242424242"]) assert.ok(!luhn(n), n);
  assert.equal(digits("4242 4242-4242 4242"), "4242424242424242");
});

test("expiry and grouping", () => {
  assert.equal(expiry("12/29"), "12/29");
  assert.equal(expiry("0130"), "01/30");
  assert.equal(expiry("13/29"), null);
  assert.equal(expiry("1/29"), null);
  assert.equal(grouped("4242424242424242"), "4242 4242 4242 4242");
  assert.equal(grouped("378282246310005"), "3782 822463 10005");
});
