// Which local notifications should be waiting on the phone. Pure logic (no Expo), so it can be
// checked with `node --test lib/reminderPlan.test.mjs`. No money here: the text never has amounts,
// because it shows on the lock screen.

export type Due = {
  kind: "card" | "sub";
  id: string;
  name: string;
  dueOn: string; // "YYYY-MM-DD"
  remindDays: number; // how many days early to remind
  url: string; // the screen a tap opens
};

export type Planned = { id: string; title: string; body: string; at: Date; url: string };

export const PREFIX = "rem:"; // our notifications, so we only ever cancel our own
export const MAX_PENDING = 60; // iOS keeps at most 64 pending per app
const HOUR = 9; // 9 in the morning, phone time

/** For each due item: one reminder `remindDays` early and one on the day. Past times are dropped,
 *  duplicates collapse (same id), and only the soonest MAX_PENDING are kept.
 *  ponytail: only the next due date is known, so the following month is scheduled the next time
 *  the app is opened. Repeating reminders would need the server to send several dates. */
export function plan(dues: Due[], now: Date): Planned[] {
  const out = new Map<string, Planned>();
  for (const due of dues) {
    const [y, m, d] = due.dueOn.split("-").map(Number);
    for (const early of new Set([due.remindDays, 0])) {
      const at = new Date(y, m - 1, d - early, HOUR); // local time; Date rolls over month ends
      if (!(at > now)) continue;
      const when = early === 0 ? "today" : early === 1 ? "tomorrow" : `in ${early} days`;
      const id = `${PREFIX}${due.kind}:${due.id}:${due.dueOn}:${early}`;
      out.set(id, {
        id,
        at,
        url: due.url,
        title: due.kind === "card" ? `Card payment due ${when}` : `Charge expected ${when}`,
        body: due.name,
      });
    }
  }
  return [...out.values()].sort((a, b) => a.at.getTime() - b.at.getTime()).slice(0, MAX_PENDING);
}

/** Ids we scheduled before that are no longer wanted. */
export const stale = (pending: string[], wanted: Planned[]): string[] => {
  const keep = new Set(wanted.map((p) => p.id));
  return pending.filter((id) => id.startsWith(PREFIX) && !keep.has(id));
};
