"""Export, account deletion and the API's database role (CLAUDE.md §7; D-015, D-036).

Two tenants each own a row in every table. Whatever one of them does, the other's rows must come
out identical. HTTP requests connect as parity_api, the deployed API's role.
"""

import csv
import http.client
import io
import uuid
from collections.abc import Iterator
from concurrent.futures import Future, ThreadPoolExecutor, wait
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Annotated, Any

import httpx
import pytest
from fastapi import Header
from fastapi.testclient import TestClient
from sqlalchemy import Engine, func, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from app import identity
from app.auth import current_sub
from app.config import settings
from app.db import Base
from app.idempotency import _user_exists
from app.main import app
from app.models.ledger import AccountSubtype, Category, CategoryKind, RecurringCadence
from app.services import budgets, imports, ledger, recurring, wage
from app.services.account import CSV_COLUMNS, csv_text
from app.services.users import provision_user
from tests.conftest import as_api_role
from tests.test_idempotency import client_for

DAY = date(2026, 3, 1)
OWNED = [t for t in Base.metadata.sorted_tables if "user_id" in t.c]


@dataclass
class Login:
    api: TestClient
    sub: str
    uid: uuid.UUID
    bank: uuid.UUID
    spend: uuid.UUID

    def get(self, path: str) -> httpx.Response:
        r: httpx.Response = self.api.get(path, headers={"X-Sub": self.sub})
        return r

    def post(self, path: str, body: dict[str, Any], key: str | None = None) -> httpx.Response:
        headers = {"X-Sub": self.sub, "Idempotency-Key": key or str(uuid.uuid4())}
        r: httpx.Response = self.api.post(path, json=body, headers=headers)
        return r

    def delete(self) -> httpx.Response:
        return self.post("/me/delete", {"confirm": "DELETE"})


@dataclass
class Provider:
    """Stands in for the auth provider's admin API."""

    status: int = 200
    body: bytes = b"{}"
    down: bool = False
    garbage: bool = False
    calls: list[str] = field(default_factory=list)

    def send(self, url: str, headers: dict[str, str]) -> tuple[int, bytes]:
        self.calls.append(url)
        if self.down:
            raise OSError("unreachable")
        if self.garbage:
            raise http.client.BadStatusLine("x")
        return self.status, self.body


def _header_sub(x_sub: Annotated[str, Header()]) -> str:
    return x_sub


@pytest.fixture
def api(engine: Engine) -> Iterator[TestClient]:
    with client_for(engine, fake_auth=False) as c:
        app.dependency_overrides[current_sub] = _header_sub
        yield c


@pytest.fixture
def provider(monkeypatch: pytest.MonkeyPatch) -> Provider:
    from pydantic import SecretStr

    p = Provider()
    monkeypatch.setattr(settings, "dev_auth_sub", None)
    monkeypatch.setattr(settings, "auth_issuer", "https://auth.example/v1")
    monkeypatch.setattr(settings, "supabase_secret_key", SecretStr("sb_secret_test"))
    monkeypatch.setattr(identity, "_send", p.send)
    return p


def make_login(api: TestClient, engine: Engine) -> Login:
    """A user with at least one row in every table, and every kind of link between rows."""
    sub = f"acct|{uuid.uuid4()}"
    with Session(engine) as s:
        uid = provision_user(s, sub, "Alex", "America/New_York").id
        bank = ledger.create_account(s, uid, name="Chase", subtype=AccountSubtype.bank).id
        food = s.scalars(
            select(Category).where(Category.user_id == uid, Category.name == "Groceries")
        ).one()
        child = Category(user_id=uid, name="Snacks", kind=CategoryKind.expense, parent_id=food.id)
        s.add(child)
        s.flush()
        ledger.opening(s, uid, account_id=bank, amount_minor=150000, occurred_on=DAY)
        s.commit()  # its own created_at, which orders the CSV
        spend = ledger.spend(
            s, uid, funding_id=bank, amount_minor=4005, category_id=child.id, occurred_on=DAY,
            memo="=1+1",
        )  # fmt: skip
        spend_id = spend.id
        s.commit()
        ledger.refund(
            s, uid, funding_id=bank, amount_minor=1000, occurred_on=DAY, refund_of_id=spend_id
        )
        s.commit()
        wrong = ledger.spend(
            s, uid, funding_id=bank, amount_minor=700, category_id=food.id, occurred_on=DAY,
            memo="wrong",
        )  # fmt: skip
        ledger.void(s, uid, wrong.id)
        s.commit()
        sam = ledger.create_counterparty(s, uid, name="Sam", contact="sam@example.com").id
        ledger.lend(
            s, uid, counterparty_id=sam, funding_id=bank, amount_minor=2000, occurred_on=DAY
        )
        recurring.create(
            s, uid, name="Netflix", amount_minor=1549, funding_id=bank, category_id=food.id,
            cadence=RecurringCadence.monthly, next_due_on=DAY,
        )  # fmt: skip
        budgets.create(s, uid, category_id=food.id, amount_minor=40000)
        s.commit()
        salary = s.scalars(
            select(Category.id).where(Category.user_id == uid, Category.name == "Salary")
        ).one()
        job = wage.create_profile(
            s, uid, name="Cafe", hourly_rate_minor=1500, pay_frequency="weekly",
            period_anchor_date=DAY, payday_lag_days=5, holdback_periods=0, withholding_bps=1000,
            default_destination_account_id=bank, category_id=salary,
        )  # fmt: skip
        wage.create_shift(s, uid, profile_id=job.id, worked_on=DAY, hours=Decimal("8"))
        wage.confirm(s, uid, job.id, period_start=DAY, amount_minor=10000, occurred_on=DAY)
        statement = b"Date,Description,Amount\n03/02/2026,Corner Grocer,-1.00\n"
        imports.create(s, uid, bank, "csv", statement)
        s.commit()
    login = Login(api, sub, uid, bank, spend_id)
    assert login.post("/me", {"display_name": "Alex"}).status_code < 300  # leaves a stored key
    return login


@pytest.fixture
def a(api: TestClient, engine: Engine) -> Login:
    return make_login(api, engine)


@pytest.fixture
def b(api: TestClient, engine: Engine) -> Login:
    return make_login(api, engine)


def rows(engine: Engine, uid: uuid.UUID) -> dict[str, list[Any]]:
    """Every row of this user, straight from the database as its owner."""
    with engine.connect() as c:
        found = {
            t.name: list(c.execute(select(t).where(t.c.user_id == uid).order_by(*t.primary_key)))
            for t in OWNED
        }
        found["users"] = list(c.execute(text("SELECT * FROM users WHERE id = :u"), {"u": uid}))
        return found


def marker(engine: Engine, sub: str) -> Any:
    q = text("SELECT identity_deleted_at FROM account_deletions WHERE auth_sub = :s")
    with engine.connect() as c:
        return c.execute(q, {"s": sub}).one_or_none()


# --- Coverage: a new table cannot be forgotten ----------------------------------------------


def test_the_models_and_the_fixture_cover_every_table_with_a_user_id(
    engine: Engine, a: Login
) -> None:
    q = text(
        "SELECT table_name FROM information_schema.columns"
        " WHERE table_schema = 'public' AND column_name = 'user_id'"
    )
    with engine.connect() as c:
        assert set(c.execute(q).scalars()) == {t.name for t in OWNED}
    empty = [name for name, found in rows(engine, a.uid).items() if not found]
    assert empty == []


# --- Export ---------------------------------------------------------------------------------


def test_export_holds_every_row_of_the_caller_and_nobody_elses(
    engine: Engine, a: Login, b: Login
) -> None:
    r = a.get("/me/export")

    assert r.status_code == 200, r.text
    assert "attachment" in r.headers["Content-Disposition"]
    assert r.headers["Cache-Control"] == "no-store"
    body = r.json()
    assert body["user"]["id"] == str(a.uid)
    mine = rows(engine, a.uid)
    for t in OWNED:
        assert len(body[t.name]) == len(mine[t.name]), t.name
        assert {row["user_id"] for row in body[t.name]} == {str(a.uid)}, t.name
    assert str(b.uid) not in r.text
    assert b.sub not in r.text
    assert sum(p["amount_minor"] for p in body["postings"]) == 0  # I2 survives the trip


def test_csv_lists_the_callers_transactions(a: Login, b: Login) -> None:
    r = a.get("/me/export/transactions.csv")

    assert r.status_code == 200, r.text
    assert r.content.startswith(b"\xef\xbb\xbf")
    lines = list(csv.DictReader(io.StringIO(r.content.decode("utf-8-sig"))))
    assert list(lines[0]) == CSV_COLUMNS
    assert [(x["type"], x["amount"], x["from_account"], x["to_account"]) for x in lines] == [
        ("opening", "1500.00", "Opening balances", "Chase"),
        ("spend", "40.05", "Chase", "World"),
        ("refund", "10.00", "World", "Chase"),
        ("spend", "7.00", "Chase", "World"),
        ("lend", "20.00", "Chase", "Sam owes me"),
        ("income", "100.00", "World", "Chase"),
    ]
    assert lines[1]["memo"] == "'=1+1"
    assert lines[1]["category"] == "Snacks"
    assert lines[2]["refund_of"] == lines[1]["id"]
    assert [bool(x["voided_at"]) for x in lines] == [False, False, False, True, False, False]


@pytest.mark.parametrize(
    ("value", "want"),
    [
        ("Lunch", "Lunch"),
        ("", ""),
        ("a=b", "a=b"),
        ("=SUM(A1)", "'=SUM(A1)"),
        ("+1", "'+1"),
        ("-1", "'-1"),
        ("@x", "'@x"),
        ("  =1", "'  =1"),
        ("\t=1", "'\t=1"),
        ("\r=1", "'\r=1"),
        ("＝1", "'＝1"),
    ],
)
def test_csv_text_never_starts_a_formula(value: str, want: str) -> None:
    assert csv_text(value) == want


# --- Deletion -------------------------------------------------------------------------------


def test_deletion_removes_everything_of_the_caller_and_nothing_else(
    engine: Engine, a: Login, b: Login, provider: Provider
) -> None:
    before = rows(engine, b.uid)

    r = a.delete()

    assert (r.status_code, r.json()) == (200, {"deleted": True})
    assert [name for name, found in rows(engine, a.uid).items() if found] == []
    assert rows(engine, b.uid) == before
    assert provider.calls == [f"https://auth.example/v1/admin/users/{a.sub.replace('|', '%7C')}"]
    assert marker(engine, a.sub).identity_deleted_at is not None
    assert marker(engine, b.sub) is None


def test_a_deleted_login_gets_410_and_never_a_new_account(
    engine: Engine, a: Login, provider: Provider
) -> None:
    a.delete()

    assert a.get("/me").status_code == 410
    assert a.post("/me", {"display_name": "Back"}).status_code == 410
    with engine.connect() as c:
        n = c.execute(text("SELECT count(*) FROM users WHERE auth_sub = :s"), {"s": a.sub})
        assert n.scalar_one() == 0


def test_deletion_needs_the_exact_confirmation(engine: Engine, a: Login) -> None:
    before = rows(engine, a.uid)
    for body in ({}, {"confirm": "delete"}, {"confirm": "DELETE", "user_id": "x"}):
        assert a.post("/me/delete", body).status_code == 422
    assert rows(engine, a.uid) == before


@pytest.mark.parametrize(
    "failure",
    [
        {"down": True},
        {"garbage": True},
        {"status": 500},
        {"status": 401},
        {"status": 404},  # could be a wrong URL
        {"status": 404, "body": b"<html>"},
    ],
)
def test_a_provider_failure_is_reported_and_a_retry_finishes(
    engine: Engine, a: Login, provider: Provider, failure: dict[str, Any]
) -> None:
    for name, value in failure.items():
        setattr(provider, name, value)

    r = a.delete()
    assert (r.status_code, r.json()["code"]) == (502, "login_not_deleted")
    assert rows(engine, a.uid)["users"] == []  # the data is gone either way
    assert marker(engine, a.sub).identity_deleted_at is None

    provider.down = provider.garbage = False
    provider.status, provider.body = 200, b"{}"
    assert a.delete().status_code == 200
    assert marker(engine, a.sub).identity_deleted_at is not None
    assert a.delete().status_code == 200  # finished: nothing more to ask the provider
    assert len(provider.calls) == 2


def test_a_login_already_gone_counts_as_deleted(a: Login, provider: Provider) -> None:
    provider.status, provider.body = 404, b'{"error_code": "user_not_found"}'
    assert a.delete().status_code == 200


def test_a_deletion_that_fails_part_way_removes_nothing(engine: Engine, a: Login) -> None:
    """A table the function does not know blocks the last DELETE, and all of it rolls back."""
    before = rows(engine, a.uid)
    with engine.connect() as c:
        c.execute(text("CREATE TABLE forgotten (user_id uuid REFERENCES users (id))"))
        c.execute(text("INSERT INTO forgotten VALUES (:u)"), {"u": a.uid})
        with pytest.raises(DBAPIError, match="forgotten"):
            c.execute(text("SELECT delete_account(:s)"), {"s": a.sub})
        c.rollback()  # the table goes too
    assert rows(engine, a.uid) == before
    assert marker(engine, a.sub) is None


def test_the_purge_setting_is_cleared_before_the_function_returns(
    engine: Engine, a: Login, b: Login
) -> None:
    with engine.connect() as c:
        c.execute(text("SELECT delete_account(:s)"), {"s": a.sub})
        with pytest.raises(DBAPIError):
            c.execute(text("DELETE FROM postings WHERE user_id = :u"), {"u": b.uid})
        c.rollback()


def test_only_confirmed_markers_expire(engine: Engine, a: Login) -> None:
    old, stuck = f"old|{uuid.uuid4()}", f"stuck|{uuid.uuid4()}"
    with engine.connect() as c:
        c.execute(
            text(
                "INSERT INTO account_deletions VALUES"
                " (:old, now() - interval '60 days', now() - interval '31 days'),"
                " (:stuck, now() - interval '60 days', NULL)"
            ),
            {"old": old, "stuck": stuck},
        )
        c.execute(text("SELECT delete_account(:s)"), {"s": a.sub})
        left = set(c.execute(text("SELECT auth_sub FROM account_deletions")).scalars())
        c.rollback()
    assert old not in left
    assert {stuck, a.sub} <= left


# --- Deletion racing other requests ------------------------------------------------------------


@pytest.fixture
def pool() -> Iterator[ThreadPoolExecutor]:
    with ThreadPoolExecutor(1) as p:
        yield p


def waits(f: Future[httpx.Response]) -> bool:
    return not wait([f], timeout=0.5).done


def test_deletion_waits_for_a_write_in_progress_and_removes_it(
    engine: Engine, a: Login, provider: Provider, pool: ThreadPoolExecutor
) -> None:
    with Session(engine) as s:
        assert _user_exists(s, a.uid)  # what every write does first
        deletion = pool.submit(a.delete)
        blocked = waits(deletion)
        ledger.set_memo(s, a.uid, a.spend, "late")
        s.commit()
    assert blocked
    assert deletion.result(10).status_code == 200
    assert [name for name, found in rows(engine, a.uid).items() if found] == []


@pytest.mark.parametrize("known", [True, False])
def test_a_request_during_a_deletion_waits_and_gets_410(
    engine: Engine, api: TestClient, a: Login, pool: ThreadPoolExecutor, known: bool
) -> None:
    """Also for a login that never made a request, which has no user row to wait on."""
    login = a if known else Login(api, f"new|{uuid.uuid4()}", a.uid, a.bank, a.spend)
    with engine.connect() as c:
        c.execute(text("SELECT delete_account(:s)"), {"s": login.sub})
        request = pool.submit(login.post, "/me", {"display_name": "Late"})
        blocked = waits(request)
        c.commit()
    assert request.result(10).status_code == 410
    if not known:
        assert blocked
    with engine.connect() as c:
        n = c.execute(text("SELECT count(*) FROM users WHERE auth_sub = :s"), {"s": login.sub})
        assert n.scalar_one() == 0


# --- The API's database role (migration 0006) -----------------------------------------------


@pytest.fixture
def role(engine: Engine) -> Engine:
    return as_api_role(engine.url.render_as_string(hide_password=False))


def test_the_api_role_owns_nothing_and_has_no_special_rights(role: Engine) -> None:
    with role.connect() as c:
        assert c.execute(select(func.current_user())).scalar_one() == "parity_api"
        flags = c.execute(
            text(
                "SELECT rolsuper, rolcreatedb, rolcreaterole, rolbypassrls, rolreplication"
                " FROM pg_roles WHERE rolname = 'parity_api'"
            )
        ).one()
        assert not any(flags)
        owned = text("SELECT count(*) FROM pg_class WHERE relowner = 'parity_api'::regrole")
        assert c.execute(owned).scalar_one() == 0


@pytest.mark.parametrize(
    "statement",
    [
        "DELETE FROM postings",
        "UPDATE postings SET amount_minor = 1",
        "DELETE FROM transactions",
        "DELETE FROM accounts",
        "DELETE FROM users",
        "UPDATE users SET auth_sub = 'x'",
        "TRUNCATE postings",
        "ALTER TABLE postings DISABLE TRIGGER ALL",
        "DROP TABLE postings CASCADE",
        "CREATE TABLE public.mine (x int)",
        "CREATE TEMPORARY TABLE postings (x int)",
        "INSERT INTO account_deletions (auth_sub) VALUES ('x')",
        "DELETE FROM account_deletions",
        "SELECT * FROM alembic_version",
    ],
)
def test_the_api_role_cannot(role: Engine, statement: str) -> None:
    with role.connect() as c:
        # Even with the purge setting, which any session can set for itself.
        c.execute(text("SELECT set_config('fulcrum.purge_user_id', 'x', true)"))
        with pytest.raises(DBAPIError, match="permission denied|must be owner"):
            c.execute(text(statement))
        c.rollback()
