import assert from "node:assert/strict";
import { test } from "node:test";

import { authConfig, linkUrl } from "./authConfig.ts";
import { createSession, provider, Rejected, Stale, Unreachable } from "./session.ts";

const NOW = 1_000_000;
const tok = (n, left = 3_600_000) => ({ access: `a${n}`, refresh: `r${n}`, expiresAt: NOW + left, email: "x@example.com" });
const later = () => new Promise((r) => setTimeout(r, 5));

/** A session over fake storage. `refresh` defaults to handing out the next pair. */
async function make({ stored = tok(1), refresh, open = false } = {}) {
  const log = { refreshed: [], wiped: 0, stored };
  const s = createSession({
    open,
    now: () => NOW,
    load: async () => log.stored,
    save: async (t) => void (log.stored = t),
    clear: async () => void (log.stored = null),
    wipe: async () => void log.wiped++,
    refresh: async (rt) => {
      log.refreshed.push(rt);
      await later();
      return refresh ? refresh(rt) : tok(2);
    },
  });
  await s.restore();
  return { s, log };
}
const fail = (error) => () => {
  throw error;
};

test("parallel 401s refresh once", async () => {
  const { s, log } = await make();
  const send = async (token) => {
    await later();
    return { status: token === "a1" ? 401 : 200, token };
  };
  const got = await Promise.all([1, 2, 3, 4, 5].map(() => s.request(send)));
  assert.deepEqual(log.refreshed, ["r1"]);
  assert.ok(got.every((r) => r.status === 200 && r.token === "a2"));
  assert.equal(log.stored.refresh, "r2");
});

test("a late 401 for an old token does not refresh again", async () => {
  const { s, log } = await make();
  let slow;
  const first = s.request(async (t) => (t === "a1" ? new Promise((r) => (slow = r)) : { status: 200 }));
  await s.request(async (t) => ({ status: t === "a1" ? 401 : 200 }));
  slow({ status: 401 });
  assert.equal((await first).status, 200);
  assert.equal(log.refreshed.length, 1);
});

test("refreshes shortly before expiry", async () => {
  const { s, log } = await make({ stored: tok(1, 30_000) });
  assert.deepEqual(await Promise.all([s.access(), s.access()]), ["a2", "a2"]);
  assert.equal(log.refreshed.length, 1);
});

test("offline keeps the session", async () => {
  const soon = await make({ stored: tok(1, 30_000), refresh: fail(new Unreachable()) });
  assert.equal(await soon.s.access(), "a1"); // not expired yet, so still usable
  const expired = await make({ stored: tok(1, -1), refresh: fail(new Unreachable()) });
  await assert.rejects(expired.s.access(), Unreachable);
  await assert.rejects(expired.s.request(async () => ({ status: 200 })), Unreachable);
  assert.equal(expired.s.state().phase, "in");
  assert.ok(expired.log.stored);
  assert.equal(expired.log.wiped, 0);
});

test("a 503 keeps the session", async () => {
  const { s, log } = await make();
  assert.equal((await s.request(async () => ({ status: 503 }))).status, 503);
  assert.equal(s.state().phase, "in");
  assert.equal(log.refreshed.length, 0);
});

test("a rejected refresh signs out and erases", async () => {
  const { s, log } = await make({ refresh: fail(new Rejected()) });
  await assert.rejects(s.request(async () => ({ status: 401 })), Stale);
  assert.deepEqual([s.state().phase, s.state().why, log.stored, log.wiped], ["out", "expired", null, 1]);
});

test("a late response after sign-out is dropped", async () => {
  const { s, log } = await make();
  let answer;
  const pending = s.request(() => new Promise((r) => (answer = r)));
  await later();
  await s.end("signedOut");
  await s.signIn(tok(9)); // someone else signs in before it arrives
  answer({ status: 200 });
  await assert.rejects(pending, Stale);
  assert.equal(log.stored.access, "a9");
});

test("a refresh that finishes after sign-out does not bring the session back", async () => {
  const { s, log } = await make({ stored: tok(1, -1) });
  const pending = s.access();
  await s.end("signedOut");
  await assert.rejects(pending, Stale);
  assert.equal(log.stored, null);
  await assert.rejects(s.request(async () => assert.fail("must not be sent")), Stale);
});

test("410 moves to the deleted screen once, keeping the sign-in so deletion can finish", async () => {
  const { s, log } = await make();
  await Promise.all([1, 2].map(() => s.request(async () => ({ status: 410 }))));
  assert.deepEqual([s.state().phase, log.wiped], ["gone", 1]);
  assert.equal((await s.request(async (t) => ({ status: 200, t }))).t, "a1");
});

test("no stored session finishes any half-done cleanup; no sign-in configured erases nothing", async () => {
  const out = await make({ stored: null });
  assert.deepEqual([out.s.state().phase, out.log.wiped], ["out", 1]);
  const dev = await make({ stored: null, open: true });
  assert.deepEqual([dev.s.state().phase, dev.log.wiped], ["in", 0]);
  assert.equal((await dev.s.request(async (t) => ({ status: 200, t }))).t, null);
});

test("with no sign-in configured, deleting the account shows the deleted screen", async () => {
  const { s, log } = await make({ stored: null, open: true });
  await s.end("deleted");
  assert.deepEqual([s.state().phase, log.wiped], ["gone", 1]);
});

// The provider's answers, without a network.
const answers = (status, body, seen = []) =>
  provider("https://p.example/auth/v1", "sb_publishable_x", async (url, init) => {
    seen.push({ url, ...init });
    return new Response(status === 204 ? null : JSON.stringify(body), { status });
  }, () => NOW);

test("only a dead refresh token counts as rejected", async () => {
  for (const body of [{ error_code: "refresh_token_not_found" }, { error_code: "refresh_token_already_used" }, { error: "invalid_grant" }]) {
    await assert.rejects(answers(400, body).refresh("r"), Rejected);
  }
  for (const [status, body] of [[503, {}], [429, {}], [401, { message: "Invalid API key" }], [400, {}]]) {
    await assert.rejects(answers(status, body).refresh("r"), Unreachable);
  }
  await assert.rejects(provider("https://p.example", "k", fail(new TypeError("offline"))).refresh("r"), Unreachable);
});

test("sign-in never creates users or says whether an email exists", async () => {
  const seen = [];
  await answers(422, { error_code: "otp_disabled" }, seen).sendCode("a@example.com");
  await answers(429, { error_code: "over_email_send_rate_limit" }).sendCode("a@example.com");
  assert.equal(JSON.parse(seen[0].body).create_user, false);
  assert.equal(seen[0].headers.apikey, "sb_publishable_x");
  assert.equal(seen[0].headers.Authorization, undefined);
  const messages = await Promise.all(
    ["invalid_credentials", "email_not_confirmed", "user_banned"].map((error_code) =>
      answers(400, { error_code }).password("a@example.com", "x").catch((e) => e.message),
    ),
  );
  assert.equal(new Set(messages).size, 1);
  const got = await answers(200, { access_token: "A", refresh_token: "R", expires_in: 60, user: { email: "a@example.com" } }).password("a@example.com", "x");
  assert.deepEqual(got, { access: "A", refresh: "R", expiresAt: NOW + 60_000, email: "a@example.com" });
});

test("a release build needs https and a publishable key", () => {
  assert.equal(authConfig(undefined, undefined, true).off, true);
  const jwt = (role) => `h.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.s`;
  for (const [url, key] of [
    [undefined, undefined],
    ["http://p.example/auth/v1", "sb_publishable_x"],
    ["https://p.example/auth/v1", ""],
    ["https://p.example/auth/v1", "sb_secret_x"],
    ["https://p.example/auth/v1", jwt("service_role")],
  ]) {
    const got = authConfig(url, key, false);
    assert.ok(got.problem && !got.off && !got.key);
  }
  assert.equal(authConfig("https://p.example/auth/v1/", jwt("anon"), false).url, "https://p.example/auth/v1");
  assert.equal(linkUrl("http://x.example"), null);
  assert.equal(linkUrl(" https://x.example/privacy "), "https://x.example/privacy");
  for (const empty of [undefined, "", "https://", "https:///privacy", "https://?a", "mailto:", "mailto:help", "https://x.example\n@evil.example/", "https://x.example/a b", "mailto:help@example.com x"]) {
    assert.equal(linkUrl(empty, true), null, empty);
  }
  assert.equal(linkUrl("mailto:help@example.com", true), "mailto:help@example.com");
  assert.equal(linkUrl("mailto:help@example.com?subject=Hi", true), "mailto:help@example.com?subject=Hi");
});
