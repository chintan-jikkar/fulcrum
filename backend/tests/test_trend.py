"""Net worth at each month end (A5), and totals between two dates. Worked by hand in the comments."""

from datetime import date
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from app.services import figures
from tests.test_api import Caller

TODAY = date(2026, 5, 15)


@pytest.fixture(autouse=True)
def clock(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(figures, "today", lambda s, u: TODAY)


def post(me: Caller, template: str, amount: int, on: str, **body: Any) -> str:
    path = f"/transactions/{template}"
    out: str = me.post(path, amount_minor=amount, occurred_on=on, **body)["id"]
    return out


def history(me: Caller) -> None:
    bank = me.account("Bank", "bank")
    card = me.account("Card", "credit_card")
    sam = me.post("/counterparties", name="Sam")["id"]
    food, salary = me.cat["Groceries"], me.cat["Salary"]
    # A void before everything must not start the series earlier.
    gone = post(me, "spend", 500, "2025-11-03", funding_id=bank, category_id=food)
    assert me.post_raw(f"/transactions/{gone}/void").status_code == 200
    post(me, "opening", 100000, "2026-01-10", account_id=bank)
    post(me, "opening", 20000, "2026-01-31", account_id=card)  # January: 80000
    post(me, "spend", 5000, "2026-02-01", funding_id=card, category_id=food)
    post(me, "card_payment", 10000, "2026-02-02", card_id=card, funding_id=bank)
    post(me, "income", 30000, "2026-02-28", dest_id=bank, category_id=salary)  # February: 105000
    # March: nothing, 105000
    wrong = post(me, "spend", 1000, "2026-04-01", funding_id=bank, category_id=food)
    assert me.post_raw(f"/transactions/{wrong}/void").status_code == 200
    post(me, "lend", 2000, "2026-04-02", counterparty_id=sam, funding_id=bank)
    post(me, "spend", 4000, "2026-04-30", funding_id=card, category_id=food)  # April: 101000
    post(me, "spend", 1000, "2026-05-15", funding_id=bank, category_id=food)  # today: 100000
    post(me, "income", 99999, "2026-05-16", dest_id=bank, category_id=salary)  # not yet


def points(me: Caller, query: str = "") -> list[tuple[str, int, int | None]]:
    return [
        (p["date"], p["net_worth"]["minor"], None if p["change"] is None else p["change"]["minor"])
        for p in me.get(f"/net-worth/trend{query}")
    ]


def test_each_month_end_then_today(me: Caller, engine: Engine) -> None:
    history(me)

    assert points(me) == [
        ("2026-01-31", 80000, None),
        ("2026-02-28", 105000, 25000),
        ("2026-03-31", 105000, 0),
        ("2026-04-30", 101000, -4000),
        ("2026-05-15", 100000, -1000),
    ]
    with Session(engine) as s:
        trend = figures.net_worth_trend(s, me.uid)
        assert trend == [(d, figures.net_worth(s, me.uid, d)) for d, _ in trend]


def test_the_window(me: Caller) -> None:
    history(me)

    assert points(me, "?months=2") == [
        ("2026-04-30", 101000, None),
        ("2026-05-15", 100000, -1000),
    ]
    assert points(me, "?months=1") == [("2026-05-15", 100000, None)]
    assert len(points(me, "?months=60")) == 5
    for bad in (0, 61):
        r = me.api.get(f"/net-worth/trend?months={bad}", headers={"X-Test-User": str(me.uid)})
        assert r.status_code == 422, r.text


def test_nothing_dated_up_to_today_means_no_points_and_tenants_stay_apart(
    me: Caller, api: TestClient, engine: Engine
) -> None:
    them = Caller(api, engine)
    history(them)
    bank = me.account("Bank", "bank")
    post(me, "opening", 100, "2026-06-01", account_id=bank)

    assert points(me) == []


@pytest.mark.parametrize(
    ("before", "now", "expected"),
    [
        (None, 1_000_000, False),  # the first point
        (500000, 550000, True),  # exactly 10% and exactly $500
        (500010, 550010, False),  # $500, just under 10%
        (100000, 150000, True),  # exactly $500
        (100000, 149999, False),  # just under $500
        (-200000, -100000, False),  # rose, still negative
        (-100000, 0, False),  # rose to zero
        (-100000, 1, True),
        (0, 50000, True),
        (200000, 100000, False),  # a fall
    ],
)
def test_big_rise(before: int | None, now: int, expected: bool) -> None:
    assert figures.big_rise(before, now) is expected


def test_the_trend_marks_big_rises(me: Caller) -> None:
    history(me)

    # January is the first point; February is +$250 (under $500).
    assert [p["big_rise"] for p in me.get("/net-worth/trend")] == [False] * 5
    bank = me.account("Savings", "bank")
    post(me, "opening", 60000, "2026-05-01", account_id=bank)  # May: 101000 -> 160000
    assert [p["big_rise"] for p in me.get("/net-worth/trend")] == [False] * 4 + [True]


def test_totals_between_two_dates(me: Caller, api: TestClient, engine: Engine) -> None:
    history(me)
    history(Caller(api, engine))  # someone else's, never counted

    def total(start: str, end: str) -> tuple[int, int, dict[str, int]]:
        t = me.get(f"/totals?start={start}&end={end}")
        by = {c["name"]: c["total"]["minor"] for c in t["categories"]}
        return t["expense"]["minor"], t["income"]["minor"], by

    # Feb 5000 + Apr 4000; the voids, the card payment and the loan are not in it.
    assert total("2026-02-01", "2026-04-30") == (9000, 30000, {"Groceries": 9000, "Salary": 30000})
    # Both ends count: Feb 1 is out, Feb 28 is in.
    assert total("2026-02-02", "2026-02-28") == (0, 30000, {"Salary": 30000})
    assert total("2026-03-01", "2026-03-31") == (0, 0, {})
    this_month = me.get("/totals?start=2026-05-01&end=2026-05-31")
    assert this_month == me.get("/summary")["month"]
    path = "/totals?start=2026-05-02&end=2026-05-01"
    r = me.api.get(path, headers={"X-Test-User": str(me.uid)})
    assert r.status_code == 422, r.text
