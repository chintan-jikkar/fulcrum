// The add sheet: pick what happened, fill in the few fields that template needs, save.
import { type FormEvent, useState } from "react";

import { toMinor } from "./amount";
import { type Book, type Person, type Template, post } from "./api";
import { pickable } from "./Categories";
import { METHODS } from "./EditTransaction";
import { TEMPLATES } from "./templates";
import { Field, Sheet } from "./ui";

/** What the sheet opens with. `person: "new"` opens it ready to name a new person. `a` and `b`
 * pre-pick the template's two accounts (e.g. a card and the bank that pays it). */
/** What the sheet opens with. "Void and enter again" fills all of it (EditTransaction.tsx). */
export type Preset = {
  template?: Template;
  person?: string;
  a?: string;
  b?: string;
  amount?: string; // as typed, e.g. "12.50"
  date?: string;
  memo?: string;
  category?: string;
  method?: string;
  /** A refund of this spend (D-083): it takes the spend's category, so none is picked. */
  refundOf?: { id: string; label: string };
};

export function AddTransaction(props: {
  book: Book;
  preset: Preset;
  onClose: () => void;
  onDone: () => void;
}) {
  const { book } = props;
  const [templateId, setTemplateId] = useState<Template>(props.preset.template ?? "spend");
  const [amount, setAmount] = useState(props.preset.amount ?? "");
  const [date, setDate] = useState(props.preset.date ?? book.summary.as_of); // the server's "today" for this user
  const [memo, setMemo] = useState(props.preset.memo ?? "");
  const [a, setA] = useState(props.preset.a ?? "");
  const [b, setB] = useState(props.preset.b ?? "");
  const [category, setCategory] = useState(props.preset.category ?? "");
  const [person, setPerson] = useState(props.preset.person ?? "");
  const [newPerson, setNewPerson] = useState("");
  const [method, setMethod] = useState(props.preset.method ?? "");
  const [refundOf, setRefundOf] = useState(props.preset.refundOf);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const spec = TEMPLATES.find((t) => t.id === templateId)!;
  const accountsFor = (subtypes: string[]) =>
    book.accounts.filter((acct) => acct.is_active && subtypes.includes(acct.subtype));
  const linked = templateId === "refund" ? refundOf : undefined;
  const pickCategory = spec.category && !linked;
  const categories = spec.category ? pickable(book.categories, spec.category) : [];

  const choose = (id: Template) => {
    setTemplateId(id);
    // The account and category lists differ per template, so earlier picks are cleared.
    setA("");
    setB("");
    setCategory("");
    setRefundOf(undefined);
    setError(null);
  };

  const pickA = (id: string) => {
    setA(id);
    // Paying a card: start from the bank the card is tied to (D-075). It can still be changed.
    const linked = book.accounts.find((acct) => acct.id === id)?.credit?.linked_bank_id;
    if (templateId === "card_payment" && linked) setB(linked);
  };

  const save = async (event: FormEvent) => {
    event.preventDefault(); // stop the browser's own form submit, which would reload the page
    const amountMinor = toMinor(amount);
    if (amountMinor === null) return setError("Enter an amount like 12.50.");
    setSaving(true);
    setError(null);
    try {
      let personId = person;
      if (spec.person && person === "new") {
        personId = (await post<Person>("/counterparties", { name: newPerson })).id;
        setPerson(personId); // if the next step fails, a retry must not create them again
      }
      // The field names match the Python request models; the server rejects anything extra.
      await post(`/transactions/${spec.id}`, {
        amount_minor: amountMinor,
        occurred_on: date,
        memo,
        [spec.a.key]: a,
        ...(spec.b && { [spec.b.key]: b }),
        ...(pickCategory && { category_id: category }),
        ...(linked && { refund_of_id: linked.id }),
        ...(spec.person && { counterparty_id: personId }),
        ...(method && { method }),
      });
      props.onDone();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };

  return (
    <Sheet title="Add transaction" onClose={props.onClose}>
      <div className="template-grid">
        {TEMPLATES.map((t) => (
          <button
            key={t.id}
            type="button"
            className={t.id === templateId ? "template active" : "template"}
            onClick={() => choose(t.id)}
          >
            <span className={`glyph t-${t.id}`} aria-hidden="true">
              {t.glyph}
            </span>
            {t.label}
          </button>
        ))}
      </div>
      <p className="muted small">{spec.blurb}</p>

      <form onSubmit={save} className="form">
        <Field label="Amount">
          <input
            className="amount-input num"
            inputMode="decimal"
            placeholder="0.00"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            autoFocus
            required
          />
        </Field>

        {spec.person && (
          <Field label="Person">
            <select value={person} onChange={(e) => setPerson(e.target.value)} required>
              <option value="" disabled>
                Choose…
              </option>
              {book.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              <option value="new">+ New person…</option>
            </select>
          </Field>
        )}
        {spec.person && person === "new" && (
          <Field label="Their name">
            <input value={newPerson} onChange={(e) => setNewPerson(e.target.value)} required />
          </Field>
        )}

        <Field label={spec.a.label}>
          <select value={a} onChange={(e) => pickA(e.target.value)} required>
            <option value="" disabled>
              Choose…
            </option>
            {accountsFor(spec.a.subtypes).map((acct) => (
              <option key={acct.id} value={acct.id}>
                {acct.name} · {acct.balance.display}
              </option>
            ))}
          </select>
        </Field>
        {spec.b && (
          <Field label={spec.b.label}>
            <select value={b} onChange={(e) => setB(e.target.value)} required>
              <option value="" disabled>
                Choose…
              </option>
              {accountsFor(spec.b.subtypes).map((acct) => (
                <option key={acct.id} value={acct.id}>
                  {acct.name} · {acct.balance.display}
                </option>
              ))}
            </select>
          </Field>
        )}

        {linked && (
          <p className="muted small">
            Refund of {linked.label}. It takes that spend's category.{" "}
            <button type="button" className="link" onClick={() => setRefundOf(undefined)}>
              Unlink
            </button>
          </p>
        )}
        {pickCategory && (
          <Field label="Category">
            <select value={category} onChange={(e) => setCategory(e.target.value)} required>
              <option value="" disabled>
                Choose…
              </option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </Field>
        )}

        <div className="pair">
          <Field label="Date">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </Field>
          <Field label="How">
            <select value={method} onChange={(e) => setMethod(e.target.value)}>
              {METHODS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Note">
          <input value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="Optional" />
        </Field>

        {error && <p className="form-error">{error}</p>}
        <button className="primary" disabled={saving}>
          {saving ? "Saving…" : `Save ${spec.label.toLowerCase()}`}
        </button>
      </form>
    </Sheet>
  );
}
