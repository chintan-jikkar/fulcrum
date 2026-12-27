"""An opening balance with a person, without the caller knowing their account ids."""

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from tests.test_api import Caller


def _open(me: Caller, person: str, direction: str, amount: int, **extra: object) -> httpx.Response:
    return me.post_raw(
        f"/counterparties/{person}/opening",
        direction=direction,
        amount_minor=amount,
        occurred_on=me.today.isoformat(),
        **extra,
    )


@pytest.mark.parametrize(
    ("direction", "account", "position"),
    [("owes_me", "Raj owes me", 2500), ("i_owe", "I owe Raj", -2500)],
)
def test_opening_with_a_person(me: Caller, direction: str, account: str, position: int) -> None:
    raj = me.post("/counterparties", name="Raj")["id"]

    r = _open(me, raj, direction, 2500, memo="From before")

    assert r.status_code == 201, r.text
    assert (r.json()["template"], r.json()["memo"]) == ("opening", "From before")
    accounts = {a["name"]: a["balance"]["minor"] for a in me.get("/accounts")}
    assert accounts == {account: 2500}
    assert me.get(f"/counterparties/{raj}/ledger")["position"]["minor"] == position
    again = _open(me, raj, direction, 100)
    assert (again.status_code, again.json()["code"]) == (422, "I10")


def test_the_same_key_replays_and_bad_input_writes_nothing(me: Caller) -> None:
    raj = me.post("/counterparties", name="Raj")["id"]

    for direction, amount in (("sideways", 100), ("owes_me", 0), ("owes_me", -5)):
        assert _open(me, raj, direction, amount).status_code == 422
    assert me.get("/accounts") == []

    headers = {"X-Test-User": str(me.uid), "Idempotency-Key": "same"}
    body = {"direction": "i_owe", "amount_minor": 100, "occurred_on": me.today.isoformat()}
    first, second = (
        me.api.post(f"/counterparties/{raj}/opening", json=body, headers=headers) for _ in range(2)
    )
    assert (first.status_code, second.status_code) == (201, 201)
    assert first.json() == second.json()


def test_another_tenants_person_is_404(me: Caller, api: TestClient, engine: Engine) -> None:
    them = Caller(api, engine)
    raj = them.post("/counterparties", name="Raj")["id"]

    assert _open(me, raj, "owes_me", 100).status_code == 404
    assert them.get("/accounts") == []
