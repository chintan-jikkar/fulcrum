# Checkpoint

Overwritten at each checkpoint. History lives in git tags (`checkpoint-p0-scaffold`, `p0-done`) and in git log. Last updated: 2026-12-20.

## Where we are

**Phase P1 (ledger core and tenancy) is done: tasks 1 to 5. P2's screens run locally (D-062) and much of P3 is in (cards, friends ledger); auth and deploy are not.** Repo: https://github.com/chintan-jikkar/fulcrum (public, so no real data goes in).

- Task 1 (schema): migration 0001, database invariants I1, I2, I3, I5, I6, I7.
- Task 2: migration 0002 `idempotency_keys`, models in `app/models/ledger.py` with a column drift test, `provision_user` (T-05).
- Task 3 (2026-10-19): `app/services/ledger.py` with all ten templates, `void`, `set_memo` / `set_method` / `set_category`, `create_account`, `create_counterparty`, `person_account`, `archive_account` / `unarchive_account`, `balance_raw`. Enforces I3, I4, I8, I9, I10, the refund rules, R-07, R-21 and T-02 (404 for other tenants' ids). Migration 0003 makes transaction facts fixed and voids final in the database (R-14, R-15; D-046).
- Task 4 (2026-10-21): `app/services/figures.py` (D-051 to D-053): `balances`, `net_worth` and `net_worth_outside`, `credit` and `utilization_bps`, `category_totals`, `friend_positions`, `today`. `tests/test_golden_month.py` enters SCENARIOS §D through the templates and asserts every figure in D.1 to D.7 exactly, plus T-01 and the §5 edge cases (no-limit card, credit balance, archived card, child category, user's timezone). `tests/test_properties.py` runs P-1 to P-7, P-9 and P-10 with Hypothesis against an independent Python model over two users (D-054). Hand mutation check: 17 breaks in `figures.py` (void filter, as_of bound, UTC today, rounding, archived cards, aggregate offset, outside accounts in net worth, world filter, income sign, rollup, double count, range ends, payables, no-limit cards, input checks) each fail a test. 150 tests pass locally in about 15 s.
- Task 5 (2026-11-15): `app/idempotency.py` (`idempotent()`, D-056), `app/auth.py` (`current_user_id`, refuses with 401 until O-1; D-055), and the first routes in `app/routers/transactions.py`: `POST /transactions/spend` and `POST /transactions/{id}/void` (D-057). `tests/test_idempotency.py` covers R-11, R-12, R-21, T-03 and P-8 over HTTP against the real database, plus the in-flight 409 (a real two-request race), stored rejections, the 7-day window, a missing key, a crashed request and the 401. Hand mutation check: 10 breaks in the idempotency code each fail a test. 163 tests pass locally in about 22 s.
- P2 so far (2026-11-15): the API the screens need (D-059) in `app/routers/transactions.py` and `app/routers/book.py`, with `tests/test_api.py` checking every figure against a hand calculation; a local dev sign-in (`DEV_AUTH_SUB`, D-058); fictional demo data (`app/seed.py`); and the web app in `web/` (D-060): overview, activity, friends, add transaction, add account. Checked by hand in the browser at desktop and phone sizes, light and dark: a spend entered through the sheet moved net worth, the wallet and the Food total by exactly its amount, and a void moved them back. 184 backend tests pass; `npm run build` passes. The web app has no tests of its own.
- P2/P3 preview (2026-11-17, commits `6944e2e`, `21acedb`, `d76f9f7` and this one): Settings, themes and light/dark, brand recognition and Logo.dev logos (D-064 to D-069); a page per account at `#/account/<id>` with its transactions (D-070); cards with limit, due and statement days, last four digits and a drawn design or plain colour, edited behind a ✎ button (D-070 to D-074), and a "due soon" strip on Overview; cards tied to the bank that pays them off, with a Pay card button that starts from that bank (D-075); the friends ledger, a per-person table with a running position from `GET /counterparties/{id}/ledger` (D-076). 290 backend tests pass; `npm run build` passes. Checked by hand in the browser.
- Same day, later: a card's issuing bank, separate from the bank that pays it (D-077); splitting a bill by units between you and friends, one-sided (`POST /transactions/split`, D-078, "Split a bill" on Friends); subscriptions with reminders (migration 0004 `recurring_rules`, `/recurring`, `/reminders/upcoming`, D-079; panel and due-soon reminders on Overview with Paid / Skip / Stop tracking). 332 backend tests pass; type-check passes. Checked by hand in the browser: a $84.20 bill with water ×12 split 7/2/3, a Netflix reminder confirmed two days early. Commit `ef029b0`, pushed.
- Category management (D-080): Settings › Categories adds, renames, nests one level, archives and restores categories; pickers show "Food › Groceries". 350 backend tests pass; type-check passes. Checked by hand in the browser: a subcategory added under Food, a duplicate name refused, archiving Food archived its subcategory, which came back only after Food did. Commit `f9e7cef`, pushed.
- Editing transactions (D-081): Edit on every row opens a sheet for memo, method and category; amount, date and accounts stay fixed, with Void and "Void and enter again" (the add sheet opens filled in). Activity's filters fold to the top six by this month's spend, with "+N more"; the tab bar has matching line icons (D-082). 360 backend tests pass; type-check passes. Checked by hand in the browser at desktop and phone widths: a future-dated test charge voided and entered again on today's date, a memo and method edited, the chips folded and opened.
- Linked refunds (2026-11-21, D-083): "Refund…" on a spend's edit sheet opens a refund linked to it; rows carry `refundable` from the server. `tests/test_refund_api.py` covers S-10, R-08 to R-10 over HTTP. 364 backend tests pass; mypy, ruff and `npm run build` pass. Checked by hand in the browser: a $20 refund of a $71.73 spend left $51.73, a $60 refund was refused with that amount shown, and voiding the refund put $71.73 back.
- **Direction change, 2026-12-20 (D-084):** the iPhone app is the main product and is built now; the desktop site comes after it; `web/` is frozen. `mobile/` is an Expo (SDK 58, Expo Router) app with four tabs. Built and checked by hand on the iPhone 18 Pro simulator against the local API: **Overview** (net worth, this month's in and out, subscriptions due with Paid / Skip / Stop, spending by category, cash and bank, cards with what's left and when the payment is due, add account); **add-transaction sheet** (all nine templates, people, accounts, categories, date, method, linked refund); **Activity** (search, brand and category filters, grouped by day) and **transaction detail** (edit memo / category / method, void, void and enter again, refund); **Friends** (positions, add person), **person page** (ledger, Lend / They repaid / Borrow / Repay) and **split a bill** by shares with a server preview; **account pages** (balance, card details, Pay card, edit, archive / restore) and **add / edit account** with opening balance; **Settings** (name, timezone from the phone, accounts, archived, categories page, subscriptions page and add sheet). Not built yet: the card vault, contacts picker, Wallet taps, push reminders (all P6 items below), sign-in (needs O-1/O-2). Test data added to the local demo DB while checking: a $12.34 Wallet coffee (method Cash), a $5 linked refund of it, a $30 split with Sam from the Wallet, and Netflix confirmed as paid on 2026-12-20. Expo needs Node 22: it is at `~/.local/node/node-v22.24.0-darwin-arm64/bin` (Anaconda's Node 20 is first on PATH).
- **The P1 exit criteria hold:** the golden month is exact, card payments provably stay out of every category total (D.3 test, P-5), and the two-tenant tests pass (T-01, P-6).
- `tests/test_ledger_service.py` covers SCENARIOS S-01 to S-12 and R-01 to R-10, R-13 to R-16, R-21, T-02, plus a refund-cap race. 123 tests pass locally. Hand mutation check: 15 removed or weakened rules (locks, I4, I8 kind and archive, I9, I10, refund cap and category, R-10, cascade, void into archived, input types, tenancy) each fail a test.

Things to know:
- Tests need Postgres on `DATABASE_URL` (default: the compose `db`). Run `docker compose up -d --wait db` first. Each run drops and recreates `fulcrum_test`.
- PENDING the owner's yes: D-035 (account type is fixed), D-048 (refunds follow their spend's category; no void into an archived account) and D-061 (the web app parses typed amounts into cents).
- Only the refund-cap race has a test. The I10 and archive-vs-post locks (D-049) are reasoned, not tested.
- A process killed mid-request leaves its key in flight: 409 until it expires after 7 days. The client retries with a new key (D-056).
- To run the app, see "Try the web app locally" in `README.md`.
- Done in the UI since P1: overview, activity (search, brand and category filters), friends ledger, account pages, add and edit transaction (void and enter again), add account and add card, Settings (profile, accounts, categories, colours and light/dark), logos, card details and designs, card issuer, bill splitting, subscriptions, due-soon reminders in the app.
- Not in the UI yet: deleting or merging categories, category icons and colours, opening balances for people, statement and APR fields, budgets (§12, P4).
- P3 still to do: the exit test (the owner retires the spreadsheet). Everything P3 lists is built. Due and subscription reminders are in-app only until P6.
- mypy's cache can hit "disk I/O error" on this disk; run it with `--cache-dir` outside iCloud (e.g. `/tmp`).
- Logos need `LOGO_DEV_SECRET_KEY` in `backend/.env` (git-ignored); without it the app shows brand-colour tiles.
- A killed vite or uvicorn started by a Claude session may still hold ports 5173 and 8000.
- This folder is in iCloud Drive and the Mac's disk is nearly full, so macOS evicts project files and tools hang on file reads. `.venv` and `node_modules` now live behind `.nosync` symlinks (D-063). Freeing disk space or moving the repo out of `~/Documents` is the real fix.
- The deployed API must not connect as the table owner, or it could drop the triggers (D-036). Settle this with O-2.
- `api` still has no healthcheck; the CI curl retries.

## Next steps

1. Owner to use the local app and list what to add or change.
   - **Owner request, 2026-11-17, contacts for people:** when lending to or borrowing from someone, pick the person from the phone's contacts (with the user's permission) instead of typing a name. Fills the counterparty's `name` and `contact` (§3.2 already has a `contact` column). Platform reality: on the web only Chrome on Android has a contact picker (the Contact Picker API); iOS Safari and desktop browsers have none, so the web keeps typing as the fallback. The full version lands with the native app (P6, `expo-contacts`). Pick one contact at a time, never upload the whole address book, and store only what the user picked: these are real people's details, so the friend-gate privacy rules apply.
   - **Owner decision, 2026-11-17, card vault (P6, D-073):** saving full card details for copy-and-paste is built in the phone app only, never on the web or the server. Encrypted on the device with a key held by the Secure Enclave / Android Keystore, Face ID (or passcode) for each reveal, never synced to the API, no security code stored, clipboard cleared after 60 seconds, hidden from screenshots and backups.
   - **Owner request, 2026-11-17, Apple Wallet taps (P6, D-073):** bring in purchases made by tapping an iPhone or Apple Watch, as Wallet shows them. The likely route is Apple's FinanceKit (on-device, read-only, needs an entitlement Apple must grant, iOS only, Expo needs a native module). Check at P6 which cards FinanceKit actually covers (Apple Card / Cash / Savings for certain; other issuers' cards may not be), and amend CLAUDE.md §14 assumption 3 if adopted. Imported taps go through the same staged-and-confirm step as statement import (P5), with the same dedupe.
   - **Owner request, 2026-11-17, for P5 (statement import):** upload a PDF bank or card statement, or screenshots of the Apple Wallet app, to fill in transactions the owner forgot to enter. Parse → staged rows the owner corrects → commit, deduped against what is already entered (§10 P5). Apple Wallet screenshots mean image input (OCR or a vision model), not only PDF text. The brand table (D-066) can label the staged rows.
   - **Owner request, 2026-11-17, two-sided splits (needs a spec decision, D-078):** the friend gets a prompt for their share and approves it, settles from their side (cash, bank or other), and the payer confirms receipt before it counts as settled. This needs friends to have their own accounts (friend gate, O-1) and shared records between two users, which §13 and §14 assumption 4 put out of v1. If the owner wants it, amend §13/§14 with a DECISIONS entry and plan it after the friend gate; until then splits are one-sided and the payer records "They repaid".
2. Owner to confirm D-035, D-048 and D-061.
3. Resolve O-1 and O-2, then auth, CORS and the first deploy.

## Model guidance

P1 is done. Use the table for what comes next.

| Next work | Bigger model? | Why |
|---|---|---|
| P1 ledger core | **Yes** | Deferred constraint triggers (I1, I2, I5), composite-FK tenancy (I6), append-only trigger (I7), Hypothesis property tests. A subtle mistake here silently corrupts money. |
| P2 UI screens | No | Clear spec |
| P2 auth, CORS, deploy | **Yes** | Security configuration |
| P3 | No | |
| Friend gate | **Yes** | Privacy, deletion, backup restore |
| P4 wage engine | Maybe | Arithmetic is settled against a real stub (O-5); the rest is routine |
| P5 statement import | **Yes** | Parsing is messy and judgment-heavy |
| P6 mobile | No | |

## Resume prompt

```
FULCRUM. Read docs/CLAUDE.md and docs/CHECKPOINT.md. Phase: P6 (app first, D-084). Today: <O-1 and O-2 (Supabase, then sign-in in the app), or the next P6 item: push reminders, card vault, contacts>. Tests first for anything touching money.
```

## Still open

See `docs/DECISIONS.md`, Open items O-1 to O-5. O-1 and O-2 block P2.
