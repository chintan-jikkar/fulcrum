// Recurring-payment actions shared by the Recurring payments page and the Overview reminders (D-079).
import { router } from "expo-router";
import { ActionSheetIOS, Alert } from "react-native";

import { lastAnswer, typedAfter, typedText } from "./alreadyCounted";
import { post, type Rule } from "./api";
import { type Book, refreshBook } from "./book";
import { keepAnswer, keptAnswers } from "./countedMemory";
import { dateText } from "./words";

export const CADENCE: Record<string, string> = { weekly: "every week", monthly: "every month", yearly: "every year" };

// Due dates already paid or skipped here. The row shows the old date until the reload arrives (or if
// it fails), and a second Paid would record the next charge as well.
const handled = new Set<string>();

export async function ruleAction(rule: Rule, action: "confirm" | "skip" | "cancel" | "resume", counted?: boolean) {
  const due = `${rule.id} ${rule.next_due_on}`;
  const moves = action === "confirm" || action === "skip";
  if (moves && handled.has(due)) return refreshBook();
  if (moves) handled.add(due);
  try {
    await post(`/recurring/${rule.id}/${action}`, counted ? { already_counted: true } : undefined);
    await refreshBook();
  } catch (e) {
    handled.delete(due);
    Alert.alert("Couldn't do that", e instanceof Error ? e.message : String(e));
  }
}

/** Paid: asks first when the account's balance was set after the date the server will record. */
function paid(rule: Rule, book: Book) {
  const today = book.summary.as_of;
  const day = rule.next_due_on < today ? rule.next_due_on : today;
  const typed = typedAfter(book.accounts, [{ day, ids: [rule.funding_id] }]);
  if (!typed.length) return ruleAction(rule, "confirm");
  const last = lastAnswer(typed, keptAnswers());
  const answer = (yes: boolean) => {
    keepAnswer(typed.map((t) => t.id), yes);
    ruleAction(rule, "confirm", yes);
  };
  Alert.alert("Is this already in your balance?", typedText(typed), [
    { text: "Yes, already in it", isPreferred: last === true, onPress: () => answer(true) },
    { text: "No, change the balance", isPreferred: last === false, onPress: () => answer(false) },
    { text: "Cancel", style: "cancel" },
  ]);
}

export function ruleMenu(rule: Rule, book: Book) {
  const items: [string, () => void][] = rule.is_active
    ? [
        [`Paid ${rule.amount.display} — record it`, () => paid(rule, book)],
        ["Change amount, date or account", () => router.push({ pathname: "/subscription-new", params: { id: rule.id } })],
        ["Skip this time", () => ruleAction(rule, "skip")],
        ["Stop tracking", () => ruleAction(rule, "cancel")],
      ]
    : [["Start tracking again", () => ruleAction(rule, "resume")]];
  ActionSheetIOS.showActionSheetWithOptions(
    {
      title: rule.name,
      message: `${rule.amount.display} ${CADENCE[rule.cadence] ?? rule.cadence} from ${rule.funding_name} · next ${dateText(rule.next_due_on)}`,
      options: [...items.map(([l]) => l), "Cancel"],
      cancelButtonIndex: items.length,
      destructiveButtonIndex: rule.is_active ? items.length - 1 : undefined,
    },
    (i) => items[i]?.[1](),
  );
}

