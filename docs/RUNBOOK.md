# Runbook

**The restore was rehearsed locally, not yet on the real host.** Repeat it there before the first real user.

| Date | Who | Backup used | Result |
|------|-----|-------------|--------|
| 2026-12-23 | Claude session | Fictional seed data, 1 user, 29 transactions; same local Postgres 16 server, owner without superuser rights | Passed: counts, invariants, rights and every account balance identical; account deletion works on the copy. A brand-new server was not tried |

Hosting is not chosen (O-2), so run these however the host runs a container and reaches Postgres 16.
Two connections are used:

- **Owner**: owns the tables. For migrations, backup and restore only. Never given to the running API.
- **`parity_api`**: what the API connects as (D-036). Owns nothing.

The app's `DATABASE_URL` starts `postgresql+psycopg://`. `psql` and `pg_dump` want `postgresql://`
(`$OWNER_URL` below). Keep passwords in the host's secret store or `~/.pgpass`, never in the repo.

## Renaming the app

- App: `mobile/app.json` `name`, `slug`, `scheme`, `ios.bundleIdentifier`.
- Backend: `APP_NAME` in `backend/app/config.py`, then `npm run gen:api` in `web/`.
- Legal pages and store text: `sed -i '' 's/Parity/NewName/g' docs/legal/*.html docs/APP_STORE.md`, then re-read R1.
- Web: the title in `web/index.html` and `web/src/App.tsx`.

Do not rename: the database role `parity_api` (grants and deployed `DATABASE_URL`s depend on it), the
keychain services in `mobile/lib/vault.ts` (saved cards and sessions would be lost), the web
`localStorage` keys (saved theme would be lost), old migrations (already applied).

## Deploy

1. Back up (below).
2. Migrate as the owner, from the new image. Set only `DATABASE_URL`; leave `ENVIRONMENT` unset, or
   the production checks demand the auth settings too.
   ```bash
   docker run --rm -e DATABASE_URL="$OWNER_DATABASE_URL" <image> alembic upgrade head
   ```
3. First deploy only: give the role its login. Migration 0006 creates it with none.
   ```bash
   psql "$OWNER_URL" -c "ALTER ROLE parity_api LOGIN"
   psql "$OWNER_URL" -c "\password parity_api"
   ```
4. On Supabase, also turn the Data API off in the project settings: the app does not use it.
   Sign-in is by one-time code only (D-107): turn on phone sign-in, connect a text message service, keep sign-ups off, set a
   spending limit at the text service, and send the code itself in the email template, not only a link. Invite someone by
   adding their number (and an email as the second way in) as already confirmed; otherwise no code is sent. Never set a
   password for anyone: Supabase would still accept it by direct request even though the app has no password field.
   On any host, check who can reach the data. This must return no rows:
   ```sql
   SELECT grantee, table_name AS object, privilege_type FROM information_schema.role_table_grants
   WHERE table_schema = 'public' AND grantee NOT IN ('parity_api', current_user)
   UNION ALL
   SELECT grantee, routine_name, privilege_type FROM information_schema.role_routine_grants
   WHERE routine_schema = 'public' AND routine_name = 'delete_account'
     AND grantee NOT IN ('parity_api', current_user);
   ```
5. Start the API with the image's default command and `DATABASE_URL` for `parity_api`
   (URL-encode the password). `GET /health` shows the process is up; it does not touch the database,
   so also make one signed-in request (`GET /accounts`).

## API environment in production

| Variable | Value |
|----------|-------|
| `ENVIRONMENT` | `production` |
| `DATABASE_URL` | `postgresql+psycopg://parity_api:<password>@<host>:5432/<db>?sslmode=require` (or `verify-full` with the host's CA). Without it the driver may fall back to an unencrypted connection; the owner URLs need it too |
| `AUTH_ISSUER` | the auth provider's issuer, `https://` |
| `AUTH_AUDIENCE` | the token audience |
| `AUTH_JWKS_URL` | the provider's JWKS, `https://` |
| `SUPABASE_SECRET_KEY` | server only; deletes logins on account deletion |
| `CORS_ORIGINS` | optional; exact `https://` origins, comma separated. Native apps need none |
| `LOGO_DEV_SECRET_KEY` | optional; brand logos |
| `LOGO_DIR` | optional; logo cache, must be writable by the image's `app` user |

`DEV_AUTH_SUB` must not be set. The API refuses to start if it is (with any database not on localhost, whatever `ENVIRONMENT` says), or if a required value is missing.

## Back up

```bash
pg_dump --format=custom --file="parity-$(date +%Y%m%d-%H%M).dump" "$OWNER_URL"
```

The dump holds users' financial data: store it encrypted, outside the repo, and keep it 30 days at
most (deletion markers in `account_deletions` expire then).

## Restore into a fresh database

Never restore over the live database. `$ADMIN_URL` is the owner on the `postgres` database,
`$RESTORE_URL` the owner on the new one.

```bash
# Roles belong to the server, not the dump. An "already exists" error here is fine.
psql "$ADMIN_URL" -c "CREATE ROLE parity_api NOLOGIN"
psql "$ADMIN_URL" -c "CREATE DATABASE parity_restore"
pg_restore --exit-on-error --single-transaction --no-owner --dbname="$RESTORE_URL" parity-YYYYMMDD-HHMM.dump
# Database-level rights are not in the dump (migration 0006 sets this one).
psql "$ADMIN_URL" -c "REVOKE TEMPORARY ON DATABASE parity_restore FROM PUBLIC"
```

On a new server, also give `parity_api` its login (Deploy step 3).

**Deleted accounts come back with an older backup.** Before switching over, read the old database's
`account_deletions` (if it can still be read), and for each `auth_sub` deleted after the backup run
this on the restored one:

```sql
SELECT delete_account('<auth_sub>');
```

## Verify a restore

Run on the restored database.

```sql
SELECT version_num FROM alembic_version;   -- the same as the source
-- No rows: every transaction has two postings that sum to zero.
SELECT transaction_id FROM postings GROUP BY transaction_id
HAVING count(*) <> 2 OR sum(amount_minor) <> 0;
-- Row counts: compare with the source as of the backup.
SELECT (SELECT count(*) FROM users) AS users,
       (SELECT count(*) FROM transactions) AS transactions,
       (SELECT count(*) FROM postings) AS postings;
-- All false: the API role still cannot do these.
SELECT has_table_privilege('parity_api', 'postings', 'DELETE'),
       has_table_privilege('parity_api', 'postings', 'UPDATE'),
       has_database_privilege('parity_api', current_database(), 'TEMPORARY');
```

Then start the API against it as `parity_api` and make a signed-in `GET /accounts`; balances must
match. Record the result in the table at the top.

## Roll back

- Schema unchanged, or the previous image works with the new schema: start the previous image.
- Otherwise: restore the pre-deploy backup into a fresh database (above), verify it, and point the
  previous image at it. Writes made after the backup are lost.
- Avoid `alembic downgrade` in production: downgrading past 0005 drops `account_deletions`.
