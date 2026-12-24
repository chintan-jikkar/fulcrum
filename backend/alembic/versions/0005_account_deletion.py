"""Account deletion (CLAUDE.md §7; D-015, D-036).

delete_account(auth_sub) is the only hard delete in the app. In the caller's one database
transaction it removes every row of that user and leaves one row in account_deletions, so the
provider's token, which stays valid until it expires, cannot start a new empty account.

It lifts I7 with the setting migration 0001 defined, for that user's rows only, and clears the
setting before it returns. It runs with its owner's rights (SECURITY DEFINER), so the API's own
role never needs DELETE on the ledger tables (migration 0006). All it can do is remove one whole
account, never a single posting.

A new table with a user_id must be added to the function. If it is forgotten, the foreign key to
users makes the whole deletion fail and roll back, and tests/test_account.py fails.

account_deletions has no user_id: the user is gone. identity_deleted_at stays null until the login
at the auth provider is confirmed deleted too; confirmed rows are dropped after 30 days, longer
than any token lives.

Revision ID: 0005
Revises: 0004
Create Date: 2026-12-23
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0005"
down_revision: str | None = "0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE account_deletions (
            auth_sub             text PRIMARY KEY,
            deleted_at           timestamptz NOT NULL DEFAULT now(),
            identity_deleted_at  timestamptz  -- null: the login at the provider may still exist
        );

        -- pg_temp last, so a temporary table cannot stand in for a real one.
        CREATE FUNCTION delete_account(p_auth_sub text) RETURNS void
        LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
        DECLARE
            uid uuid;
        BEGIN
            -- A login with no user row yet has nothing to lock, so its first request
            -- (provision_user) and this function meet on the login's name instead.
            PERFORM pg_advisory_xact_lock(hashtextextended(p_auth_sub, 0));

            DELETE FROM account_deletions WHERE identity_deleted_at < now() - interval '30 days';
            INSERT INTO account_deletions (auth_sub) VALUES (p_auth_sub) ON CONFLICT DO NOTHING;

            -- Waits for the user's writes in progress; later ones find no user.
            SELECT id INTO uid FROM users WHERE auth_sub = p_auth_sub FOR UPDATE;
            IF NOT FOUND THEN
                RETURN;
            END IF;

            PERFORM set_config('fulcrum.purge_user_id', uid::text, true);
            DELETE FROM postings WHERE user_id = uid;
            PERFORM set_config('fulcrum.purge_user_id', '', true);

            DELETE FROM recurring_rules WHERE user_id = uid;
            DELETE FROM transactions WHERE user_id = uid;
            DELETE FROM categories WHERE user_id = uid;
            DELETE FROM accounts WHERE user_id = uid;
            DELETE FROM counterparties WHERE user_id = uid;
            DELETE FROM idempotency_keys WHERE user_id = uid;
            DELETE FROM users WHERE id = uid;
        END $$;

        REVOKE EXECUTE ON FUNCTION delete_account(text) FROM PUBLIC;
    """)


def downgrade() -> None:
    op.execute("DROP FUNCTION delete_account(text); DROP TABLE account_deletions;")
