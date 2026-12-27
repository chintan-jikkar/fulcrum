"""Before payday (D-127): the next payday, what is due by then, and what is left of today's cash.

Derived on every read and never stored. It only knows the recurring payments and card bills the
user has set up, so it is not advice about what can be spent.
"""

import uuid
from datetime import date
from typing import NamedTuple

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.ledger import Account, AccountSubtype, RecurringRule
from app.services import figures, ledger, recurring, wage
from app.services.ledger import CASH_BANK


class Due(NamedTuple):
    name: str
    on: date
    amount: int | None  # None: a card is due and its bill is not known
    account_id: uuid.UUID | None  # the card; None for a recurring payment


class Ahead(NamedTuple):
    payday_on: date
    today: date
    pay: list[wage.Period]  # every job that pays that day
    in_hand: int  # active cash and bank accounts today
    due: list[Due]
    due_total: int  # of the amounts that are known
    on_cards: int  # recurring payments left out because a card takes them


def before_payday(session: Session, user_id: uuid.UUID) -> Ahead | None:
    """None without a payday to come. A payday that has passed unconfirmed is not one to come."""
    today = figures.today(session, user_id)
    coming = [
        p for p in wage.periods(session, user_id) if p.payday_on > today and p.status != "confirmed"
    ]
    if not coming:
        return None
    payday_on = min(p.payday_on for p in coming)
    raw = figures.balances(session, user_id)
    accounts = session.scalars(select(Account).where(Account.user_id == user_id)).all()
    own = {a.id for a in accounts if a.subtype in CASH_BANK}
    in_hand = sum(raw[a.id] for a in accounts if a.id in own and a.is_active)

    # What is due on payday itself counts: the pay may land after it is taken.
    due: list[Due] = []
    on_cards = 0
    rules = session.scalars(
        select(RecurringRule).where(RecurringRule.user_id == user_id, RecurringRule.is_active)
    )
    for r in rules:
        days = []
        day = r.next_due_on
        if day < today:  # late, once: older ones may simply not have been recorded
            days.append(day)
            while day < today:
                day = recurring.next_after(day, r.cadence, r.anchor_day)
        while day <= payday_on:
            days.append(day)
            day = recurring.next_after(day, r.cadence, r.anchor_day)
        if r.funding_id in own:
            due += [Due(r.name, d, r.amount_minor, None) for d in days]
        else:  # a card takes it, so it needs no cash before that card's own bill
            on_cards += len(days)

    typed = ledger.balance_set_on(session, user_id)
    for a in accounts:
        due_day = a.meta.get("due_day")
        if a.subtype is not AccountSubtype.credit_card or not a.is_active or due_day is None:
            continue
        on = figures.next_due(today, due_day)
        if on > payday_on or raw[a.id] >= 0:
            continue
        bill = figures.card_bill(session, user_id, a, today, typed.get(a.id))
        if bill is None or bill.left:
            due.append(Due(a.name, on, None if bill is None else bill.left, a.id))

    due.sort(key=lambda d: (d.on, d.name))
    return Ahead(
        payday_on=payday_on,
        today=today,
        pay=[p for p in coming if p.payday_on == payday_on],
        in_hand=in_hand,
        due=due,
        due_total=sum(d.amount or 0 for d in due),
        on_cards=on_cards,
    )
