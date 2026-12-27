// What the add sheet starts with (D-113): the accounts and category of the last entry of the same
// type, or the only account there is. Nothing here is money.
import type { Account, Txn } from "./api";
import type { TemplateSpec } from "./templates";

const HIDDEN = ["world", "opening", "receivable", "payable"];

/** Which of a transaction's accounts fill the sheet's first and second account fields. */
export function accountsOf(txn: Txn, spec: TemplateSpec): { a?: string; b?: string } {
  const mine = txn.legs.filter((l) => !HIDDEN.includes(l.subtype));
  if (txn.template === "card_payment") {
    return {
      a: mine.find((l) => l.subtype === "credit_card")?.account_id,
      b: mine.find((l) => l.subtype !== "credit_card")?.account_id,
    };
  }
  if (!spec.b) return { a: mine[0]?.account_id };
  return { a: mine.find((l) => l.amount.minor < 0)?.account_id, b: mine.find((l) => l.amount.minor > 0)?.account_id };
}

/** `transactions` newest date first, as the server sends them; `categoryIds` are those that can
 *  still be picked for this template. "" means not known. */
export function startPicks(spec: TemplateSpec, transactions: Txn[], accounts: Account[], categoryIds: string[]) {
  const last = transactions.find((t) => t.template === spec.id && !t.voided_at);
  const used = last ? accountsOf(last, spec) : {};
  const pick = (field: TemplateSpec["b"], wanted: (string | null | undefined)[], not?: string) => {
    if (!field) return "";
    const allowed = accounts.filter((x) => x.is_active && field.subtypes.includes(x.subtype) && x.id !== not).map((x) => x.id);
    return wanted.find((id) => id && allowed.includes(id)) ?? (allowed.length === 1 ? allowed[0] : "");
  };
  const a = pick(spec.a, [used.a]);
  // Paying a card starts from the bank it is tied to (D-075).
  const tied = spec.id === "card_payment" ? accounts.find((x) => x.id === a)?.credit?.linked_bank_id : undefined;
  // Which way a transfer goes is never guessed: two people nearly saved it backwards (D-120).
  const b = spec.id === "transfer" ? "" : pick(spec.b, [tied, used.b], a);
  // A refund's category is not guessed: a wrong one would be saved without being noticed.
  const category = spec.id === "refund" ? "" : (categoryIds.find((id) => id === last?.category?.id) ?? "");
  return { a, b, category };
}

type Picks = { a: string; b: string; category: string };

/** The picks after changing the type of an entry that came filled in, or where the user has picked
 *  something: what still fits is kept, and what doesn't is asked for. Never the last-used account:
 *  correcting a cash loan to a purchase once moved it to a credit card unnoticed (D-122). */
export function keepPicks(spec: TemplateSpec, now: Picks, accounts: Account[], categoryIds: string[]): Picks {
  const fits = (field: TemplateSpec["b"], id: string) => !!field && accounts.some((x) => x.id === id && x.is_active && field.subtypes.includes(x.subtype));
  const mine = [now.a, now.b];
  const a = mine.find((id) => fits(spec.a, id)) ?? "";
  // A transfer's direction is asked for, unless both sides were already there.
  const b = mine.find((id) => id !== a && fits(spec.b, id)) ?? "";
  return { a, b, category: categoryIds.includes(now.category) ? now.category : "" };
}
