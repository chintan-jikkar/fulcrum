// The card vault (D-071, D-073): card number, name and expiry, kept only on this iPhone in the
// Keychain. Never sent to any server, never logged, and there is no security code anywhere.
//
// Keychain settings: "this device only, and only if a passcode is set", so it is left out of
// backups and iCloud sync, and iOS erases it if the passcode is removed.
//
// Unlocking:
//  - Face ID / Touch ID set up: iOS itself asks for it on every read (requireAuthentication).
//    Changing the enrolled face or fingers makes the saved card unreadable; it must be re-added.
//  - Passcode but no biometrics: the Keychain flag above doesn't support the passcode, so the app
//    asks for the passcode first. That check is made by the app, not enforced by the Keychain.
//
// Keychain items survive deleting the app, so the first run of a new install wipes the vault
// and the signed-in session.
// Sign-out and account deletion must call wipeVault().
import { File, Paths } from "expo-file-system";
import * as LocalAuthentication from "expo-local-authentication";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

export type Card = { number: string; name: string; expiry: string };
/** What may be shown without unlocking. `bio` records how the card was locked. */
export type Mask = { last4: string; bio: boolean };

const BASE: SecureStore.SecureStoreOptions = {
  keychainService: "parity.vault",
  keychainAccessible: SecureStore.WHEN_PASSCODE_SET_THIS_DEVICE_ONLY,
};
const locked = (bio: boolean): SecureStore.SecureStoreOptions => ({
  ...BASE,
  requireAuthentication: bio,
  authenticationPrompt: "Show your saved card",
});
const cardKey = (accountId: string) => `card.${accountId}`;
const maskKey = (accountId: string) => `mask.${accountId}`;
// The Keychain can't be listed, so we keep our own list of account ids that ever had a card.
const INDEX = "index";

const savedIds = async (): Promise<string[]> =>
  JSON.parse((await SecureStore.getItemAsync(INDEX, BASE)) ?? "[]") as string[];

export async function removeCard(accountId: string): Promise<void> {
  if (Platform.OS === "web") return;
  await SecureStore.deleteItemAsync(cardKey(accountId), BASE);
  await SecureStore.deleteItemAsync(maskKey(accountId), BASE);
}

/** Erase every saved card on this iPhone. For sign-out, account deletion and fresh installs. */
export async function wipeVault(): Promise<void> {
  if (Platform.OS === "web") return;
  for (const id of await savedIds()) await removeCard(id);
  await SecureStore.deleteItemAsync(INDEX, BASE);
}

// The signed-in session (lib/auth.ts) is kept in the Keychain too: this device only, so it is
// never in a backup or iCloud. Defined here so a fresh install can clear it.
export const SESSION_KEY = "session";
export const SESSION_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainService: "parity.session",
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

// This file lives in the app's own storage, which deleting the app does erase.
async function wipeIfFreshInstall(): Promise<void> {
  if (Platform.OS === "web") return;
  const installed = new File(Paths.document, "installed.txt");
  if (installed.exists) return;
  await SecureStore.deleteItemAsync(SESSION_KEY, SESSION_OPTIONS);
  await wipeVault();
  installed.create();
}
// Runs once as the app starts; reading and saving wait for it.
export const vaultReady = wipeIfFreshInstall();
vaultReady.catch(() => {}); // the error comes back to whoever next uses the vault

export async function hasPasscode(): Promise<boolean> {
  return (await LocalAuthentication.getEnrolledLevelAsync()) !== LocalAuthentication.SecurityLevel.NONE;
}

export async function readMask(accountId: string): Promise<Mask | null> {
  await vaultReady;
  const raw = await SecureStore.getItemAsync(maskKey(accountId), BASE);
  return raw ? (JSON.parse(raw) as Mask) : null;
}

export async function saveCard(accountId: string, card: Card): Promise<void> {
  await vaultReady;
  if (!(await hasPasscode())) throw new Error("Set a passcode on this iPhone first.");
  const bio = SecureStore.canUseBiometricAuthentication();
  await removeCard(accountId); // start clean, so an old lock setting can't linger
  const ids = await savedIds();
  // Listed before saving, so a half-finished save can still be wiped.
  if (!ids.includes(accountId)) await SecureStore.setItemAsync(INDEX, JSON.stringify([...ids, accountId]), BASE);
  await SecureStore.setItemAsync(cardKey(accountId), JSON.stringify(card), locked(bio));
  const mask: Mask = { last4: card.number.slice(-4), bio };
  await SecureStore.setItemAsync(maskKey(accountId), JSON.stringify(mask), BASE);
}

/** Asks for Face ID or the passcode, every time. Null if the card can no longer be read. */
export async function revealCard(accountId: string, mask: Mask): Promise<Card | null> {
  if (!mask.bio) {
    const res = await LocalAuthentication.authenticateAsync({ promptMessage: "Show your saved card" });
    if (!res.success) throw new Error("Not unlocked.");
  }
  const raw = await SecureStore.getItemAsync(cardKey(accountId), locked(mask.bio));
  return raw ? (JSON.parse(raw) as Card) : null;
}
