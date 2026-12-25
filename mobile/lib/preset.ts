// Filling the add sheet from an existing transaction: "Void and enter again" and "Refund…".
// Same rules as web/src/EditTransaction.tsx presetFrom.
import { router } from "expo-router";

import { typedAfter } from "./alreadyCounted";
import type { Txn } from "./api";
import type { Book } from "./book";
import { TEMPLATES } from "./templates";

export type Preset = {
  template?: string;
  a?: string;
  b?: string;
  person?: string;
  amount?: string;
  date?: string;
  memo?: string;
  category?: string;
  method?: string;
  refundOf?: { id: string; label: string };
  counted?: boolean; // the answer to "Is this already in your balance?"
};

const HIDDEN = ["world", "opening", "receivable", "payable"];

/** How a spend is named where a refund points at it. */
export const spendLabel = (t: Txn) => `${t.memo || "a spend"} (${t.amount.display}, ${t.occurred_on})`;

export function refundOfPreset(id: string | null, book: Book): Preset["refundOf"] {
  const spend = id ? book.transactions.find((t) => t.id === id) : undefined;
  return spend ? { id: spend.id, label: spendLabel(spend) } : undefined;
}

/** The add sheet's fields for entering `txn` again. Undefined for opening balances and
 *  balance corrections. */
export function presetFrom(txn: Txn, book: Book): Preset | undefined {
  const spec = TEMPLATES.find((t) => t.id === txn.template);
  if (!spec) return undefined;
  const mine = txn.legs.filter((l) => !HIDDEN.includes(l.subtype));
  const personLeg = txn.legs.find((l) => l.subtype === "receivable" || l.subtype === "payable");
  let a: string | undefined = mine[0]?.account_id;
  let b: string | undefined;
  if (txn.template === "card_payment") {
    a = mine.find((l) => l.subtype === "credit_card")?.account_id;
    b = mine.find((l) => l.subtype !== "credit_card")?.account_id;
  } else if (spec.b) {
    a = mine.find((l) => l.amount.minor < 0)?.account_id;
    b = mine.find((l) => l.amount.minor > 0)?.account_id;
  }
  return {
    template: txn.template,
    a,
    b,
    person: personLeg ? (book.accounts.find((x) => x.id === personLeg.account_id)?.counterparty_id ?? undefined) : undefined,
    // The amount as typed: the server's "$1,234.56" without "$" and ",". Text only (§6).
    amount: txn.amount.display.replace(/[^0-9.]/g, ""),
    date: txn.occurred_on,
    memo: txn.memo,
    category: txn.category?.id,
    method: txn.method ?? "",
    refundOf: refundOfPreset(txn.refund_of_id, book),
    // "No" only if the question applied to it: an entry moved to an older date is asked afresh.
    counted: txn.already_counted || (typedAfter(book.accounts, [{ day: txn.occurred_on, ids: [a, b] }]).length ? false : undefined),
  };
}

/** A refund linked to `spend`, for what is left of it (D-083). */
export function refundPreset(spend: Txn, book: Book): Preset {
  const base = presetFrom(spend, book) ?? {};
  return {
    template: "refund",
    a: base.a,
    amount: (spend.refundable ?? spend.amount).display.replace(/[^0-9.]/g, ""),
    memo: spend.memo,
    method: spend.method ?? "",
    refundOf: { id: spend.id, label: spendLabel(spend) },
  };
}

export const openAdd = (preset?: Preset) =>
  router.push(preset ? { pathname: "/add", params: { preset: JSON.stringify(preset) } } : "/add");
