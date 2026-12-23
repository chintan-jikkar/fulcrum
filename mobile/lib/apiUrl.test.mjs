import assert from "node:assert/strict";
import { test } from "node:test";

import { apiUrl } from "./apiUrl.ts";

test("development falls back to the Mac", () => {
  assert.equal(apiUrl(undefined, true).url, "http://localhost:8000");
});

test("a release build never falls back or uses plain http", () => {
  for (const bad of [undefined, "", "http://api.example.com", "localhost:8000"]) {
    const got = apiUrl(bad, false);
    assert.equal(got.url, "");
    assert.ok(got.problem);
  }
  assert.deepEqual(apiUrl("https://api.example.com/", false), { url: "https://api.example.com", problem: null });
});
