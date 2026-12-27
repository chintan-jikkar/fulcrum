# Two-sided splits: proposal (N9)

Written 2026-12-24 for the owner to decide on. No code exists and none starts without a yes (D-078). Today splits are one-sided: you record
what a friend owes you, and you record "They repaid".

## What it would do

1. You split a bill and choose **Ask Priya to confirm**. Priya must have an account and must have accepted a connection with you.
2. Priya sees who asks, the total of their own share, the date and your note. They **accept**, **decline**, or **say the amount is wrong**.
3. Accepting writes one record in each book: in yours Priya owes you; in Priya's they owe you, as spending in a category they pick.
4. Priya pays outside the app and taps **I paid** (cash, bank transfer, other).
5. You tap **Received**. Only then does the debt drop in both books. The app never moves money.

## The main design choice

**Two private books and a shared request between them, not one shared ledger.** A request is a message with an amount and a state. Each side's
transactions stay their own rows, under their own user id, made by the existing templates. So net worth, export, deletion and the
rule that no row crosses users (I6) keep working as they are. The other way, one ledger row that two people own, would break I6 and
let one person's void change another person's net worth.

One gap in today's ledger: Priya's side is "I spent $20 and owe it to you". No template does that in one step (`borrow` brings cash in; `spend`
needs an account). It is `world +2000, payable −2000` with a category: an eleventh template, so a LOCKED change to section 4.

## States

`asked → accepted → paid (says Priya) → settled (says you)`; or `asked → declined / withdrawn / expired after 30 days`.
- Nothing is written in either book before `accepted`.
- After `accepted` an amount is never edited: withdraw and ask again, and both must agree to undo it.
- If one side says paid and the other does not confirm, it stays "waiting for you". The app does not decide who is right.
- If one side deletes their account, the other keeps their own records and the request closes.

## What changes in the spec (`CLAUDE.md`)

| Section | Now | Would become |
|---|---|---|
| 3.2 [LOCKED] | A counterparty is not linked to a user | An optional link, made only by both people agreeing |
| 4 [LOCKED] | Ten templates | Eleven (a share paid by a friend) |
| 7 [LOCKED] | Every row belongs to one user; inviting a friend links nothing | Two shared tables (connections, requests), readable by exactly two users, with their own tests |
| 13 | Two-sided is "a whole product on its own" | An accepted cost |
| 14, assumption 4 | One-sided | Two-sided when both agree, one-sided otherwise |

## Privacy

- The friend sees only the request: your display name, their share, the date, the note. Never the bill's total, other people on it, your
  accounts or your categories.
- Connect by a one-time code or link you send yourself. No search by email or phone, and the same answer whether or not an account exists.
- Your private name for someone ("Raj gym") is never shown to them.
- The privacy policy, the App Store privacy label and the export all need new text, because users would then share data with each other.

## Abuse

- No requests from strangers: a connection comes first, and either side can end it.
- Block, a limit of open requests per connection, and a plain way to report. Notes between users are user-generated content, which App Review
  treats separately (guideline 1.2: check before building).
- No reminders to the friend more often than once a week, and no wording that sounds like debt collection.

## Size and risk

Bigger than statement import: two shared tables, a new template, about eight API routes, four app screens, push or polling for "you have a request",
and an independent security review, because it is the first feature where one user's action reaches another's screen. It also needs
real sign-in, a host, and at least two people using the app.

## Recommendation

**Not now.** Launch, let two or three friends use one-sided splits, and see whether disagreement about who owes what really happens.
A cheaper step that may be enough: a **Share** button on a person's page that sends a text summary ("You owe me $20.00 for pizza, 12 Dec")
through the phone's own share sheet. It needs no accounts, no shared data and no spec change.

**For the owner to answer:** (a) not now, with or without the Share button; (b) yes, after the first friends are in; (c) drop the idea.
