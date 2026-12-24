# Launch plan

Work queue for getting Parity from "screens built" to "ready to submit to the App Store". Started 2026-12-23
on branch `launch-prep`. A session resuming this work reads this file, then `git log` and `git status`.
Status: `[ ]` to do, `[~]` started (check `git status` for unfinished edits), `[x]` done and committed.

## Rules for every session and agent

- Read `docs/CLAUDE.md` first. LOCKED sections stay as they are. No money math in TypeScript.
- Commit to `launch-prep` after each finished piece, naming only your own paths. Do not push, merge, deploy,
  create accounts, spend money or submit anything: those are the owner's.
- No secrets, real names or real balances in the repo (it is public). Leave `screenshots/` untracked.
- Two agents never edit the same directory at the same time.
- A thing is `[x]` only when its checks were run and passed. Write what was not checked.

## Next step (2026-12-23, 22:00)

A1 to A3 are done: 422 backend tests pass, the containers were built and run, and the restore was rehearsed on
fictional data (`docs/RUNBOOK.md`). Postgres works again.
A4 to A7 are done too (D-086 to D-091): 494 backend tests pass. The backend half of D1 is done: an independent security
review found no tenant leak or sign-in bypass; its six findings are fixed and tested. Not checked: a real Supabase
project, a restore onto a brand-new server. Dependencies audited 2026-12-23: two backend packages updated; left are Pillow's
ImageMath bug (no fix out, not used here) and minimatch in Expo's build tools (not shipped; do not run `npm audit fix
--force`, it downgrades Expo). B3, D1 and D2 are done and the demo
database was backed up and moved to 0008. **What is left needs the owner first** (list below); then a real sign-in, the
first deploy, a native build and a check on a real iPhone. Two sessions shared this branch on 2026-12-23: run `ptest.sh` with your own prefix, because two runs
with the same one drop each other's databases.

B4 and B5: see their lines in the queue.

## Queue

### A. Backend (one agent at a time)
- [x] A1 Auth: verify the provider's JWT by JWKS (issuer, audience, expiry, algorithm allow-list), provider set by env; refuse to start with `DEV_AUTH_SUB` in production; CORS
- [x] A2 Export (JSON, CSV of transactions) and account deletion (one-transaction tenant purge, sec. 7), with two-tenant tests
- [x] A3 Deploy readiness: non-owner database role (D-036), migrations step, API healthcheck, backup and restore runbook rehearsed locally
- [x] A4 Budgets per category (sec. 12)
- [x] A5 Net worth trend figure
- [x] A6 Wage engine for weekly and biweekly (sec. 11); semimonthly holdback waits for O-5
- [x] A7 Edit a person: rename, and erase their name and contact while the ledger stays (`APP_STORE.md` R7)

### B. App (one agent at a time)
- [x] B1 Card vault (D-071, D-073), contacts picker, local reminders for due dates and subscriptions. Code reviewed, types and 5 tests pass; not yet run on a simulator or phone (see B4)
- [~] B2 Sign-in, sign-out, session storage, export and delete account, privacy and support links (`dc4877d`, `3c2f41b`). Code reviewed, types and 20 tests pass; never run against a real provider. (D-092 to D-094)
- [x] B3 Budgets, net worth trend, pay (jobs, shifts, paydays), rename or erase a person: built and seen working on the simulator against the real API (2026-12-23)
- [~] B4 Quality pass: every main screen seen working on the iPhone 18 Pro simulator against the real API (2026-12-23); five fixes. Not checked: iPad (needs the owner to approve the simulator), real sign-in, card reveal. To check on a native build: a link that starts the app from closed (in Expo Go it lands on Overview), and a reminder tap that does the same. Needs a real iPhone: Face ID, reminder delivery, screenshots blocked
- [~] B5 Release config (`f1c8e80`): reviewed. Waits for the final name and bundle id, and for a native build to check icon, privacy manifest and permission texts

### C. Store and legal
- [x] C1 App Review rules checked against Apple's current pages, mapped to this app
- [x] C2 Privacy policy, support page, privacy label answers, listing text, review notes

### D. Finish
- [x] D1 Full test run, security review, code review: findings fixed (`6f31e24`, `133b374`, `08f00b9`, `e732dde`); 494 backend and 23 app tests pass; the app fixes were seen working on the simulator (2026-12-23)
- [x] D2 `CHECKPOINT.md` refreshed, decisions logged (D-092 to D-100), legal drafts updated, owner list below

## Only the owner can do

Details and sources: `docs/APP_STORE.md` section 6.

1. Name: two Finance apps already use "Parity" (R1). Choose before the bundle id is registered.
2. Individual or organisation enrolment in the Apple Developer Program, US$99 a year (R2).
3. Distribution: TestFlight then unlisted is recommended; open public sign-up would supersede the LOCKED sec. 7 rule (R3).
4. Real logos or lettered tiles (R4), and whether the card vault is in the first submission (R5).
5. Accounts for sign-in, database and API hosting (O-1, O-2); then fill the `[OWNER: ...]` marks in `docs/legal/` and host the pages.
6. If you are paid twice a month (not every two weeks): a pay stub showing how the held-back pay is counted (O-5). Until then that schedule is refused.

## How to check

- Backend: `backend/ptest.sh` runs every test in 4 parallel parts, each with its own database (about 11 s). Then ruff, `ruff format --check` and mypy (`--cache-dir` outside iCloud).
- App: `npx tsc --noEmit` in `mobile/` with Node 22 first on PATH.
- After an API change: `npm run gen:api` in `web/`, then type-check both `web/` and `mobile/`.
