# Checkpoint

> Work after the launch queue is in `docs/AUTOPILOT.md`, on branch `next-features` (keyword: `FULCRUM GO`).

Overwritten at each checkpoint. History lives in git tags (`checkpoint-p0-scaffold`, `p0-done`) and in git log. Last updated: 2026-12-27.

## Latest stop

**Saved:** 2026-12-27, branch `next-features`. GitHub has everything up to 0cecd10 (draft pull request 2, into `launch-prep`; its four checks pass). The commits after it are on this Mac only.

### Done (all committed)
- 2026-12-27: `launch-prep`'s review fixes merged in; a CSV's own category column fills in categories (D-126); "Before payday" on Jobs and pay (D-127), seen in the iPhone simulator. 995 server tests and 102 app tests pass.
- An API server started before D-127 has no `/wage/ahead`: the app hides that section until the server is restarted.
- 2026-12-27: iCloud had emptied git's pack file (`bad object HEAD`) on the full disk. `brctl download` on the files in `.git` brought it back; nothing was lost.
- Second simulated study: ten people with complex entries, about 6,500 entries compared with separate books, no wrong figure (`USER_STUDY.md`, "Second study"; D-120 to D-125).
- From it: what a card owes and its bill, money in and out for any period, friends' "Send what they owe", one-tap payments, recurring payments can be changed, one receipt across categories, better bill splitting, a category can go inside another, own accounts recognised in imports, Match my bank says the difference first.
- Four people did it all again after the fixes: Omar went from maybe to yes, the others' trust rose to 5 of 5, nobody found a wrong balance.
- 978 server tests and 101 app tests pass (2026-12-26). CI has not run on these commits.
- Seen in the iPhone simulator: Overview, card, money in and out, receipt (saved), split (opened), the "Saved" bar. In a browser copy only: friend page, Match my bank, category, import, scheduled payments.

### Known and open
- Not seen on iOS: the share sheet of "Send what they owe", Match my bank's question, the import screen.
- The first Add after an app restart sometimes waits about 3 seconds. The app is idle meanwhile, cause unknown. Check on a real iPhone.
- Not tried: real iPhone, VoiceOver, Reduce Motion.
- The owner's demo database `fulcrum` is still at migration 0009. Back it up, then upgrade to 0011, before running the current server on it; ask the owner first.
- The simulator runs on a throwaway database, `balcheck`, with sample data. It can be dropped.

### Waiting on the owner
- **Five decisions at the end of `USER_STUDY.md`.** The first two (a friend paid; linking the entries of a split) would help the most people.
- Free iPhone install: about 20 GB free disk, then their own Apple sign-in in Xcode.
- Hosting, Supabase, Expo and Apple accounts; a longer store name and a trademark check; D-103.

### Next
"Still open" under the second study in `USER_STUDY.md`; then widgets, more alerts, optional location; older iOS check.

## Where we are

**Phase P6, app first (D-084). On branch `launch-prep` (local only: not pushed, not merged) the first release is feature-complete and waits on the owner's accounts and choices.** `docs/LAUNCH_PLAN.md` is the live queue; `docs/APP_STORE.md` maps Apple's rules to this app; `docs/RUNBOOK.md` is deploy, backup and restore.

- **Backend:** ledger, figures, friends, splits, subscriptions, categories (P1 to P3), and since 2026-12-23: sign-in by the provider's keys, export, account deletion, a non-owner database role, budgets with rollover, net worth trend, weekly and biweekly pay, rename or erase a person (D-085 to D-091; migrations 0005 to 0009). 888 tests pass (2026-12-25). An independent security review found no way to reach another user's data; its six findings are fixed.
- **App (`mobile/`):** everything above has a screen, plus the card vault, contact picker and reminders (D-092 to D-100). Every main screen was seen working on the iPhone 18 Pro simulator, in Expo Go, against the real API with fictional data. 42 logic tests pass.
- **Never done yet:** a real sign-in (no provider account), a native build (prepared: `docs/CLOUD_BUILD.md`), a real iPhone (Face ID, reminder delivery, icon, permission texts, privacy manifest), an iPad, a deploy (0009 included), a restore on the real host, a real bank statement, VoiceOver itself.
- **Added on branch `next-features` (local only):** app checks in CI (not yet run on GitHub); the app name in one place per area; lock tests (two openings, archive against post) proven by removing each lock; opening balance with a person; merging categories; category icon and colour; card APR (display only); the calendar is redrawn when the text size changes; statement import from CSV and text PDF (`docs/IMPORT.md`, D-101, migration 0009: the file is never stored or logged, staged rows go on discard or some time after 7 days); six iPhone store pictures in `docs/store/`; a recurring payments page (D-106); sign-in by texted or emailed code, no passwords (D-107); an Excel export and loading a JSON backup into an empty account (D-104, D-105; its own security review found four faults, all fixed); a friend's number kept from contacts (D-108). Seen on the simulator 2026-12-25: the Excel share, Load a backup (same totals as the original), its refusal on a full account, and choosing between a contact's numbers. **Not yet seen:** typing a sign-in code, and the workbook opened in Excel itself. Wallet taps through Apple's Shortcuts fill in the add sheet (D-109): the app's side was seen on the simulator; the automation itself needs a real iPhone, an installed build and a card in Wallet. Wallet and two-sided splits are written up and wait on the owner (D-102, D-103).
- **Local demo database:** at migration 0009 since 2026-12-25. Copies from before: `~/fulcrum-backups/fulcrum-0008-20261225-1146.dump` (restore tested) and `fulcrum-0004-20261223-2146.dump`.
- The full history of P1 to P3 is in this file's git log and in `docs/DECISIONS.md`.

Things to know:
- Tests need Postgres on `DATABASE_URL` (default: the compose `db`). Run `docker compose up -d --wait db` first. Each run drops and recreates `fulcrum_test`.
- PENDING the owner's yes: D-035 (account type is fixed), D-048 (refunds follow their spend's category; no void into an archived account) and D-061 (the web app parses typed amounts into cents).
- A process killed mid-request leaves its key in flight: 409 until it expires after 7 days. The client retries with a new key (D-056).
- To run the app, see "Try the web app locally" in `README.md`.
- mypy's cache can hit "disk I/O error" on this disk; run it with `--cache-dir` outside iCloud (e.g. `/tmp`).
- Logos need `LOGO_DEV_SECRET_KEY` in `backend/.env` (git-ignored); without it the app shows brand-colour tiles.
- A killed vite or uvicorn started by a Claude session may still hold ports 5173 and 8000.
- This folder is in iCloud Drive and the Mac's disk is nearly full, so macOS evicts project files and tools hang on file reads. `.venv` and `node_modules` now live behind `.nosync` symlinks (D-063). Freeing disk space or moving the repo out of `~/Documents` is the real fix.

## Next steps

1. Owner to use the local app and list what to add or change.
   - **Owner request, 2026-11-17, contacts for people (built):** when lending to or borrowing from someone, pick the person from the phone's contacts (with the user's permission) instead of typing a name. Fills the counterparty's `name` and `contact` (§3.2 already has a `contact` column). Platform reality: on the web only Chrome on Android has a contact picker (the Contact Picker API); iOS Safari and desktop browsers have none, so the web keeps typing as the fallback. The full version lands with the native app (P6, `expo-contacts`). Pick one contact at a time, never upload the whole address book, and store only what the user picked: these are real people's details, so the friend-gate privacy rules apply.
   - **Owner decision, 2026-11-17, card vault (P6, D-073; built, not tried on a real iPhone):** saving full card details for copy-and-paste is built in the phone app only, never on the web or the server. Encrypted on the device with a key held by the Secure Enclave / Android Keystore, Face ID (or passcode) for each reveal, never synced to the API, no security code stored, clipboard cleared after 60 seconds, hidden from screenshots and backups.
   - **Owner request, 2026-11-17, Apple Wallet taps (P6, D-073; not built: studied in `docs/WALLET.md`, D-102 waits on the owner):** bring in purchases made by tapping an iPhone or Apple Watch, as Wallet shows them. The likely route is Apple's FinanceKit (on-device, read-only, needs an entitlement Apple must grant, iOS only, Expo needs a native module). Check at P6 which cards FinanceKit actually covers (Apple Card / Cash / Savings for certain; other issuers' cards may not be), and amend CLAUDE.md §14 assumption 3 if adopted. Imported taps go through the same staged-and-confirm step as statement import (P5), with the same dedupe.
   - **Owner request, 2026-11-17, for P5 (statement import; built for CSV and text PDF, not for screenshots, which wait on D-102):** upload a PDF bank or card statement, or screenshots of the Apple Wallet app, to fill in transactions the owner forgot to enter. Parse → staged rows the owner corrects → commit, deduped against what is already entered (§10 P5). Apple Wallet screenshots mean image input (OCR or a vision model), not only PDF text. The brand table (D-066) can label the staged rows.
   - **Owner request, 2026-11-17, two-sided splits (needs a spec decision, D-078; not built: proposal in `docs/TWO_SIDED_SPLITS.md`, D-103 waits on the owner):** the friend gets a prompt for their share and approves it, settles from their side (cash, bank or other), and the payer confirms receipt before it counts as settled. This needs friends to have their own accounts (friend gate, O-1) and shared records between two users, which §13 and §14 assumption 4 put out of v1. If the owner wants it, amend §13/§14 with a DECISIONS entry and plan it after the friend gate; until then splits are one-sided and the payer records "They repaid".
2. Owner to confirm D-035, D-048 and D-061.
3. Owner: the list "Only the owner can do" in `docs/LAUNCH_PLAN.md`. Then real sign-in, the first deploy, and a TestFlight build.

## Model guidance

Use the table for what comes next.

| Next work | Bigger model? | Why |
|---|---|---|
| First deploy, real sign-in | **Yes** | Security configuration |
| Restore on the real host | **Yes** | Privacy, deletion, backups |
| Semimonthly pay | Maybe | Settled against a real stub (O-5) |
| Statement import against a real statement | **Yes** | Parsing is messy and judgment-heavy |
| Store listing, screenshots | No | |

## Resume prompt

```
FULCRUM. Read docs/CLAUDE.md, docs/CHECKPOINT.md and docs/LAUNCH_PLAN.md. Branch: next-features. Phase: P6, launch. Today: <what the owner has set up: name, Apple account, Supabase, host>. Tests first for anything touching money.
```

## Still open

See `docs/DECISIONS.md`, Open items O-1 to O-5. O-1 and O-2 block the first deploy.
