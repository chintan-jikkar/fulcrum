// A half-finished entry on the add sheet, offered back the next time (D-117), and the reading of
// a preset, which a draft shares. No money maths: the amount stays the text that was typed.
import { shortDay } from "./alreadyCounted.ts";
import type { Account } from "./api";
import type { Preset } from "./preset";
import { METHODS, TEMPLATES } from "./templates.ts";

export type Draft = Preset & { newPerson?: string };

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A link from outside can carry anything here, so what cannot be read is ignored. */
export function readPreset(text?: string): Preset {
  try {
    const kept = Object.entries(JSON.parse(text ?? "{}") ?? {}).filter(([k, v]) => {
      if (k === "counted") return typeof v === "boolean";
      if (k !== "refundOf") return typeof v === "string" && (k !== "date" || ISO_DAY.test(v));
      const spend = v as Preset["refundOf"];
      return typeof spend?.id === "string" && typeof spend.label === "string";
    });
    return Object.fromEntries(kept) as Preset;
  } catch {
    return {};
  }
}

/** Something was typed. Picked chips alone are not worth keeping. */
export const worthKeeping = (d: Draft) => [d.amount, d.memo, d.newPerson].some((text) => !!text?.trim());

/** The kept file, or null when there is nothing usable in it. */
export function parseDraft(text: string): Draft | null {
  const draft: Draft = readPreset(text);
  return worthKeeping(draft) ? draft : null;
}

type Current = {
  accounts: Pick<Account, "id" | "subtype" | "is_active">[];
  people: { id: string }[];
  categoryIds: (kind: "expense" | "income") => string[];
  today: string;
};

/** The draft without what no longer fits the book; the sheet then shows those as missing. */
export function checkDraft(draft: Draft, book: Current): Draft {
  const spec = TEMPLATES.find((t) => t.id === draft.template);
  const account = (id: string | undefined, field: { subtypes: string[] } | undefined) =>
    book.accounts.some((x) => x.id === id && x.is_active && field?.subtypes.includes(x.subtype)) ? id : undefined;
  const a = account(draft.a, spec?.a);
  const b = draft.b === a ? undefined : account(draft.b, spec?.b);
  const day = draft.date;
  // The round trip rejects days like February 30.
  const real = day && ISO_DAY.test(day) && !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().startsWith(day);
  const date = real && day <= book.today ? day : undefined;
  const checked: Draft = {
    ...draft,
    template: spec?.id,
    a,
    b,
    date,
    category: spec?.category && book.categoryIds(spec.category).find((id) => id === draft.category),
    person: spec?.person && (draft.person === "new" || book.people.some((p) => p.id === draft.person)) ? draft.person : undefined,
    method: METHODS.some(([value]) => value === draft.method) ? draft.method : undefined,
    // The balance answer was about these accounts on this day.
    // The sheet writes an unchosen account as "".
    counted: a === (draft.a || undefined) && b === (draft.b || undefined) && date === day ? draft.counted : undefined,
  };
  delete checked.refundOf; // a linked refund is never kept
  return Object.fromEntries(Object.entries(checked).filter(([, v]) => v !== undefined));
}

/** "Spend · $12.50 · Coffee · Dec 24", from whatever is there. */
export function describeDraft(d: Draft): string {
  return [TEMPLATES.find((t) => t.id === d.template)?.label, d.amount && `$${d.amount}`, d.newPerson, d.memo, d.date && shortDay(d.date)]
    .filter(Boolean)
    .join(" · ");
}
