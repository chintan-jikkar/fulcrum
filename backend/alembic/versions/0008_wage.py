"""Wage engine (CLAUDE.md §11): pay profiles, shift logs and confirmed paydays.

Only what the user entered or confirmed is stored; projections are computed on read. None of
these is a ledger table. delete_account() is replaced to purge them; downgrade puts the 0007
body back.

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-23
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0008"
down_revision: str | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _delete_account(purge_wage: str) -> str:
    """0007's function, with `purge_wage` run while the rows it points at still exist."""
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

            {purge_wage}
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
        CREATE TABLE wage_profiles (
            id                              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id                         uuid NOT NULL REFERENCES users (id),
            name                            text NOT NULL,
            hourly_rate_minor               bigint NOT NULL,
            pay_frequency                   text NOT NULL,
            period_anchor_date              date NOT NULL,
            payday_lag_days                 smallint NOT NULL,
            holdback_periods                smallint NOT NULL,
            withholding_bps                 integer NOT NULL,
            default_destination_account_id  uuid NOT NULL,
            category_id                     uuid NOT NULL,
            is_active                       boolean NOT NULL DEFAULT true,
            created_at                      timestamptz NOT NULL DEFAULT now(),
            UNIQUE (id, user_id),
            -- I6: the account and category are the same user's.
            CONSTRAINT i6_wage_account_same_user
                FOREIGN KEY (default_destination_account_id, user_id)
                REFERENCES accounts (id, user_id),
            CONSTRAINT i6_wage_category_same_user
                FOREIGN KEY (category_id, user_id) REFERENCES categories (id, user_id),
            CONSTRAINT wage_name_not_blank CHECK (btrim(name) <> ''),
            CONSTRAINT wage_rate_positive CHECK (hourly_rate_minor > 0),
            CONSTRAINT wage_frequency
                CHECK (pay_frequency IN ('weekly', 'biweekly', 'semimonthly')),
            CONSTRAINT wage_lag CHECK (payday_lag_days BETWEEN 0 AND 31),
            CONSTRAINT wage_holdback CHECK (holdback_periods BETWEEN 0 AND 4),
            CONSTRAINT wage_withholding CHECK (withholding_bps BETWEEN 0 AND 10000)
        );
        CREATE UNIQUE INDEX wage_profiles_name ON wage_profiles (user_id, lower(name));

        CREATE TABLE shift_logs (
            id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id              uuid NOT NULL REFERENCES users (id),
            profile_id           uuid NOT NULL,
            worked_on            date NOT NULL,
            hours                numeric(5,2) NOT NULL,
            rate_override_minor  bigint,
            note                 text NOT NULL DEFAULT '',
            created_at           timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT i6_shift_profile_same_user
                FOREIGN KEY (profile_id, user_id) REFERENCES wage_profiles (id, user_id),
            CONSTRAINT shift_hours CHECK (hours > 0 AND hours <= 24),
            CONSTRAINT shift_rate_positive CHECK (rate_override_minor > 0)
        );
        CREATE INDEX shift_logs_profile ON shift_logs (profile_id, worked_on);

        CREATE TABLE paydays (
            id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id                uuid NOT NULL REFERENCES users (id),
            profile_id             uuid NOT NULL,
            period_start           date NOT NULL,
            period_end             date NOT NULL,
            projected_on           date NOT NULL,
            projected_gross_minor  bigint NOT NULL,
            projected_net_minor    bigint NOT NULL,
            actual_minor           bigint NOT NULL,
            transaction_id         uuid NOT NULL,
            created_at             timestamptz NOT NULL DEFAULT now(),
            UNIQUE (profile_id, period_start),
            CONSTRAINT i6_payday_profile_same_user
                FOREIGN KEY (profile_id, user_id) REFERENCES wage_profiles (id, user_id),
            CONSTRAINT i6_payday_transaction_same_user
                FOREIGN KEY (transaction_id, user_id) REFERENCES transactions (id, user_id),
            CONSTRAINT payday_actual_positive CHECK (actual_minor > 0)
        );

        GRANT SELECT, INSERT, UPDATE ON wage_profiles, paydays TO parity_api;
        GRANT SELECT, INSERT, UPDATE, DELETE ON shift_logs TO parity_api;
    """)
    op.execute(
        _delete_account("""DELETE FROM paydays WHERE user_id = uid;
            DELETE FROM shift_logs WHERE user_id = uid;
            DELETE FROM wage_profiles WHERE user_id = uid;""")
    )


def downgrade() -> None:
    op.execute(_delete_account(""))
    op.execute("DROP TABLE paydays; DROP TABLE shift_logs; DROP TABLE wage_profiles;")
