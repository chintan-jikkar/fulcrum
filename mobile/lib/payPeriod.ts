// The job form's preview of a pay period. Calendar days only, no money. Mirrors start_of and
// period_end_and_payday in backend/app/services/wage.py; the server's figures are the real ones.
// Days are counted in UTC, so no time zone or daylight-saving change can shift one.

const DAY = 86_400_000;
const toDay = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / DAY;
};
const toIso = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);

/** The period containing `today`, counted from the anchor either way, and when it is paid. */
export function periodOf(anchor: string, today: string, frequency: "weekly" | "biweekly", lag: number, holdback: number) {
  const length = frequency === "weekly" ? 7 : 14;
  const start = toDay(anchor) + Math.floor((toDay(today) - toDay(anchor)) / length) * length;
  const end = start + length - 1;
  return { start: toIso(start), end: toIso(end), paid: toIso(end + lag + holdback * length) };
}
