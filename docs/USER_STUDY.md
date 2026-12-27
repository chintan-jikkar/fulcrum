# Simulated user study, 2026-12-25

Ten AI-played people used the real app (a browser copy, own empty accounts, invented data); a separate observer studied the steps and
interviewed them. Leads, not proof: the brief asked for back-dated entries, which inflates item 1. Verdicts: 0 yes, 9 maybe, 1 no.
Average scores of 5: looks 3.9, easy start 3.8, trust 2.8, easy adding 2.5, fits my life 2.5. Items marked Built are done; nothing else below is built yet.

## Before anyone else tries it
1. **Built (D-112).** **Entries dated before the opening balance change today's balance** (9 of 10; 5 noticed). Ask once per account: "Is this already in your balance?" Yes must keep today's balance and still count the spending. Ledger change: tests first, sections 3 and 4 of `CLAUDE.md` stay.
2. **Built (D-112).** **"Match my bank"**: set a balance without voiding the opening entry (2 gave up).
3. **Built (D-113).** Add screen: Save always visible, a sole account preselected, last account and category as the start (9 scrolled; 1 quit).
4. **Built (D-114).** Job form: a prefilled 0 joins what is typed (5 → 50, 22 → 220; check on iPhone), raw `payday_lag_days` error, pay-period wording (2 of 2).
5. **Built (D-115).** Question amounts far above the balance ($140 saved as $114,040) and a card limit below what is owed.
6. **Built (D-116).** "Add account" first on an empty Overview; it is below the fold on a small iPhone.
7. **Built (D-116).** The round add button covers figures on Overview (4 screens).
8. **Built (D-117).** Offer back a half-finished entry.
9. **Built (D-119).** Words: "Choose into", two "Other"s, "Void", raw `2027-01-02`, "after: -$120.00"; add Cheque.

## Next
Safe-to-spend figure (server maths, parts shown; needs 1 first) · import: suggest by shop, apply to all rows from a shop, read a category column, entry points in Activity and Profile · split from the add screen, with a date and remembered shares · send a friend their total as text · split one purchase across categories · repeat last shift, start/end/break, overtime.

## Later
Calm debt page · work income against work costs · more starting categories.

## Owner's decision
A friend as the payer of a split ("Liam paid for everyone") touches LOCKED rules.

## Keep
First account (10 of 10), "owes you" wording, pay estimate, split review, due-soon line.

## Not tested
Icons, contacts, notifications, Face ID, sign-in, real VoiceOver (the browser copy did not announce selected choices; the app's code does label them).

---

# Second simulated study, 2026-12-26 (complex entries)

Ten AI-played people, each with about three months of made-up history, used a browser copy of the app for 7 to 9 hard jobs each. Leads, not proof.
**The sums held:** about 6,500 entries in 25 books were written over HTTP and compared with separately kept books (balances, net worth, friends,
categories, month ends): no difference. No person found a wrong balance either.

| Person | Verdict | Finding / entering / trust / wording / fits |
|---|---|---|
| Rosa, two hourly jobs | yes | 4 4 4 3 4 |
| Theo, flatmates | maybe | 3 3 4 3 3 |
| Mina, freelancer | maybe | 3 3 4 3 2 |
| Omar, family budget | maybe | 4 2 4 4 3 |
| Vik, four cards | maybe | 3 4 4 3 2 |
| Lola, cash tips | maybe | 3 4 5 4 3 |
| Carl, in debt | maybe | 3 4 5 4 2 |
| June, 71, cheques | maybe | 3 4 5 4 3 |
| Kofi, group trips | maybe | 3 2 4 3 2 |
| Nadia, importer | yes | 4 4 4 4 4 |

## Built from it
1. Card row "Owed · $1,873.66 left" read as the debt (Rosa, Mina, Theo, Carl, Kofi) → "$1,126.34 owed", "$1,873.66 left to spend", "over the limit", "in credit".
2. Changing the type while correcting an entry moved it to another account and category (June) → what fits is kept, the rest is asked (D-122).
3. Transfer started with "To" filled in; two nearly moved money the wrong way (Lola, Rosa) → asked every time (D-120).
4. No income by category and no other month (Mina, Lola: blocked) → "Money in and out", any recent month, 3 months, the year; tap a category for its entries.
5. A subcategory was listed beside its parent, so rows added up to too much (Omar, Nadia) → "of which School", under Kids.
6. No bill on a card, and "due tomorrow" after paying (Vik, Carl) → statement, paid since, still to pay (D-121); no due date when nothing is owed.
7. No way to send a friend what they owe and why (Theo, Kofi: blocked) → "Send what they owe".
8. One-tap amounts: pay the statement, pay all, repay all (Theo, Omar, Vik).
9. Recurring payments could not be changed (Omar, Mina) → same form; the day of the month survives.
10. Found while fixing: Activity and account pages silently stopped at 200 entries → 1,000, and it says so.
11. Smaller: "left them owing", dates once and written out, correction buttons above the long category list.
12. An existing category could not go inside another without rename, add and merge (Nadia) → "Inside" on the category sheet.
13. A left-out import row still said "Needs the other account" (Nadia) → it only says "Left out". Friends no longer lists settled removed people (Kofi).
14. An imported line naming my own account or card came in as spending (Nadia) → suggested as a transfer or card payment (D-124).
15. One receipt could not go to several categories (Omar, Mina) → "Several categories on one receipt"; the last part is the rest (D-123).
16. Match my bank saved without showing the difference (June, Nadia) → "Correct by +$37.15?" first.
17. Saving said nothing, so a typo went in silently (Lola) → "Saved $1,450.00 · Tip jar", tap to see or fix it.
18. A split could not leave someone out of the drinks, hold something only yours, or have another date (Theo, Kofi) → "Part of it was shared differently" and a date (D-125).

## Second round, after the fixes

Four of them did the same jobs again on fresh accounts, without knowing what had changed. Again no wrong balance.

| Person | Before | After |
|---|---|---|
| Omar | maybe, 4 2 4 4 3 | **yes**, 4 4 4 4 4 |
| Vik | maybe, 3 4 4 3 2 | maybe, 3 4 5 4 3 |
| Kofi | maybe, 3 2 4 3 2 | maybe, 3 3 5 3 3 |
| Mina | maybe, 3 3 4 3 2 | maybe, 4 3 5 3 2 |

Fixed from this round: a card payment entered ahead shows on the card, and future days say "not counted until then" (Omar); all periods in view, with last year
(Mina never found the three months, off the right edge); a question before repaying more than is owed, and "Pocket → Dev", not "→ I owe Dev" (Kofi); the payment day
always on the card, "in credit" on Profile too (Vik); searching a category finds its subcategories (Omar); an overspent budget says "$55.89 over".

## Still open, most asked first
- Splits: correct a whole split at once (needs a new column, so the owner's decision), a refund shared back (Theo, Kofi).
- ~~Before payday: what comes in, what is due (Rosa).~~ Built (D-127). Time-and-a-half; the rate box refuses 35.625 (Rosa).
- Recurring with a number of payments or an end date (Omar). Restore a crossed-out entry; cheque number, cleared mark (June).
- Write off a debt (Mina).
- ~~Import: use the file's own category column (Nadia).~~ Built (D-126).
- Balance transfer between cards and statement credits (Vik); pay-off estimate (Carl).

**Owner's decision (each touches LOCKED rules or needs a new column), most asked first:**
1. A friend paid for everyone (Theo, Kofi, Carl).
2. Link the entries of one split or receipt: correct or cross out all at once, share a refund back, show the receipt's total (Theo, Kofi, Omar).
3. Balance transfer between cards, and points or statement credits (Vik).
4. Write off what a client or friend will not repay (Mina).
5. Recurring payments that stop after a number of payments (Omar); time-and-a-half and rates with three decimals (Rosa).
