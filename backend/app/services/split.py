"""Splitting a bill between you and friends (D-078).

A bill of `total` cents has shared items, each split by units ("12 cases of water: 2 for Tara,
3 for Avi, the rest mine"). One item may be "the rest of the bill"; without one, everything not
in a shared item is yours. Your share becomes a `spend`; each friend's share becomes a `lend` on the same funding account (CLAUDE.md §4 notes:
that is how bill-splitting works), so only your share counts as spending.

Rounding: a friend's share of an item is rounded down to the cent, and the payer keeps the
leftover cents, so a friend is never charged a cent more than their units, and the shares
always add up to the bill exactly. All integer arithmetic (§6).
"""

import uuid
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from typing import Any

from sqlalchemy.orm import Session

from app.models.ledger import Category, PaymentMethod, Transaction, TransactionTemplate
from app.money import display
from app.services import ledger
from app.services.ledger import RuleViolation


@dataclass(frozen=True)
class Item:
    amount_minor: int | None  # None: the rest of the bill, total minus the other items
    my_units: int
    units: Mapping[Any, int]  # friend (a counterparty id; any key in tests) -> their units


def allocate(total: int, items: Sequence[Item]) -> tuple[int, dict[Any, int]]:
    """(my share, each friend's share) in cents, friends in first-seen order."""
    if type(total) is not int or total <= 0:
        raise RuleViolation("split", "the bill must be a positive amount")
    if not items:
        raise RuleViolation("split", "add at least one shared item")
    given = [i.amount_minor for i in items if i.amount_minor is not None]
    if any(type(n) is not int or n <= 0 for n in given):
        raise RuleViolation("split", "each item needs a positive amount")
    rests = len(items) - len(given)
    if rests > 1:
        raise RuleViolation("split", 'only one item can be "the rest of the bill"')
    rest = total - sum(given)
    if rests and rest <= 0:
        raise RuleViolation("split", "there is nothing left for the rest of the bill")
    if rest < 0:
        raise RuleViolation("split", "the shared items cost more than the bill")
    theirs: dict[Any, int] = {}
    for item in items:
        counts = [item.my_units, *item.units.values()]
        if any(type(n) is not int or n < 0 for n in counts) or any(
            n <= 0 for n in item.units.values()
        ):
            raise RuleViolation("split", "units must be whole numbers, at least 1 for a friend")
        whole = sum(counts)
        if not whole:
            raise RuleViolation("split", "each item needs someone who had it")
        amount = rest if item.amount_minor is None else item.amount_minor
        for friend, n in item.units.items():
            theirs[friend] = theirs.get(friend, 0) + amount * n // whole
    if not theirs:
        raise RuleViolation("split", "a split needs at least one friend")
    return total - sum(theirs.values()), theirs


def split(
    session: Session,
    user_id: uuid.UUID,
    *,
    amount_minor: int,
    occurred_on: date,
    funding_id: uuid.UUID,
    category_id: uuid.UUID,
    items: Sequence[Item],
    memo: str = "",
    method: PaymentMethod | None = None,
) -> list[Transaction]:
    """Write the split in the caller's transaction: my spend (if I have a share), then a lend
    per friend. Any failure rolls the whole split back."""
    mine, theirs = allocate(amount_minor, items)
    written = []
    if mine > 0:
        written.append(
            ledger.spend(
                session,
                user_id,
                funding_id=funding_id,
                amount_minor=mine,
                category_id=category_id,
                occurred_on=occurred_on,
                memo=memo,
                method=method,
            )
        )
    for person, share in theirs.items():
        if share > 0:
            written.append(
                ledger.lend(
                    session,
                    user_id,
                    counterparty_id=person,
                    funding_id=funding_id,
                    amount_minor=share,
                    occurred_on=occurred_on,
                    memo=memo,
                    method=method,
                )
            )
    return written


# One receipt across several categories: one ordinary spend per part, no new shape in the books.


def parts(total: int, amounts: Sequence[int | None]) -> list[int]:
    """Each part in cents, adding up to `total` exactly. At most one None: "the rest"."""
    if len(amounts) < 2:
        raise RuleViolation("receipt", "a receipt needs at least two parts")
    given = [n for n in amounts if n is not None]
    if any(type(n) is not int or n <= 0 for n in given):
        raise RuleViolation("receipt", "each part needs a positive amount")
    rests = len(amounts) - len(given)
    if rests > 1:
        raise RuleViolation("receipt", 'only one part can be "the rest"')
    rest = total - sum(given)
    if not rests and rest:
        raise RuleViolation(
            "receipt",
            f"the parts add up to {display(sum(given))}, but the receipt is {display(total)}",
        )
    if rest < 0:
        raise RuleViolation("receipt", "the parts add up to more than the receipt")
    if rests and not rest:
        raise RuleViolation("receipt", "there is nothing left for the last part")
    return [rest if n is None else n for n in amounts]


def receipt_categories(
    session: Session, user_id: uuid.UUID, ids: Sequence[uuid.UUID]
) -> list[Category]:
    """The parts' categories, checked as a spend would check them, so a preview refuses what
    saving would."""
    if len(set(ids)) != len(ids):
        raise RuleViolation("receipt", "a category appears twice; put it in one part")
    return [ledger._category(session, user_id, i, TransactionTemplate.spend) for i in ids]


def receipt(
    session: Session,
    user_id: uuid.UUID,
    *,
    amount_minor: int,
    occurred_on: date,
    funding_id: uuid.UUID,
    lines: Sequence[tuple[uuid.UUID, int | None]],  # (category, amount or "the rest")
    memo: str = "",
    method: PaymentMethod | None = None,
) -> list[Transaction]:
    """Write the receipt in the caller's transaction, a spend per part. Any failure rolls the
    whole receipt back."""
    amounts = parts(amount_minor, [n for _, n in lines])
    return [
        ledger.spend(
            session,
            user_id,
            funding_id=funding_id,
            amount_minor=amount,
            category_id=category_id,
            occurred_on=occurred_on,
            memo=memo,
            method=method,
        )
        for (category_id, _), amount in zip(lines, amounts, strict=True)
    ]
