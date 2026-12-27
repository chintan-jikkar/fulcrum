// Statement import (docs/IMPORT.md): what a staged row can be, what to send when it is corrected,
// and why the import cannot be added yet. Pure, checked by node:test. The server enforces it all.
import type { components } from "../../packages/api-client/schema";

export type ImportOut = components["schemas"]["ImportOut"];
export type ImportSummary = components["schemas"]["ImportSummary"];
export type ImportRow = components["schemas"]["RowOut"];
export type RowEdit = components["schemas"]["RowEdit"];
type Template = ImportRow["template"];

export const MAX_FILE_BYTES = 5 * 1024 * 1024;

/** The same table as TEMPLATES in backend/app/services/imports.py. */
export function allowedTemplates(card: boolean, moneyIn: boolean): Template[] {
  if (card) return moneyIn ? ["refund", "card_payment"] : ["spend", "lend"];
  return moneyIn ? ["income", "refund", "transfer", "friend_repay", "borrow"] : ["spend", "transfer", "card_payment", "lend", "repay_friend"];
}

/** `template` if it still fits, else what the server would fall back to. */
export function fitTemplate(template: Template, card: boolean, moneyIn: boolean): Template {
  if (allowedTemplates(card, moneyIn).includes(template)) return template;
  return moneyIn ? (card ? "refund" : "income") : "spend";
}

export const categoryKind = (t: Template) =>
  t === "income" ? "income" : t === "spend" || t === "refund" ? "expense" : null;
export const needsPerson = (t: Template) => t === "lend" || t === "friend_repay" || t === "borrow" || t === "repay_friend";

/** Which of the user's accounts can be the other side. Empty when the row has no other side. */
export function otherSubtypes(t: Template, card: boolean): string[] {
  if (t === "transfer" || (t === "card_payment" && card)) return ["cash", "bank"];
  return t === "card_payment" ? ["credit_card"] : [];
}

/** Only what differs from the row. Choices that do not belong to the new type are not sent. */
export function rowChanges(
  row: ImportRow,
  next: { template: Template; occurred_on: string; amount_minor: number; category: string; other: string; person: string },
): RowEdit {
  const body: RowEdit = {};
  if (next.template !== row.template) body.template = next.template;
  if (next.occurred_on !== row.occurred_on) body.occurred_on = next.occurred_on;
  if (next.amount_minor !== row.amount.minor) body.amount_minor = next.amount_minor;
  if (categoryKind(next.template) && next.category && next.category !== row.category_id) body.category_id = next.category;
  if (otherSubtypes(next.template, false).length && next.other && next.other !== row.other_account_id) body.other_account_id = next.other;
  if (needsPerson(next.template) && next.person && next.person !== row.counterparty_id) body.counterparty_id = next.person;
  return body;
}

export const addLabel = (n: number) => `Add ${n} ${n === 1 ? "transaction" : "transactions"}`;

/** Why the add button is off, or null when it can be pressed. */
export function blocked(rows: ImportRow[]): string | null {
  const included = rows.filter((r) => r.included);
  if (!included.length) return "Every row is left out.";
  const waiting = included.filter((r) => r.needs).length;
  if (!waiting) return null;
  return `${waiting} ${waiting === 1 ? "row still needs" : "rows still need"} a category, account or person, or must be left out.`;
}

export const unreadText = (n: number) =>
  `${n} ${n === 1 ? "line" : "lines"} could not be read; check ${n === 1 ? "it" : "them"} against your statement.`;

/** The day a draft goes away, in the phone's own format. The server sends microseconds, which not every engine parses. */
export const expiryDay = (at: string) => new Date(at.replace(/(\.\d{3})\d+/, "$1")).toLocaleDateString(undefined, { month: "short", day: "numeric" });
