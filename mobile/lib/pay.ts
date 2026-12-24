// How jobs, shifts and pay periods are described. Text and date comparisons only: hours and
// pay are worked out by the server (CLAUDE.md §11).
import type { Period } from "./api";
import { dayLabel } from "./txn";

/** The confirmed pay period a shift falls in, if any. The server freezes those shifts. */
export const confirmedPeriod = (periods: Period[], profileId: string, day: string) =>
  periods.find((p) => p.status === "confirmed" && p.profile_id === profileId && p.period_start <= day && day <= p.period_end);

export const periodDates = (p: Period, today: string) => `${dayLabel(p.period_start, today)} – ${dayLabel(p.period_end, today)}`;

export function periodStatus(p: Period, today: string): string {
  const payday = dayLabel(p.payday_on, today);
  if (p.status === "open") return `In progress · payday expected ${payday}`;
  if (p.status === "expected") return `Ended · payday expected ${payday}`;
  if (p.status === "due") return `Due to be confirmed · payday was ${payday}`;
  return "Confirmed";
}

export const confirmPayday = (p: Period) => ({ pathname: "/payday-confirm" as const, params: { job: p.profile_id, start: p.period_start } });
