"""Merging one category into another: everything filed under it moves, no posting changes."""

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.models.ledger import Posting
from tests.test_api import Caller


def _merge(me: Caller, source: str, into: str) -> Any:
    return me.post_raw(f"/categories/{source}/merge", into_id=into)


def _postings(engine: Engine, me: Caller) -> list[tuple[Any, ...]]:
    q = select(Posting.id, Posting.transaction_id, Posting.account_id, Posting.amount_minor)
    with Session(engine) as s:
        return [
            tuple(r) for r in s.execute(q.where(Posting.user_id == me.uid).order_by(Posting.id))
        ]


def _figures(me: Caller) -> tuple[Any, ...]:
    s = me.get("/summary")
    balances = {a["name"]: a["balance"]["minor"] for a in me.get("/accounts")}
    return balances, s["net_worth"], s["month"]["expense"], s["month"]["income"]


def _totals(me: Caller) -> dict[str, int]:
    return {c["id"]: c["total"]["minor"] for c in me.get("/summary")["month"]["categories"]}


def test_everything_moves_and_no_money_does(me: Caller, engine: Engine) -> None:
    wallet = me.account("Wallet", "cash", opening=100000)
    food, out = me.cat["Groceries"], me.cat["Eating out"]
    snacks = me.post("/categories", name="Snacks", kind="expense", parent_id=food)["id"]
    spend = me.txn("spend", 4000, funding_id=wallet, category_id=food)["id"]
    me.txn("refund", 1000, funding_id=wallet, refund_of_id=spend)
    gone = me.txn("spend", 700, funding_id=wallet, category_id=food)["id"]
    me.post_raw(f"/transactions/{gone}/void")
    me.txn("spend", 200, funding_id=wallet, category_id=snacks)
    me.txn("spend", 500, funding_id=wallet, category_id=out)
    me.post(
        "/recurring",
        name="Veg box",
        amount_minor=1500,
        funding_id=wallet,
        category_id=food,
        cadence="weekly",
        next_due_on=me.today.isoformat(),
    )
    me.post("/budgets", category_id=food, amount_minor=20000)
    before, postings, totals = _figures(me), _postings(engine, me), _totals(me)

    r = _merge(me, food, out)

    assert r.status_code == 200, r.text
    assert r.json()["id"] == out
    assert _figures(me) == before
    assert _postings(engine, me) == postings
    after = _totals(me)
    assert after[out] == totals[out] + totals[food]
    assert food not in after
    assert {t["category"]["id"] for t in me.get("/transactions") if t["category"]} == {out, snacks}
    cats = {c["id"]: c for c in me.get("/categories")}
    assert (cats[food]["is_archived"], cats[snacks]["parent_id"]) == (True, out)
    assert [x["category_id"] for x in me.get("/recurring")] == [out]
    assert [x["category_id"] for x in me.get("/budgets")] == [out]


def test_a_wage_profile_moves(me: Caller) -> None:
    bank = me.account("Bank", "bank")
    pay = me.cat["Salary"]
    other = me.cat["Other income"]
    me.post(
        "/wage/profiles",
        name="Cafe",
        hourly_rate_minor=1500,
        pay_frequency="weekly",
        period_anchor_date=me.today.isoformat(),
        default_destination_account_id=bank,
        category_id=pay,
    )

    assert _merge(me, pay, other).status_code == 200

    assert [p["category_id"] for p in me.get("/wage/profiles")] == [other]


def test_a_child_merges_into_its_parent(me: Caller) -> None:
    food = me.cat["Groceries"]
    snacks = me.post("/categories", name="Snacks", kind="expense", parent_id=food)["id"]

    assert _merge(me, snacks, food).status_code == 200


@pytest.mark.parametrize(
    "case",
    ["itself", "other kind", "archived target", "two budgets", "parent into child", "too deep"],
)
def test_bad_merges_change_nothing(me: Caller, case: str) -> None:
    food, out = me.cat["Groceries"], me.cat["Eating out"]
    snacks = me.post("/categories", name="Snacks", kind="expense", parent_id=food)["id"]
    drinks = me.post("/categories", name="Drinks", kind="expense", parent_id=out)["id"]
    source, into = food, out
    match case:
        case "itself":
            into = food
        case "other kind":
            into = me.cat["Salary"]
        case "archived target":
            me.post_raw(f"/categories/{out}/archive")
        case "two budgets":
            me.post("/budgets", category_id=food, amount_minor=100)
            me.post("/budgets", category_id=out, amount_minor=200)
        case "parent into child":
            into = snacks
        case "too deep":
            into = drinks
    before = me.get("/categories"), me.get("/budgets")

    r = _merge(me, source, into)

    assert (r.status_code, r.json()["code"]) == (422, "category"), r.text
    assert (me.get("/categories"), me.get("/budgets")) == before


def test_another_tenants_category_is_404(me: Caller, api: TestClient, engine: Engine) -> None:
    them = Caller(api, engine)
    mine, theirs = me.cat["Groceries"], them.cat["Groceries"]
    before = them.get("/categories")

    assert _merge(me, mine, theirs).status_code == 404
    assert _merge(me, theirs, mine).status_code == 404
    assert _merge(me, theirs, theirs).status_code == 404
    assert them.get("/categories") == before
    assert all(not c["is_archived"] for c in me.get("/categories"))
