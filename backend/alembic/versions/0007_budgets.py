"""Budgets (CLAUDE.md §12): one monthly amount per expense category.

A budget is a plan, not a ledger row, so it may be hard deleted. delete_account() is replaced
to purge budgets too; downgrade puts the 0005 body back. CREATE OR REPLACE keeps the function's
owner and grants.

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-23
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0007"
down_revision: str | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _delete_account(purge_budgets: str) -> str:
    """0005's function, with `purge_budgets` run before the categories go."""
    return f"""
        CREATE OR REPLACE FUNCTION delete_account(p_auth_sub text) RETURNS void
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

            {purge_budgets}
            DELETE FROM recurring_rules WHERE user_id = uid;
            DELETE FROM transactions WHERE user_id = uid;
            DELETE FROM categories WHERE user_id = uid;
            DELETE FROM accounts WHERE user_id = uid;
            DELETE FROM counterparties WHERE user_id = uid;
            DELETE FROM idempotency_keys WHERE user_id = uid;
            DELETE FROM users WHERE id = uid;
        END $$;
    """


def upgrade() -> None:
    op.execute("""
        CREATE TABLE budgets (
            id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id       uuid NOT NULL REFERENCES users (id),
            category_id   uuid NOT NULL,
            period        text NOT NULL DEFAULT 'monthly',
            amount_minor  bigint NOT NULL,
            rollover      boolean NOT NULL DEFAULT false,
            starts_on     date NOT NULL,
            created_at    timestamptz NOT NULL DEFAULT now(),
            UNIQUE (id, user_id),
            UNIQUE (user_id, category_id),
            -- I6: the category is the same user's.
            CONSTRAINT i6_budget_category_same_user
                FOREIGN KEY (category_id, user_id) REFERENCES categories (id, user_id),
            CONSTRAINT budget_period_monthly CHECK (period = 'monthly'),
            CONSTRAINT budget_amount_positive CHECK (amount_minor > 0),
            CONSTRAINT budget_starts_on_first CHECK (extract(day FROM starts_on) = 1)
        );

        GRANT SELECT, INSERT, UPDATE, DELETE ON budgets TO parity_api;
    """)
    op.execute(_delete_account("DELETE FROM budgets WHERE user_id = uid;"))


def downgrade() -> None:
    op.execute(_delete_account(""))
    op.execute("DROP TABLE budgets;")
