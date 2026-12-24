"""Monthly budgets per expense category (CLAUDE.md §12).

Spend is figures.category_totals, so children are included, refunds reduce it, and transfers,
card payments and loans cannot appear. Nothing is stored but the plan itself.
"""

import calendar
import uuid
from dataclasses import dataclass
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.models.ledger import Budget, TransactionTemplate
from app.services import figures, ledger
from app.services.ledger import MAX_MINOR, Conflict, NotFound, RuleViolation


@dataclass(frozen=True)
class Month:
    """One budget in one month, in minor units."""

    budget: Budget
    spent: int
    carry: int  # left over (or overspent, negative) from earlier months; 0 without rollover
    available: int  # amount + carry
    left: int  # available - spent
    used_bps: int | None  # None when nothing is available


def _check_amount(amount_minor: int) -> None:
    if type(amount_minor) is not int or not 0 < amount_minor <= MAX_MINOR:
        raise RuleViolation("budget", f"amount must be positive cents, got {amount_minor!r}")


def create(
    session: Session,
    user_id: uuid.UUID,
    *,
    category_id: uuid.UUID,
    amount_minor: int,
    rollover: bool = False,
) -> Budget:
    """One per category, starting this month in the user's timezone."""
    _check_amount(amount_minor)
    # The same test a spend's category passes: the user's own, expense, not archived.
    cat = ledger._category(session, user_id, category_id, TransactionTemplate.spend)
    new_id = session.scalar(
        insert(Budget)
        .values(
            user_id=user_id,
            category_id=cat.id,
            amount_minor=amount_minor,
            rollover=rollover,
            starts_on=figures.today(session, user_id).replace(day=1),
        )
        .on_conflict_do_nothing()
        .returning(Budget.id)
    )
    if new_id is None:
        raise Conflict(f"{cat.name!r} already has a budget")
    return session.get_one(Budget, new_id)


def get(session: Session, user_id: uuid.UUID, budget_id: uuid.UUID) -> Budget:
    """The user's budget, locked for the change. Another user's is NotFound (§7)."""
    budget = session.scalars(
        select(Budget).where(Budget.id == budget_id, Budget.user_id == user_id).with_for_update()
    ).one_or_none()
    if budget is None:
        raise NotFound(f"budget {budget_id}")
    return budget


def edit(
    session: Session,
    user_id: uuid.UUID,
    budget_id: uuid.UUID,
    *,
    amount_minor: int | None = None,
    rollover: bool | None = None,
) -> Budget:
    """The new amount applies to every month, past carry included."""
    budget = get(session, user_id, budget_id)
    if amount_minor is not None:
        _check_amount(amount_minor)
        budget.amount_minor = amount_minor
    if rollover is not None:
        budget.rollover = rollover
    session.flush()
    return budget


def delete(session: Session, user_id: uuid.UUID, budget_id: uuid.UUID) -> None:
    """A hard delete: a budget is a plan, not a ledger row."""
    session.delete(get(session, user_id, budget_id))
    session.flush()


def in_month(session: Session, user_id: uuid.UUID, budget: Budget, first: date) -> Month:
    """The budget's figures for the month starting `first`."""

    def spent_between(start: date, end: date) -> int:
        totals = figures.category_totals(session, user_id, start=start, end=end)
        return totals.by_category.get(budget.category_id, 0)

    # The whole month, as the summary counts it.
    last = first.replace(day=calendar.monthrange(first.year, first.month)[1])
    spent = spent_between(first, last)
    start = budget.starts_on
    before = (first.year - start.year) * 12 + first.month - start.month
    carry = 0
    if budget.rollover and before > 0:
        # Sum over months of (amount - spent) is amount * months - spend over the whole stretch.
        carry = budget.amount_minor * before - spent_between(start, first - timedelta(days=1))
    available = budget.amount_minor + carry
    return Month(
        budget=budget,
        spent=spent,
        carry=carry,
        available=available,
        left=available - spent,
        used_bps=figures.utilization_bps(spent, available) if available > 0 else None,
    )


def list_month(session: Session, user_id: uuid.UUID, month: date | None = None) -> list[Month]:
    """Every budget that had started by `month` (its first day; default this month). A future
    month is refused: nothing has been spent in it and its carry is not known yet.
    ponytail: two category_totals queries per budget; one grouped query if a user has many."""
    this = figures.today(session, user_id).replace(day=1)
    first = month or this
    if first > this:
        raise RuleViolation("month", f"{first:%Y-%m} has not started")
    q = select(Budget).where(Budget.user_id == user_id, Budget.starts_on <= first)
    q = q.order_by(Budget.created_at, Budget.id)
    return [in_month(session, user_id, b, first) for b in session.scalars(q)]
