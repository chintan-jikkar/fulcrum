// "Export my data": fetch it, hand it to the iPhone's share sheet, then delete the temporary file.
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Platform } from "react-native";

import { getBytes, getText } from "./api";
import { APP_NAME } from "./appName";

const SLUG = APP_NAME.toLowerCase().replace(/[^a-z0-9]+/g, "-");

const KINDS = {
  xlsx: {
    path: "/me/export/workbook.xlsx",
    name: `${SLUG}.xlsx`,
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    UTI: "org.openxmlformats.spreadsheetml.sheet",
  },
  json: { path: "/me/export", name: `${SLUG}-export.json`, mimeType: "application/json", UTI: "public.json" },
  csv: {
    path: "/me/export/transactions.csv",
    name: `${SLUG}-transactions.csv`,
    mimeType: "text/csv",
    UTI: "public.comma-separated-values-text",
  },
};

export async function shareExport(kind: keyof typeof KINDS): Promise<void> {
  const { path, name, mimeType, UTI } = KINDS[kind];
  const body = kind === "xlsx" ? await getBytes(path) : await getText(path);
  const file = new File(Paths.cache, name);
  try {
    file.create({ overwrite: true });
    // The byte order mark tells Excel the CSV is UTF-8; reading the response may have dropped it.
    file.writeSync(kind === "csv" && typeof body === "string" && !body.startsWith("\uFEFF") ? `\uFEFF${body}` : body);
    await Sharing.shareAsync(file.uri, { mimeType, UTI });
  } finally {
    if (file.exists) file.delete();
  }
}

/** Removes a file left behind if the app was closed while the share sheet was open. */
export function deleteExports() {
  if (Platform.OS === "web") return;
  for (const { name } of Object.values(KINDS)) {
    const file = new File(Paths.cache, name);
    if (file.exists) file.delete();
  }
}
