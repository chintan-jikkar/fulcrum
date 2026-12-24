# Autopilot

The owner starts this by pasting `FULCRUM GO` in a new chat opened on this folder. They asked on 2026-12-24 for work
to run until the usage limit is reached, start again by itself after each reset, report now and then, and lose nothing.
`docs/LAUNCH_PLAN.md` is the finished launch queue; this file is the queue after it.

Status: `[ ]` to do, `[~]` started (its "Next" note says where), `[x]` built, checked and committed, `[owner]` waits on the owner.

## Start

1. Check nobody else is writing: `list_sessions` for another running session in this folder. If there is one, say so and
   stop. A scheduled run also stops if a file or commit here changed in the last 20 minutes.
2. Read `docs/CLAUDE.md`, `docs/CHECKPOINT.md`, this file and the project memory (iCloud, venv, OrbStack, Node path).
3. `git status` and `git log -5`. Be on branch `next-features`. Keep unfinished edits: finish or repair them first.
4. In the chat the owner started (not in a scheduled run): turn on the scheduled task `fulcrum-launch-resume`
   (`update_scheduled_task`, `enabled: true`) and ask the app to keep the Mac awake (`request_keep_awake`).
5. Take the first item that is not `[x]` or `[owner]`, and go on to the next without asking.

## How to work

- Opus decides and reviews, `builder` (Sonnet) implements, `worker` (Haiku) does legwork. An Opus agent for migrations,
  tenancy, parsing design and security review. One writer per directory. Pro plan: few agents, short reports.
- Tests first for anything touching money. No money maths in TypeScript. LOCKED sections stay as they are.
- Read each diff and run its checks before `[x]`. Write down what was not checked. Commands: "How to check" in `LAUNCH_PLAN.md`.
- Every new table is tenant-scoped, with two-tenant tests, and is covered by export and account deletion.
- Only fictional data. The repo is public: no real statements, names, balances or secrets, in tests either.
- Log choices in `docs/DECISIONS.md`. A question only the owner can answer: take the safe default, log it as PENDING, move on.

## Never lose work

The limit can cut a session off without warning, so do not wait for it.

- Commit after every finished piece, and at least every 20 minutes as `WIP <item>: <what works, what is left>`.
- With each commit, update the item's status, its "Next" note and the progress log below.
- At about 85% of the 5-hour or weekly limit (`get_usage`), start nothing new: commit, write the exact next step, stop.
  The scheduled task carries on after the reset, in a new chat.
- Commits stay on this Mac. **Do not** push, merge, deploy, create accounts, spend money, accept terms, submit to Apple,
  delete the owner's files or databases, or touch `screenshots/`.
- `launch-prep` has an open pull request that another chat looks after. Do not commit to it or switch this folder to it.

## Updates for the owner

After each finished item, two or three plain sentences in the chat: what they can now do, what was checked, what is next.
Add one line to the progress log. End every session with what is done, what is not, and what needs them.

## Finish

When every item is `[x]` or `[owner]`, or after 2026-12-31: disable `fulcrum-launch-resume`, refresh `docs/CHECKPOINT.md`,
and report. Do not invent work to fill the time.

## Queue

- [x] **N1 App checks on GitHub.** A `mobile` job in `ci.yml`: install, type-check, the node tests, JS export. Today no job covers the app.
- [~] **N2 Name in one place.** Built and reviewed (steps in `RUNBOOK.md`, \"Renaming the app\"). Next: run the backend tests once the database is back; see sign-in and Profile on the simulator, then mark done. The name is undecided (parked 2026-12-24; Wieldy and Ruly are the front-runners). Make a later
  rename one small edit per area: app, API, legal pages. Keep "Parity" for now; do not choose a name or a logo.
- [~] **N3 Lock tests.** Next: `tests/test_locks.py` is written but NEVER RUN (database frozen, OrbStack needs a restart the owner must allow). Run it, then drop each lock in `ledger.py` in turn (`exclusive=True` in `opening` and `archive_account`, `with_for_update` in `_lock_account`) and see it fail, restore, repeat 10 times. Real concurrent tests for the I10 and archive-versus-post locks (D-049), which are only reasoned today.
- [~] **N4 Known app gaps.** Next: the calendar is changed (redrawn when text size changes) but not seen on the simulator. Statement day is already in the app. Left: `POST /counterparties/{id}/opening` (lock the person first), merge categories (move transactions, rules, jobs, budget and subcategories; archive the old one), category icon and colour (columns exist, API does not), `apr_bps` on a card; then their screens. Opening balance for a person; merge categories; category icon and colour; statement and APR fields on a
  card; the calendar clipping when text size changes while the app is open. Check the API for each first.
- [x] **N5 Statement import, design.** (`docs/IMPORT.md`, D-101) The owner's request of 2026-11-17 (P5). Web is frozen (D-084), so it goes in the app. Write a short
  design: staged rows, dedupe on (date, amount, normalised description), file limits, uploaded file never stored, rows expire,
  no statement sent to an outside service. Log the decision.
- [~] **N6 Statement import, backend.** The reader is done (`app/statements.py`, `app/pdftext.py`). Next, with the database: migration 0009, `services/imports.py`,
  routes, two-tenant tests, export and deletion. The upload route reads the body with a 5 MB cap (413) and allows two PDF reads at once (each may use 512 MB).
  Then the security review, including the PDF memory limit on Linux (macOS ignores it). Known gap to settle: check tables that start with the check number are skipped without being counted. Migration, CSV and text-PDF parsing, staging, dedupe, commit through the existing templates with
  idempotency. Tests on made-up statements, including hostile files. Then an independent security review.
- [ ] **N7 Statement import, app.** Pick a file, correct the rows, confirm. See it working on the simulator.
- [x] **N8 Wallet screenshots and tap-to-pay, study.** (`docs/WALLET.md`, D-102) Check Apple's current documentation for on-device text recognition and
  FinanceKit: which cards, which entitlement, what Expo needs. Write the findings and a recommendation; build nothing native.
- [x] **N9 Two-sided splits, proposal.** (`docs/TWO_SIDED_SPLITS.md`, D-103) What the friend approves, what changes in sections 13 and 14, privacy and abuse. A document for the
  owner to decide on; no code (D-078).
- [ ] **N10 App Store screenshots.** With fictional data and no app name in the picture, at the sizes in `APP_STORE.md`, in `docs/store/`.
- [ ] **N11 Close.** Full tests, review of the whole branch, `APP_STORE.md`, privacy text and `CHECKPOINT.md` updated for what was added.

Waiting on the owner (details in `LAUNCH_PLAN.md`): name and logo, Apple Developer Program, Supabase and host, iPad, logos or tiles,
D-035, D-048, D-061, D-093, semimonthly pay (O-5).

## Progress log

Newest first: date and time, item, what changed, what was checked, commit.

- 2026-12-24 18:21 · no item · OrbStack was started again at 12:26 (not by this queue), logged `sleep` at 14:00 and has not answered since. Same freeze as 01:10, so a restart may only last until its next sleep. No Postgres is installed outside it. Nothing new built or tested.
- 2026-12-24 01:45 · N6 part 1 · CSV and PDF reader with hostile-file limits; 112 tests on made-up statements pass. Never tried on a real statement. Database still frozen, so nothing else can be tested.
- 2026-12-24 01:34 · N2 · the name comes from `app.json` and `APP_NAME`. Types, 23 app tests, lint and an unchanged API schema checked; backend tests wait for the database.
- 2026-12-24 01:34 · N1 · `mobile` job in CI. Its four steps passed in a clean copy with Node 22.24; not yet run on GitHub (nothing is pushed). N3 written, not run: OrbStack froze at 01:10.
- 2026-12-24 01:13 · N8, N9 · study and proposal written, D-102 and D-103 wait for the owner. Apple facts read from Apple's pages today; nothing tried on a phone.
- 2026-12-24 01:12 · N5 · import design written, D-101 logged. A document; nothing to run. N1 and N3 are being built.
- 2026-12-24 01:07 · set up this queue. Nothing in it started. The pull request for `launch-prep` passes the backend, compose and web checks.
