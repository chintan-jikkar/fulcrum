"""The role the deployed API connects as (D-036): parity_api, which owns nothing.

Triggers stop application bugs, but a table's owner can drop them. This role can read and write
rows and nothing else: no ALTER, DROP or TRUNCATE, and no UPDATE or DELETE on postings. The one
way it removes ledger rows is delete_account() (0005).

The role has no login or password here (the repo is public). docs/RUNBOOK.md has the one command
that gives it one. Migrations keep running as the owner. A migration that adds a table must grant
on it: the HTTP tests connect as this role, so a missing grant fails them.

Roles belong to the whole server, so the role may already exist, and downgrade only removes its
rights in this database.

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-23
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0006"
down_revision: str | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("""
        DO $$ BEGIN
            CREATE ROLE parity_api NOLOGIN;
        EXCEPTION WHEN duplicate_object OR unique_violation THEN
            NULL;
        END $$;

        -- A temporary table named like a real one would be read in its place by the checks.
        DO $$ BEGIN
            EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC', current_database());
        END $$;
        REVOKE CREATE ON SCHEMA public FROM PUBLIC;
        GRANT USAGE ON SCHEMA public TO parity_api;

        -- Supabase grants these roles everything in public by default, and its Data API serves
        -- them to anyone holding the app's publishable key. Now, and for later migrations' tables.
        DO $$ DECLARE r text; kind text; BEGIN
            FOR r IN SELECT rolname FROM pg_roles
                      WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
                FOREACH kind IN ARRAY ARRAY['TABLES', 'SEQUENCES', 'FUNCTIONS'] LOOP
                    EXECUTE format('REVOKE ALL ON ALL %s IN SCHEMA public FROM %I', kind, r);
                    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public'
                                   ' REVOKE ALL ON %s FROM %I', kind, r);
                END LOOP;
            END LOOP;
        END $$;

        GRANT SELECT, INSERT ON
            users, counterparties, accounts, categories, transactions, postings,
            recurring_rules, idempotency_keys TO parity_api;
        GRANT UPDATE ON
            counterparties, accounts, categories, transactions, recurring_rules,
            idempotency_keys TO parity_api;
        GRANT UPDATE (display_name, timezone) ON users TO parity_api;
        GRANT DELETE ON idempotency_keys TO parity_api;
        GRANT SELECT, UPDATE (identity_deleted_at) ON account_deletions TO parity_api;
        GRANT EXECUTE ON FUNCTION delete_account(text) TO parity_api;
    """)


def downgrade() -> None:
    # In this database only; the role itself may be in use by others on the server. Not DROP
    # OWNED: a hosted database's owner is no superuser and may not run it for another role.
    op.execute("""
        REVOKE ALL ON ALL TABLES IN SCHEMA public FROM parity_api;
        REVOKE ALL ON FUNCTION delete_account(text) FROM parity_api;
        REVOKE ALL ON SCHEMA public FROM parity_api;
        DO $$ BEGIN
            EXECUTE format('GRANT TEMPORARY ON DATABASE %I TO PUBLIC', current_database());
        END $$;
    """)
