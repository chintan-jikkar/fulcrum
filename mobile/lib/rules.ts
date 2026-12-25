// Recurring-payment actions shared by the Recurring payments page and the Overview reminders (D-079).
import { ActionSheetIOS, Alert } from "react-native";

import { post, type Rule } from "./api";
import { refreshBook } from "./book";

export const CADENCE: Record<string, string> = { weekly: "every week", monthly: "every month", yearly: "every year" };

// Due dates already paid or skipped here. The row shows the old date until the reload arrives (or if
// it fails), and a second Paid would record the next charge as well.
const handled = new Set<string>();

export async function ruleAction(rule: Rule, action: "confirm" | "skip" | "cancel" | "resume") {
  const due = `${rule.id} ${rule.next_due_on}`;
  const moves = action === "confirm" || action === "skip";
  if (moves && handled.has(due)) return refreshBook();
  if (moves) handled.add(due);
  try {
    await post(`/recurring/${rule.id}/${action}`);
    await refreshBook();
  } catch (e) {
    handled.delete(due);
    Alert.alert("Couldn't do that", e instanceof Error ? e.message : String(e));
  }
}

export function ruleMenu(rule: Rule) {
  const items: [string, () => void][] = rule.is_active
    ? [
        [`Paid ${rule.amount.display} — record it`, () => ruleAction(rule, "confirm")],
        ["Skip this time", () => ruleAction(rule, "skip")],
        ["Stop tracking", () => ruleAction(rule, "cancel")],
      ]
    : [["Start tracking again", () => ruleAction(rule, "resume")]];
  ActionSheetIOS.showActionSheetWithOptions(
    {
      title: rule.name,
      message: `${rule.amount.display} ${CADENCE[rule.cadence] ?? rule.cadence} from ${rule.funding_name} · next ${rule.next_due_on}`,
      options: [...items.map(([l]) => l), "Cancel"],
      cancelButtonIndex: items.length,
      destructiveButtonIndex: rule.is_active ? items.length - 1 : undefined,
    },
    (i) => items[i]?.[1](),
  );
}

