// Typed text → minor units (cents). Same rule as web/src/amount.ts: CLAUDE.md §6 forbids money
// maths in TypeScript, so this only checks a pattern and joins digits. "12.5" -> 1250.
// In many regions the iPhone's decimal keypad has a comma and no point, so "12,50" is 12.50. A
// comma followed by three digits groups thousands: "1,500" is 1500.00.
const AMOUNT = /^(\d{1,11})(?:\.(\d{1,2}))?$/;

export function toMinor(text: string): number | null {
  const match = AMOUNT.exec(text.trim().replace(/^\$/, "").replace(/^(\d+),(\d{1,2})$/, "$1.$2").replace(/,(?=\d{3}(?!\d))/g, ""));
  if (!match) return null;
  return Number.parseInt(match[1] + (match[2] ?? "").padEnd(2, "0"), 10);
}

/** A server display string back to what a text box holds: "$1,500.00" → "1500.00". Text only. */
export const plain = (display?: string | null) => (display ? display.replace(/[^0-9.]/g, "") : "");

/** toMinor, allowing a leading minus: an overdrawn account or a card in credit. */
export function toSignedMinor(text: string): number | null {
  const typed = text.trim();
  if (!typed.startsWith("-")) return toMinor(typed);
  const minor = toMinor(typed.slice(1));
  return minor === null ? null : 0 - minor;
}
