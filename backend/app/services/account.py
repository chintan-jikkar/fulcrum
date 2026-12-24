"""Export and deletion of everything a user owns (CLAUDE.md §7)."""

import csv
import io
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select, text, update
from sqlalchemy.orm import Session, aliased

from app.config import APP_SLUG
from app.db import Base
from app.models.ledger import Account, AccountDeletion, Category, Posting, Transaction, User


def export(session: Session, user_id: uuid.UUID) -> dict[str, Any]:
    """Every row the user owns, by table, amounts in minor units. Tables come from the models,
    so a new one with a user_id is included without a change here."""
    out: dict[str, Any] = {
        "format": f"{APP_SLUG}-export",
        "version": 1,
        "exported_at": datetime.now(UTC),
        "user": dict(
            session.execute(select(User.__table__).where(User.id == user_id)).mappings().one()
        ),
    }
    for table in Base.metadata.sorted_tables:
        if "user_id" in table.c:
            q = select(table).where(table.c.user_id == user_id).order_by(*table.primary_key)
            out[table.name] = [dict(row) for row in session.execute(q).mappings()]
    return out


def csv_text(value: str) -> str:
    """User text for a CSV cell. A spreadsheet runs a cell that starts like a formula, so those
    get a leading apostrophe, which it shows as plain text (OWASP, CSV injection)."""
    if value[:1] in ("\t", "\r", "\n") or value.lstrip()[:1] in tuple("=+-@＝＋－＠"):
        return "'" + value
    return value


CSV_COLUMNS = [
    "date", "type", "amount", "currency", "from_account", "to_account", "category",
    "method", "memo", "voided_at", "refund_of", "id",
]  # fmt: skip


def transactions_csv(session: Session, user_id: uuid.UUID) -> str:
    """One line per transaction, oldest first, voided ones included. Money moves from the credit
    leg to the debit leg; `amount` is always positive. Relies on I2 (exactly two postings)."""
    debit, credit = aliased(Posting), aliased(Posting)
    source, dest = aliased(Account), aliased(Account)
    q = (
        select(Transaction, debit.amount_minor, dest.currency, source.name, dest.name)
        .add_columns(Category.name)
        .join(debit, (debit.transaction_id == Transaction.id) & (debit.amount_minor > 0))
        .join(credit, (credit.transaction_id == Transaction.id) & (credit.amount_minor < 0))
        .join(dest, dest.id == debit.account_id)
        .join(source, source.id == credit.account_id)
        .outerjoin(Category, Category.id == Transaction.category_id)
        .where(Transaction.user_id == user_id)
        .order_by(Transaction.occurred_on, Transaction.created_at, Transaction.id)
    )
    buf = io.StringIO()
    out = csv.writer(buf, quoting=csv.QUOTE_ALL)
    out.writerow(CSV_COLUMNS)
    for t, minor, currency, from_name, to_name, category in session.execute(q):
        out.writerow(
            [
                t.occurred_on.isoformat(),
                t.template.value,
                f"{minor // 100}.{minor % 100:02d}",
                currency,
                csv_text(from_name),
                csv_text(to_name),
                csv_text(category or ""),
                t.method.value if t.method else "",
                csv_text(t.memo),
                t.voided_at.astimezone(UTC).isoformat() if t.voided_at else "",
                t.refund_of_id or "",
                t.id,
            ]
        )
    return buf.getvalue()


def delete(session: Session, auth_sub: str) -> bool:
    """Remove every row of this login's user (migration 0005). The caller commits. Returns
    whether the login at the provider was already confirmed deleted. Safe to repeat."""
    session.execute(text("SELECT delete_account(:sub)"), {"sub": auth_sub})
    row = session.get_one(AccountDeletion, auth_sub)
    return row.identity_deleted_at is not None


def identity_deleted(session: Session, auth_sub: str) -> None:
    """Record that the provider confirmed the login is gone. The caller commits."""
    session.execute(
        update(AccountDeletion)
        .where(AccountDeletion.auth_sub == auth_sub)
        .values(identity_deleted_at=func.now())
    )
