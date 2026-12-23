// Talking to the Python API from the phone.
//
// The types come from the same generated schema the web app uses (`packages/api-client`), so a
// renamed field in Python fails `npx tsc --noEmit` here instead of crashing on the phone.
// Every money figure arrives already formatted (`Money.display`): the app never does money math.
import type { components } from "../../packages/api-client/schema";

import { apiUrl } from "./apiUrl";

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
export type FriendLedger = Schemas["FriendLedger"];

// A real phone needs the deployed API: set EXPO_PUBLIC_API_URL when that exists (O-2).
const server = apiUrl(process.env.EXPO_PUBLIC_API_URL, __DEV__);
export const API_URL = server.url;

/** What the server said was wrong, in words fit to show next to the form. */
function errorMessage(data: unknown, status: number): string {
  const detail = (data as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail) && detail[0]?.msg) return String(detail[0].msg);
  return `The server answered ${status}.`;
}

export async function get<T>(path: string): Promise<T> {
  if (server.problem) throw new Error(server.problem);
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`);
  } catch {
    throw new Error("Can't reach the server.");
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new Error(errorMessage(data, res.status));
  return data as T;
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

/**
 * POST with an Idempotency-Key (CLAUDE.md §6). One key per call; if the network drops, the same
 * request is sent again with the SAME key, so a retry can never write a second transaction.
 */
export async function post<T>(path: string, body?: object): Promise<T> {
  if (server.problem) throw new Error(server.problem);
  const request = `${path} ${body ? JSON.stringify(body) : ""}`;
  const key = unanswered.get(request) ?? newKey();
  for (let attempt = 1; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${API_URL}${path}`, {
        method: "POST",
        headers: { "Idempotency-Key": key, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      if (attempt < 3) continue;
      unanswered.set(request, key);
      throw new Error("Could not reach the server. Try again; nothing will be saved twice.");
    }
    const data: unknown = await res.json().catch(() => null);
    // A 5xx can come from the host in front of the API after the write went through, so keep the key.
    if (res.status < 500) unanswered.delete(request);
    else unanswered.set(request, key);
    if (res.ok) return data as T;
    throw new Error(errorMessage(data, res.status));
  }
}

export const logoUrl = (brand: Brand, dark: boolean) =>
  `${API_URL}/brands/${brand.key}/logo${dark ? "?theme=dark" : ""}`;
