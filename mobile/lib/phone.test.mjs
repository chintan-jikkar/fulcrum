import assert from "node:assert/strict";
import { test } from "node:test";

import { friendNumber, matchFriend, toE164 } from "./phone.ts";

test("US and international numbers come out in E.164", () => {
  for (const [typed, want] of [
    ["4155550132", "+14155550132"],
    ["(415) 555-0132", "+14155550132"],
    ["1.415.555.0132", "+14155550132"],
    ["[415] 555\u20130132", "+14155550132"],
    ["+91 98765 43210", "+919876543210"],
    ["0044 20 7946 0958", "+442079460958"],
    ["+12345678", "+12345678"],
    ["+123456789012345", "+123456789012345"],
    // Pasted from Contacts: direction marks, non-breaking and zero-width spaces.
    ["\u202a+1\u00a0(415)\u00a0555\u20110132\u202c", "+14155550132"],
    ["\ufeff415\u200b555 0132", "+14155550132"],
    // Full-width, Arabic-Indic and Devanagari digits.
    ["\uff0b\uff11\uff14\uff11\uff15\uff15\uff15\uff15\uff10\uff11\uff13\uff12", "+14155550132"],
    ["\u0664\u0661\u0665\u0665\u0665\u0665\u0660\u0661\u0663\u0662", "+14155550132"],
    ["+\u096f\u0967 \u096f\u096e\u096d\u096c\u096b \u096a\u0969\u0968\u0967\u0966", "+919876543210"],
  ]) assert.equal(toE164(typed), want, typed);
});

test("anything else is refused", () => {
  for (const typed of [
    "", "   ", "555-0132", "24155550132", "+1234567", "+1234567890123456", "+0123456789",
    "000123456789", "415555013a", "415+5550132", "++14155550132", "1-800-FLOWERS",
  ]) assert.throws(() => toE164(typed), { message: "Start with + and the country code." }, typed);
});

test("a friend's number is international when it can be, else as written", () => {
  assert.equal(friendNumber("(415) 555-0132"), "+14155550132");
  assert.equal(friendNumber(" 555-0132 "), "555-0132");
});

test("a picked friend is matched by name, then told apart by number", () => {
  const people = [
    { id: "a", name: "Sam", contact: "+14155550132" },
    { id: "b", name: "Kim", contact: null },
    { id: "c", name: "Tara", contact: "tara@example.com" },
  ];
  assert.deepEqual(matchFriend(people, "Avi", "+14155550199"), { kind: "new" });
  assert.deepEqual(matchFriend(people, " sam ", "+14155550132"), { kind: "use", id: "a", fill: null });
  assert.deepEqual(matchFriend(people, "Sam", "+14155550199"), { kind: "clash" });
  assert.deepEqual(matchFriend(people, "Sam", null), { kind: "use", id: "a", fill: null });
  assert.deepEqual(matchFriend(people, "Kim", "+14155550199"), { kind: "use", id: "b", fill: "+14155550199" });
  assert.deepEqual(matchFriend(people, "Tara", "+14155550199"), { kind: "use", id: "c", fill: null });
});
