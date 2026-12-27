// Pick a CSV or PDF and send it to be read. The file's name and contents are never logged.
import { postFile, type Schemas } from "./api";
import { MAX_FILE_BYTES } from "./importRow";
import { pickFile } from "./pickFile";

/** The new import's id, or null if nothing was picked. */
export async function importStatement(accountId: string): Promise<string | null> {
  const file = await pickFile(
    ["text/csv", "text/comma-separated-values", "application/pdf"],
    MAX_FILE_BYTES,
    "The file is over 5 MB; choose a shorter period.",
  );
  if (!file) return null;
  const { bytes, digest } = file;
  const source = String.fromCharCode(...bytes.subarray(0, 4)) === "%PDF" ? "pdf" : "csv";
  const made = await postFile<Schemas["ImportCounts"]>(`/imports?account_id=${accountId}&source=${source}`, bytes, digest);
  return made.id;
}
