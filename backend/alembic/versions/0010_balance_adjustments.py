"""The `adjustment` template and the link from one to the entry it offsets (D-112).

An adjustment moves a cash, bank or card balance against `opening`: "match my bank", or, when
linked by offset_of_id, the exact reverse of an entry already counted in a typed balance.

Downgrade drops the column, its constraints and index. Postgres cannot drop an enum value, so
`adjustment` stays in transaction_template and any adjustment rows stay, now unlinked; upgrade
tolerates the value already being there. The new value cannot be used as an enum literal in the
transaction that adds it, so the CHECK compares template::text.

Revision ID: 0010
Revises: 0009
Create Date: 2026-12-25
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0010"
down_revision: str | None = "0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _facts_fixed(extra: str) -> str:
    """0003's function, with `extra` columns that never change either."""
    new, old = (
        ", ".join(
            f"{row}.{c}"
            for c in (
                "id",
                "user_id",
                "template",
                "occurred_on",
                "refund_of_id",
                "created_at",
                *extra.split(),
            )
        )
        for row in ("NEW", "OLD")
    )
    return f"""
        CREATE OR REPLACE FUNCTION transactions_facts_fixed() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
            IF ({new})
               IS DISTINCT FROM
               ({old}) THEN
                RAISE EXCEPTION 'R-14: transaction % can only change memo, method and '
                    'category; void it and re-enter', OLD.id
                    USING ERRCODE = 'check_violation';
            END IF;
            IF OLD.voided_at IS NOT NULL AND NEW.voided_at IS DISTINCT FROM OLD.voided_at THEN
                RAISE EXCEPTION 'R-15: transaction % is void, and a void is final', OLD.id
                    USING ERRCODE = 'check_violation';
            END IF;
            RETURN NEW;
        END $$;
    """


def upgrade() -> None:
    op.execute("ALTER TYPE transaction_template ADD VALUE IF NOT EXISTS 'adjustment'")
    op.execute("""
        ALTER TABLE transactions
            ADD COLUMN offset_of_id uuid,
            ADD CONSTRAINT i6_transactions_offset_same_user
                FOREIGN KEY (offset_of_id, user_id) REFERENCES transactions (id, user_id),
            ADD CONSTRAINT transactions_offset_only_on_adjustment
                CHECK (offset_of_id IS NULL OR template::text = 'adjustment');
        CREATE INDEX transactions_offset_of_id_idx ON transactions (offset_of_id)
            WHERE offset_of_id IS NOT NULL;
    """)
    op.execute(_facts_fixed("offset_of_id"))


def downgrade() -> None:
    op.execute(_facts_fixed(""))
    op.execute("ALTER TABLE transactions DROP COLUMN offset_of_id")  # takes its constraints too
