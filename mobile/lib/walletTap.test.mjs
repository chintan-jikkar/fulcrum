import assert from "node:assert/strict";
import { test } from "node:test";

import { matchCard, packTap, readTap as read } from "./walletTap.ts";

const LINK = "fulcrum://add?tap=";
/** As a tap arrives: encoded by Shortcuts, packed, then decoded twice by the router. */
const readTap = (text) => {
  const packed = packTap(LINK + encodeURIComponent(text)).slice(LINK.length);
  assert.equal(decodeURIComponent(decodeURIComponent(packed)), packed);
  assert.match(packed, /^[\w.!~*'()-]*$/);
  return read(packed);
};

test("a tap is read as shop, amount and card", () => {
  assert.deepEqual(readTap("Corner Cafe\n$4.50\nBlue Card"), { shop: "Corner Cafe", amount: "4.50", card: "Blue Card", shownAmount: "$4.50" });
  assert.equal(readTap("A\r\nUS$1,234.56\r\nB").amount, "1,234.56");
  assert.equal(readTap("Two\nLine Shop\n$5\nBlue Card").shop, "Two Line Shop");
});

test("an amount that is not plainly dollars above zero stays blank", () => {
  for (const a of ["", "0", "$0.00", "-$4.50", "€4.50", "4,50 €", "CA$4.50", "£3", "₹200", "1.234", "NaN", "1e5"])
    assert.equal(readTap(`Shop\n${a}\nCard`).amount, "", a);
});

test("empty and odd input is harmless", () => {
  for (const t of ["", "\n\n", "only a shop", "Shop\n$4"]) assert.equal(typeof readTap(t).shop, "string");
  assert.equal(readTap("\n$4.50\nBlue Card").shop, "");
  assert.equal(readTap("Shop\n$4").amount, "4");
  assert.equal(readTap(`${"x".repeat(5000)}\n$1\nc`).shop.length, 200);
});

test("the card is matched only when one account fits", () => {
  const cards = [
    { id: "1", name: "Blue Card", last4: "1234" },
    { id: "2", name: "Blue Card Plus", last4: "5678" },
    { id: "3", name: "Green", last4: null },
    { id: "4", name: "Twin", last4: "9999" },
    { id: "5", name: "Twin", last4: "9998" },
  ];
  const id = (card) => matchCard(cards, card)?.id;
  assert.equal(id("blue card"), "1");
  assert.equal(id("Bank Visa ••5678"), "2");
  assert.equal(id("Green Rewards"), "3");
  assert.equal(id("Twin"), undefined);
  assert.equal(id("Blue"), undefined);
  assert.equal(id("Blue Card Plus Extra"), undefined);
  assert.equal(id(""), undefined);
  assert.equal(id("Unknown"), undefined);
});

test("a shop's punctuation survives, encoded or not", () => {
  for (const shop of ["H&M", "Ben & Jerry's #4", "100% Juice", "A+B", "~Tilde~", "Café 東京", "What? = Yes"]) {
    assert.equal(readTap(`${shop}\n$4.50\nBlue Card`).shop, shop);
    assert.equal(read(packTap(`${LINK}${shop}\n$4.50\nBlue Card`).slice(LINK.length)).shop, shop);
  }
});

test("other links are left alone", () => {
  for (const l of ["fulcrum://subscriptions", "exp://127.0.0.1:8081", "fulcrum://add?preset=%7B%7D"]) assert.equal(packTap(l), l);
});
