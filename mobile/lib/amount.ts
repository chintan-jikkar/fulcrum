// Typed text → minor units (cents). Same rule as web/src/amount.ts: CLAUDE.md §6 forbids money
// maths in TypeScript, so this only checks a pattern and joins digits. "12.5" -> 1250.
const AMOUNT = /^(\d{1,11})(?:\.(\d{1,2}))?$/;

export function toMinor(text: string): number | null {
  const match = AMOUNT.exec(text.trim().replace(/^\$/, "").replaceAll(",", ""));
  if (!match) return null;
  return Number.parseInt(match[1] + (match[2] ?? "").padEnd(2, "0"), 10);
}

/** A server display string back to what a text box holds: "$1,500.00" → "1500.00". Text only. */
export const plain = (display?: string | null) => (display ? display.replace(/[^0-9.]/g, "") : "");
