import assert from "node:assert/strict";
import { test } from "node:test";

import { settled } from "./retry.ts";

test("the retry key is dropped only after the API's own final answer", () => {
  for (const [status, code] of [[200, ""], [201, ""], [422, "wage"], [409, "conflict"], [404, "not_found"]]) assert.ok(settled(status, code));
  for (const [status, code] of [[409, "idempotency_in_flight"], [401, ""], [429, ""], [429, "busy"], [502, ""], [503, "x"]]) assert.ok(!settled(status, code), `${status}`);
});
