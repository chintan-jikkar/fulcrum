"""Cheque as a way of paying (D-119).

Downgrade changes nothing: Postgres cannot drop an enum value, and an entry may already use it.
Upgrade tolerates the value already being there.

Revision ID: 0011
Revises: 0010
Create Date: 2026-12-25
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0011"
down_revision: str | None = "0010"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("ALTER TYPE payment_method ADD VALUE IF NOT EXISTS 'cheque' BEFORE 'card'")


def downgrade() -> None:
    pass
