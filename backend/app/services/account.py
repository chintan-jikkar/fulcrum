"""Export and deletion of everything a user owns (CLAUDE.md §7)."""

import csv
import io
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select, text, update
from sqlalchemy.orm import Session, aliased

from app import xlsx
from app.config import APP_SLUG
from app.db import Base
from app.models.ledger import (
    Account,
    AccountDeletion,
    AccountKind,
    AccountSubtype,
    Budget,
    Category,
    Counterparty,
    Payday,
    Posting,
    RecurringRule,
    ShiftLog,
    Transaction,
    User,
    WageProfile,
)
from app.services import figures
from app.xlsx import Cents, Sheet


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


def _transaction_rows(session: Session, user_id: uuid.UUID) -> list[tuple[Any, ...]]:
    """(transaction, cents, currency, from, to, category), oldest first, voided ones included.
    Money moves from the credit leg to the debit leg; cents is always positive. Relies on I2
    (exactly two postings)."""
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
    return [tuple(row) for row in session.execute(q)]


def transactions_csv(session: Session, user_id: uuid.UUID) -> str:
    """One line per transaction."""
    buf = io.StringIO()
    out = csv.writer(buf, quoting=csv.QUOTE_ALL)
    out.writerow(CSV_COLUMNS)
    for t, minor, currency, from_name, to_name, category in _transaction_rows(session, user_id):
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


def workbook(session: Session, user_id: uuid.UUID) -> bytes:
    """The book as a spreadsheet, for reading and moving to other apps (D-104). Not restorable."""

    def every(model: Any, *order: Any) -> list[Any]:
        q = select(model).where(model.user_id == user_id).order_by(*order, model.id)
        return list(session.scalars(q))

    accounts = every(Account, Account.name)
    names = {a.id: a.name for a in accounts}
    categories = {c.id: c.name for c in every(Category)}
    people = every(Counterparty, Counterparty.name)
    jobs = {p.id: p for p in every(WageProfile)}
    voided = {t.id for t in every(Transaction) if t.voided_at}
    raw = figures.balances(session, user_id)
    positions = figures.friend_positions(session, user_id)
    order = list(AccountSubtype)
    transactions = [
        [
            t.occurred_on, t.template.value, Cents(minor), currency, from_name, to_name,
            category or "", t.method.value if t.method else "", t.memo, t.voided_at,
            str(t.refund_of_id or ""), str(t.id),
        ]
        for t, minor, currency, from_name, to_name, category
        in _transaction_rows(session, user_id)
    ]  # fmt: skip
    sheets = [
        Sheet(
            "Accounts",
            ["name", "type", "currency", "balance", "archived"],
            [
                [
                    a.name,
                    a.subtype.value,
                    a.currency,
                    # What the app shows: an asset's balance, or what a liability owes.
                    Cents(-raw[a.id] if a.kind is AccountKind.LIABILITY else raw[a.id]),
                    not a.is_active,
                ]
                for a in sorted(accounts, key=lambda a: order.index(a.subtype))
                if a.kind is not AccountKind.EXTERNAL
            ],
        ),
        Sheet("Transactions", CSV_COLUMNS, transactions),
        Sheet(
            "People",
            ["name", "contact", "position (positive: they owe you)"],
            [[p.name, p.contact, Cents(positions[p.id])] for p in people],
        ),
        Sheet(
            "Budgets",
            ["category", "monthly amount", "rollover", "starts on"],
            [
                [categories[b.category_id], Cents(b.amount_minor), b.rollover, b.starts_on]
                for b in every(Budget, Budget.created_at)
            ],
        ),
        Sheet(
            "Subscriptions",
            [
                "name",
                "amount",
                "paid from",
                "category",
                "cadence",
                "next due",
                "remind days before",
                "active",
            ],
            [
                [
                    r.name,
                    Cents(r.amount_minor),
                    names[r.funding_id],
                    categories[r.category_id],
                    r.cadence.value,
                    r.next_due_on,
                    r.remind_days,
                    r.is_active,
                ]
                for r in every(RecurringRule, RecurringRule.next_due_on)
            ],
        ),  # fmt: skip
        Sheet(
            "Shifts",
            ["job", "date", "hours", "hourly rate", "note"],
            [
                [
                    jobs[x.profile_id].name,
                    x.worked_on,
                    x.hours,
                    Cents(x.rate_override_minor or jobs[x.profile_id].hourly_rate_minor),
                    x.note,
                ]
                for x in every(ShiftLog, ShiftLog.worked_on)
            ],
        ),
        Sheet(
            "Paydays",
            [
                "job",
                "period start",
                "period end",
                "payday",
                "projected gross",
                "projected net",
                "received",
                "income voided",
            ],
            [
                [
                    jobs[d.profile_id].name,
                    d.period_start,
                    d.period_end,
                    d.projected_on,
                    Cents(d.projected_gross_minor),
                    Cents(d.projected_net_minor),
                    Cents(d.actual_minor),
                    d.transaction_id in voided,
                ]
                for d in every(Payday, Payday.period_start)
            ],
        ),  # fmt: skip
    ]
    return xlsx.write(sheets)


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
