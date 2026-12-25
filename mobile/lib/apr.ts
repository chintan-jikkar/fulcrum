// A card's interest rate as typed text ↔ basis points: "24.99" ↔ 2499. Joins digits, no floats.

/** null: left empty (no rate). undefined: not a rate from 0 to 100 with at most two decimals.
 *  A comma is taken as the point, since many iPhone decimal keypads have only a comma. */
export function toBps(text: string): number | null | undefined {
  if (!text.trim()) return null;
  const m = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  if (!m) return undefined;
  const bps = Number.parseInt(m[1] + (m[2] ?? "").padEnd(2, "0"), 10);
  return bps <= 10000 ? bps : undefined;
}

/** 2499 → "24.99", 2400 → "24". */
export function bpsText(bps: number): string {
  const s = String(bps).padStart(3, "0");
  const frac = s.slice(-2).replace(/0+$/, "");
  return frac ? `${s.slice(0, -2)}.${frac}` : s.slice(0, -2);
}
