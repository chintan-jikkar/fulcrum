"""One receipt across several categories: one ordinary spend per part, all or nothing."""

import uuid
from datetime import timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from app.services.ledger import RuleViolation
from app.services.split import parts
from tests.test_api import Caller


def test_parts_the_rest_is_what_the_others_leave() -> None:
    # 21463 - 14118 - 4395 = 2950
    assert parts(21463, [14118, 4395, None]) == [14118, 4395, 2950]
    assert parts(1000, [None, 1]) == [999, 1]
    assert parts(1000, [600, 400]) == [600, 400]


@pytest.mark.parametrize(
    ("total", "amounts", "says"),
    [
        (1000, [1000], "two parts"),
        (1000, [None], "two parts"),
        (1000, [0, None], "positive"),
        (1000, [-5, None], "positive"),
        (1000, [True, None], "positive"),
        (1000, [None, None], "rest"),
        (1000, [600, 500, None], "more than the receipt"),
        (1000, [600, 300], r"add up to \$9.00, but the receipt is \$10.00"),
        (1000, [600, 500], r"add up to \$11.00, but the receipt is \$10.00"),
        (1000, [600, 400, None], "nothing left"),
    ],
)
def test_parts_refusals(total: int, amounts: list[int | None], says: str) -> None:
    with pytest.raises(RuleViolation, match=says):
        parts(total, amounts)


def _setup(me: Caller) -> tuple[str, list[str]]:
    bank = me.account("Checking", "bank", 100000)
    cats = [me.cat["Groceries"]]
    for name in ("Kids", "Pets"):
        cats.append(me.cat.get(name) or me.post("/categories", name=name, kind="expense")["id"])
    return bank, cats


def _body(me: Caller, bank: str, cats: list[str], **extra: Any) -> dict[str, Any]:
    return {
        "amount_minor": 21463,
        "occurred_on": me.today.isoformat(),
        "funding_id": bank,
        "memo": "Target",
        "method": "card",
        "parts": [
            {"category_id": cats[0], "amount_minor": 14118},
            {"category_id": cats[1], "amount_minor": 4395},
            {"category_id": cats[2], "amount_minor": None},
        ],
        **extra,
    }


def _totals(me: Caller) -> dict[str, int]:
    return {c["id"]: c["total"]["minor"] for c in me.get("/summary")["month"]["categories"]}


def _balance(me: Caller, account: str) -> int:
    row = next(x for x in me.get("/accounts") if x["id"] == account)
    minor: int = row["balance"]["minor"]
    return minor


def _spends(me: Caller) -> list[Any]:
    return [x for x in me.get("/transactions") if x["template"] == "spend"]


def test_a_receipt_is_one_spend_per_part(me: Caller) -> None:
    bank, cats = _setup(me)

    r = me.post_raw("/transactions/receipt", **_body(me, bank, cats))

    assert r.status_code == 201, r.text
    out = r.json()
    assert [(p["name"], p["amount"]["minor"]) for p in out["parts"]] == [
        ("Groceries", 14118),
        ("Kids", 4395),
        ("Pets", 2950),  # 21463 - 14118 - 4395
    ]
    assert len(out["transaction_ids"]) == 3
    rows = _spends(me)
    assert {(x["memo"], x["method"], x["occurred_on"]) for x in rows} == {
        ("Target", "card", me.today.isoformat())
    }
    assert sorted(x["amount"]["minor"] for x in rows) == [2950, 4395, 14118]
    assert _totals(me) == {cats[0]: 14118, cats[1]: 4395, cats[2]: 2950}
    assert _balance(me, bank) == 78537  # 100000 - 21463
    assert me.get("/summary")["net_worth"]["minor"] == 78537


def test_preview_writes_nothing(me: Caller) -> None:
    bank, cats = _setup(me)

    r = me.post_raw("/transactions/receipt", **_body(me, bank, cats, preview=True))

    assert r.status_code == 200, r.text
    assert [p["amount"]["display"] for p in r.json()["parts"]] == ["$141.18", "$43.95", "$29.50"]
    assert r.json()["transaction_ids"] == []
    assert _spends(me) == []
    assert _balance(me, bank) == 100000


@pytest.mark.parametrize("preview", [True, False])
def test_each_refusal_writes_nothing(me: Caller, preview: bool) -> None:
    bank, cats = _setup(me)
    g, k, p = cats
    income = me.cat["Salary"]
    bad: list[list[tuple[str, int | None]]] = [
        [(g, 21463)],
        [(g, 0), (k, None)],
        [(g, None), (k, None)],
        [(g, 30000), (k, None)],
        [(g, 100), (k, 200)],
        [(g, 21463), (k, None)],
        [(g, 100), (g, None)],  # the same category twice
        [(g, 100), (k, 100), (income, None)],  # the last part fails: all roll back
        [(str(uuid.uuid4()), 1)] * 21,  # more than 20 parts
    ]
    for lines in bad:
        body = _body(me, bank, cats, preview=preview)
        body["parts"] = [{"category_id": c, "amount_minor": n} for c, n in lines]
        r = me.post_raw("/transactions/receipt", **body)
        assert r.status_code == 422, (lines, r.text)
    assert _spends(me) == []
    assert _balance(me, bank) == 100000


def test_already_counted_counts_the_spending_but_leaves_the_balance(me: Caller) -> None:
    bank, cats = _setup(me)
    day = me.today - timedelta(days=1)  # before the day the balance was set

    r = me.post_raw(
        "/transactions/receipt",
        **_body(me, bank, cats, occurred_on=day.isoformat(), already_counted=True),
    )

    assert r.status_code == 201, r.text
    assert _balance(me, bank) == 100000
    rows = _spends(me)
    assert len(rows) == 3
    assert all(x["already_counted"] for x in rows)
    assert sum(x["net"]["minor"] for x in rows) == -21463
    if day.month == me.today.month:  # the summary shows this month only
        assert sum(_totals(me).values()) == 21463


def test_someone_elses_category_is_404_and_writes_nothing(
    me: Caller, api: TestClient, engine: Engine
) -> None:
    them = Caller(api, engine)
    bank, cats = _setup(me)
    for preview in (True, False):
        body = _body(me, bank, cats, preview=preview)
        body["parts"][2]["category_id"] = them.cat["Groceries"]
        assert me.post_raw("/transactions/receipt", **body).status_code == 404
    assert _spends(me) == []


def test_the_same_key_twice_writes_once(me: Caller) -> None:
    bank, cats = _setup(me)
    headers = {"X-Test-User": str(me.uid), "Idempotency-Key": str(uuid.uuid4())}
    body = _body(me, bank, cats)

    first = me.api.post("/transactions/receipt", json=body, headers=headers)
    again = me.api.post("/transactions/receipt", json=body, headers=headers)

    assert first.status_code == again.status_code == 201
    assert first.json() == again.json()
    assert len(_spends(me)) == 3
