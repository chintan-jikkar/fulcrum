// A typed or pasted phone number, in the international (E.164) form the sign-in service expects.
// Pure, so it can be checked with `node --test lib/phone.test.mjs`.

// Where "0" sits for the digits that other keyboards type (Arabic, Persian, Indian scripts, Thai...).
const ZEROS = [0x660, 0x6f0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xe50, 0xed0, 0xf20, 0x1040];
// Spacing, punctuation and the invisible marks that come along when a number is copied.
const NOISE = /[\s\-.()[\]\u00ad\u061c\u180e\u200b-\u200f\u2010-\u2015\u202a-\u202e\u2060-\u2069\u2212]/g;

const ascii = (ch: string) => {
  const code = ch.charCodeAt(0);
  const zero = ZEROS.find((z) => code >= z && code <= z + 9);
  return zero === undefined ? ch : String(code - zero);
};

export function toE164(typed: string): string {
  const s = typed
    .normalize("NFKC") // full-width digits and plus
    .replace(NOISE, "")
    .replace(/[^\x00-\x7f]/g, ascii)
    .replace(/^00/, "+");
  if (/^\+[1-9]\d{7,14}$/.test(s)) return s;
  if (/^\d{10}$/.test(s)) return `+1${s}`;
  if (/^1\d{10}$/.test(s)) return `+${s}`;
  throw new Error("Start with + and the country code.");
}

/** A number as it is saved for a friend: international when that can be told, else as written. */
export function friendNumber(typed: string): string {
  try {
    return toE164(typed);
  } catch {
    return typed.trim();
  }
}

type Friend = { id: string; name: string; contact: string | null };

/** A friend chosen from contacts: who is it among the people already there? Names are unique, so
 *  the same name is the same person unless both have a number and the numbers differ.
 *  `fill` is a number to add to a person who has nothing stored. */
export function matchFriend(
  people: Friend[],
  name: string,
  phone: string | null,
): { kind: "new" } | { kind: "use"; id: string; fill: string | null } | { kind: "clash" } {
  const same = people.find((p) => p.name.toLowerCase() === name.trim().toLowerCase());
  if (!same) return { kind: "new" };
  const stored = same.contact?.trim() ?? "";
  // The contact field can also hold an email or a note, which is no number to differ from.
  const isNumber = /\d/.test(stored) && !stored.includes("@");
  if (phone && isNumber && friendNumber(stored) !== friendNumber(phone)) return { kind: "clash" };
  return { kind: "use", id: same.id, fill: stored ? null : phone };
}
