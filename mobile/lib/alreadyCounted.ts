// "Is this already in your balance?" (D-112): which of the chosen accounts had their balance set
// after the day of an entry. Days are ISO strings, so they compare as text. No money here.

type Known = { id: string; name: string; balance_set_on?: string | null };
export type Typed = { id: string; name: string; on: string };
export type Entry = { day: string; ids: (string | null | undefined)[] };

export function typedAfter(accounts: Known[], entries: Entry[]): Typed[] {
  return accounts.flatMap((a) => {
    const on = a.balance_set_on;
    return on && entries.some((e) => e.day < on && e.ids.includes(a.id)) ? [{ id: a.id, name: a.name, on }] : [];
  });
}

/** "2026-12-25" → "Dec 25". Built from parts so no timezone shifts it. */
export function shortDay(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** "2026-12-20" → the day before, as "2026-12-19". Calendar arithmetic, not money. */
export function dayBefore(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/** "You set Checking's balance on Dec 25, after this date." `after` says what came before. */
export function typedText(typed: Typed[], after = "after this date"): string {
  const said = typed.map((t, i) => `${t.name}'s${i ? "" : " balance"} on ${shortDay(t.on)}`);
  return `You set ${said.join(" and ")}, ${after}.`;
}

/** The last answer given for these accounts, when they all have the same one. */
export function lastAnswer(typed: Typed[], kept: Record<string, boolean>): boolean | null {
  const answers = new Set(typed.map((t) => kept[t.id]));
  const [only] = answers;
  return answers.size === 1 && only !== undefined ? only : null;
}
