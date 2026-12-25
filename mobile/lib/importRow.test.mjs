import assert from "node:assert/strict";
import { test } from "node:test";

import { addLabel, blocked, fitTemplate, otherSubtypes, rowChanges } from "./importRow.ts";

const row = { template: "spend", occurred_on: "2026-12-01", amount: { minor: -450 }, category_id: "c1", other_account_id: null, counterparty_id: null };
const same = { template: "spend", occurred_on: "2026-12-01", amount_minor: -450, category: "c1", other: "", person: "" };

test("only changed fields are sent, and only those that fit the type", () => {
  assert.deepEqual(rowChanges(row, same), {});
  assert.deepEqual(rowChanges(row, { ...same, template: "lend", person: "p1" }), { template: "lend", counterparty_id: "p1" });
  assert.deepEqual(rowChanges(row, { ...same, template: "transfer", other: "a2", person: "p1" }), { template: "transfer", other_account_id: "a2" });
  assert.deepEqual(rowChanges(row, { ...same, amount_minor: -500 }), { amount_minor: -500 });
});

test("a type that no longer fits falls back as the server does", () => {
  assert.equal(fitTemplate("spend", false, true), "income");
  assert.equal(fitTemplate("spend", true, true), "refund");
  assert.equal(fitTemplate("card_payment", true, false), "spend");
  assert.equal(fitTemplate("transfer", false, true), "transfer");
  assert.deepEqual(otherSubtypes("card_payment", false), ["credit_card"]);
  assert.deepEqual(otherSubtypes("card_payment", true), ["cash", "bank"]);
});

test("adding is blocked while an included row needs something", () => {
  assert.equal(blocked([{ included: true, needs: null }, { included: false, needs: "category" }]), null);
  assert.match(blocked([{ included: true, needs: "person" }]), /^1 row still needs/);
  assert.equal(blocked([{ included: false, needs: null }]), "Every row is left out.");
  assert.equal(addLabel(1), "Add 1 transaction");
});
