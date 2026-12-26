// Is a typed amount worth a second look before it is saved? (D-115) It asks, never blocks.
// No money maths: integers the API sent or toMinor returned are only compared and written out.
import type { Account } from "./api";

const LARGE = 50000; // $500: below this, more than the balance is not asked about
const VERY_LARGE = 1000000; // $10,000: asked about when there is no balance to compare with

/** 11404000 → "$114,040.00" */
export function dollars(minor: number): string {
  const digits = String(minor).padStart(3, "0");
  return `$${digits.slice(0, -2).replace(/\B(?=(\d{3})+$)/g, ",")}.${digits.slice(-2)}`;
}

/** `from` is the account the money leaves, or null when none. The question to ask, or null. */
export function oddAmount(minor: number, from: Pick<Account, "name" | "subtype" | "balance" | "credit"> | null): string | null {
  const card = from?.subtype === "credit_card";
  const room = card ? from?.credit?.available?.minor : from?.balance.minor;
  if (from && room !== undefined) {
    if (minor < LARGE || minor <= room) return null;
    return `That is ${dollars(minor)}, more than ${card ? "the credit left on" : "you have in"} ${from.name}.`;
  }
  return minor >= VERY_LARGE ? `That is ${dollars(minor)}.` : null;
}

/** `owedMinor` is a card's balance as the API sends it: positive is owed, negative is in credit. */
export function oddLimit(limitMinor: number | null, owedMinor: number): string | null {
  if (limitMinor === null || limitMinor >= owedMinor) return null;
  return `The limit is ${dollars(limitMinor)}, but ${dollars(owedMinor)} is owed on the card.`;
}

/** Repaying more than is owed turns the debt around: right now and then, more often a slip.
 *  `position` is the friend's, as the API sends it: positive when they owe you. */
export function oddRepay(template: string, minor: number, name: string, position: { minor: number; display: string } | null): string | null {
  const theirs = template === "friend_repay";
  if (!theirs && template !== "repay_friend") return null;
  const owed = position && (theirs ? position.minor > 0 : position.minor < 0) ? position.display.replace("-", "") : null;
  if (!owed) return theirs ? `${name} doesn't owe you anything.` : `You don't owe ${name} anything.`;
  if (Math.abs(position!.minor) >= minor) return null;
  return theirs ? `That is ${dollars(minor)}, but ${name} owes you ${owed}.` : `That is ${dollars(minor)}, but you owe ${name} ${owed}.`;
}
