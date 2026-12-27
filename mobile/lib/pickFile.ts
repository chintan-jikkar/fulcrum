// Let the user pick one file and read it. The file's name and contents are never logged.
import { File } from "expo-file-system";
import { Platform } from "react-native";

/** The file's bytes and a digest that stands for them, or null if nothing was picked.
 *  A file over `maxBytes` is refused with `tooBig` before it is read. */
export async function pickFile(mimeTypes: string[], maxBytes: number, tooBig: string) {
  const picked = await File.pickFileAsync({ mimeTypes });
  if (picked.canceled) return null;
  const file = picked.result;
  try {
    if (file.size > maxBytes) throw new Error(tooBig);
    const bytes: Uint8Array<ArrayBuffer> = await file.bytes();
    return { bytes, digest: `${file.md5} ${bytes.length}` };
  } catch (e) {
    // A system error can quote the file's name, which often holds an account number.
    throw e instanceof Error && e.message === tooBig ? e : new Error("Couldn't read that file.");
  } finally {
    // On iOS the picker hands over a copy in the app's own storage; it is not kept. Elsewhere it
    // can be the user's own file, which must never be deleted.
    try {
      if (Platform.OS === "ios") file.delete();
    } catch {
      // Already gone, or iOS clears its temporary folder itself.
    }
  }
}
