// Card number checks and formatting for the card vault. Pure text handling, no Expo, so it can be
// checked with `node --test lib/card.test.mjs`. Nothing here is ever logged or sent anywhere.

export const digits = (s: string) => s.replace(/\D/g, "");

/** The Luhn checksum every real card number passes; catches typos. */
export function luhn(number: string): boolean {
  if (!/^\d{12,19}$/.test(number)) return false;
  let sum = 0;
  for (let i = 0; i < number.length; i++) {
    let d = Number(number[number.length - 1 - i]);
    if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2; // double every second digit from the right
    sum += d;
  }
  return sum % 10 === 0;
}

/** "1229" or "12/29" → "12/29"; null if it isn't a month and a two-digit year. */
export function expiry(s: string): string | null {
  const m = /^(0[1-9]|1[0-2])\s*\/?\s*(\d{2})$/.exec(s.trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

/** "4242424242424242" → "4242 4242 4242 4242"; 15-digit (Amex) numbers group 4-6-5. */
export const grouped = (n: string) =>
  n.length === 15 ? `${n.slice(0, 4)} ${n.slice(4, 10)} ${n.slice(10)}` : n.replace(/(.{4})(?=.)/g, "$1 ");
