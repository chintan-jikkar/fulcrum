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

## Next step (2026-12-23, 13:40)

**Blocked on the Mac, not the code.** The compose Postgres answers one query, then freezes when the tests connect.
Seen today: running on battery and going to sleep every few minutes, load average over 140, swap nearly full, disk
98% full, and a simulator booted since about 05:45 whose processes keep restarting. OrbStack was running before this
work: restart it only with the owner's yes.

1. A1 to A3 (`ae0ca1b`, `b0b3e89`) and `tests/test_account.py`: **no database test has run on any of it**. Once
   Postgres answers: `backend/ptest.sh`, then fix what fails. Run so far without a database: ruff, mypy, the CSV
   formula tests and the production start-up tests, all passing.
2. `tests/test_account.py` covers export, deletion (two tenants, rollback, provider failure and retry) and the
   `parity_api` role. Still to write: a deletion racing a write in progress; the Dockerfile's separate migration step
   and healthcheck; `docs/RUNBOOK.md` with a rehearsed restore; the regenerated API client.
3. B4 (`73e4901`) and B5 (`f1c8e80`): config and network code reviewed; screen edits only skimmed. Types and 7 tests pass.
   Seen on the simulator against a stub API only: the load-failure screen, Overview in light mode, the add-spend
   sheet. Not seen: every other screen, saving, dark mode, large text, iPad. The simulator is shut down.
   Free disk was 3.3 to 4.5 GB on 2026-12-23: free some space before running the simulator again.

## Queue

### A. Backend (one agent at a time)
- [~] A1 Auth: verify the provider's JWT by JWKS (issuer, audience, expiry, algorithm allow-list), provider set by env; refuse to start with `DEV_AUTH_SUB` in production; CORS
- [~] A2 Export (JSON, CSV of transactions) and account deletion (one-transaction tenant purge, sec. 7), with two-tenant tests
- [~] A3 Deploy readiness: non-owner database role (D-036), migrations step, API healthcheck, backup and restore runbook rehearsed locally
- [ ] A4 Budgets per category (sec. 12)
- [ ] A5 Net worth trend figure
- [ ] A6 Wage engine for weekly and biweekly (sec. 11); semimonthly holdback waits for O-5
- [ ] A7 Edit a person: rename, and erase their name and contact while the ledger stays (`APP_STORE.md` R7)

### B. App (one agent at a time)
- [x] B1 Card vault (D-071, D-073), contacts picker, local reminders for due dates and subscriptions. Code reviewed, types and 5 tests pass; not yet run on a simulator or phone (see B4)
- [ ] B2 Sign-in, sign-out, session storage, export and delete account in Profile, privacy and support links (needs A1, A2)
- [ ] B3 Budgets, net worth trend, shifts and payday screens (needs A4 to A6)
- [~] B4 Accessibility, empty and error states, iPad, light and dark, on the simulator
- [~] B5 Release config: bundle id, version, privacy manifest, permission texts, encryption declaration, icon, EAS profiles

### C. Store and legal
- [x] C1 App Review rules checked against Apple's current pages, mapped to this app
- [x] C2 Privacy policy, support page, privacy label answers, listing text, review notes

### D. Finish
- [ ] D1 Full test run, security review, code review of the branch
- [ ] D2 Refresh `CHECKPOINT.md`, log decisions, write the owner's checklist

## Only the owner can do

**Now, to unblock the tests:** plug the Mac in and keep it awake, shut down the iOS simulator, free some disk space,
and restart OrbStack (or tell a session it may).

Details and sources: `docs/APP_STORE.md` section 6.

1. Name: two Finance apps already use "Parity" (R1). Choose before the bundle id is registered.
2. Individual or organisation enrolment in the Apple Developer Program, US$99 a year (R2).
3. Distribution: TestFlight then unlisted is recommended; open public sign-up would supersede the LOCKED sec. 7 rule (R3).
4. Real logos or lettered tiles (R4), and whether the card vault is in the first submission (R5).
5. Accounts for sign-in, database and API hosting (O-1, O-2); then fill the `[OWNER: ...]` marks in `docs/legal/` and host the pages.

## How to check

- Backend: `backend/ptest.sh` runs every test in 4 parallel parts, each with its own database (about 11 s). Then ruff, `ruff format --check` and mypy (`--cache-dir` outside iCloud).
- App: `npx tsc --noEmit` in `mobile/` with Node 22 first on PATH.
- After an API change: `npm run gen:api` in `web/`, then type-check both `web/` and `mobile/`.
