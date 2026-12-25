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
- [x] **N2 Name in one place.** Done; sign-in and Profile seen on the simulator. Built and reviewed (steps in `RUNBOOK.md`, \"Renaming the app\"). The name is undecided (parked 2026-12-24; Wieldy and Ruly are the front-runners). Make a later
  rename one small edit per area: app, API, legal pages. Keep "Parity" for now; do not choose a name or a logo.
- [x] **N3 Lock tests.** Done: `tests/test_locks.py`, 5 cases. Removing each lock makes at least one fail; passed 11 times in a row.
- [x] **N4 Known app gaps.** Done and seen on the simulator: opening balance for a person, merging categories (refused when both have a budget), category icon and colour, card APR, and the calendar when the text size changes.
- [x] **N5 Statement import, design.** (`docs/IMPORT.md`, D-101) The owner's request of 2026-11-17 (P5). Web is frozen (D-084), so it goes in the app. Write a short
  design: staged rows, dedupe on (date, amount, normalised description), file limits, uploaded file never stored, rows expire,
  no statement sent to an outside service. Log the decision.
- [x] **N6 Statement import, backend.** Done: migration 0009, `services/imports.py`, `routers/imports.py`. Independent security review: no way to another user's data; its eight faults are fixed with tests. The PDF memory limit was seen working on Linux. Known limits: a PDF whose table is drawn inside form objects is refused when its rows look broken up, by a heuristic; never tried on a real statement.
- [x] **N7 Statement import, app.** Done and seen on the simulator with a made-up CSV: pick, duplicates left out, unread line shown, correct a row, leave one out, add. Not tried on screen: a card, swapping in and out, discarding, a PDF, 1,000 rows, a real iPhone.
- [x] **N8 Wallet screenshots and tap-to-pay, study.** (`docs/WALLET.md`, D-102) Check Apple's current documentation for on-device text recognition and
  FinanceKit: which cards, which entitlement, what Expo needs. Write the findings and a recommendation; build nothing native.
- [x] **N9 Two-sided splits, proposal.** (`docs/TWO_SIDED_SPLITS.md`, D-103) What the friend approves, what changes in sections 13 and 14, privacy and abuse. A document for the
  owner to decide on; no code (D-078).
- [x] **N10 App Store screenshots.** Six for iPhone at 1206x2622 in `docs/store/`: made-up data, no app name, no real brands. The iPad set waits on the owner's choice about `supportsTablet`; retake if the screens change.
- [x] **N11 Close.** Done. Independent review of the whole branch: nothing serious; its four small findings are fixed. Not checked: the new "Swap money in and out?" question on a screen.

Waiting on the owner (details in `LAUNCH_PLAN.md`): name and logo, Apple Developer Program, Supabase and host, iPad, logos or tiles,
D-035, D-048, D-061, D-093, semimonthly pay (O-5).

## Progress log

Newest first: date and time, item, what changed, what was checked, commit.

- 2026-12-25 01:18 · N11 done, queue finished · a category change can no longer deadlock with a merge, oddly named shops are no longer skipped, a busy PDF upload keeps its retry key, swapping asks first. 719 backend and 27 app tests, lint and types pass.
- 2026-12-25 01:12 · N11 part · `CHECKPOINT.md`, `APP_STORE.md` and the privacy text brought up to date and read against the code. Whole-branch review running.
- 2026-12-25 01:10 · N2, N10 done · sign-in page seen with made-up settings; six store pictures taken in Expo Go. Scratch databases and servers removed.
- 2026-12-25 01:06 · N6, N7 done · 716 backend tests, 27 app tests, lint and types pass. On the simulator an import of one $8.40 row took the balance from $4,361.60 to $4,353.20; the original file stayed and the app kept no copy. A made-up PDF was read over HTTP.
- 2026-12-25 01:01 · N4 done · screens seen on the iPhone 18 Pro simulator against a copy of the demo database (`simcheck`): a merge moved the transaction and changed no total; $35.01 owed became $25.01; a second opening is refused; APR saved as 2499. Not tried: VoiceOver itself, a real iPhone, the budget refusal on screen.
- 2026-12-25 00:52 · N4 API, N6 backend · read in full; 681 backend tests, lint and types pass; client regenerated. Not checked: app types (iCloud emptied 644 files in `mobile/node_modules`, disk 99% full), a PDF upload over HTTP, any real statement.
- 2026-12-25 00:35 · N3 done, N2 backend checked · owner allowed the OrbStack restart. Lock tests pass 11 times, each fails when its lock is removed; full backend suite passes (611).
- 2026-12-24 18:21 · no item · OrbStack was started again at 12:26 (not by this queue), logged `sleep` at 14:00 and has not answered since. Same freeze as 01:10, so a restart may only last until its next sleep. No Postgres is installed outside it. Nothing new built or tested.
- 2026-12-24 01:45 · N6 part 1 · CSV and PDF reader with hostile-file limits; 112 tests on made-up statements pass. Never tried on a real statement. Database still frozen, so nothing else can be tested.
- 2026-12-24 01:34 · N2 · the name comes from `app.json` and `APP_NAME`. Types, 23 app tests, lint and an unchanged API schema checked; backend tests wait for the database.
- 2026-12-24 01:34 · N1 · `mobile` job in CI. Its four steps passed in a clean copy with Node 22.24; not yet run on GitHub (nothing is pushed). N3 written, not run: OrbStack froze at 01:10.
- 2026-12-24 01:13 · N8, N9 · study and proposal written, D-102 and D-103 wait for the owner. Apple facts read from Apple's pages today; nothing tried on a phone.
- 2026-12-24 01:12 · N5 · import design written, D-101 logged. A document; nothing to run. N1 and N3 are being built.
- 2026-12-24 01:07 · set up this queue. Nothing in it started. The pull request for `launch-prep` passes the backend, compose and web checks.
