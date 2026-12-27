// The message to send a friend: the total, then what makes it up. Every figure is the server's text.
import { dateText } from "./words.ts";

type Shown = { minor: number; display: string };
type Row = { occurred_on: string; memo: string; voided: boolean; change: Shown; position_after: Shown };

const bare = (m: Shown) => m.display.replace(/^-/, "");

/** `rows` newest first, as the ledger sends them. Only what came after the last time you were even.
 *  Null when nothing is owed. */
export function oweText(position: Shown, rows: Row[]): string | null {
  if (position.minor === 0) return null;
  const live = rows.filter((r) => !r.voided);
  const even = live.findIndex((r) => r.position_after.minor === 0);
  const since = even === -1 ? live : live.slice(0, even);
  const mine = position.minor > 0; // they owe the user
  const lines = [...since].reverse().map((r) => {
    const adds = r.change.minor > 0 === mine;
    return `${adds ? "+" : "-"} ${bare(r.change)}  ${r.memo || (adds ? "Added" : "Paid back")}, ${dateText(r.occurred_on)}`;
  });
  return [mine ? `You owe me ${bare(position)}.` : `I owe you ${bare(position)}.`, ...lines].join("\n");
}
