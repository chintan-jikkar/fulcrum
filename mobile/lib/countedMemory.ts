// The last answer to "Is this already in your balance?" for each account, in a small file on the
// phone like the reminders choice. Losing it only means the question starts unanswered.
import { File, Paths } from "expo-file-system";

const saved = () => new File(Paths.document, "already-counted.json");

export function keptAnswers(): Record<string, boolean> {
  try {
    const file = saved();
    return file.exists ? JSON.parse(file.textSync()) : {};
  } catch {
    return {};
  }
}

export function keepAnswer(ids: string[], yes: boolean) {
  try {
    const next = { ...keptAnswers(), ...Object.fromEntries(ids.map((id) => [id, yes])) };
    const file = saved();
    if (!file.exists) file.create();
    file.writeSync(JSON.stringify(next));
  } catch {
    // not remembered
  }
}

export function forgetAnswers() {
  const file = saved();
  if (file.exists) file.delete();
}
