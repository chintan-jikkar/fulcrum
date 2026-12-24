// Pick one person from the phone's contacts. This shows Apple's own picker, which runs outside
// the app: it needs no permission and hands back only the contact tapped. The app never reads or
// uploads the address book.
// ponytail: the "legacy" import on purpose. The newer Contact.presentPicker() returns only an id,
// and reading its name then needs access to all contacts. Recheck when upgrading the SDK.
import { presentContactPickerAsync } from "expo-contacts/legacy";

/** The picked contact's name, or null if cancelled or the contact has no name.
 *  Only the name: the API has no field for a phone or email yet, so nothing else is kept. */
export async function pickContactName(): Promise<string | null> {
  const picked = await presentContactPickerAsync();
  if (!picked) return null;
  // The picker fills in the name's parts but no `name` on iOS. A business has only `company`.
  const parts = [picked.firstName, picked.middleName, picked.lastName].filter(Boolean).join(" ");
  return (picked.name || parts || picked.company || "").trim() || null;
}
