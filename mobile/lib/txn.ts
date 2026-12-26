// How a transaction is described on screen. Text only: every amount is the API's display string.
import type { Txn } from "./api";
import { TEMPLATES } from "./templates";

const LABEL: Record<string, string> = {
  ...Object.fromEntries(TEMPLATES.map((t) => [t.id, t.label])),
  opening: "Opening balance",
  adjustment: "Balance correction",
};
const ICON: Record<string, string> = {
  ...Object.fromEntries(TEMPLATES.map((t) => [t.id, t.icon])),
  opening: "flag",
  adjustment: "plusminus",
};

export const templateLabel = (t: Txn["template"]) => LABEL[t] ?? t;
export const templateIcon = (t: Txn["template"]) => ICON[t] ?? "circle";

/** A friend's side of an entry is just their name: "Pocket → I owe Dev" read as a debt it may not be. */
export const legName = (l: { account_name: string; subtype: string }): string =>
  l.subtype === "receivable" ? l.account_name.replace(/ owes me$/, "") : l.subtype === "payable" ? l.account_name.replace(/^I owe /, "") : l.account_name;

/** "Harbor Checking → Wallet", leaving out the two outside accounts the user never sees. */
export function route(txn: Txn): string {
  const shown = txn.legs.filter((l) => l.subtype !== "world" && l.subtype !== "opening");
  const from = shown.find((l) => l.amount.minor < 0);
  const to = shown.find((l) => l.amount.minor > 0);
  return [from, to].flatMap((l) => (l ? [legName(l)] : [])).join(" → ");
}

/** The figure shown on the row: the change in net worth, signed; or the amount moved when
 *  money only went between your own accounts. `tone` picks the colour. */
export function rowAmount(txn: Txn): { text: string; tone: "in" | "out" | "none" } {
  if (txn.net.minor > 0) return { text: `+${txn.net.display}`, tone: "in" };
  if (txn.net.minor < 0) return { text: txn.net.display, tone: "out" };
  return { text: txn.amount.display, tone: "none" };
}

export const METHOD_LABEL: Record<string, string> = {
  cash: "Cash",
  bank_transfer: "Bank transfer",
  cheque: "Cheque",
  card: "Card",
  other: "Paid another way",
};

/** "2026-11-14" → "Today", "Yesterday" or "Sat, Nov 14". Built from parts so no timezone shifts it. */
export function dayLabel(iso: string, today: string): string {
  if (iso === today) return "Today";
  const [y, m, d] = iso.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  if (Date.UTC(ty, tm - 1, td) - Date.UTC(y, m - 1, d) === 86_400_000) return "Yesterday";
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

/** "owes you $40.00", "you owe $12.00", "settled up". `amount` is the server's absolute figure. */
export function standing(minor: number, amount: string): string {
  if (minor > 0) return `owes you ${amount}`;
  if (minor < 0) return `you owe ${amount}`;
  return "settled up";
}

/** "due in 3 days", "due tomorrow", "2 days overdue". */
export function dueText(days: number): string {
  if (days < 0) return `${-days} day${days === -1 ? "" : "s"} overdue`;
  if (days === 0) return "due today";
  if (days === 1) return "due tomorrow";
  return `due in ${days} days`;
}
