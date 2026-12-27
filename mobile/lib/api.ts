// Talking to the Python API from the phone.
//
// The types come from the same generated schema the web app uses (`packages/api-client`), so a
// renamed field in Python fails `npx tsc --noEmit` here instead of crashing on the phone.
// Every money figure arrives already formatted (`Money.display`): the app never does money math.
import type { components } from "../../packages/api-client/schema";

import { apiUrl } from "./apiUrl";
import { session } from "./auth";
import { settled } from "./retry";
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
export type Ahead = Schemas["AheadOut"];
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
          ? detail.replace(`${body?.code}: `, "") // the rule's own name, "I10: ...", is not for people
          : Array.isArray(detail) && detail[0]?.msg
            ? String(detail[0].msg)
            : `The server answered ${status}.`;
  return new ApiError(message, status, String(body?.code ?? ""));
}

// The phone's own networking has no time limit here, so a silent server would spin forever.
const TIMEOUT_MS = 30_000;

type Options = { timeoutMs?: number; binary?: boolean };

/** One request as the signed-in user (lib/session.ts adds the token and refreshes it). */
async function call(
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array<ArrayBuffer> },
  since?: number,
  { timeoutMs = TIMEOUT_MS, binary }: Options = {},
) {
  if (server.problem) throw new Error(server.problem);
  return session.request(async (token) => {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), timeoutMs);
    try {
      const res = await fetch(`${API_URL}${path}`, {
        ...init,
        signal: stop.signal,
        headers: { ...init.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      });
      const bytes = binary && res.ok ? new Uint8Array(await res.arrayBuffer()) : null; // never through text
      return { status: res.status, ok: res.ok, text: bytes ? "" : await res.text(), bytes };
    } catch {
      throw new Unreachable("Can't reach the server.");
    } finally {
      clearTimeout(timer);
    }
  }, since);
}

/** A response body as it came, for the exports. */
export async function getText(path: string): Promise<string> {
  const res = await call(path, {});
  if (!res.ok) throw apiError(res.text, res.status);
  return res.text;
}

/** A binary response body, byte for byte. */
export async function getBytes(path: string): Promise<Uint8Array<ArrayBuffer>> {
  const res = await call(path, {}, undefined, { binary: true });
  if (!res.ok || !res.bytes) throw apiError(res.text, res.status);
  return res.bytes;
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

// Keys of requests with no final answer yet. The server may have saved them, so sending the same
// thing again (a second tap, or Save once more after an error) has to carry the same key.
const unanswered = new Map<string, string>();
export const clearRetryKeys = () => unanswered.clear();

/**
 * POST with an Idempotency-Key (CLAUDE.md §6). One key per call; if the network drops, the same
 * request is sent again with the SAME key, so a retry can never write a second transaction.
 */
export function post<T>(path: string, body?: object): Promise<T> {
  const json = body ? JSON.stringify(body) : undefined;
  return send<T>(path, `${path} ${json ?? ""}`, "application/json", json);
}

/** POST a file as the raw body. `digest` stands for its contents, so sending the same file again
 *  after a lost connection carries the same key. `timeoutMs` is for slow work: no automatic retry
 *  then, and no answer is reported as possibly done. */
export function postFile<T>(path: string, bytes: Uint8Array<ArrayBuffer>, digest: string, timeoutMs?: number): Promise<T> {
  return send<T>(path, `${path} ${digest}`, "application/octet-stream", bytes, timeoutMs);
}

/** `request` names what is being sent: the same request reuses its key until the API answers. */
async function send<T>(path: string, request: string, type: string, body?: string | Uint8Array<ArrayBuffer>, timeoutMs?: number): Promise<T> {
  const since = session.epoch(); // a retry must never go out as a different user
  const key = unanswered.get(request) ?? newKey();
  unanswered.set(request, key);
  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await call(
        path,
        {
          method: "POST",
          headers: { "Idempotency-Key": key, "Content-Type": type },
          body,
        },
        since,
        { timeoutMs },
      );
    } catch (e) {
      if (!(e instanceof Unreachable)) throw e;
      if (timeoutMs) throw new Error("No answer from the server. It may still have worked, so check before trying again.");
      if (attempt < 3) continue;
      throw new Error("Could not reach the server. Try again; nothing will be saved twice.");
    }
    const error = res.ok ? null : apiError(res.text, res.status);
    if (settled(res.status, error?.code ?? "")) unanswered.delete(request);
    if (error) throw error;
    return JSON.parse(res.text) as T;
  }
}

export const logoUrl = (brand: Brand, dark: boolean) =>
  `${API_URL}/brands/${brand.key}/logo${dark ? "?theme=dark" : ""}`;
