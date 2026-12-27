import assert from "node:assert/strict";
import { test } from "node:test";

import { toMinor, toSignedMinor } from "./amount.ts";

test("typed amounts become cents; a decimal comma is never read as thousands", () => {
  for (const [text, cents] of [
    ["12.5", 1250], ["40", 4000], ["$1,200.50", 120050], ["1,234,567.89", 123456789], ["1,500", 150000],
    ["12,50", 1250], ["12,5", 1250], ["1500,00", 150000],
    ["1,2345", null], ["1.500,00", null], ["12,50,000", null], ["12,", null], ["-5", null], ["", null],
  ]) {
    assert.equal(toMinor(text), cents, text);
  }
});

test("a leading minus is kept for a balance below zero", () => {
  assert.equal(toSignedMinor("-12.50"), -1250);
  assert.equal(toSignedMinor(" 12.50 "), 1250);
  assert.equal(toSignedMinor("0"), 0);
  assert.equal(toSignedMinor("-0"), 0);
  assert.equal(toSignedMinor("--1"), null);
  assert.equal(toSignedMinor("-"), null);
});
