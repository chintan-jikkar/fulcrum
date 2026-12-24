"""Budgets (CLAUDE.md §12). Expected figures are worked by hand in the comments."""

from datetime import date
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from app.services import figures
from tests.test_api import Caller


class Clock:
    """Stands in for figures.today, so months are fixed."""

    day = date(2026, 2, 10)


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> Clock:
    c = Clock()
    monkeypatch.setattr(figures, "today", lambda s, u: c.day)
    return c


def spend(me: Caller, template: str, bank: str, amount: int, on: str, category: str) -> str:
    out: str = me.post(
        f"/transactions/{template}",
        amount_minor=amount,
        occurred_on=on,
        funding_id=bank,
        category_id=category,
    )["id"]
    return out


def budget(me: Caller, amount: int, rollover: bool, category: str = "Groceries") -> Any:
    return me.post("/budgets", category_id=me.cat[category], amount_minor=amount, rollover=rollover)


def figures_of(me: Caller, month: str) -> tuple[int, int, int, int, int | None]:
    [b] = me.get(f"/budgets?month={month}")
    return (
        b["carry"]["minor"],
        b["available"]["minor"],
        b["spent"]["minor"],
        b["left"]["minor"],
        b["used_bps"],
    )


def history(me: Caller) -> None:
    """Groceries with a child: January 9999 (before the budget), February 4000 + 2000 - 500
    = 5500, March 13000, April nothing (one void), May 2500."""
    bank = me.account("Bank", "bank")
    food = me.cat["Groceries"]
    snacks = me.post("/categories", name="Snacks", kind="expense", parent_id=food)["id"]
    spend(me, "spend", bank, 9999, "2026-01-31", food)
    spend(me, "spend", bank, 4000, "2026-02-01", food)
    spend(me, "spend", bank, 2000, "2026-02-28", snacks)
    spend(me, "refund", bank, 500, "2026-02-15", food)
    spend(me, "spend", bank, 13000, "2026-03-31", food)
    voided = spend(me, "spend", bank, 700, "2026-04-02", food)
    assert me.post_raw(f"/transactions/{voided}/void").status_code == 200
    spend(me, "spend", bank, 2500, "2026-05-31", food)  # later this month: counted (summary)


def test_rollover_carries_both_ways(me: Caller, clock: Clock) -> None:
    history(me)
    made = budget(me, 10000, True)
    assert (made["starts_on"], made["category_name"]) == ("2026-02-01", "Groceries")
    assert made["amount"] == {"minor": 10000, "display": "$100.00"}
    clock.day = date(2026, 5, 15)

    assert figures_of(me, "2026-02") == (0, 10000, 5500, 4500, 5500)
    # 13000 / 14500 = 8965.52 bps
    assert figures_of(me, "2026-03") == (4500, 14500, 13000, 1500, 8966)
    assert figures_of(me, "2026-04") == (1500, 11500, 0, 11500, 0)
    # 2500 / 21500 = 1162.79 bps
    assert figures_of(me, "2026-05") == (11500, 21500, 2500, 19000, 1163)
    assert me.get("/budgets") == me.get("/budgets?month=2026-05")
    assert me.get("/budgets?month=2026-01") == []  # before starts_on


def test_the_current_amount_applies_to_every_month_and_rollover_can_be_turned_off(
    me: Caller, clock: Clock
) -> None:
    history(me)
    made = budget(me, 10000, True)
    clock.day = date(2026, 5, 15)

    r = me.post_raw(f"/budgets/{made['id']}", amount_minor=20000)

    assert r.status_code == 200, r.text
    # carry 3 * 20000 - 18500 = 41500; 2500 / 61500 = 406.5 bps
    assert figures_of(me, "2026-05") == (41500, 61500, 2500, 59000, 407)
    assert r.json()["carry"]["minor"] == 41500
    assert me.post_raw(f"/budgets/{made['id']}", rollover=False).status_code == 200
    assert figures_of(me, "2026-05") == (0, 20000, 2500, 17500, 1250)


def test_overspending_carries_as_negative_and_leaves_no_percentage(
    me: Caller, clock: Clock
) -> None:
    bank = me.account("Bank", "bank")
    budget(me, 1000, True)
    spend(me, "spend", bank, 3000, "2026-02-05", me.cat["Groceries"])
    clock.day = date(2026, 3, 1)

    assert figures_of(me, "2026-03") == (-2000, -1000, 0, -1000, None)


def test_used_rounds_half_up_and_refunds_never_make_it_negative(me: Caller, clock: Clock) -> None:
    bank = me.account("Bank", "bank")
    budget(me, 800, False)
    budget(me, 800, False, "Eating out")
    spend(me, "spend", bank, 1, "2026-02-05", me.cat["Groceries"])  # 12.5 bps
    spend(me, "refund", bank, 100, "2026-02-05", me.cat["Eating out"])

    got = {b["category_name"]: (b["spent"]["minor"], b["used_bps"]) for b in me.get("/budgets")}

    assert got == {"Groceries": (1, 13), "Eating out": (-100, 0)}


@pytest.mark.parametrize("month", ["2026-03", "2026-13", "2026-2", "0000-01", "soon"])
def test_future_and_malformed_months_are_refused(me: Caller, clock: Clock, month: str) -> None:
    r = me.api.get(f"/budgets?month={month}", headers={"X-Test-User": str(me.uid)})
    assert r.status_code == 422, r.text


def test_refused_budgets(me: Caller) -> None:
    food = me.cat["Groceries"]
    old = me.post("/categories", name="Old", kind="expense")["id"]
    assert me.post_raw(f"/categories/{old}/archive").status_code == 200
    bad: list[dict[str, Any]] = [
        {"category_id": food, "amount_minor": 0},
        {"category_id": food, "amount_minor": 2**63},
        {"category_id": food, "amount_minor": "5"},
        {"category_id": food, "amount_minor": 5, "period": "weekly"},
        {"category_id": me.cat["Salary"], "amount_minor": 5},
        {"category_id": old, "amount_minor": 5},
    ]
    for body in bad:
        assert me.post_raw("/budgets", **body).status_code == 422, body
    assert me.get("/budgets") == []

    budget(me, 500, False)
    again = me.post_raw("/budgets", category_id=food, amount_minor=600)
    assert (again.status_code, again.json()["code"]) == (409, "conflict")


def test_delete_frees_the_category(me: Caller) -> None:
    made = budget(me, 500, False)

    r = me.post_raw(f"/budgets/{made['id']}/delete")

    assert (r.status_code, r.json()) == (200, {"deleted": True})
    assert me.get("/budgets") == []
    assert me.post_raw(f"/budgets/{made['id']}/delete").status_code == 404
    budget(me, 600, False)


def test_another_tenants_budget_and_category_are_404(
    me: Caller, api: TestClient, engine: Engine
) -> None:
    them = Caller(api, engine)
    theirs = budget(them, 500, False)

    assert me.post_raw(f"/budgets/{theirs['id']}", amount_minor=1).status_code == 404
    assert me.post_raw(f"/budgets/{theirs['id']}/delete").status_code == 404
    r = me.post_raw("/budgets", category_id=them.cat["Groceries"], amount_minor=100)
    assert r.status_code == 404
    assert me.get("/budgets") == []
    assert them.get("/budgets")[0]["amount"]["minor"] == 500
