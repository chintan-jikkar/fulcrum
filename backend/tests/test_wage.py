"""Wage engine (CLAUDE.md §11). Expected figures are worked by hand in the comments.

The usual profile: $15.01 an hour, biweekly from Monday 2026-01-05, payday 5 days after the
period plus 1 held-back period (end + 19 days), 12.50% withheld."""

import uuid
from concurrent.futures import ThreadPoolExecutor, wait
from datetime import date
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, func, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.config import settings
from app.models.ledger import Payday, Transaction, TransactionTemplate
from app.services import figures
from tests.conftest import migrate, recreate_database
from tests.test_api import Caller


class Clock:
    day = date(2026, 1, 20)


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> Clock:
    c = Clock()
    monkeypatch.setattr(figures, "today", lambda s, u: c.day)
    return c


def profile_body(me: Caller, bank: str, **over: Any) -> dict[str, Any]:
    body: dict[str, Any] = {
        "name": "Cafe",
        "hourly_rate_minor": 1501,
        "pay_frequency": "biweekly",
        "period_anchor_date": "2026-01-05",
        "payday_lag_days": 5,
        "holdback_periods": 1,
        "withholding_bps": 1250,
        "default_destination_account_id": bank,
        "category_id": me.cat["Salary"],
    }
    return body | over


def job(me: Caller, **over: Any) -> tuple[str, str]:
    """(profile id, bank id)."""
    bank = me.account(f"Bank {uuid.uuid4().hex[:4]}", "bank")
    pid: str = me.post("/wage/profiles", **profile_body(me, bank, **over))["id"]
    return pid, bank


def shift(me: Caller, pid: str, on: str, hours: str, **extra: Any) -> str:
    out: str = me.post("/wage/shifts", profile_id=pid, worked_on=on, hours=hours, **extra)["id"]
    return out


def periods(me: Caller) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = me.get("/wage/paydays")
    return out


def period(me: Caller, start: str) -> dict[str, Any]:
    [p] = [p for p in periods(me) if p["period_start"] == start]
    return p


def sums(p: dict[str, Any]) -> tuple[str, int, int]:
    return p["hours"], p["gross"]["minor"], p["net"]["minor"]


def confirm(me: Caller, pid: str, start: str, amount: int = 1400, **extra: Any) -> Any:
    return me.post_raw(
        f"/wage/profiles/{pid}/paydays/confirm",
        period_start=start,
        amount_minor=amount,
        occurred_on="2026-01-09",
        **extra,
    )


def test_gross_rounds_half_a_cent_up(me: Caller, clock: Clock) -> None:
    pid, _ = job(me)
    shift(me, pid, "2026-01-06", "7.5")
    # 7.50 * 1501 = 11257.5 -> 11258; 12.5% = 1407.25 -> 1407
    assert sums(period(me, "2026-01-05")) == ("7.50", 11258, 9851)


def test_gross_is_rounded_once_per_period_not_per_shift(me: Caller, clock: Clock) -> None:
    pid, _ = job(me)
    shift(me, pid, "2026-01-06", "0.50")
    shift(me, pid, "2026-01-07", "0.50")
    # 750.5 + 750.5 = 1501 (per shift it would be 1502); 12.5% = 187.625 -> 188
    assert sums(period(me, "2026-01-05")) == ("1.00", 1501, 1313)


def test_withholding_rounds_half_up_and_an_override_replaces_the_rate(
    me: Caller, clock: Clock
) -> None:
    pid, _ = job(me)
    shift(me, pid, "2026-01-05", "8")  # first day: 12008
    shift(me, pid, "2026-01-18", "2.25", rate_override_minor=2000)  # last day: 4500
    shift(me, pid, "2026-01-19", "1")  # next period
    # 16508 * 12.5% = 2063.5 -> 2064
    first = period(me, "2026-01-05")
    assert sums(first) == ("10.25", 16508, 14444)
    assert (first["period_end"], first["payday_on"]) == ("2026-01-18", "2026-02-06")
    second = period(me, "2026-01-19")
    assert sums(second) == ("1.00", 1501, 1313)
    assert (second["period_end"], second["payday_on"]) == ("2026-02-01", "2026-02-20")


def test_periods_before_the_anchor_cross_the_year_and_have_a_status(
    me: Caller, clock: Clock
) -> None:
    pid, _ = job(me)
    shift(me, pid, "2025-12-20", "1")
    shift(me, pid, "2026-01-04", "1")  # the day before the anchor
    shift(me, pid, "2026-01-05", "1")

    got = [(p["period_start"], p["period_end"], p["payday_on"], p["status"]) for p in periods(me)]

    assert got == [
        ("2026-01-19", "2026-02-01", "2026-02-20", "open"),  # current, no shifts
        ("2026-01-05", "2026-01-18", "2026-02-06", "expected"),
        ("2025-12-22", "2026-01-04", "2026-01-23", "expected"),
        ("2025-12-08", "2025-12-21", "2026-01-09", "due"),
    ]
    assert sums(periods(me)[0]) == ("0.00", 0, 0)
    clock.day = date(2026, 1, 23)
    assert period(me, "2025-12-22")["status"] == "due"  # payday today
    clock.day = date(2026, 1, 18)
    assert period(me, "2026-01-05")["status"] == "open"  # its last day has not ended


def test_weekly_with_no_lag(me: Caller, clock: Clock) -> None:
    pid, _ = job(me, pay_frequency="weekly", payday_lag_days=0, holdback_periods=0)
    shift(me, pid, "2026-01-11", "1")
    p = period(me, "2026-01-05")
    assert (p["period_end"], p["payday_on"], p["status"]) == ("2026-01-11", "2026-01-11", "due")


def test_a_projection_moves_no_money(me: Caller, clock: Clock, engine: Engine) -> None:
    pid, _ = job(me)
    before = (me.get("/summary"), me.get("/accounts"), me.get("/transactions"))
    shift(me, pid, "2025-12-20", "24")

    assert period(me, "2025-12-08")["net"]["minor"] > 0

    assert (me.get("/summary"), me.get("/accounts"), me.get("/transactions")) == before
    with Session(engine) as s:
        n = s.scalar(select(func.count()).select_from(Payday).where(Payday.user_id == me.uid))
        assert n == 0


def test_confirm_writes_the_income_and_keeps_the_projection(me: Caller, clock: Clock) -> None:
    pid, bank = job(me)
    shift(me, pid, "2025-12-20", "1")

    r = confirm(me, pid, "2025-12-08")

    assert r.status_code == 200, r.text
    out = r.json()
    assert out["status"] == "confirmed"
    assert (out["actual"]["minor"], out["difference"]["minor"]) == (1400, 87)
    [txn] = [t for t in me.get("/transactions") if t["template"] == "income"]
    assert (txn["memo"], txn["amount"]["minor"], txn["occurred_on"]) == ("Cafe", 1400, "2026-01-09")
    assert txn["id"] == out["transaction_id"]
    assert txn["category"]["name"] == "Salary"
    assert {a["id"]: a["balance"]["minor"] for a in me.get("/accounts")}[bank] == 1400
    # A later raise does not rewrite what was projected.
    assert me.post_raw(f"/wage/profiles/{pid}", hourly_rate_minor=9999).status_code == 200
    assert period(me, "2025-12-08") == out
    again = confirm(me, pid, "2025-12-08")
    assert (again.status_code, again.json()["code"]) == (409, "conflict")


def test_confirm_can_name_another_account(me: Caller, clock: Clock) -> None:
    pid, _ = job(me)
    cash = me.account("Wallet", "cash")
    shift(me, pid, "2025-12-20", "1")
    assert confirm(me, pid, "2025-12-08", account_id=cash).status_code == 200
    assert {a["id"]: a["balance"]["minor"] for a in me.get("/accounts")}[cash] == 1400


@pytest.mark.parametrize(
    "start",
    [
        "2026-01-19",  # still running
        "2025-12-09",  # not a period start
        "2025-11-24",  # no shifts
        "9999-12-31",
    ],
)
def test_confirm_refuses(me: Caller, clock: Clock, start: str) -> None:
    pid, _ = job(me)
    shift(me, pid, "2025-12-20", "1")
    shift(me, pid, "2026-01-19", "1")
    assert confirm(me, pid, start).status_code == 422
    assert [t for t in me.get("/transactions") if t["template"] == "income"] == []


def test_a_confirmed_period_is_frozen_until_its_income_is_voided(
    me: Caller, clock: Clock, engine: Engine
) -> None:
    pid, _ = job(me)
    inside = shift(me, pid, "2025-12-20", "1")
    outside = shift(me, pid, "2026-01-06", "1")
    first = confirm(me, pid, "2025-12-08").json()

    frozen = [
        me.post_raw("/wage/shifts", profile_id=pid, worked_on="2025-12-21", hours="1"),
        me.post_raw(f"/wage/shifts/{inside}", hours="2"),
        me.post_raw(f"/wage/shifts/{inside}", worked_on="2026-01-07"),  # moving out
        me.post_raw(f"/wage/shifts/{outside}", worked_on="2025-12-21"),  # moving in
        me.post_raw(f"/wage/shifts/{inside}/delete"),
        me.post_raw(f"/wage/profiles/{pid}", pay_frequency="weekly"),
        me.post_raw(f"/wage/profiles/{pid}", period_anchor_date="2026-01-12"),
    ]
    assert [r.status_code for r in frozen] == [409] * len(frozen)
    same = me.post_raw(f"/wage/profiles/{pid}", period_anchor_date="2026-01-05", name="Diner")
    assert same.status_code == 200, same.text

    assert me.post_raw(f"/transactions/{first['transaction_id']}/void").status_code == 200
    p = period(me, "2025-12-08")
    assert (p["status"], p["actual"], p["transaction_id"]) == ("due", None, None)
    assert me.post_raw(f"/wage/shifts/{inside}", hours="2").status_code == 200

    second = confirm(me, pid, "2025-12-08", 2700).json()

    # 2.00 * 1501 = 3002; 12.5% = 375.25 -> 375; net 2627
    assert (second["net"]["minor"], second["difference"]["minor"]) == (2627, 73)
    assert second["transaction_id"] != first["transaction_id"]
    with Session(engine) as s:
        rows = s.scalars(select(Payday).where(Payday.user_id == me.uid)).all()
        assert [str(r.transaction_id) for r in rows] == [second["transaction_id"]]


def test_two_confirms_at_once_give_one_income(me: Caller, clock: Clock, engine: Engine) -> None:
    pid, _ = job(me)
    shift(me, pid, "2025-12-20", "1")

    with ThreadPoolExecutor(2) as pool, engine.connect() as holder:
        holder.execute(text("SELECT 1 FROM wage_profiles WHERE id = :p FOR UPDATE"), {"p": pid})
        both = [pool.submit(confirm, me, pid, "2025-12-08") for _ in range(2)]
        blocked = not wait(both, timeout=0.5).done
        holder.rollback()
        codes = sorted(f.result(10).status_code for f in both)

    assert blocked
    assert codes == [200, 409]
    with Session(engine) as s:
        n = s.scalar(
            select(func.count())
            .select_from(Transaction)
            .where(
                Transaction.user_id == me.uid, Transaction.template == TransactionTemplate.income
            )
        )
        assert n == 1


@pytest.mark.parametrize(
    "bad",
    [
        {"name": "  "},
        {"hourly_rate_minor": 0},
        {"pay_frequency": "monthly"},
        {"payday_lag_days": 32},
        {"payday_lag_days": -1},
        {"holdback_periods": 5},
        {"withholding_bps": 10001},
        {"withholding_bps": 12.5},
        {"period_anchor_date": "9999-12-31"},
        {"destination_kind": "cash"},
        {"expense_category": True},
        {"card": True},
    ],
)
def test_bad_profiles_are_refused(me: Caller, bad: dict[str, Any]) -> None:
    body = profile_body(me, me.account("Bank", "bank"))
    if bad.pop("expense_category", False):
        body["category_id"] = me.cat["Groceries"]
    if bad.pop("card", False):
        body["default_destination_account_id"] = me.account("Card", "credit_card")
    assert me.post_raw("/wage/profiles", **(body | bad)).status_code == 422
    assert me.get("/wage/profiles") == []


@pytest.mark.parametrize(
    "bad,words",
    [
        ({"payday_lag_days": 50}, "days until payday must be 0 to 31"),
        ({"holdback_periods": 5}, "pay periods held back must be 0 to 4"),
        ({"withholding_bps": 22000}, "withholding must be 0 to 100 percent"),
    ],
)
def test_refusals_name_the_field_in_words(me: Caller, bad: dict[str, int], words: str) -> None:
    body = profile_body(me, me.account("Bank", "bank"))
    r = me.post_raw("/wage/profiles", **(body | bad))
    assert r.status_code == 422
    assert words in r.text
    assert next(iter(bad)) not in r.text


def test_semimonthly_is_refused_naming_the_open_item(me: Caller) -> None:
    pid, bank = job(me)
    body = profile_body(me, bank, name="Other", pay_frequency="semimonthly")
    for r in (
        me.post_raw("/wage/profiles", **body),
        me.post_raw(f"/wage/profiles/{pid}", pay_frequency="semimonthly"),
    ):
        assert r.status_code == 422
        assert "O-5" in r.json()["detail"]


def test_profiles_are_listed_edited_and_archived(me: Caller, clock: Clock) -> None:
    pid, bank = job(me)
    [p] = me.get("/wage/profiles")
    assert p["hourly_rate"] == {"minor": 1501, "display": "$15.01"}
    assert (p["withholding_bps"], p["withholding_display"]) == (1250, "12.50%")
    for name, code in (("cafe", 409), ("Diner", 201)):
        r = me.post_raw("/wage/profiles", **profile_body(me, bank, name=name))
        assert r.status_code == code, r.text
    other = me.get("/wage/profiles")[1]["id"]
    assert me.post_raw(f"/wage/profiles/{other}", name="CAFE").status_code == 409

    assert me.post_raw(f"/wage/profiles/{pid}/archive").json()["is_active"] is False

    r = me.post_raw("/wage/shifts", profile_id=pid, worked_on="2026-01-06", hours="1")
    assert r.status_code == 422
    assert pid not in {p["profile_id"] for p in periods(me)}  # no current period once archived
    assert me.post_raw(f"/wage/profiles/{pid}/unarchive").json()["is_active"] is True


def test_shifts_are_filtered_edited_and_deleted(me: Caller) -> None:
    pid, _ = job(me)
    other, _ = job(me, name="Diner")
    a = shift(me, pid, "2026-01-06", "7.5", note="open", rate_override_minor=2000)
    shift(me, pid, "2026-01-10", "1")
    shift(me, other, "2026-01-06", "2")

    got = me.get(f"/wage/shifts?profile_id={pid}&from=2026-01-06&to=2026-01-09")

    assert got == [
        {
            "id": a,
            "profile_id": pid,
            "worked_on": "2026-01-06",
            "hours": "7.50",
            "rate_override": {"minor": 2000, "display": "$20.00"},
            "note": "open",
        }
    ]
    assert len(me.get("/wage/shifts")) == 3
    edited = me.post_raw(f"/wage/shifts/{a}", rate_override_minor=None, hours="8").json()
    assert (edited["rate_override"], edited["hours"], edited["note"]) == (None, "8.00", "open")
    assert me.post_raw(f"/wage/shifts/{a}/delete").json() == {"deleted": True}
    assert len(me.get("/wage/shifts")) == 2


@pytest.mark.parametrize(
    "bad",
    [
        {"hours": "0"},
        {"hours": "24.01"},
        {"hours": "1.005"},
        {"hours": 8},
        {"hours": 7.5},
        {"hours": "-1"},
        {"hours": "1e1"},
        {"rate_override_minor": 0},
        {"worked_on": "0001-01-01"},
    ],
)
def test_bad_shifts_are_refused(me: Caller, bad: dict[str, Any]) -> None:
    pid, _ = job(me)
    body = {"profile_id": pid, "worked_on": "2026-01-06", "hours": "8"} | bad
    assert me.post_raw("/wage/shifts", **body).status_code == 422
    assert me.get("/wage/shifts") == []
    assert shift(me, pid, "2026-01-06", "24")


def test_the_export_writes_hours_as_text(me: Caller) -> None:
    pid, _ = job(me)
    shift(me, pid, "2026-01-06", "7.5")
    assert me.get("/me/export")["shift_logs"][0]["hours"] == "7.50"


def test_another_tenants_wage_rows_are_404(
    me: Caller, api: TestClient, engine: Engine, clock: Clock
) -> None:
    them = Caller(api, engine)
    theirs, their_bank = job(them)
    their_shift = shift(them, theirs, "2025-12-20", "1")
    mine, bank = job(me)
    shift(me, mine, "2025-12-20", "1")

    attempts = [
        me.post_raw(f"/wage/profiles/{theirs}", name="X"),
        me.post_raw(f"/wage/profiles/{theirs}/archive"),
        me.post_raw(f"/wage/profiles/{theirs}/unarchive"),
        me.post_raw("/wage/shifts", profile_id=theirs, worked_on="2026-01-06", hours="1"),
        me.post_raw(f"/wage/shifts/{their_shift}", hours="2"),
        me.post_raw(f"/wage/shifts/{their_shift}/delete"),
        confirm(me, theirs, "2025-12-08"),
        confirm(me, mine, "2025-12-08", account_id=their_bank),
        me.post_raw("/wage/profiles", **profile_body(me, their_bank, name="X")),
        me.post_raw(
            "/wage/profiles",
            **profile_body(me, bank, name="Y", category_id=them.cat["Salary"]),
        ),
        me.post_raw(f"/wage/profiles/{mine}", default_destination_account_id=their_bank),
        me.api.get(f"/wage/shifts?profile_id={theirs}", headers={"X-Test-User": str(me.uid)}),
    ]

    assert [r.status_code for r in attempts] == [404] * len(attempts)
    assert [p["id"] for p in me.get("/wage/profiles")] == [mine]
    assert {s["profile_id"] for s in me.get("/wage/shifts")} == {mine}
    assert {p["profile_id"] for p in periods(me)} == {mine}
    assert [s["hours"] for s in them.get("/wage/shifts")] == ["1.00"]


def test_migration_0008_goes_down_and_up() -> None:
    url = recreate_database(f"{make_url(settings.database_url).database}_wage_migration")

    def purge_function() -> tuple[str, bool]:
        e = create_engine(url)
        with e.connect() as c:
            q = "SELECT prosrc, prosecdef FROM pg_proc WHERE proname = 'delete_account'"
            src, definer = c.execute(text(q)).one()
        e.dispose()
        return " ".join(src.split()), definer

    migrate(url, "upgrade", "0007")
    before = purge_function()
    migrate(url, "upgrade", "head")
    assert "wage_profiles" in purge_function()[0]
    migrate(url, "downgrade", "0007")
    assert purge_function() == before
    migrate(url, "upgrade", "head")


def test_a_null_that_clears_is_not_the_same_request_as_leaving_the_field_out(me: Caller) -> None:
    pid, _ = job(me)
    a = shift(me, pid, "2026-01-06", "7", rate_override_minor=2000)
    headers = {"X-Test-User": str(me.uid), "Idempotency-Key": "same"}
    url = f"/wage/shifts/{a}"
    assert me.api.post(url, json={"hours": "6"}, headers=headers).status_code == 200
    r = me.api.post(url, json={"hours": "6", "rate_override_minor": None}, headers=headers)
    assert (r.status_code, r.json()["code"]) == (409, "idempotency_key_reused")


def test_nul_in_text_is_refused_and_a_typed_escape_is_not(me: Caller) -> None:
    pid, _ = job(me)
    body = {"profile_id": pid, "worked_on": "2026-01-06", "hours": "1"}
    assert me.post_raw("/wage/shifts", **body, note="a\0b").status_code == 422
    assert me.post_raw("/counterparties", name="a\0b").status_code == 422
    assert me.post_raw("/wage/shifts", **body, note="a\\u0000b").json()["note"] == "a\\u0000b"
