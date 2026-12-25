// A Wallet tap passed on by the user's own Shortcuts automation (D-109, docs/WALLET.md).
// The link carries three lines: shop, amount, card. It only fills the add sheet; the user saves.
// Any app or web page can open the link, so nothing in it is trusted: what is unclear stays blank.
import { toMinor } from "./amount.ts";

export type Tap = { shop: string; amount: string; card: string; shownAmount: string };

/** The amount as typed in the box, or "" if it is not plainly US dollars above zero. */
function dollars(text: string): string {
  const bare = text.replace(/^(US\$|USD|\$)\s*/i, "").replace(/\s*(USD|\$)$/i, "").trim();
  return toMinor(bare) ? bare : "";
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Expo Router decodes a link twice, which loses line breaks and cuts a shop like "H&M" short. So
 *  the tap, always the link's last part, is packed in characters no decoding changes. */
export const packTap = (link: string) =>
  link.replace(/([?&]tap=)([\s\S]*)$/, (_, key: string, text: string) => key + encodeURIComponent(decode(text)).replace(/~/g, "%7E").replace(/%/g, "~"));

/** Reads what packTap packed. */
export function readTap(packed: string): Tap {
  const lines = decode(packed.replace(/~/g, "%")).split(/\r?\n/).map((l) => l.trim());
  // A shop's name could itself span lines, so the last two lines are the amount and the card.
  const [amount = "", card = ""] = lines.length > 2 ? lines.slice(-2) : lines.slice(1);
  const shop = (lines.length > 2 ? lines.slice(0, -2) : lines.slice(0, 1)).join(" ").trim();
  return { shop: shop.slice(0, 200), amount: dollars(amount), card: card.slice(0, 100), shownAmount: amount.slice(0, 40) };
}

type Card = { id: string; name: string; last4?: string | null };

/** The one account Wallet's card name points at, by name or by last four digits; else undefined. */
export function matchCard<T extends Card>(accounts: T[], card: string): T | undefined {
  const name = card.toLowerCase();
  if (!name) return undefined;
  const digits: string[] = name.match(/(?<!\d)\d{4}(?!\d)/g) ?? [];
  const tests: ((a: T) => boolean)[] = [
    (a) => a.name.toLowerCase() === name,
    (a) => !!a.last4 && digits.includes(a.last4),
    (a) => a.name.length > 2 && (name.includes(a.name.toLowerCase()) || a.name.toLowerCase().includes(name)),
  ];
  for (const test of tests) {
    const found = accounts.filter(test);
    if (found.length) return found.length === 1 ? found[0] : undefined; // two could be meant: ask
  }
  return undefined;
}
