// Which API this build talks to. Development falls back to the Mac's own API (the simulator can
// reach it at localhost). A release build has no fallback: it needs an https EXPO_PUBLIC_API_URL,
// and without one `problem` says so on screen instead of quietly calling localhost.
export function apiUrl(configured: string | undefined, dev: boolean): { url: string; problem: string | null } {
  const url = (configured ?? "").trim().replace(/\/+$/, "");
  if (dev) return { url: url || "http://localhost:8000", problem: null };
  if (url.startsWith("https://")) return { url, problem: null };
  return { url: "", problem: "This build has no secure server address (EXPO_PUBLIC_API_URL must start with https://)." };
}
