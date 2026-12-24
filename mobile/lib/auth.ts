// Sign-in for this phone: lib/session.ts joined to the Keychain and the real provider.
// Accounts are by invitation, so nothing here can create one.
import * as SecureStore from "expo-secure-store";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

import { authConfig } from "./authConfig";
import { createSession, provider, type Tokens } from "./session";
import { SESSION_KEY, SESSION_OPTIONS, vaultReady } from "./vault";

// The web build of this app is only a development preview: it has no Keychain, so no sign-in.
const config =
  Platform.OS === "web"
    ? { url: "", key: "", off: true, problem: null }
    : authConfig(process.env.EXPO_PUBLIC_AUTH_URL, process.env.EXPO_PUBLIC_AUTH_KEY, __DEV__);
export const authOff = config.off;
export const authProblem = config.problem;
const supabase = provider(config.url, config.key);

let wipeLocal: () => Promise<void> = async () => {};
/** lib/cleanup.ts says how to erase the user's things (kept there to avoid an import circle). */
export const onWipe = (wipe: () => Promise<void>) => {
  wipeLocal = wipe;
};

export const session = createSession({
  open: config.off,
  load: async () => {
    await vaultReady; // a fresh install clears the last install's session first
    const raw = await SecureStore.getItemAsync(SESSION_KEY, SESSION_OPTIONS);
    return raw ? (JSON.parse(raw) as Tokens) : null;
  },
  save: (t) => SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(t), SESSION_OPTIONS),
  clear: () => SecureStore.deleteItemAsync(SESSION_KEY, SESSION_OPTIONS),
  refresh: supabase.refresh,
  wipe: () => wipeLocal(),
});

export const useSession = () => useSyncExternalStore(session.subscribe, session.state);

export async function signInWithPassword(email: string, password: string) {
  await session.signIn(await supabase.password(email, password));
}
export const sendCode = (email: string) => supabase.sendCode(email);
export async function signInWithCode(email: string, code: string) {
  await session.signIn(await supabase.verifyCode(email, code));
}

export async function signOut(): Promise<void> {
  try {
    const token = await session.access();
    if (token) await supabase.logout(token);
  } catch {
    // Offline or already over: the phone still forgets everything.
  }
  await session.end("signedOut");
}
