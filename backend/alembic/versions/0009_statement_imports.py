"""Statement import (docs/IMPORT.md, D-101): staged statements and their rows.

Drafts, not ledger rows, so they are hard deleted on discard and after 7 days. delete_account()
is replaced to purge them; downgrade puts the 0008 body back.

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-25
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0009"
down_revision: str | None = "0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _delete_account(purge_imports: str) -> str:
    """0008's function, with `purge_imports` run while the rows it points at still exist."""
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

            {purge_imports}
            DELETE FROM paydays WHERE user_id = uid;
            DELETE FROM shift_logs WHERE user_id = uid;
            DELETE FROM wage_profiles WHERE user_id = uid;
            DELETE FROM budgets WHERE user_id = uid;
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
        CREATE TABLE statement_imports (
            id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id       uuid NOT NULL REFERENCES users (id),
            account_id    uuid NOT NULL,
            source        text NOT NULL,
            unread_lines  integer NOT NULL,
            committed_at  timestamptz,
            created_at    timestamptz NOT NULL DEFAULT now(),
            UNIQUE (id, user_id),
            -- I6: the account is the same user's.
            CONSTRAINT i6_import_account_same_user
                FOREIGN KEY (account_id, user_id) REFERENCES accounts (id, user_id),
            CONSTRAINT import_source CHECK (source IN ('csv', 'pdf')),
            CONSTRAINT import_unread CHECK (unread_lines >= 0)
        );
        CREATE INDEX statement_imports_user ON statement_imports (user_id, created_at);

        CREATE TABLE statement_rows (
            id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id           uuid NOT NULL REFERENCES users (id),
            import_id         uuid NOT NULL,
            position          integer NOT NULL,
            occurred_on       date NOT NULL,
            amount_minor      bigint NOT NULL,
            description       text NOT NULL,
            template          transaction_template NOT NULL,
            category_id       uuid,
            other_account_id  uuid,
            counterparty_id   uuid,
            include           boolean,
            transaction_id    uuid,
            UNIQUE (import_id, position),
            CONSTRAINT i6_row_import_same_user
                FOREIGN KEY (import_id, user_id)
                REFERENCES statement_imports (id, user_id) ON DELETE CASCADE,
            CONSTRAINT i6_row_category_same_user
                FOREIGN KEY (category_id, user_id) REFERENCES categories (id, user_id),
            CONSTRAINT i6_row_account_same_user
                FOREIGN KEY (other_account_id, user_id) REFERENCES accounts (id, user_id),
            CONSTRAINT i6_row_counterparty_same_user
                FOREIGN KEY (counterparty_id, user_id) REFERENCES counterparties (id, user_id),
            CONSTRAINT i6_row_transaction_same_user
                FOREIGN KEY (transaction_id, user_id) REFERENCES transactions (id, user_id),
            CONSTRAINT row_amount_not_zero CHECK (amount_minor <> 0)
        );

        CREATE INDEX statement_imports_account ON statement_imports (account_id);
        -- Deleting a parent looks its rows up by these. import_id leads the unique index.
        CREATE INDEX statement_rows_user ON statement_rows (user_id);
        CREATE INDEX statement_rows_category ON statement_rows (category_id);
        CREATE INDEX statement_rows_account ON statement_rows (other_account_id);
        CREATE INDEX statement_rows_counterparty ON statement_rows (counterparty_id);
        CREATE INDEX statement_rows_transaction ON statement_rows (transaction_id);

        GRANT SELECT, INSERT, UPDATE, DELETE ON statement_imports TO parity_api;
        GRANT SELECT, INSERT, UPDATE ON statement_rows TO parity_api;  -- deletes cascade
    """)
    op.execute(
        # Imports only, their rows cascading: the sweep locks in that order too.
        _delete_account("DELETE FROM statement_imports WHERE user_id = uid;")
    )


def downgrade() -> None:
    op.execute(_delete_account(""))
    op.execute("DROP TABLE statement_rows; DROP TABLE statement_imports;")
