// Run: node --test lib/groupRules.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

import { groupRules } from "./groupRules.ts";

const rule = (id, category_name, next_due_on) => ({ id, category_name, next_due_on });

test("categories alphabetical, soonest first inside each, input untouched", () => {
  const rules = [rule("pass", "Transport", "2027-01-05"), rule("rent", "Housing", "2027-01-01"), rule("bike", "Transport", "2026-12-28")];
  assert.deepEqual(
    groupRules(rules).map(([name, list]) => [name, list.map((r) => r.id)]),
    [["Housing", ["rent"]], ["Transport", ["bike", "pass"]]],
  );
  assert.equal(rules[0].id, "pass");
  assert.deepEqual(groupRules([]), []);
});
