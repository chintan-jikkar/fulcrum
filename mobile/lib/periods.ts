// The periods the Spending and income screen can show. Calendar dates only, no money.
export type Period = { key: string; label: string; start: string; end: string };

const pad = (n: number) => String(n).padStart(2, "0");
/** First and last day of the month `back` months before the one holding `today`. */
function month(today: string, back: number) {
  const [y, m] = today.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1 - back, 1));
  const [yy, mm] = [first.getUTCFullYear(), first.getUTCMonth() + 1];
  const days = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const name = first.toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
  return { start: `${yy}-${pad(mm)}-01`, end: `${yy}-${pad(mm)}-${pad(days)}`, label: yy === y ? name : `${name} ${yy}` };
}

/** This month, the three before it, three months together, the year so far, and last year (tax time). */
export function periods(today: string): Period[] {
  const now = month(today, 0);
  const year = today.slice(0, 4);
  const last = String(Number(year) - 1);
  return [
    { ...now, key: "now", label: "This month" },
    ...[1, 2, 3].map((n) => ({ ...month(today, n), key: `m${n}` })),
    { key: "three", label: "Last 3 months", start: month(today, 2).start, end: now.end },
    { key: "year", label: year, start: `${year}-01-01`, end: now.end },
    { key: "last", label: last, start: `${last}-01-01`, end: `${last}-12-31` },
  ];
}
