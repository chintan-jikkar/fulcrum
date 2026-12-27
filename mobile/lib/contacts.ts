// Pick one person from the phone's contacts, and keep their name and chosen number (D-108). This shows Apple's own picker, which runs outside
// the app: it needs no permission and hands back only the contact tapped. The app never reads or
// uploads the address book.
// ponytail: the "legacy" import on purpose. The newer Contact.presentPicker() returns only an id,
// and reading its name then needs access to all contacts. Recheck when upgrading the SDK.
import { type PhoneNumber, presentContactPickerAsync } from "expo-contacts/legacy";
import { Alert } from "react-native";

import { type Person, post } from "./api";
import { friendNumber, matchFriend } from "./phone";

/** What was picked: the name, and the number if the contact has one and the user chose it. */
export type Picked = { name: string; phone: string | null };

/** The number to keep, or undefined if the user cancelled. */
function chooseNumber(numbers: PhoneNumber[]): Promise<string | null | undefined> {
  const found = new Map<string, string>(); // number -> the line shown for it
  for (const { number, label } of numbers) {
    if (number?.trim()) found.set(friendNumber(number), label ? `${label}: ${number}` : number);
  }
  const all = [...found.keys()];
  if (all.length < 2) return Promise.resolve(all[0] ?? null);
  // An alert, not an action sheet: the contact picker is still closing, and iOS silently drops a
  // sheet shown over it. An alert has its own window.
  return new Promise((done) =>
    Alert.alert("Which number?", undefined, [
      ...[...found].map(([number, line]) => ({ text: line, onPress: () => done(number) })),
      { text: "No number", onPress: () => done(null) },
      { text: "Cancel", style: "cancel" as const, onPress: () => done(undefined) },
    ]),
  );
}

/** The picked contact, or null if cancelled or the contact has no name. */
export async function pickContact(): Promise<Picked | null> {
  const picked = await presentContactPickerAsync();
  if (!picked) return null;
  // The picker fills in the name's parts but no `name` on iOS. A business has only `company`.
  const parts = [picked.firstName, picked.middleName, picked.lastName].filter(Boolean).join(" ");
  const name = (picked.name || parts || picked.company || "").trim();
  if (!name) return null;
  const phone = await chooseNumber(picked.phoneNumbers ?? []);
  return phone === undefined ? null : { name, phone };
}

/** The id of the person called `name`, adding them if needed. `pick` counts only while the name is
 *  still the picked one. Null when someone else already has that name, with another number. */
export async function saveFriend(people: Person[], name: string, pick: Picked | null): Promise<string | null> {
  const fromPick = pick?.name === name.trim();
  const phone = fromPick ? pick.phone : null;
  const match = fromPick ? matchFriend(people, name, phone) : { kind: "new" as const };
  if (match.kind === "clash") return null;
  if (match.kind === "new") {
    return (await post<Person>("/counterparties", { name: name.trim(), ...(phone && { contact: phone }) })).id;
  }
  if (match.fill) await post(`/counterparties/${match.id}`, { contact: match.fill });
  return match.id;
}

/** Ask what else to call a picked friend whose name is taken. */
export function askOtherName(pick: Picked, use: (renamed: Picked) => void) {
  Alert.prompt(
    "Use a different name",
    `You already have ${pick.name} with another number, and names must be different.`,
    (text) => text?.trim() && use({ ...pick, name: text.trim() }),
    "plain-text",
    pick.name,
  );
}
