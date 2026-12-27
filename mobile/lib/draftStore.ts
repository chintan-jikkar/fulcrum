// The one half-finished entry (lib/draft.ts), in a small file on the phone. Losing it only means
// it is not offered back, so a failure never disturbs typing.
import { File, Paths } from "expo-file-system";

import { type Draft, parseDraft } from "./draft";

const saved = () => new File(Paths.document, "entry-draft.json");

export function readDraft(): Draft | null {
  try {
    const file = saved();
    return file.exists ? parseDraft(file.textSync()) : null;
  } catch {
    return null;
  }
}

export function writeDraft(draft: Draft) {
  try {
    const file = saved();
    if (!file.exists) file.create();
    file.writeSync(JSON.stringify(draft));
  } catch {
    // not kept
  }
}

export function deleteDraft() {
  try {
    const file = saved();
    if (file.exists) file.delete();
  } catch {
    // still there; it is offered again
  }
}
