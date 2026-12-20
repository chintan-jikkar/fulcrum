"""Linked refunds over HTTP (SCENARIOS S-10, R-08 to R-10; D-083): a refund of a chosen spend
takes its category, may not exceed what is left, and each spend row says what is left."""

from typing import Any

from tests.test_api import Caller


def _row(me: Caller, txn_id: str) -> dict[str, Any]:
    return next(r for r in me.get("/transactions") if r["id"] == txn_id)


def test_s10_linked_refund_over_http(me: Caller) -> None:
    chase = me.account("Chase", "bank", opening=150000)
    spend = me.txn(
        "spend", 4000, funding_id=chase, category_id=me.cat["Groceries"], memo="Groceries"
    )
    assert _row(me, spend["id"])["refundable"] == {"minor": 4000, "display": "$40.00"}

    refund = me.txn("refund", 1000, funding_id=chase, refund_of_id=spend["id"])

    assert refund["refund_of_id"] == spend["id"]
    assert refund["category_id"] == me.cat["Groceries"]  # follows the spend, none was sent
    assert _row(me, spend["id"])["refundable"]["minor"] == 3000
    assert _row(me, refund["id"])["refundable"] is None  # only spends can be refunded
    assert me.get("/summary")["net_worth"]["minor"] == 147000


def test_r08_refunds_may_not_exceed_the_spend(me: Caller) -> None:
    chase = me.account("Chase", "bank", opening=10000)
    spend = me.txn("spend", 4000, funding_id=chase, category_id=me.cat["Groceries"])
    me.txn("refund", 3000, funding_id=chase, refund_of_id=spend["id"])

    r = me.post_raw(
        "/transactions/refund",
        amount_minor=1001,
        occurred_on=me.today.isoformat(),
        funding_id=chase,
        refund_of_id=spend["id"],
    )

    assert (r.status_code, r.json()["code"]) == (422, "refund")
    assert "$10.00" in r.text  # what is left, as money rather than cents
    assert _row(me, spend["id"])["refundable"]["minor"] == 1000


def test_voided_refunds_free_the_amount_and_a_void_spend_has_none_left(me: Caller) -> None:
    chase = me.account("Chase", "bank", opening=10000)
    spend = me.txn("spend", 4000, funding_id=chase, category_id=me.cat["Groceries"])
    refund = me.txn("refund", 4000, funding_id=chase, refund_of_id=spend["id"])
    assert _row(me, spend["id"])["refundable"]["minor"] == 0
    assert me.post_raw(f"/transactions/{spend['id']}/void").status_code == 422  # R-10

    assert me.post_raw(f"/transactions/{refund['id']}/void").status_code == 200
    assert _row(me, spend["id"])["refundable"]["minor"] == 4000
    assert me.post_raw(f"/transactions/{spend['id']}/void").status_code == 200
    assert _row(me, spend["id"])["refundable"] is None


def test_r09_a_linked_refund_may_not_pick_another_category(me: Caller) -> None:
    chase = me.account("Chase", "bank", opening=10000)
    spend = me.txn("spend", 4000, funding_id=chase, category_id=me.cat["Groceries"])
    other = next(name for name in me.cat if name != "Groceries")

    r = me.post_raw(
        "/transactions/refund",
        amount_minor=500,
        occurred_on=me.today.isoformat(),
        funding_id=chase,
        refund_of_id=spend["id"],
        category_id=me.cat[other],
    )

    assert (r.status_code, r.json()["code"]) == (422, "refund")
