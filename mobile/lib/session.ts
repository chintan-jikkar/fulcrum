// Who is signed in: the tokens, when to refresh them, and when to give up on them.
//
// Pure logic (no Expo), so it can be checked with `node --test lib/session.test.mjs`. lib/auth.ts
// plugs in the Keychain and the real network. Nothing here logs anything: tokens are secrets.
//
// Two tokens: the "access" token goes with every API call and lasts about an hour. The "refresh"
// token buys the next pair, and works only once.

// `phone` is missing from sessions saved before sign-in was by phone.
export type Tokens = { access: string; refresh: string; expiresAt: number; email: string; phone?: string };
/** Where a sign-in code goes: a text, or an email. */
export type To = { phone: string } | { email: string };

/** The provider refused the refresh token. The session is over. */
export class Rejected extends Error {}
/** No usable answer (offline, provider down). Stay signed in and try again. */
export class Unreachable extends Error {}
/** The user changed while this was in flight, so the answer must not be used. */
export class Stale extends Error {
  constructor() {
    super("You have been signed out.");
  }
}

// ---------------------------------------------------------------------------------------------
// The provider: Supabase Auth over plain HTTP (no SDK). `url` ends in /auth/v1.

// Answers to a refresh that mean this session is finished. Anything else is treated as temporary.
const DEAD = ["refresh_token_not_found", "refresh_token_already_used", "session_not_found", "session_expired", "user_not_found", "user_banned"];
const TIMEOUT_MS = 15_000;

type Answer = { status: number; data: Record<string, unknown> };

export function provider(url: string, key: string, send: typeof fetch = fetch, now: () => number = Date.now) {
  async function call(path: string, body?: object, access?: string, method = "POST"): Promise<Answer> {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), TIMEOUT_MS);
    try {
      const res = await send(`${url}${path}`, {
        method,
        headers: {
          apikey: key,
          "Content-Type": "application/json",
          ...(access ? { Authorization: `Bearer ${access}` } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: stop.signal,
      });
      const data: unknown = await res.json().catch(() => null);
      return { status: res.status, data: (data ?? {}) as Answer["data"] };
    } catch {
      throw new Unreachable("Can't reach the sign-in service.");
    } finally {
      clearTimeout(timer);
    }
  }

  function tokens({ status, data }: Answer): Tokens {
    const { access_token, refresh_token, expires_in, user } = data;
    if (status !== 200 || typeof access_token !== "string" || typeof refresh_token !== "string") {
      throw new Unreachable("The sign-in service did not answer properly.");
    }
    const who = (user ?? {}) as { email?: unknown; phone?: unknown };
    const phone = String(who.phone ?? "").replace(/^\+/, "");
    return {
      access: access_token,
      refresh: refresh_token,
      // From this phone's clock, so a wrong clock cannot make a fresh token look expired.
      expiresAt: now() + (typeof expires_in === "number" ? expires_in : 3600) * 1000,
      email: String(who.email ?? ""),
      phone: phone && `+${phone}`, // the provider leaves off the "+"
    };
  }

  /** Problems that are the same whether or not there is an account. */
  function common(status: number) {
    if (status === 401) throw new Error("Sign-in is not set up correctly in this build.");
    if (status >= 500) throw new Unreachable("The sign-in service has a problem. Try again shortly.");
  }

  return {
    async refresh(refreshToken: string): Promise<Tokens> {
      const res = await call("/token?grant_type=refresh_token", { refresh_token: refreshToken });
      const dead = DEAD.includes(String(res.data.error_code)) || res.data.error === "invalid_grant";
      if (res.status >= 400 && res.status < 500 && res.status !== 429 && dead) throw new Rejected("session over");
      return tokens(res);
    },
    /** Send a one-time code. Never creates an account. Says nothing about whether one exists:
     *  "no such user" and "asked too often" both look like success. */
    async sendCode(to: To): Promise<void> {
      // The provider's answer to /otp names a setup fault only when the number has an account, so
      // ask its public settings first: that answer is the same for every number.
      if ("phone" in to) {
        const { data } = await call("/settings", undefined, undefined, "GET");
        if ((data.external as { phone?: unknown } | undefined)?.phone === false) {
          throw new Error("Texts can't be sent right now. Use an emailed code instead.");
        }
      }
      common((await call("/otp", { ...to, create_user: false })).status);
    },
    async verifyCode(to: To, code: string): Promise<Tokens> {
      const res = await call("/verify", { type: "phone" in to ? "sms" : "email", ...to, token: code });
      common(res.status);
      if (res.status === 429) throw new Error("Too many tries. Wait a few minutes.");
      if (res.status !== 200) throw new Error("That code didn't work. Check it, or ask for a new one.");
      return tokens(res);
    },
    /** End this phone's session at the provider. Best effort. */
    async logout(access: string): Promise<void> {
      await call("/logout?scope=local", undefined, access).catch(() => {});
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The session.

/** loading: reading the Keychain · out: sign-in screen · in: the app ·
 *  gone: the account's data is deleted, but the sign-in may still need removing. */
export type Phase = "loading" | "out" | "in" | "gone";
export type Why = "signedOut" | "expired" | "deleted" | null;
/** `who`: the phone number signed in with, else the email. */
export type State = { phase: Phase; why: Why; who: string };

export type Deps = {
  load: () => Promise<Tokens | null>;
  save: (t: Tokens) => Promise<void>;
  clear: () => Promise<void>;
  refresh: (refreshToken: string) => Promise<Tokens>;
  /** Erase everything on the phone that belongs to the user. Must be safe to repeat. */
  wipe: () => Promise<void>;
  /** No sign-in configured (development only): no token, no gate. */
  open: boolean;
  now?: () => number;
};

const EARLY_MS = 60_000; // refresh this long before the access token runs out

export function createSession(deps: Deps) {
  const now = deps.now ?? Date.now;
  let tokens: Tokens | null = null;
  let epoch = 0; // goes up every time the user changes
  let inflight: Promise<string> | null = null; // the one refresh in progress
  let disk: Promise<unknown> = Promise.resolve(); // Keychain writes, one at a time, in order
  let wiping: Promise<unknown> = Promise.resolve();
  let state: State = { phase: "loading", why: null, who: "" };
  const listeners = new Set<() => void>();

  const set = (phase: Phase, why: Why = null) => {
    state = { phase, why, who: tokens?.phone || tokens?.email || "" };
    listeners.forEach((l) => l());
  };
  const write = (job: () => Promise<void>) => (disk = disk.catch(() => {}).then(job));
  const wipe = () => (wiping = deps.wipe().catch(() => {}));

  async function end(why: Why): Promise<void> {
    epoch++;
    tokens = null;
    inflight = null;
    // With no sign-in there is no sign-in screen to go to, and the account's data is gone:
    // show the account-deleted screen.
    set(!deps.open ? "out" : why === "deleted" ? "gone" : "in", why);
    await Promise.all([write(deps.clear).catch(() => {}), wipe()]);
  }

  /** A new access token to replace `used`. However many callers ask, the provider hears once. */
  function refresh(used: string): Promise<string> {
    if (!tokens) return Promise.reject(new Stale());
    if (tokens.access !== used) return Promise.resolve(tokens.access); // someone already did
    if (inflight) return inflight;
    const mine = epoch;
    const same = () => {
      if (mine !== epoch) throw new Stale();
    };
    inflight = deps
      .refresh(tokens.refresh)
      .then(
        async (next) => {
          same();
          tokens = next;
          // If saving fails the session still works until the app closes.
          await write(() => deps.save(next)).catch(() => {});
          same();
          return next.access;
        },
        async (e) => {
          same();
          if (!(e instanceof Rejected)) throw e;
          await end("expired");
          throw new Stale();
        },
      )
      .finally(() => {
        if (mine === epoch) inflight = null;
      });
    return inflight;
  }

  /** The access token to send now, or null when there is no sign-in. */
  async function access(): Promise<string | null> {
    if (!tokens) {
      if (deps.open) return null;
      throw new Stale();
    }
    const { access: used, expiresAt } = tokens;
    if (expiresAt - now() > EARLY_MS) return used;
    try {
      return await refresh(used);
    } catch (e) {
      if (!(e instanceof Stale) && expiresAt > now()) return used; // not expired yet: carry on
      throw e;
    }
  }

  /** The API says the account is deleted. */
  function gone() {
    if (state.phase !== "in") return;
    set("gone");
    wipe();
  }

  return {
    state: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    epoch: () => epoch,
    access,
    end,
    gone,
    /** Once, as the app starts. */
    async restore(): Promise<void> {
      if (state.phase !== "loading") return;
      if (deps.open) return set("in");
      try {
        tokens = await deps.load();
      } catch {
        return set("out"); // Keychain unreadable right now: erase nothing
      }
      if (tokens) return set("in");
      set("out");
      await wipe(); // finishes a sign-out that the app was closed in the middle of
    },
    async signIn(next: Tokens): Promise<void> {
      await wiping; // the last user's things are gone before the next one's arrive
      epoch++;
      tokens = next;
      inflight = null;
      // If the Keychain refuses, the session still works until the app closes.
      await write(() => deps.save(next)).catch(() => {});
      set("in");
    },
    /** Make one API call as the current user. Refreshes once on a 401. Throws Stale if the user
     *  changes before the answer is in; pass `since` to tie several calls to the same user. */
    async request<R extends { status: number }>(send: (token: string | null) => Promise<R>, since = epoch): Promise<R> {
      const same = () => {
        if (since !== epoch) throw new Stale();
      };
      same();
      let token = await access();
      same();
      let res = await send(token);
      same();
      if (res.status === 401 && token) {
        token = await refresh(token);
        same();
        res = await send(token);
        same();
      }
      if (res.status === 410) gone();
      return res;
    },
  };
}
