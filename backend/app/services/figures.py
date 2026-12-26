"""The derived figures of CLAUDE.md §5: balances, net worth, credit, category totals, friends.

Read-only; the write path is ledger.py. Every figure replays postings of non-voided transactions
(§3.9) and caches nothing. Figures that take `as_of` default to today in the user's timezone
(D-013) and count transactions with occurred_on <= as_of. All arithmetic is on Python ints.
"""

import calendar
import uuid
from dataclasses import dataclass
from datetime import date, datetime
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.ledger import (
    Account,
    AccountKind,
    AccountSubtype,
    Category,
    CategoryKind,
    Counterparty,
    Posting,
    Transaction,
    TransactionTemplate,
    User,
)
from app.services.ledger import NotFound, RuleViolation

Sub = AccountSubtype


@dataclass(frozen=True)
class Credit:
    """One card, or the aggregate over cards with a limit. Without a limit, available and
    utilization are None."""

    limit_minor: int | None
    owed: int
    available: int | None
    utilization_bps: int | None


@dataclass(frozen=True)
class PeriodTotals:
    """by_category holds every category with a transaction in the period, plus its parent,
    whose total includes its children. Income categories are positive. expense and income
    count each transaction once."""

    by_category: dict[uuid.UUID, int]
    expense: int
    income: int


@dataclass(frozen=True)
class Bill:
    """What a card's next payment is for: owed when its statement closed, less payments since."""

    closed_on: date
    amount: int
    paid: int
    left: int


def today(session: Session, user_id: uuid.UUID) -> date:
    tz = session.scalars(select(User.timezone).where(User.id == user_id)).one()
    return datetime.now(ZoneInfo(tz)).date()


def _on_day(year: int, month: int, day: int) -> date:
    """That day of the month, or the month's last day when it is shorter."""
    return date(year, month, min(day, calendar.monthrange(year, month)[1]))


def next_due(today: date, due_day: int) -> date:
    """The next date a card is due, today included. A month shorter than due_day uses its last
    day (due on the 31st means Feb 28 in February)."""
    this = _on_day(today.year, today.month, due_day)
    if this >= today:
        return this
    return _on_day(today.year + today.month // 12, today.month % 12 + 1, due_day)


def statement_before(due: date, statement_day: int) -> date:
    """The last statement date before `due`: the one that payment is for."""
    this = _on_day(due.year, due.month, statement_day)
    if this < due:
        return this
    back = due.year * 12 + due.month - 2
    return _on_day(back // 12, back % 12 + 1, statement_day)


def card_bill(
    session: Session, user_id: uuid.UUID, card: Account, today: date, set_on: date | None
) -> Bill | None:
    """The bill behind the card's next payment (D-121). None when it cannot be known: no due or
    statement day, the statement has not closed, or the balance was typed after it closed.

    Only card payments count as paid; a refund may not count with the bank, so it does not here.
    It can still lower `left`, which is never more than what is owed now."""
    due_day, statement_day = card.meta.get("due_day"), card.meta.get("statement_day")
    if due_day is None or statement_day is None:
        return None
    closed = statement_before(next_due(today, due_day), statement_day)
    if closed >= today or (set_on is not None and set_on > closed):
        return None
    amount = max(-balances(session, user_id, closed)[card.id], 0)
    owed_now = max(-balances(session, user_id, today)[card.id], 0)
    paid = int(
        session.scalar(
            select(func.coalesce(func.sum(Posting.amount_minor), 0))
            .join(Transaction, Transaction.id == Posting.transaction_id)
            .where(
                Posting.user_id == user_id,
                Posting.account_id == card.id,
                Transaction.template == TransactionTemplate.card_payment,
                Transaction.voided_at.is_(None),
                Transaction.occurred_on > closed,
                Transaction.occurred_on <= today,
            )
        )
        or 0
    )
    left = min(max(amount - paid, 0), owed_now)
    return Bill(closed_on=closed, amount=amount, paid=paid, left=left)


def _as_of(session: Session, user_id: uuid.UUID, as_of: date | None) -> date:
    if as_of is None:
        return today(session, user_id)
    if type(as_of) is not date:  # a datetime is a date subclass, and is not a valid as_of
        raise RuleViolation("as_of", f"must be a bare date, got {as_of!r}")
    return as_of


def _balances(
    session: Session, user_id: uuid.UUID, as_of: date | None
) -> list[tuple[Account, int]]:
    """Every account of the user with its raw balance at as_of, zero if it has no postings."""
    as_of = _as_of(session, user_id, as_of)
    sums = (
        select(Posting.account_id, func.sum(Posting.amount_minor).label("raw"))
        .join(Transaction, Transaction.id == Posting.transaction_id)
        .where(
            Posting.user_id == user_id,
            Transaction.voided_at.is_(None),
            Transaction.occurred_on <= as_of,
        )
        .group_by(Posting.account_id)
        .subquery()
    )
    q = (
        select(Account, func.coalesce(sums.c.raw, 0))
        .outerjoin(sums, sums.c.account_id == Account.id)
        .where(Account.user_id == user_id)
    )
    # Postgres returns SUM(bigint) as numeric; int() of that Decimal is exact.
    return [(acct, int(raw)) for acct, raw in session.execute(q)]


def balances(
    session: Session, user_id: uuid.UUID, as_of: date | None = None
) -> dict[uuid.UUID, int]:
    """Raw balance of every account (§3.9). Display: asset as is, liability owed is minus this."""
    return {acct.id: raw for acct, raw in _balances(session, user_id, as_of)}


def net_worth(session: Session, user_id: uuid.UUID, as_of: date | None = None) -> int:
    """Assets minus owed. Owed is minus the raw balance, so this is the sum of raw balances."""
    return sum(
        raw
        for acct, raw in _balances(session, user_id, as_of)
        if acct.kind is not AccountKind.EXTERNAL
    )


def net_worth_outside(session: Session, user_id: uuid.UUID, as_of: date | None = None) -> int:
    """The equivalent form, -(raw(world) + raw(opening)). P-4 checks the two always agree."""
    return -sum(
        raw for acct, raw in _balances(session, user_id, as_of) if acct.kind is AccountKind.EXTERNAL
    )


def net_worth_trend(
    session: Session, user_id: uuid.UUID, months: int = 12
) -> list[tuple[date, int]]:
    """(date, net worth) at each month end of the last `months` months, the last point being
    today. Starts no earlier than the month of the first live transaction up to today. One
    query summed per month and a running total; each point equals net_worth(as_of=date)."""
    if not 1 <= months <= 60:
        raise RuleViolation("months", f"must be 1 to 60, got {months}")
    now = today(session, user_id)
    month = func.date_trunc("month", Transaction.occurred_on)
    q = (
        select(month, func.sum(Posting.amount_minor))
        .join(Transaction, Transaction.id == Posting.transaction_id)
        .join(Account, Account.id == Posting.account_id)
        .where(
            Posting.user_id == user_id,
            Transaction.voided_at.is_(None),
            Transaction.occurred_on <= now,
            Account.kind != AccountKind.EXTERNAL,
        )
        .group_by(month)
    )
    # Months are numbered year * 12 + month - 1. Every transaction has an internal leg, so the
    # earliest month here is the month of the first transaction.
    changes = {d.year * 12 + d.month - 1: int(total) for d, total in session.execute(q)}
    if not changes:
        return []
    last = now.year * 12 + now.month - 1
    start = max(min(changes), last - months + 1)
    total = sum(n for m, n in changes.items() if m < start)
    points = []
    for m in range(start, last + 1):
        total += changes.get(m, 0)
        year, mon = m // 12, m % 12 + 1
        end = now if m == last else date(year, mon, calendar.monthrange(year, mon)[1])
        points.append((end, total))
    return points


def big_rise(before: int | None, now: int) -> bool:
    """Up at least $500 and at least 10% from the point before, and now above zero (D-116)."""
    if before is None or now <= 0:
        return False
    rise = now - before
    return rise >= 50000 and rise * 10 >= abs(before)


def utilization_bps(owed: int, limit_minor: int | None) -> int | None:
    """max(owed, 0) * 10000 / limit in basis points, rounded half up, in integers (D-014)."""
    if limit_minor is None:
        return None
    return (max(owed, 0) * 20000 + limit_minor) // (2 * limit_minor)


def credit(
    session: Session, user_id: uuid.UUID, as_of: date | None = None
) -> tuple[dict[uuid.UUID, Credit], Credit]:
    """Per active card, and the aggregate over active cards that have a limit. In the aggregate
    a card's credit balance lowers owed and raises available, but never offsets another card's
    utilization: utilization counts only what each card owes (D-052)."""
    cards: dict[uuid.UUID, Credit] = {}
    limit_sum = owed_sum = owed_positive = 0
    for acct, raw in _balances(session, user_id, as_of):
        if acct.subtype is not Sub.credit_card or not acct.is_active:
            continue
        owed, limit = -raw, acct.meta.get("limit_minor")
        cards[acct.id] = Credit(
            limit_minor=limit,
            owed=owed,
            available=None if limit is None else limit - owed,
            utilization_bps=utilization_bps(owed, limit),
        )
        if limit is not None:
            limit_sum += limit
            owed_sum += owed
            owed_positive += max(owed, 0)
    if not limit_sum:
        return cards, Credit(limit_minor=None, owed=0, available=None, utilization_bps=None)
    total = Credit(
        limit_minor=limit_sum,
        owed=owed_sum,
        available=limit_sum - owed_sum,
        utilization_bps=utilization_bps(owed_positive, limit_sum),
    )
    return cards, total


def category_totals(
    session: Session, user_id: uuid.UUID, *, start: date, end: date
) -> PeriodTotals:
    """Spend and income per category over [start, end], inclusive (§5): the world leg of each
    non-voided categorised transaction. Refunds carry a negative world leg, so they reduce
    spend. Transfers, payments, loans and openings have no category and cannot appear."""
    for name, value in (("start", start), ("end", end)):
        if type(value) is not date:
            raise RuleViolation("period", f"{name} must be a bare date, got {value!r}")
    if start > end:
        raise RuleViolation("period", f"start {start} is after end {end}")

    q = (
        select(Category, func.sum(Posting.amount_minor))
        .join(Transaction, Transaction.category_id == Category.id)
        .join(Posting, Posting.transaction_id == Transaction.id)
        .join(Account, Account.id == Posting.account_id)
        .where(
            Transaction.user_id == user_id,
            Transaction.voided_at.is_(None),
            Transaction.occurred_on.between(start, end),
            Account.subtype == Sub.world,
        )
        .group_by(Category.id)
    )
    totals = {CategoryKind.expense: 0, CategoryKind.income: 0}
    by_category: dict[uuid.UUID, int] = {}
    for cat, world in session.execute(q):
        n = int(world) if cat.kind is CategoryKind.expense else -int(world)
        totals[cat.kind] += n
        by_category[cat.id] = by_category.get(cat.id, 0) + n
        if cat.parent_id is not None:  # one level of nesting at most (§3.4)
            by_category[cat.parent_id] = by_category.get(cat.parent_id, 0) + n
    return PeriodTotals(
        by_category=by_category,
        expense=totals[CategoryKind.expense],
        income=totals[CategoryKind.income],
    )


def expense_by_memo(
    session: Session, user_id: uuid.UUID, *, start: date, end: date
) -> list[tuple[str, int]]:
    """(memo, amount) for each non-voided spend or refund in an expense category over
    [start, end]: the world leg, so a refund is negative. The summary groups these by brand."""
    q = (
        select(Transaction.memo, Posting.amount_minor)
        .join(Category, Category.id == Transaction.category_id)
        .join(Posting, Posting.transaction_id == Transaction.id)
        .join(Account, Account.id == Posting.account_id)
        .where(
            Transaction.user_id == user_id,
            Transaction.voided_at.is_(None),
            Transaction.occurred_on.between(start, end),
            Category.kind == CategoryKind.expense,
            Account.subtype == Sub.world,
        )
    )
    return [(memo, int(amount)) for memo, amount in session.execute(q)]


def friend_positions(
    session: Session, user_id: uuid.UUID, as_of: date | None = None
) -> dict[uuid.UUID, int]:
    """raw(receivable) + raw(payable) per counterparty (§5). Positive: they owe you."""
    q = select(Counterparty.id).where(Counterparty.user_id == user_id)
    positions = dict.fromkeys(session.scalars(q), 0)
    for acct, raw in _balances(session, user_id, as_of):
        if acct.counterparty_id is not None:
            positions[acct.counterparty_id] += raw
    return positions


@dataclass(frozen=True)
class FriendRow:
    """One transaction with a person: how it moved the position, and the position after it."""

    txn: Transaction
    change: int  # raw on the person's two accounts; positive: they owe you more
    position_after: int


def friend_ledger(
    session: Session, user_id: uuid.UUID, counterparty_id: uuid.UUID
) -> list[FriendRow]:
    """Every transaction touching a person's receivable or payable, oldest first, with a running
    position (§5 friend position, replayed). A voided one stays listed but moves nothing.
    Another user's person is NotFound (§7).
    ponytail: replays the whole history per request; fine for one person's handful of rows."""
    person = session.scalars(
        select(Counterparty.id).where(
            Counterparty.id == counterparty_id, Counterparty.user_id == user_id
        )
    ).one_or_none()
    if person is None:
        raise NotFound(f"counterparty {counterparty_id}")
    q = (
        select(Transaction, func.sum(Posting.amount_minor))
        .join(Posting, Posting.transaction_id == Transaction.id)
        .join(Account, Account.id == Posting.account_id)
        .where(
            Transaction.user_id == user_id,
            Posting.user_id == user_id,
            Account.counterparty_id == counterparty_id,
        )
        .group_by(Transaction.id)
        .order_by(Transaction.occurred_on, Transaction.created_at)
    )
    position, rows = 0, []
    for txn, total in session.execute(q):
        change = int(total)  # SUM over bigint comes back as Decimal; money stays int (§6)
        if txn.voided_at is None:
            position += change
        rows.append(FriendRow(txn=txn, change=change, position_after=position))
    return rows
