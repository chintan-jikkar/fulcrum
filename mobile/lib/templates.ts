// The transaction templates (CLAUDE.md §4) as the add screen offers them. Copied from
// web/src/templates.ts; it only decides which fields to show. The Python service enforces the rules.
// ponytail: duplicated with web/, move to packages/ when the desktop site is rebuilt (D-084).
import type { Account, Template } from "./api";

type Subtype = Account["subtype"];
type AccountField = { key: string; label: string; subtypes: Subtype[] };

export type TemplateSpec = {
  id: Exclude<Template, "opening" | "adjustment">;
  label: string;
  blurb: string;
  icon: string; // SF Symbol
  a: AccountField;
  b?: AccountField;
  category?: "expense" | "income";
  person?: boolean;
};

const CASH_BANK: Subtype[] = ["cash", "bank"];
const ANY: Subtype[] = ["cash", "bank", "credit_card"];

export const TEMPLATES: TemplateSpec[] = [
  { id: "spend", label: "Spend", blurb: "You bought something", icon: "cart", a: { key: "funding_id", label: "Paid from", subtypes: ANY }, category: "expense" },
  { id: "income", label: "Income", blurb: "Money came in", icon: "arrow.down.left", a: { key: "dest_id", label: "Into", subtypes: CASH_BANK }, category: "income" },
  { id: "transfer", label: "Transfer", blurb: "Between your own accounts", icon: "arrow.left.arrow.right", a: { key: "from_id", label: "From", subtypes: CASH_BANK }, b: { key: "to_id", label: "To", subtypes: CASH_BANK } },
  { id: "card_payment", label: "Pay card", blurb: "Pay down a credit card", icon: "creditcard", a: { key: "card_id", label: "Card", subtypes: ["credit_card"] }, b: { key: "funding_id", label: "Paid from", subtypes: CASH_BANK } },
  { id: "refund", label: "Refund", blurb: "A purchase was returned", icon: "arrow.uturn.backward", a: { key: "funding_id", label: "Refunded to", subtypes: ANY }, category: "expense" },
  { id: "lend", label: "Lend", blurb: "You paid for a friend", icon: "arrow.up.right", a: { key: "funding_id", label: "Paid from", subtypes: ANY }, person: true },
  { id: "friend_repay", label: "They repaid", blurb: "A friend paid you back", icon: "arrow.down.left.circle", a: { key: "funding_id", label: "Into", subtypes: CASH_BANK }, person: true },
  { id: "borrow", label: "Borrow", blurb: "A friend gave you money", icon: "hand.raised", a: { key: "dest_id", label: "Into", subtypes: CASH_BANK }, person: true },
  { id: "repay_friend", label: "Repay", blurb: "You paid a friend back", icon: "arrow.up.right.circle", a: { key: "funding_id", label: "Paid from", subtypes: CASH_BANK }, person: true },
];

export const METHODS: [string, string][] = [
  ["", "Not recorded"],
  ["cash", "Cash"],
  ["bank_transfer", "Bank transfer"],
  ["cheque", "Cheque"],
  ["card", "Card"],
  ["other", "Another way"],
];
