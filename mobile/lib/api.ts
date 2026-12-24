// Talking to the Python API from the phone.
//
// The types come from the same generated schema the web app uses (`packages/api-client`), so a
// renamed field in Python fails `npx tsc --noEmit` here instead of crashing on the phone.
// Every money figure arrives already formatted (`Money.display`): the app never does money math.
import type { components } from "../../packages/api-client/schema";

import { apiUrl } from "./apiUrl";
import { session } from "./auth";
import { Unreachable } from "./session";

export type Schemas = components["schemas"];
export type Account = Schemas["AccountOut"];
export type Summary = Schemas["Summary"];
export type Brand = Schemas["BrandOut"];
export type Txn = Schemas["TransactionRow"];
export type Template = Txn["template"];
export type Category = Schemas["CategoryOut"];
export type Person = Schemas["CounterpartyOut"];
export type Profile = Schemas["Profile"];
export type Rule = Schemas["RuleOut"];
export type Budget = Schemas["BudgetOut"];
export type TrendPoint = Schemas["NetWorthPoint"];
export type Job = Schemas["ProfileOut"];
export type Shift = Schemas["ShiftOut"];
export type Period = Schemas["PeriodOut"];
export type FriendLedger = Schemas["FriendLedger"];

// A real phone needs the deployed API: set EXPO_PUBLIC_API_URL when that exists (O-2).
const server = apiUrl(process.env.EXPO_PUBLIC_API_URL, __DEV__);
export const API_URL = server.url;

/** The server said no. `code` is set where the API names the problem. */
export class ApiError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** What the server said was wrong, in words fit to show next to the form. */
function apiError(text: string, status: number): ApiError {
  let body: { detail?: unknown; code?: unknown } | null = null;
  try {
    body = JSON.parse(text);
  } catch {
    // Not from our API, such as an error page from the host in front of it.
  }
  const detail = body?.detail;
  const message =
    status === 410
      ? "This account was deleted."
      : status === 401
        ? "The server didn't accept your sign-in. Sign out and sign in again."
        : typeof detail === "string"
          ? detail
          : Array.isArray(detail) && detail[0]?.msg
            ? String(detail[0].msg)
            : `The server answered ${status}.`;
  return new ApiError(message, status, String(body?.code ?? ""));
}

/** One request as the signed-in user (lib/session.ts adds the token and refreshes it). */
async function call(path: string, init: { method?: string; headers?: Record<string, string>; body?: string }, since?: number) {
  if (server.problem) throw new Error(server.problem);
  return session.request(async (token) => {
    try {
      const res = await fetch(`${API_URL}${path}`, {
        ...init,
        headers: { ...init.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      });
      return { status: res.status, ok: res.ok, text: await res.text() };
    } catch {
      throw new Unreachable("Can't reach the server.");
    }
  }, since);
}

/** A response body as it came, for the exports. */
export async function getText(path: string): Promise<string> {
  const res = await call(path, {});
  if (!res.ok) throw apiError(res.text, res.status);
  return res.text;
}

export async function get<T>(path: string): Promise<T> {
  return JSON.parse(await getText(path)) as T;
}

/** A fresh idempotency key. ponytail: Math.random fallback if the runtime has no crypto.randomUUID;
 *  a key only has to be unique per user, not secret. */
function newKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = Math.floor(Math.random() * 16);
    return (ch === "x" ? r : (r & 3) | 8).toString(16);
  });
}

// Keys of requests that got no answer. The server may have saved them, so sending the same thing
// again (the user tapping Save once more) has to carry the same key.
const unanswered = new Map<string, string>();
export const clearRetryKeys = () => unanswered.clear();

/**
 * POST with an Idempotency-Key (CLAUDE.md §6). One key per call; if the network drops, the same
 * request is sent again with the SAME key, so a retry can never write a second transaction.
 */
export async function post<T>(path: string, body?: object): Promise<T> {
  const since = session.epoch(); // a retry must never go out as a different user
  const request = `${path} ${body ? JSON.stringify(body) : ""}`;
  const key = unanswered.get(request) ?? newKey();
  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await call(
        path,
        {
          method: "POST",
          headers: { "Idempotency-Key": key, "Content-Type": "application/json" },
          body: body ? JSON.stringify(body) : undefined,
        },
        since,
      );
    } catch (e) {
      if (!(e instanceof Unreachable)) throw e;
      if (attempt < 3) continue;
      if (since === session.epoch()) unanswered.set(request, key);
      throw new Error("Could not reach the server. Try again; nothing will be saved twice.");
    }
    // A 5xx can come from the host in front of the API after the write went through, so keep the key.
    if (res.status < 500) unanswered.delete(request);
    else unanswered.set(request, key);
    if (!res.ok) throw apiError(res.text, res.status);
    return JSON.parse(res.text) as T;
  }
}

export const logoUrl = (brand: Brand, dark: boolean) =>
  `${API_URL}/brands/${brand.key}/logo${dark ? "?theme=dark" : ""}`;
