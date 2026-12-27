import assert from "node:assert/strict";
import { test } from "node:test";

import { checkDraft, describeDraft, parseDraft, readPreset, worthKeeping } from "./draft.ts";

const account = (id, subtype, extra) => ({ id, subtype, is_active: true, ...extra });
const book = {
  accounts: [account("chk", "bank"), account("sav", "bank"), account("visa", "credit_card"), account("old", "bank", { is_active: false })],
  people: [{ id: "sam" }],
  categoryIds: (kind) => (kind === "expense" ? ["food"] : ["pay"]),
  today: "2026-12-25",
};
const full = { template: "spend", a: "chk", amount: "12.50", memo: "Coffee", category: "food", method: "card", date: "2026-12-24", counted: true };

test("only typed text is worth keeping", () => {
  assert.equal(worthKeeping({ template: "spend", a: "chk", category: "food", date: "2026-12-24" }), false);
  assert.equal(worthKeeping({ amount: " ", memo: "", newPerson: "" }), false);
  for (const d of [{ amount: "1" }, { memo: "x" }, { newPerson: "Ana" }]) assert.equal(worthKeeping(d), true);
});

test("a preset from a link keeps only what can be read", () => {
  assert.deepEqual(readPreset('{"a":"chk","amount":5,"date":"today","counted":false,"refundOf":{"id":1}}'), { a: "chk", counted: false });
  assert.deepEqual(readPreset("{"), {});
  assert.deepEqual(readPreset(), {});
});

test("a kept draft is read back, with the new person's name", () => {
  const d = { ...full, person: "new", newPerson: "Ana" };
  assert.deepEqual(parseDraft(JSON.stringify(d)), d);
});

test("a corrupt or empty file is no draft", () => {
  for (const text of ["", "{", "null", "[1]", '"x"', '{"a":"chk"}', '{"newPerson":5}']) assert.equal(parseDraft(text), null);
});

test("what still fits the book is all kept", () => {
  assert.deepEqual(checkDraft(full, book), full);
  // The sheet writes what is not chosen as "".
  assert.equal(checkDraft({ ...full, b: "", person: "" }, book).counted, true);
});

test("an archived, unknown or unfit account is dropped, and the balance answer with it", () => {
  for (const a of ["old", "gone"]) {
    const d = checkDraft({ ...full, a }, book);
    assert.equal(d.a, undefined);
    assert.equal(d.counted, undefined);
  }
  assert.equal(checkDraft({ template: "income", a: "visa", amount: "1" }, book).a, undefined);
  assert.equal(checkDraft({ template: "transfer", a: "chk", b: "chk", amount: "1" }, book).b, undefined);
  assert.equal(checkDraft({ template: "spend", b: "sav", amount: "1" }, book).b, undefined);
});

test("a category no longer pickable and a person who is gone are dropped", () => {
  assert.equal(checkDraft({ ...full, category: "pay" }, book).category, undefined);
  assert.equal(checkDraft({ template: "lend", person: "ghost", amount: "1" }, book).person, undefined);
  assert.equal(checkDraft({ template: "lend", person: "sam", amount: "1" }, book).person, "sam");
  assert.equal(checkDraft({ template: "lend", person: "new", amount: "1" }, book).person, "new");
});

test("an unknown template drops what depended on it", () => {
  assert.deepEqual(checkDraft({ ...full, template: "opening" }, book), { amount: "12.50", memo: "Coffee", method: "card", date: "2026-12-24" });
});

test("a malformed or future date is dropped", () => {
  for (const date of ["2026-12-26", "2026-13-01", "2026-02-30", "yesterday"]) assert.equal(checkDraft({ ...full, date }, book).date, undefined);
  assert.equal(checkDraft({ ...full, date: "2026-12-25" }, book).date, "2026-12-25");
});

test("the line says what is there, the amount as typed", () => {
  assert.equal(describeDraft(full), "Spend · $12.50 · Coffee · Dec 24");
  assert.equal(describeDraft({ template: "lend", newPerson: "Ana" }), "Lend · Ana");
});
