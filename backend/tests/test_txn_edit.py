"""Editing a transaction over HTTP (§6, D-081): only memo, method and category change. Amount,
date, accounts and template are facts; a mistake there is voided and entered again."""

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from tests.test_api import Caller


def _row(me: Caller, txn_id: str) -> dict[str, Any]:
    return next(r for r in me.get("/transactions") if r["id"] == txn_id)


def test_edit_memo_method_and_category(me: Caller) -> None:
    wallet = me.account("Wallet", "cash", opening=10000)
    spend = me.txn("spend", 1200, funding_id=wallet, category_id=me.cat["Groceries"], memo="Bagels")

    r = me.post_raw(
        f"/transactions/{spend['id']}",
        memo="Bagels and coffee",
        method="cash",
        category_id=me.cat["Shopping"],
    )

    assert r.status_code == 200, r.text
    row = _row(me, spend["id"])
    assert (row["memo"], row["method"], row["category"]["name"]) == (
        "Bagels and coffee",
        "cash",
        "Shopping",
    )
    assert row["amount"]["minor"] == 1200  # the facts stay


def test_recategorising_moves_the_month_totals(me: Caller) -> None:
    wallet = me.account("Wallet", "cash", opening=10000)
    spend = me.txn("spend", 1200, funding_id=wallet, category_id=me.cat["Groceries"])

    me.post_raw(f"/transactions/{spend['id']}", category_id=me.cat["Shopping"])

    totals = {c["name"]: c["total"]["minor"] for c in me.get("/summary")["month"]["categories"]}
    assert totals == {"Shopping": 1200}


def test_only_the_fields_sent_change_and_null_clears_the_method(me: Caller) -> None:
    wallet = me.account("Wallet", "cash", opening=10000)
    sam = me.post("/counterparties", name="Sam")["id"]
    lend = me.txn("lend", 500, counterparty_id=sam, funding_id=wallet, memo="Lunch", method="cash")

    me.post_raw(f"/transactions/{lend['id']}", method=None)

    row = _row(me, lend["id"])
    assert (row["memo"], row["method"]) == ("Lunch", None)


@pytest.mark.parametrize("field", ["amount_minor", "occurred_on", "funding_id", "template"])
def test_facts_cannot_be_edited(me: Caller, field: str) -> None:
    wallet = me.account("Wallet", "cash", opening=10000)
    spend = me.txn("spend", 1200, funding_id=wallet, category_id=me.cat["Groceries"])
    value = {"amount_minor": 1, "occurred_on": "2020-01-01", "funding_id": wallet}.get(
        field, "income"
    )

    r = me.post_raw(f"/transactions/{spend['id']}", **{field: value})

    assert r.status_code == 422, r.text
    assert _row(me, spend["id"])["amount"]["minor"] == 1200


def test_a_transfer_cannot_get_a_category(me: Caller) -> None:
    wallet = me.account("Wallet", "cash", opening=10000)
    bank = me.account("Bank", "bank")
    move = me.txn("transfer", 500, from_id=wallet, to_id=bank)

    r = me.post_raw(f"/transactions/{move['id']}", category_id=me.cat["Groceries"])

    assert (r.status_code, r.json()["code"]) == (422, "I5")


def test_a_spend_needs_an_expense_category(me: Caller) -> None:
    wallet = me.account("Wallet", "cash", opening=10000)
    spend = me.txn("spend", 1200, funding_id=wallet, category_id=me.cat["Groceries"])

    r = me.post_raw(f"/transactions/{spend['id']}", category_id=me.cat["Salary"])

    assert (r.status_code, r.json()["code"]) == (422, "I8")


def test_another_tenants_transaction_is_404(me: Caller, api: TestClient, engine: Engine) -> None:
    them = Caller(api, engine)
    wallet = them.account("Wallet", "cash", opening=10000)
    theirs = them.txn("spend", 1200, funding_id=wallet, category_id=them.cat["Groceries"], memo="x")

    r = me.post_raw(f"/transactions/{theirs['id']}", memo="mine now")

    assert r.status_code == 404
    assert _row(them, theirs["id"])["memo"] == "x"
