// Pick a CSV or PDF and send it to be read. The file's name and contents are never logged.
import { File } from "expo-file-system";
import { Platform } from "react-native";

import { postFile, type Schemas } from "./api";
import { MAX_FILE_BYTES } from "./importRow";

/** The new import's id, or null if nothing was picked. */
export async function importStatement(accountId: string): Promise<string | null> {
  const picked = await File.pickFileAsync({ mimeTypes: ["text/csv", "text/comma-separated-values", "application/pdf"] });
  if (picked.canceled) return null;
  const file = picked.result;
  let bytes: Uint8Array<ArrayBuffer>;
  let digest: string;
  try {
    if (file.size > MAX_FILE_BYTES) throw new Error("The file is over 5 MB; choose a shorter period.");
    bytes = await file.bytes();
    digest = `${file.md5} ${bytes.length}`;
  } catch (e) {
    // A system error can quote the file's name, which often holds an account number.
    throw e instanceof Error && e.message.startsWith("The file is over") ? e : new Error("Couldn't read that file.");
  } finally {
    // On iOS the picker hands over a copy in the app's own storage; it is not kept. Elsewhere it
    // can be the user's own file, which must never be deleted.
    try {
      if (Platform.OS === "ios") file.delete();
    } catch {
      // Already gone, or iOS clears its temporary folder itself.
    }
  }
  const source = String.fromCharCode(...bytes.subarray(0, 4)) === "%PDF" ? "pdf" : "csv";
  const made = await postFile<Schemas["ImportCounts"]>(`/imports?account_id=${accountId}&source=${source}`, bytes, digest);
  return made.id;
}
