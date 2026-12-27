# Statement import: design (N5)

Written 2026-12-24. For the phone app (D-084 froze the web). Decision: D-101. Status of the build: `AUTOPILOT.md` N6, N7.

## What the user does

1. On a bank or card account's page: **Import statement**, then pick a CSV or a PDF from Files.
2. Sees the rows that were read. Each has a date, a description, an amount and money in or out. Rows that look like
   something already entered are marked and left out unless the user puts them back.
3. Corrects rows: what it is (spend, income, card payment, ...), category, date, amount, or leave it out.
4. Taps **Add N transactions**. They are written together or not at all, as ordinary transactions.

Nothing reaches the ledger before step 4. Unfinished imports disappear after 7 days.

## Rules

| Topic | Rule |
|---|---|
| The file | Sent as the raw request body, read into memory, parsed, dropped. Never written to disk or the database, never logged. Its name is not kept either (names often hold account numbers). |
| Outside services | None. Parsing is our own code plus `pypdf`. No statement, row or description leaves the server. |
| Limits | 5 MB, 50 pages, 1,000 rows, 200 characters a description, 5 open imports a user. Over a limit is a clear 413 or 422, never a partial import. |
| Hostile files | A PDF is opened in a separate process with no environment, a time limit and a memory limit, so a decompression bomb or an endless loop ends that process, not the API. Encrypted PDFs are refused. CSV is read with the standard library; cells are only ever text. |
| Scanned PDFs | No text means a plain "this PDF is a picture; download the CSV instead". No OCR here (see N8). |
| Card numbers | Any run of 12 to 19 digits in a description (spaces and dashes allowed) is cut to its last four before it is stored (D-071). |
| Money | Text to integer cents by digits, never through a float. An amount that does not read exactly is an unread line, not a guess. |
| Unread lines | Counted and shown ("3 lines could not be read"), so a gap is visible. |
| Which file kinds | US statements: dates as `MM/DD/YYYY`, `MM/DD/YY`, `MM/DD` (year from the statement period) or ISO; USD only. |

**Sign.** Staged amounts are signed from the user's side: positive is money in (or a card paid down), negative is money out
(or a card charged). Banks disagree about card files (Chase writes a purchase as -12.00, Amex as 12.00), so the reader guesses
from the headers and the words, and one **Flip in and out** button reverses the whole import.

## Data

Two tenant-scoped tables (migration 0009), with composite foreign keys (I6), in the export and in `delete_account()`.

- `statement_imports`: `account_id` (cash, bank or credit card), `source` (`csv` / `pdf`), `unread_lines`, `committed_at` null, `created_at`.
- `statement_rows`: `import_id`, `position`, `occurred_on`, `amount_minor` (signed, not 0), `description`, `template`,
  `category_id` null, `other_account_id` null, `counterparty_id` null, `include` (null = not decided), `transaction_id` null.

Expired and discarded imports are hard deleted: they are drafts, not ledger rows. Expired ones are never shown, and are removed by
the owner's next import and by a sweep that covers every user when the API runs one. On commit the rows are kept until the same 7 days
pass, so the result screen works; after that only the transactions remain.

## Duplicates

Compared with live (not voided) transactions on the same account, when the rows are read and again at commit:

- **Same:** equal date, signed amount and normalised description (lower case, digits and punctuation dropped, spaces collapsed).
- **Likely:** equal signed amount within 3 days either way, whatever the memo says. This is the usual case: a purchase typed in on
  the day and posted by the bank two days later, under another name.

Each existing transaction can explain only one row, best match first, so two real $4.50 coffees on one day against one entered
coffee leave one to add. Both kinds are left out by default (`include` null); the user can put one back (`include` true).
Commit takes the account `FOR UPDATE` first, so two imports of one file, or an import and a typed entry, cannot both add a row.

## Turning a row into a transaction

Commit calls the existing template functions in `services/ledger.py`; it writes no postings itself, so every invariant holds.

| Row on a bank or cash account | Templates | On a card |
|---|---|---|
| Money out | `spend`, `transfer`, `card_payment`, `lend`, `repay_friend` | `spend`, `lend` |
| Money in | `income`, `refund`, `transfer`, `friend_repay`, `borrow` | `refund`, `card_payment` |

Suggested at reading time: money out is a `spend`; money in is `income` on a bank and `refund` on a card, or `card_payment` when a
card row says "payment". The category comes from the user's latest transaction with the same normalised description; otherwise it is empty.
Without such a category, a line that says money moved (transfer, payment) and holds the whole name of exactly one of the user's other bank
or card accounts is suggested as a `transfer` or `card_payment` with that account (D-124). Cash accounts are never guessed.
Failing both, a CSV's own category column is used when it means exactly one of the user's categories (D-126). The bank's word is only
compared, never stored, so after a flip a row keeps the category it had if that still fits.
An included row that still needs a category, account or person blocks the commit with a message naming the row.
A card payment appears on both the bank's and the card's statement: importing the second finds the first as a duplicate, because
the comparison is per account and the payment touches both.

## API

All POSTs carry an `Idempotency-Key`; another user's id is 404.

- `POST /imports?account_id=&source=csv|pdf`, raw body. The key's request hash covers the file's SHA-256. Returns the import's id and counts,
  not the rows, so descriptions are not copied into stored responses.
- `GET /imports`, `GET /imports/{id}`: rows with display strings, duplicate marks and what each still needs.
- `POST /imports/{id}/rows/{row_id}`: change the fields sent. `POST /imports/{id}/flip`: reverse every amount.
- `POST /imports/{id}/commit`: all included rows in one database transaction; a second commit is 409. Returns added and left-out counts.
- `POST /imports/{id}/discard`.

## Not in the first version

Matching a refund to its spend, splitting an imported row, remembering a bank's column layout, statement balance reconciliation,
images, OFX/QFX files. Add when a real statement needs one.
