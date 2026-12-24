// Sign-in and legal-page settings from EXPO_PUBLIC_* variables. Pure, checked by node:test.
// Like apiUrl.ts: a release build has no fallback and says plainly what is missing.

export type AuthConfig = { url: string; key: string; off: boolean; problem: string | null };

/** Is this key one that must never be inside an app? (A secret key can do anything to the project.) */
function secret(key: string): boolean {
  if (key.startsWith("sb_secret_")) return true;
  const payload = key.split(".")[1]; // the older keys are JWTs that name their role
  if (!payload) return false;
  try {
    return JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))).role !== "anon";
  } catch {
    return false;
  }
}

export function authConfig(url: string | undefined, key: string | undefined, dev: boolean): AuthConfig {
  const u = (url ?? "").trim().replace(/\/+$/, "");
  const k = (key ?? "").trim();
  // Development with nothing set: no sign-in; the server's DEV_AUTH_SUB stands in (D-058).
  if (dev && !u && !k) return { url: "", key: "", off: true, problem: null };
  const bad = (problem: string) => ({ url: "", key: "", off: false, problem });
  if (!(u.startsWith("https://") || (dev && u.startsWith("http://")))) {
    return bad("This build has no secure sign-in address (EXPO_PUBLIC_AUTH_URL must start with https://).");
  }
  if (!k) return bad("This build has no sign-in key (EXPO_PUBLIC_AUTH_KEY).");
  if (secret(k)) return bad("EXPO_PUBLIC_AUTH_KEY is a secret key. Use the publishable key, and replace the secret one.");
  return { url: u, key: k, off: false, problem: null };
}

/** A privacy or support link that is safe to show, or null. */
export function linkUrl(configured: string | undefined, mail = false): string | null {
  const url = (configured ?? "").trim();
  // By pattern: React Native's URL class is not a full one. There must be a host, or an address, and no spaces.
  const ok = /^https:\/\/[^\s/?#]\S*$/.test(url) || (mail && /^mailto:[^\s@?]+@[^\s@?]\S*$/.test(url));
  return ok ? url : null;
}
