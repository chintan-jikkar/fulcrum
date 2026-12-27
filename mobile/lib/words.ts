// Plain words for the screens. Text only: every amount is the API's display string.

/** "2027-01-02" → "Jan 2, 2027". Built from parts so no timezone shifts it. */
export function dateText(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

const ASK: Record<string, string> = {
  "Paid from": "Choose what paid",
  Into: "Choose where the money went",
  "Refunded to": "Choose where the refund went",
  From: "Choose the account it left",
  To: "Choose the account it went to",
  Card: "Choose the card",
};

/** What to say when the account field with this label is still empty. */
export const askFor = (label: string) => ASK[label] ?? "Choose an account";

/** Where an entry left you two: "left you owing $12.00". The words carry the sign, and that it is after. */
export function thenStanding(minor: number, display: string): string {
  const amount = display.replace(/^-/, "");
  if (minor > 0) return `left them owing ${amount}`;
  if (minor < 0) return `left you owing ${amount}`;
  return "left you even";
}

type Shown = { minor: number; display: string };
const noSign = (m: Shown) => m.display.replace(/^-/, "");

/** A card on Overview: the debt says "owed" beside it, so what is left to spend can't be read as the debt. */
export function cardWords(balance: Shown, available: Shown | null): { amount: string; sub: string | null } {
  return {
    amount: balance.minor > 0 ? `${balance.display} owed` : balance.minor < 0 ? `${noSign(balance)} in credit` : balance.display,
    sub: available && (available.minor < 0 ? `${noSign(available)} over the limit` : `${available.display} left to spend`),
  };
}

/** A card's due date in one line. Without a known bill it says only the date, never an amount. */
export function billLine(bill: { left: Shown } | null, due: string): string {
  if (!bill) return `Payment ${due}`;
  return bill.left.minor === 0 ? "Last statement paid" : `${bill.left.display} of your statement ${due}`;
}

/** Subcategories right after the parent whose total already counts them. The server's order is kept otherwise. */
export function underParents<T extends { id: string; parent_id: string | null }>(list: T[]): { item: T; under: boolean }[] {
  const shown = new Set(list.map((k) => k.id));
  const isUnder = (k: T) => k.parent_id !== null && shown.has(k.parent_id);
  return list
    .filter((k) => !isUnder(k))
    .flatMap((k) => [{ item: k, under: false }, ...list.filter((s) => s.parent_id === k.id).map((item) => ({ item, under: true }))]);
}

/** What is left of a budget: "Left $20.00", or "$55.89 over" once it is overspent. */
export function budgetLeft(left: Shown): string {
  return left.minor < 0 ? `${noSign(left)} over` : `Left ${left.display}`;
}

/** The last line of "Before payday": what today's money leaves, or how much is missing. */
export const leftWords = (left: Shown): { title: string; figure: string } =>
  left.minor < 0 ? { title: "Short by", figure: noSign(left) } : { title: "Left after these", figure: left.display };

/** What that line does not count, said under it. */
export function aheadNotes({ due, unknown, on_cards }: { due: unknown[]; unknown: number; on_cards: number }): string[] {
  const notes = ["Counts only the recurring payments and card bills you set up"];
  if (due.length === 0) notes.unshift("Nothing due by then");
  if (unknown > 0) notes.push(`${unknown === 1 ? "One card bill is" : `${unknown} card bills are`} not known, so not counted`);
  if (on_cards > 0) notes.push(`${on_cards === 1 ? "One payment goes" : `${on_cards} payments go`} on a card, so left out`);
  return notes;
}
