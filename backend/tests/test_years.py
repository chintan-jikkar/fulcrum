"""Dates typed by a user must be in years the arithmetic can carry. All data here is made up."""

import pytest

from tests.test_account import DAY
from tests.test_api import Caller

# --- Years -----------------------------------------------------------------------------------


@pytest.mark.parametrize("day", ["0026-03-01", "1899-12-31", "3000-01-01", "9999-12-31"])
def test_a_year_outside_1900_to_2999_is_refused_on_write(me: Caller, day: str) -> None:
    bank = me.account("Chase", "bank")
    raj = me.post("/counterparties", name="Raj")["id"]
    food = me.cat["Groceries"]
    rule = {
        "name": "Gym", "amount_minor": 100, "funding_id": bank, "category_id": food,
        "cadence": "monthly",
    }  # fmt: skip
    made = me.post("/recurring", **rule, next_due_on=DAY.isoformat())["id"]
    on = {"amount_minor": 100, "occurred_on": day}

    refused = [
        me.post_raw("/transactions/spend", funding_id=bank, category_id=food, **on),
        me.post_raw("/transactions/opening", account_id=bank, **on),
        me.post_raw(f"/counterparties/{raj}/opening", direction="owes_me", **on),
        me.post_raw("/recurring", **rule, next_due_on=day),
        me.post_raw(f"/recurring/{made}", next_due_on=day),
        me.post_raw(f"/recurring/{made}/confirm", occurred_on=day),
    ]

    for r in refused:
        assert r.status_code == 422, r.text
        assert "the year must be from 1900 to 2999" in r.json()["detail"]
    assert me.get("/transactions") == []
    assert [r["next_due_on"] for r in me.get("/recurring")] == [DAY.isoformat()]


@pytest.mark.parametrize("step", ["confirm", "skip"])
def test_a_rule_cannot_move_past_the_last_year(me: Caller, step: str) -> None:
    bank = me.account("Chase", "bank")
    made = me.post(
        "/recurring", name="Gym", amount_minor=100, funding_id=bank,
        category_id=me.cat["Groceries"], cadence="yearly", next_due_on="2999-03-01",
    )["id"]  # fmt: skip

    r = me.post_raw(f"/recurring/{made}/{step}")

    assert r.status_code == 422, r.text
    assert me.get("/transactions") == []
    assert me.get("/recurring")[0]["next_due_on"] == "2999-03-01"
