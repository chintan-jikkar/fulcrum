// When may a POST's Idempotency-Key be forgotten? Pure, checked by node:test.

/** True when the API itself gave this request its final answer. Every such refusal carries a `code`.
 *  Anything else (a 401, a 429 or 5xx from the host in front, "the first request is still running",
 *  `busy`)
 *  may hide a write that went through, so the next try must carry the same key. */
export const settled = (status: number, code: string): boolean =>
  status < 300 || (status < 500 && code !== "" && code !== "idempotency_in_flight" && code !== "busy");
