// Everything the screens show, fetched together so the figures always agree with each other,
// and shared by every tab. After any change (a saved transaction), call `refreshBook()` and
// every screen updates.
import { useEffect, useSyncExternalStore } from "react";

import { type Account, type Ahead, type Budget, type Category, get, type Job, type Period, type Person, type Profile, type Rule, type Shift, type Summary, type TrendPoint, type Txn } from "./api";
import { syncReminders } from "./reminders";
import { removeCard } from "./vault";

export type Book = {
  accounts: Account[];
  summary: Summary;
  transactions: Txn[];
  categories: Category[];
  people: Person[];
  profile: Profile;
  rules: Rule[];
  budgets: Budget[]; // this month's
  trend: TrendPoint[]; // net worth at month ends, today last
  jobs: Job[];
  shifts: Shift[];
  paydays: Period[]; // pay periods, confirmed and estimated
  ahead: Ahead | null; // what is due by the next payday; null when no pay is on its way
};

/** The newest entries kept on the phone, the most the server sends at once.
 *  ponytail: one page; load older ones on scroll when someone gets there. */
export const MOST_ENTRIES = 1000;

type State = { book: Book | null; error: string | null; loading: boolean };

let state: State = { book: null, error: null, loading: false };
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
};

let run = 0; // goes up with every load and when the user changes, so an older load is thrown away

/** Forget everything loaded, on sign-out. */
export function resetBook() {
  run++;
  set({ book: null, error: null, loading: false });
}

export async function refreshBook(): Promise<void> {
  const mine = ++run; // a slow load from before a save must not put the old figures back
  set({ loading: true });
  try {
    const [accounts, summary, transactions, categories, people, profile, rules, budgets, trend, jobs, shifts, paydays, ahead] = await Promise.all([
      get<Account[]>("/accounts"),
      get<Summary>("/summary"),
      get<Txn[]>(`/transactions?limit=${MOST_ENTRIES}`),
      get<Category[]>("/categories"),
      get<Person[]>("/counterparties"),
      get<Profile>("/me"),
      get<Rule[]>("/recurring"),
      get<Budget[]>("/budgets"),
      get<TrendPoint[]>("/net-worth/trend"),
      get<Job[]>("/wage/profiles"),
      get<Shift[]>("/wage/shifts"),
      get<Period[]>("/wage/paydays"),
      get<Ahead | null>("/wage/ahead").catch(() => null), // an extra: an older server without it must not blank the app
    ]);
    if (mine !== run) return;
    const book = { accounts, summary, transactions, categories, people, profile, rules, budgets, trend, jobs, shifts, paydays, ahead };
    set({ book, error: null, loading: false });
    syncReminders(book); // keep the phone's reminders in step with the data
    // An archived card loses its saved details (D-073), whether it was archived here or elsewhere.
    for (const a of accounts) {
      if (a.subtype === "credit_card" && !a.is_active) removeCard(a.id).catch(() => {});
    }
  } catch (e) {
    if (mine !== run) return;
    set({ error: e instanceof Error ? e.message : String(e), loading: false });
  }
}

/** The shared book. The first screen to mount loads it. */
export function useBook(): State {
  const s = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
  useEffect(() => {
    if (!state.book && !state.loading) refreshBook();
  }, []);
  return s;
}

/** Categories a transaction of `kind` can take: each parent, then its subcategories as
 *  "Food › Groceries". Archived ones are left out (I8). Same as web/src/Categories.tsx. */
export function pickable(all: Category[], kind: Category["kind"]): { id: string; label: string; icon: string | null; color: string | null }[] {
  const live = all.filter((c) => c.kind === kind && !c.is_archived);
  return live
    .filter((c) => !c.parent_id)
    .flatMap((p) => [
      { id: p.id, label: p.name, icon: p.icon, color: p.color },
      ...live.filter((c) => c.parent_id === p.id).map((c) => ({ id: c.id, label: `${p.name} › ${c.name}`, icon: c.icon, color: c.color })),
    ]);
}
