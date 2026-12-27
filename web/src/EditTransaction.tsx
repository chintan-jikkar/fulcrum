// Edit a transaction (D-081). Only the memo, how it was paid and the category can change
// (CLAUDE.md §6); the amount, date and accounts are facts. A mistake in those is voided and
// entered again, and "Void and enter again" opens the add sheet already filled in.
import { type FormEvent, useState } from "react";

import type { Preset } from "./AddTransaction";
import { type Book, post, type Txn } from "./api";
import { pickable } from "./Categories";
import { TEMPLATES } from "./templates";
import { Field, Sheet } from "./ui";

export const METHODS = [
  ["", "Not recorded"],
  ["cash", "Cash"],
  ["bank_transfer", "Bank transfer (Zelle etc.)"],
  ["cheque", "Cheque"],
  ["card", "Card"],
  ["other", "Other"],
] as const;

const HIDDEN = ["world", "opening", "receivable", "payable"];

/** The add sheet's fields for entering `txn` again: which leg is which account, and the person.
 *  Undefined for a template the add sheet does not offer (opening balances). */
/** How a spend is named where a refund points at it. */
export function spendLabel(t: Txn): string {
  return `${t.memo || "a spend"} (${t.amount.display}, ${t.occurred_on})`;
}

function presetFrom(txn: Txn, book: Book): Preset | undefined {
  const spec = TEMPLATES.find((t) => t.id === txn.template);
  if (!spec) return undefined;
  const mine = txn.legs.filter((l) => !HIDDEN.includes(l.subtype));
  const personLeg = txn.legs.find((l) => l.subtype === "receivable" || l.subtype === "payable");
  let a = mine[0]?.account_id;
  let b: string | undefined;
  if (txn.template === "card_payment") {
    a = mine.find((l) => l.subtype === "credit_card")?.account_id;
    b = mine.find((l) => l.subtype !== "credit_card")?.account_id;
  } else if (spec.b) {
    // A transfer: money left the leg with the negative amount ("from") for the other ("to").
    a = mine.find((l) => l.amount.minor < 0)?.account_id;
    b = mine.find((l) => l.amount.minor > 0)?.account_id;
  }
  return {
    template: txn.template,
    a,
    b,
    person: personLeg
      ? (book.accounts.find((x) => x.id === personLeg.account_id)?.counterparty_id ?? undefined)
      : undefined,
    // The amount as the user would type it: the server's "$1,234.56" without "$" and ",".
    // Text only, no arithmetic (§6).
    amount: txn.amount.display.replace(/[^0-9.]/g, ""),
    date: txn.occurred_on,
    memo: txn.memo,
    category: txn.category?.id,
    method: txn.method ?? "",
    refundOf: refundOfPreset(txn.refund_of_id, book),
  };
}

function refundOfPreset(id: string | null, book: Book): Preset["refundOf"] {
  const spend = id ? book.transactions.find((t) => t.id === id) : undefined;
  return id ? { id, label: spend ? spendLabel(spend) : "a spend" } : undefined;
}

export function EditTransaction(props: {
  book: Book;
  txn: Txn;
  onClose: () => void;
  onDone: () => void;
  onAdd: (preset: Preset) => void; // close this sheet and open the add sheet filled in
}) {
  const { book, txn } = props;
  const spec = TEMPLATES.find((t) => t.id === txn.template);
  const [memo, setMemo] = useState(txn.memo);
  const [method, setMethod] = useState<string>(txn.method ?? "");
  const [category, setCategory] = useState(txn.category?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A refund of a chosen spend takes that spend's category (D-010), so it is shown, not picked.
  const kind = txn.refund_of_id ? undefined : spec?.category;
  const preset = presetFrom(txn, book);
  const left = txn.refundable; // a live spend: what refunds have not covered yet (D-083)
  const refundOf = refundOfPreset(txn.refund_of_id, book)?.label;

  const refund = () =>
    props.onAdd({
      template: "refund",
      a: txn.legs.find((l) => !HIDDEN.includes(l.subtype))?.account_id,
      amount: left?.display.replace(/[^0-9.]/g, ""), // text only, as in presetFrom
      memo: txn.memo,
      method: txn.method ?? "",
      refundOf: { id: txn.id, label: spendLabel(txn) },
    });

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    // Send only what changed; method null clears it.
    const body: Record<string, unknown> = {};
    if (memo.trim() !== txn.memo) body.memo = memo;
    if (method !== (txn.method ?? "")) body.method = method || null;
    if (kind && category !== (txn.category?.id ?? "")) body.category_id = category;
    if (Object.keys(body).length === 0) return props.onClose();
    void run(async () => {
      await post(`/transactions/${txn.id}`, body);
      props.onDone();
    });
  };

  const voidIt = (andReenter: boolean) => {
    const ask = andReenter
      ? "Void this and enter it again? The void stays in history."
      : "Void this transaction? It stays in history but a void cannot be undone.";
    if (!window.confirm(ask)) return;
    void run(async () => {
      await post(`/transactions/${txn.id}/void`);
      if (andReenter && preset) props.onAdd(preset);
      else props.onDone();
    });
  };

  return (
    <Sheet title={`Edit ${spec?.label.toLowerCase() ?? "transaction"}`} onClose={props.onClose}>
      <form className="form" onSubmit={save}>
        <p className="edit-facts">
          <span className="num big">{txn.amount.display}</span>
          <span className="muted small">
            {txn.occurred_on} ·{" "}
            {txn.legs
              .filter((l) => !["world", "opening"].includes(l.subtype))
              .map((l) => l.account_name)
              .join(" → ")}
          </span>
          {left && left.display !== txn.amount.display && (
            <span className="muted small">{left.display} left to refund</span>
          )}
          {refundOf && <span className="muted small">Refund of {refundOf}</span>}
        </p>
        <Field label="Memo">
          <input value={memo} onChange={(e) => setMemo(e.target.value)} autoFocus />
        </Field>
        {kind ? (
          <Field label="Category">
            <select value={category} onChange={(e) => setCategory(e.target.value)} required>
              {pickable(book.categories, kind).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          txn.category && (
            <p className="muted small">
              Category: {txn.category.name} (a refund follows the spend it refunds)
            </p>
          )
        )}
        <Field label="How it was paid">
          <select value={method} onChange={(e) => setMethod(e.target.value)}>
            {METHODS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        {error && <p className="form-error">{error}</p>}
        <button className="primary" disabled={busy}>
          Save
        </button>
        <p className="muted small">
          The amount, date and accounts can't be changed. If one is wrong, void it and enter it
          again.
        </p>
        <div className="actions">
          {left && left.minor > 0 && (
            <button type="button" className="pill" disabled={busy} onClick={refund}>
              Refund…
            </button>
          )}
          {preset && (
            <button type="button" className="pill" disabled={busy} onClick={() => voidIt(true)}>
              Void and enter again
            </button>
          )}
          <button
            type="button"
            className="pill danger"
            disabled={busy}
            onClick={() => voidIt(false)}
          >
            Void
          </button>
        </div>
      </form>
    </Sheet>
  );
}
