"""Before payday (D-127). Today is 2026-01-20; the usual job (tests/test_wage.py) is paid on
2026-02-06 for Jan 5 to 18. 10 h at $15.01 = $150.10, less 12.50% ($18.76) = $131.34."""

from typing import Any

from sqlalchemy import Engine

from tests.test_api import Caller
from tests.test_wage import Clock, clock, job, shift  # noqa: F401


def rule(me: Caller, name: str, amount: int, account: str, on: str, cadence: str) -> None:
    me.post(
        "/recurring",
        name=name,
        amount_minor=amount,
        funding_id=account,
        category_id=me.cat["Housing"],
        cadence=cadence,
        next_due_on=on,
    )


def on(me: Caller, day: str, template: str, amount: int, **ids: str) -> None:
    me.post(f"/transactions/{template}", amount_minor=amount, occurred_on=day, **ids)


def ahead(me: Caller) -> Any:
    return me.get("/wage/ahead")


def dues(got: Any) -> list[tuple[str, str, int | None]]:
    return [(d["name"], d["due_on"], d["amount"] and d["amount"]["minor"]) for d in got["due"]]


def test_nothing_without_a_job(me: Caller, clock: Clock) -> None:  # noqa: F811
    me.account("Bank", "bank", opening=5000)
    assert ahead(me) is None


def test_what_is_due_by_payday(me: Caller, clock: Clock) -> None:  # noqa: F811
    pid, bank = job(me)
    shift(me, pid, "2026-01-06", "10.00")
    on(me, "2026-01-02", "income", 100000, dest_id=bank, category_id=me.cat["Salary"])
    card = me.account("Visa", "credit_card")

    rule(me, "Rent", 60000, bank, "2026-02-06", "monthly")  # on payday itself: counts
    rule(me, "Bus", 1000, bank, "2026-01-22", "weekly")  # Jan 22, 29, Feb 5
    rule(me, "Gym", 2500, bank, "2026-02-07", "monthly")  # the day after: does not
    rule(me, "Late", 300, bank, "2025-11-15", "monthly")  # once as late, then Feb 15 is outside
    rule(me, "Films", 1500, card, "2026-01-25", "monthly")  # a card takes it

    got = ahead(me)
    assert (got["payday_on"], got["days_until_payday"], got["jobs"]) == ("2026-02-06", 17, ["Cafe"])
    assert got["pay"]["minor"] == 13134
    assert dues(got) == [
        ("Late", "2025-11-15", 300),
        ("Bus", "2026-01-22", 1000),
        ("Bus", "2026-01-29", 1000),
        ("Bus", "2026-02-05", 1000),
        ("Rent", "2026-02-06", 60000),
    ]
    assert got["due"][0]["days_until_due"] == -66
    assert got["in_hand"]["minor"] == 100000
    # 300 + 3 * 1000 + 60000
    assert (got["due_total"]["minor"], got["left"]["minor"]) == (63300, 36700)
    assert (got["unknown"], got["on_cards"]) == (0, 1)


def test_a_cards_bill_counts_once_and_an_unknown_one_says_so(
    me: Caller,
    clock: Clock,  # noqa: F811
) -> None:
    pid, bank = job(me)
    shift(me, pid, "2026-01-06", "10.00")
    known = me.account("Known", "credit_card", due_day=1, statement_day=10)
    unsure = me.account("Unsure", "credit_card", due_day=2)
    settled = me.account("Settled", "credit_card", due_day=3, statement_day=10)
    later = me.account("Later", "credit_card", due_day=10, statement_day=15)
    for card in (known, unsure, settled, later):
        on(me, "2026-01-08", "spend", 4000, funding_id=card, category_id=me.cat["Groceries"])
    # After the Jan 10 statement: on the next bill, not this one.
    on(me, "2026-01-12", "spend", 900, funding_id=known, category_id=me.cat["Groceries"])
    for card, amount in ((known, 1500), (settled, 4000)):
        on(me, "2026-01-15", "card_payment", amount, funding_id=bank, card_id=card)
    got = ahead(me)
    assert dues(got) == [("Known", "2026-02-01", 2500), ("Unsure", "2026-02-02", None)]
    assert got["due"][0]["account_id"] == known
    # The bank paid 5500 it did not have, and 2500 more is due.
    assert (got["in_hand"]["minor"], got["left"]["minor"], got["unknown"]) == (-5500, -8000, 1)


def test_the_first_of_two_paydays_and_a_missed_one_is_not_ahead(
    me: Caller,
    clock: Clock,  # noqa: F811
) -> None:
    pid, _ = job(me)
    shift(me, pid, "2026-01-06", "10.00")
    weekly, _ = job(me, name="Kiosk", pay_frequency="weekly", payday_lag_days=0, holdback_periods=0)
    shift(me, weekly, "2026-01-06", "4.00")  # paid Jan 11, never confirmed
    got = ahead(me)
    # The Kiosk's week of Jan 19 is paid on Jan 25; nothing is logged in it yet.
    assert (got["payday_on"], got["jobs"], got["pay"]["minor"]) == ("2026-01-25", ["Kiosk"], 0)


def test_another_users_money_is_not_counted(
    me: Caller,
    clock: Clock,  # noqa: F811
    engine: Engine,
) -> None:
    them = Caller(me.api, engine)
    pid, bank = job(them)
    shift(them, pid, "2026-01-06", "10.00")
    rule(them, "Rent", 60000, bank, "2026-02-01", "monthly")
    assert ahead(me) is None
    job(me)
    got = ahead(me)
    assert (got["in_hand"]["minor"], got["due"], got["due_total"]["minor"]) == (0, [], 0)
