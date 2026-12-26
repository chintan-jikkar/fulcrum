// Plain words for the screens. Text only: every amount is the API's display string.

/** "2027-01-02" → "Jan 2, 2027". Built from parts so no timezone shifts it. */
export function dateText(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

const ASK: Record<string, string> = {
  "Paid from": "Choose what paid",
  Into: "Choose where the money went",
  "Refunded to": "Choose where the refund went",
  From: "Choose the account it left",
  To: "Choose the account it went to",
  Card: "Choose the card",
};

/** What to say when the account field with this label is still empty. */
export const askFor = (label: string) => ASK[label] ?? "Choose an account";

/** Where you two stood after an entry: "then you owed $12.00". The words carry the sign. */
export function thenStanding(minor: number, display: string): string {
  const amount = display.replace(/^-/, "");
  if (minor > 0) return `then they owed you ${amount}`;
  if (minor < 0) return `then you owed ${amount}`;
  return "then settled up";
}
