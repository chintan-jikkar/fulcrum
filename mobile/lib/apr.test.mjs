// Run: node --test lib/apr.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

import { bpsText, toBps } from "./apr.ts";

test("a typed rate becomes basis points, and back", () => {
  for (const [text, bps] of [["24.99", 2499], ["24,99", 2499], ["24.9", 2490], ["0", 0], ["0.05", 5], [" 100 ", 10000], ["100.00", 10000]]) assert.equal(toBps(text), bps, text);
  assert.equal(toBps("  "), null);
  for (const t of ["100.01", "101", "-1", "24.999", "abc", "1e2", "24.", ".5"]) assert.equal(toBps(t), undefined, t);
  for (const [bps, text] of [[2499, "24.99"], [2490, "24.9"], [2400, "24"], [0, "0"], [5, "0.05"], [10000, "100"]]) assert.equal(bpsText(bps), text);
});
