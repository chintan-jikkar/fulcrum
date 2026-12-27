import assert from "node:assert/strict";
import { test } from "node:test";

import { FAN, fanCentres, fanHit, readQuick } from "./fan.ts";

const [x, y] = [160, 540]; // the + on a 320pt wide phone
const [out, inn] = fanCentres(x, y);

test("money out is up and left, money in up and right", () => {
  assert.ok(out.quick === "spend" && out.x < x && out.y < y);
  assert.ok(inn.quick === "income" && inn.x > x && inn.y < y);
});

test("both fit a 320pt wide screen and do not share a hit area", () => {
  assert.ok(out.x - FAN.size / 2 >= 0 && inn.x + FAN.size / 2 <= 320);
  assert.ok(inn.x - out.x > 2 * FAN.reach);
});

test("under a button, generously", () => {
  assert.equal(fanHit(out.x, out.y, x, y), "spend");
  assert.equal(fanHit(inn.x, inn.y, x, y), "income");
  assert.equal(fanHit(out.x - FAN.size / 2 - 10, out.y, x, y), "spend");
  assert.equal(fanHit(inn.x, inn.y + FAN.reach, x, y), "income");
});

test("elsewhere is nothing, including on the + itself", () => {
  assert.equal(fanHit(x, y, x, y), null);
  assert.equal(fanHit(x, out.y, x, y), null);
  assert.equal(fanHit(out.x, out.y - FAN.reach - 1, x, y), null);
});

test("only the two quick types are read from a link", () => {
  assert.equal(readQuick("spend"), "spend");
  assert.equal(readQuick("income"), "income");
  for (const other of [undefined, "", "transfer", "SPEND", ["spend"]]) assert.equal(readQuick(other), undefined);
});
