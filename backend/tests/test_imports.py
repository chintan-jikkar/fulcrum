"""Statement import over HTTP and in the service (docs/IMPORT.md). All data here is made up."""

import asyncio
import random
import time
import uuid
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from typing import Any

import httpx
import pytest
from sqlalchemy import Connection, Engine, create_engine, delete, func, inspect, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import statements
from app.config import settings
from app.main import app
from app.models.ledger import (
    AccountSubtype,
    CategoryKind,
    IdempotencyKey,
    Posting,
    StatementImport,
    StatementRow,
    Transaction,
    User,
)
from app.routers import imports as routes
from app.services import categories, imports, ledger
from app.services.ledger import Conflict, RuleViolation
from tests.conftest import migrate, recreate_database
from tests.test_api import Caller
from tests.test_ledger_service import Book, make_book
from tests.test_locks import race

CSV = (
    "Date,Description,Amount\n"
    "03/02/2026,CORNER GROCER 0042,-12.00\n"
    "03/03/2026,ACME PAYROLL,1500.00\n"
    "03/04/2026,BLUE CAFE,-4.50\n"
)
DAY = date(2026, 3, 2)


@pytest.fixture
def them(me: Caller, engine: Engine) -> Caller:
    return Caller(me.api, engine)


def upload(
    who: Caller,
    account: str,
    data: str | bytes = CSV,
    source: str = "csv",
    key: str | None = None,
) -> httpx.Response:
    headers = {"X-Test-User": str(who.uid), "Idempotency-Key": key or str(uuid.uuid4())}
    r: httpx.Response = who.api.post(
        f"/imports?account_id={account}&source={source}",
        content=data.encode() if isinstance(data, str) else data,
        headers=headers,
    )
    return r


def start(who: Caller, account: str, data: str | bytes = CSV) -> str:
    r = upload(who, account, data)
    assert r.status_code == 201, r.text
    return str(r.json()["id"])


def rows(who: Caller, import_id: str) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = who.get(f"/imports/{import_id}")["rows"]
    return found


def edit(who: Caller, import_id: str, row: dict[str, Any], **body: Any) -> httpx.Response:
    return who.post_raw(f"/imports/{import_id}/rows/{row['id']}", **body)


def categorise(who: Caller, import_id: str) -> None:
    for row in rows(who, import_id):
        if row["needs"] == "category":
            name = "Salary" if row["template"] == "income" else "Groceries"
            assert edit(who, import_id, row, category_id=who.cat[name]).status_code == 200


def commit(who: Caller, import_id: str) -> httpx.Response:
    return who.post_raw(f"/imports/{import_id}/commit")


def balance(engine: Engine, who: Caller, account: str) -> int:
    with Session(engine) as s:
        return ledger.balance_raw(s, who.uid, uuid.UUID(account))


def count(engine: Engine, who: Caller, model: Any) -> int:
    with Session(engine) as s:
        q = select(func.count()).select_from(model).where(model.user_id == who.uid)
        return s.scalar(q) or 0


def age(engine: Engine, import_id: str, days: int) -> None:
    with engine.begin() as c:
        c.execute(
            text("UPDATE statement_imports SET created_at = now() - :d WHERE id = :i"),
            {"d": timedelta(days=days), "i": import_id},
        )


# --- The whole way through -------------------------------------------------------------------


def test_upload_correct_and_commit(me: Caller, engine: Engine) -> None:
    bank = me.account("Chase", "bank", opening=100000)
    r = upload(me, bank)
    assert r.status_code == 201, r.text
    import_id = r.json()["id"]
    assert r.json() == {
        "id": import_id,
        "rows": 3,
        "unread_lines": 0,
        "included": 3,
        "duplicates": 0,
    }
    got = rows(me, import_id)
    assert [(x["template"], x["amount"]["minor"], x["needs"]) for x in got] == [
        ("spend", -1200, "category"),
        ("income", 150000, "category"),
        ("spend", -450, "category"),
    ]
    assert got[0]["amount"]["display"] == "-$12.00"

    blocked = commit(me, import_id)
    assert blocked.status_code == 422
    assert "row 1" in blocked.json()["detail"]
    assert "GROCER" not in blocked.text
    assert balance(engine, me, bank) == 100000

    categorise(me, import_id)
    assert edit(me, import_id, got[2], include=False).status_code == 200
    r = commit(me, import_id)
    assert r.status_code == 200, r.text
    assert r.json() == {"id": import_id, "added": 2, "left_out": 1}
    assert balance(engine, me, bank) == 100000 - 1200 + 150000
    with Session(engine) as s:
        total = s.scalar(select(func.sum(Posting.amount_minor)).where(Posting.user_id == me.uid))
        assert total == 0
    memos = {t["memo"] for t in me.get("/transactions")}
    assert {"CORNER GROCER 0042", "ACME PAYROLL"} <= memos

    done = me.get(f"/imports/{import_id}")
    assert done["committed_at"] and [bool(x["transaction_id"]) for x in done["rows"]] == [
        True,
        True,
        False,
    ]
    assert [x["duplicate"] for x in done["rows"]] == [None] * 3
    assert commit(me, import_id).status_code == 409
    assert edit(me, import_id, got[0], include=False).status_code == 409
    assert me.post_raw(f"/imports/{import_id}/flip").status_code == 409
    assert me.post_raw(f"/imports/{import_id}/discard").status_code == 409
    assert balance(engine, me, bank) == 248800


def test_stored_responses_hold_no_description_and_a_replay_adds_nothing(
    me: Caller, engine: Engine
) -> None:
    bank = me.account("Chase", "bank")
    first = upload(me, bank, key="k1")
    assert upload(me, bank, key="k1").json() == first.json()
    assert count(engine, me, StatementImport) == 1
    other = upload(me, bank, CSV.replace("4.50", "4.75"), key="k1")
    assert (other.status_code, other.json()["code"]) == (409, "idempotency_key_reused")

    import_id = first.json()["id"]
    categorise(me, import_id)
    me.post_raw(f"/imports/{import_id}/flip")
    me.post_raw(f"/imports/{import_id}/flip")
    categorise(me, import_id)
    assert commit(me, import_id).status_code == 200
    with Session(engine) as s:
        q = select(IdempotencyKey.response_body).where(IdempotencyKey.user_id == me.uid)
        stored = " ".join(str(body) for body in s.scalars(q) if body and "memo" not in body)
    assert "GROCER" not in stored and "PAYROLL" not in stored


def test_a_file_that_cannot_be_read_says_so_without_quoting_it(
    me: Caller, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    bank = me.account("Chase", "bank")
    r = upload(me, bank, "SECRET-MARKER,1,2\n")
    assert r.status_code == 422 and "SECRET" not in r.text

    def boom(*args: object) -> None:
        raise ValueError("SECRET-MARKER")

    monkeypatch.setattr(statements, "read", boom)
    r = upload(me, bank)
    assert r.status_code == 422 and "SECRET" not in r.text + caplog.text


def test_which_accounts_can_take_an_import(me: Caller) -> None:
    sam = me.post("/counterparties", name="Sam")["id"]
    bank = me.account("Chase", "bank", opening=100)
    me.txn("lend", 100, counterparty_id=sam, funding_id=bank)
    person = next(a for a in me.get("/accounts") if a["subtype"] == "receivable")["id"]
    assert upload(me, person).status_code == 422
    assert me.post_raw(f"/accounts/{bank}/archive").status_code == 200
    assert upload(me, bank).json()["code"] == "I4"
    assert upload(me, str(uuid.uuid4())).status_code == 404


# --- Rows ------------------------------------------------------------------------------------


def test_editing_a_row(me: Caller) -> None:
    bank = me.account("Chase", "bank")
    other = me.account("Savings", "bank")
    card = me.account("Visa", "credit_card")
    sam = me.post("/counterparties", name="Sam")["id"]
    i = start(me, bank)
    out, paid, _ = rows(me, i)

    def now() -> dict[str, Any]:
        return rows(me, i)[0]

    assert edit(me, i, out, category_id=me.cat["Groceries"]).status_code == 200
    assert edit(me, i, out, template="transfer").status_code == 200
    assert (now()["category_id"], now()["needs"]) == (None, "account")
    assert edit(me, i, out, other_account_id=card).status_code == 422  # a card takes a payment
    assert edit(me, i, out, other_account_id=bank).status_code == 422
    assert edit(me, i, out, other_account_id=other).status_code == 200
    assert now()["needs"] is None
    assert edit(me, i, out, template="card_payment").status_code == 200
    assert now()["other_account_id"] is None  # the bank account no longer fits
    assert edit(me, i, out, other_account_id=card).status_code == 200
    assert edit(me, i, out, template="lend", counterparty_id=sam).status_code == 200
    assert (now()["counterparty_id"], now()["other_account_id"], now()["needs"]) == (
        sam,
        None,
        None,
    )
    assert edit(me, i, out, template="income").status_code == 422  # money out
    assert edit(me, i, out, category_id=me.cat["Groceries"]).status_code == 422  # a lend
    assert edit(me, i, paid, category_id=me.cat["Groceries"]).status_code == 422  # not income
    assert edit(me, i, out, amount_minor=0).status_code == 422
    assert edit(me, i, out, amount_minor=2**63).status_code == 422
    assert edit(me, i, out, amount_minor=700, occurred_on="2026-03-09").status_code == 200
    assert (now()["template"], now()["amount"]["minor"], now()["occurred_on"]) == (
        "income",
        700,
        "2026-03-09",
    )
    assert now()["counterparty_id"] is None
    assert edit(me, i, out, include=False).status_code == 200
    assert now()["include"] is False
    assert edit(me, i, out, include=None).status_code == 200
    assert now()["include"] is None
    assert edit(me, i, out, description="x").status_code == 422


def test_card_rows_and_flip(me: Caller) -> None:
    card = me.account("Visa", "credit_card")
    data = (
        "Date,Description,Type,Amount\n"
        "03/02/2026,CORNER GROCER,Sale,-12.00\n"
        "03/03/2026,PAYMENT THANK YOU,Payment,50.00\n"
        "03/04/2026,SHOE SHOP,Return,8.00\n"
    )
    i = start(me, card, data)
    assert [x["template"] for x in rows(me, i)] == ["spend", "card_payment", "refund"]
    assert edit(me, i, rows(me, i)[0], template="transfer").status_code == 422
    assert me.post_raw(f"/imports/{i}/flip").status_code == 200
    assert [(x["amount"]["minor"], x["template"]) for x in rows(me, i)] == [
        (1200, "refund"),
        (-5000, "spend"),
        (-800, "spend"),
    ]


def test_every_template_commits(me: Caller, engine: Engine) -> None:
    bank = me.account("Chase", "bank", opening=100000)
    savings = me.account("Savings", "bank", opening=100000)
    card = me.account("Visa", "credit_card")
    sam = me.post("/counterparties", name="Sam")["id"]
    plan = [
        ("-1.00", "spend", {"category_id": me.cat["Groceries"]}),
        ("-2.00", "transfer", {"other_account_id": savings}),
        ("-3.00", "card_payment", {"other_account_id": card}),
        ("-4.00", "lend", {"counterparty_id": sam}),
        ("-5.00", "repay_friend", {"counterparty_id": sam}),
        ("6.00", "income", {"category_id": me.cat["Salary"]}),
        ("7.00", "refund", {"category_id": me.cat["Groceries"]}),
        ("8.00", "transfer", {"other_account_id": savings}),
        ("9.00", "friend_repay", {"counterparty_id": sam}),
        ("10.00", "borrow", {"counterparty_id": sam}),
    ]
    data = "Date,Description,Amount\n" + "".join(f"03/02/2026,Row,{a}\n" for a, _, _ in plan)
    i = start(me, bank, data)
    for row, (_, template, extra) in zip(rows(me, i), plan, strict=True):
        assert edit(me, i, row, template=template, **extra).status_code == 200
    r = commit(me, i)
    assert r.status_code == 200, r.text
    assert balance(engine, me, bank) == 100000 + (-1 - 2 - 3 - 4 - 5 + 6 + 7 + 8 + 9 + 10) * 100
    assert balance(engine, me, savings) == 100000 - 600
    assert balance(engine, me, card) == 300

    on_card = start(me, card, "Date,Description,Amount\n03/20/2026,Payment,30.00\n")
    (row,) = rows(me, on_card)
    assert edit(me, on_card, row, template="card_payment", other_account_id=bank).status_code == 200
    assert commit(me, on_card).status_code == 200
    assert balance(engine, me, card) == 3300


def test_commit_is_all_or_nothing(me: Caller, engine: Engine) -> None:
    bank = me.account("Chase", "bank")
    savings = me.account("Savings", "bank")
    i = start(me, bank)
    categorise(me, i)
    assert edit(me, i, rows(me, i)[2], template="transfer", other_account_id=savings).is_success
    assert me.post_raw(f"/accounts/{savings}/archive").status_code == 200

    r = commit(me, i)

    assert (r.status_code, r.json()["code"]) == (422, "I4")
    assert "row 3" in r.json()["detail"]
    assert count(engine, me, Transaction) == 0
    assert me.get(f"/imports/{i}")["committed_at"] is None


def test_the_category_comes_from_the_last_time(me: Caller) -> None:
    bank = me.account("Chase", "bank", opening=100000)
    me.txn("spend", 999, funding_id=bank, category_id=me.cat["Groceries"], memo="Corner Grocer #7")
    i = start(me, bank)
    assert [x["category_id"] for x in rows(me, i)] == [me.cat["Groceries"], None, None]


def test_the_files_own_category_fills_what_is_left(me: Caller, engine: Engine) -> None:
    card = me.account("Visa", "credit_card")
    me.txn("spend", 999, funding_id=card, category_id=me.cat["Eating out"], memo="Corner Grocer")
    text_ = (
        "Transaction Date,Description,Category,Type,Amount\n"
        "03/02/2026,CORNER GROCER,Groceries,Sale,-12.00\n"  # my own choice before wins
        "03/03/2026,POWER CO,Bills & Utilities,Sale,-40.00\n"
        "03/04/2026,SHOE SHOP,shopping,Return,8.00\n"
        "03/05/2026,PAYMENT THANK YOU,Utilities,Payment,50.00\n"
        "03/06/2026,ODD SHOP,Zebra words,Sale,-3.00\n"  # nothing of mine: left to choose
        "03/07/2026,JOB,Salary,Sale,-4.00\n"  # an income category does not fit a spend
    )
    i = start(me, card, text_)
    want = [me.cat["Eating out"], me.cat["Utilities"], me.cat["Shopping"], None, None, None]
    assert [x["category_id"] for x in rows(me, i)] == want
    assert "zebra" not in str(me.get(f"/imports/{i}")).lower()  # the bank's word is not kept
    # The file is gone by the time of a flip, but what still fits stays.
    assert me.post_raw(f"/imports/{i}/flip").status_code == 200
    assert [x["category_id"] for x in rows(me, i)] == want


def test_the_files_category_does_not_hide_a_transfer(me: Caller) -> None:
    bank, reserve = me.account("Union", "bank"), me.account("Reserve", "bank")
    text_ = "Date,Description,Category,Amount\n03/02/2026,TRANSFER TO RESERVE,Shopping,-30.00\n"
    row = rows(me, start(me, bank, text_))[0]
    assert (row["template"], row["other_account_id"], row["category_id"]) == (
        "transfer",
        reserve,
        None,
    )


def test_the_files_category_never_finds_an_archived_or_foreign_one(
    me: Caller, them: Caller
) -> None:
    them.post("/categories", name="Falconry", kind="expense")
    mine = me.post("/categories", name="Archery", kind="expense")["id"]
    assert me.post_raw(f"/categories/{mine}/archive").status_code == 200
    text_ = (
        "Date,Description,Category,Amount\n"
        "03/02/2026,A SHOP,Archery,-3.00\n03/02/2026,B SHOP,Falconry,-4.00\n"
    )
    got = rows(me, start(me, me.account("Chase", "bank"), text_))
    assert [x["category_id"] for x in got] == [None, None]


# --- Duplicates ------------------------------------------------------------------------------


def typed(me: Caller, bank: str, amount: int, day: date, memo: str) -> str:
    r = me.post(
        "/transactions/spend",
        funding_id=bank,
        category_id=me.cat["Groceries"],
        amount_minor=amount,
        occurred_on=day.isoformat(),
        memo=memo,
    )
    return str(r["id"])


def test_a_line_naming_my_own_account_is_not_spending(me: Caller) -> None:
    """A transfer or card payment left as a spend would count twice."""
    checking = me.account("Union Checking", "bank")
    reserve = me.account("Reserve", "bank")
    card = me.account("Platinum", "credit_card")
    me.account("Cash", "cash")
    text = (
        "Date,Description,Amount\n"
        "03/02/2026,ONLINE TRANSFER TO RESERVE 0042,-300.00\n"
        "03/03/2026,PLATINUM CARD PAYMENT,-120.00\n"
        "03/04/2026,TRANSFER FROM RESERVE,50.00\n"
        "03/05/2026,RESERVE WINE BAR,-31.00\n"  # no word for moving money
        "03/06/2026,CASH APP PAYMENT,-9.00\n"  # never guessed to be the wallet
        "03/07/2026,TRANSFER RESERVE PLATINUM,-5.00\n"  # two of mine: not guessed
    )
    got = [(r["template"], r["other_account_id"]) for r in rows(me, start(me, checking, text))]
    spend = ("spend", None)
    assert got == [
        ("transfer", reserve),
        ("card_payment", card),
        ("transfer", reserve),
        spend,
        spend,
        spend,
    ]
    paid = (
        "Date,Description,Amount\n"
        "03/03/2026,PAYMENT FROM UNION CHECKING,-120.00\n"
        "03/04/2026,SHOES,40.00\n"
    )
    first = rows(me, start(me, card, paid))[0]
    assert (first["template"], first["other_account_id"]) == ("card_payment", checking)


def test_what_i_called_spending_before_stays_spending(me: Caller) -> None:
    checking = me.account("Union Checking", "bank")
    me.account("Reserve", "bank")
    me.post(
        "/transactions/spend",
        amount_minor=900,
        occurred_on="2026-03-01",
        funding_id=checking,
        category_id=me.cat["Groceries"],
        memo="RESERVE PAYMENT",
    )
    text = "Date,Description,Amount\n03/02/2026,RESERVE PAYMENT,-31.00\n"
    row = rows(me, start(me, checking, text))[0]
    assert (row["template"], row["category_id"]) == ("spend", me.cat["Groceries"])


def test_same_and_likely_duplicates_are_left_out(me: Caller, engine: Engine) -> None:
    bank = me.account("Chase", "bank", opening=100000)
    typed(me, bank, 1200, DAY, "Corner Grocer")
    typed(me, bank, 450, DAY, "coffee")  # posted two days later under another name
    i = start(me, bank)
    got = rows(me, i)
    assert [(x["duplicate"], x["included"]) for x in got] == [
        ("same", False),
        (None, True),
        ("likely", False),
    ]
    before = balance(engine, me, bank)
    categorise(me, i)
    assert commit(me, i).json() == {"id": i, "added": 1, "left_out": 2}
    assert balance(engine, me, bank) == before + 150000


def test_a_duplicate_put_back_is_added(me: Caller, engine: Engine) -> None:
    bank = me.account("Chase", "bank", opening=100000)
    typed(me, bank, 1200, DAY, "Corner Grocer")
    i = start(me, bank)
    categorise(me, i)
    assert edit(me, i, rows(me, i)[0], include=True).status_code == 200
    assert rows(me, i)[0]["duplicate"] == "same"
    assert commit(me, i).json()["added"] == 3


def test_each_existing_transaction_explains_one_row(me: Caller) -> None:
    bank = me.account("Chase", "bank", opening=100000)
    typed(me, bank, 450, DAY + timedelta(days=1), "coffee")
    data = (
        "Date,Description,Amount\n"
        "03/02/2026,BLUE CAFE,-4.50\n"
        "03/03/2026,BLUE CAFE,-4.50\n"
        "03/07/2026,BLUE CAFE,-4.50\n"
    )
    i = start(me, bank, data)
    assert [x["duplicate"] for x in rows(me, i)] == [None, "likely", None]


def test_void_opening_and_far_transactions_explain_nothing(me: Caller) -> None:
    bank = me.account("Chase", "bank")
    me.txn("opening", 150000, account_id=bank)
    gone = typed(me, bank, 1200, DAY, "Corner Grocer")
    assert me.post_raw(f"/transactions/{gone}/void").status_code == 200
    typed(me, bank, 450, DAY + timedelta(days=6), "coffee")  # four days from the row
    data = CSV.replace("03/03/2026", me.today.strftime("%m/%d/%Y"))
    assert [x["duplicate"] for x in rows(me, start(me, bank, data))] == [None] * 3


def test_nothing_to_add_keeps_the_draft(me: Caller) -> None:
    bank = me.account("Chase", "bank")
    i = start(me, bank)
    categorise(me, i)
    assert commit(me, i).status_code == 200
    again = start(me, bank)
    r = commit(me, again)
    assert (r.status_code, r.json()["code"]) == (422, "imports")
    assert me.get(f"/imports/{again}")["committed_at"] is None


# --- Tenants ---------------------------------------------------------------------------------


def test_another_users_ids_are_404(me: Caller, them: Caller, engine: Engine) -> None:
    their_bank = them.account("Theirs", "bank")
    their_card = them.account("Card", "credit_card")
    their_person = them.post("/counterparties", name="Kim")["id"]
    theirs = start(them, their_bank)
    their_row = rows(them, theirs)[0]
    bank = me.account("Mine", "bank")
    mine = start(me, bank)
    row = rows(me, mine)[0]
    headers = {"X-Test-User": str(me.uid)}

    attempts = [
        upload(me, their_bank),
        me.api.get(f"/imports/{theirs}", headers=headers),
        edit(me, theirs, their_row, include=False),
        edit(me, mine, their_row, include=False),
        edit(me, theirs, row, include=False),
        me.post_raw(f"/imports/{theirs}/flip"),
        me.post_raw(f"/imports/{theirs}/commit"),
        me.post_raw(f"/imports/{theirs}/discard"),
        edit(me, mine, row, category_id=them.cat["Groceries"]),
        edit(me, mine, row, other_account_id=their_card),
        edit(me, mine, row, counterparty_id=their_person),
    ]

    assert [r.status_code for r in attempts] == [404] * len(attempts)
    assert [x["id"] for x in me.get("/imports")] == [mine]
    assert [x["id"] for x in them.get("/imports")] == [theirs]
    assert rows(them, theirs)[0] == their_row
    assert rows(me, mine)[0] == row


@pytest.mark.parametrize("column", ["category_id", "other_account_id", "counterparty_id"])
def test_the_database_refuses_a_row_that_points_at_another_tenant(
    me: Caller, them: Caller, engine: Engine, column: str
) -> None:
    other = {
        "category_id": them.cat["Groceries"],
        "other_account_id": them.account("Theirs", "bank"),
        "counterparty_id": them.post("/counterparties", name="Kim")["id"],
    }[column]
    i = start(me, me.account("Mine", "bank"))
    with pytest.raises(IntegrityError), engine.begin() as c:
        c.execute(
            text(f"UPDATE statement_rows SET {column} = :v WHERE import_id = :i"),
            {"v": other, "i": i},
        )


# --- Limits, expiry, discard -----------------------------------------------------------------


def test_five_open_imports(me: Caller) -> None:
    bank = me.account("Chase", "bank")
    made = [start(me, bank) for _ in range(5)]
    r = upload(me, bank)
    assert (r.status_code, r.json()["code"]) == (422, "imports")
    r = me.post_raw(f"/imports/{made[0]}/discard")
    assert r.json() == {"id": made[0], "rows": 3}
    assert upload(me, bank).status_code == 201


def test_discard_removes_the_rows(me: Caller, engine: Engine) -> None:
    i = start(me, me.account("Chase", "bank"))
    assert me.post_raw(f"/imports/{i}/discard").status_code == 200
    assert (count(engine, me, StatementImport), count(engine, me, StatementRow)) == (0, 0)


def test_expired_imports_are_hidden_and_swept_for_everyone(
    me: Caller, them: Caller, engine: Engine
) -> None:
    bank = me.account("Chase", "bank")
    old = [start(me, bank) for _ in range(5)]
    row = rows(me, old[0])[0]
    theirs = start(them, them.account("Theirs", "bank"))
    for i in [*old, theirs]:
        age(engine, i, 8)

    assert me.get("/imports") == []
    headers = {"X-Test-User": str(me.uid)}
    assert me.api.get(f"/imports/{old[0]}", headers=headers).status_code == 404
    assert edit(me, old[0], row, include=False).status_code == 404
    assert commit(me, old[0]).status_code == 404
    start(me, bank)  # expired drafts do not count against the five
    assert count(engine, me, StatementImport) == 1
    assert (count(engine, them, StatementImport), count(engine, them, StatementRow)) == (0, 0)


def test_over_5_mb_is_413(me: Caller) -> None:
    bank = me.account("Chase", "bank")
    r = upload(me, bank, b"x" * (5 * 1024 * 1024 + 1))
    assert (r.status_code, r.json()["code"]) == (413, "too_large")


@pytest.mark.parametrize("length", [None, b"10"])
def test_a_long_body_is_cut_off_before_it_is_all_read(me: Caller, length: bytes | None) -> None:
    """Straight to the ASGI app: the test client would hand over the whole body at once."""
    taken, sent = 0, []

    async def receive() -> dict[str, Any]:
        nonlocal taken
        taken += 1
        assert taken < 50, "the body was read without limit"
        return {"type": "http.request", "body": b"x" * 1024 * 1024, "more_body": True}

    async def send(message: Any) -> None:
        sent.append(message)

    headers = [(b"x-test-user", str(me.uid).encode()), (b"idempotency-key", b"big")]
    if length:
        headers.append((b"content-length", length))
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": "/imports",
        "raw_path": b"/imports",
        "query_string": f"account_id={uuid.uuid4()}&source=csv".encode(),
        "root_path": "",
        "headers": headers,
        "client": ("test", 1),
        "server": ("test", 80),
    }

    async def run() -> None:
        await asyncio.wait_for(app(scope, receive, send), 30)

    asyncio.run(run())

    assert next(m["status"] for m in sent if m["type"] == "http.response.start") == 413
    assert taken <= 7


def test_at_most_two_pdf_reads_and_one_a_user(me: Caller, them: Caller) -> None:
    bank = me.account("Chase", "bank")
    theirs = them.account("Theirs", "bank")

    def pdf(who: Caller, account: str, key: str | None = None) -> int:
        return upload(who, account, b"%PDF", source="pdf", key=key).status_code

    with routes.pdf_slot(uuid.uuid4()) as one, routes.pdf_slot(uuid.uuid4()) as two:
        assert one and two
        r = upload(me, bank, b"%PDF", source="pdf", key="p")
        assert (r.status_code, r.json()["code"]) == (429, "busy")
        assert upload(me, bank).status_code == 201  # a CSV needs no slot
    with routes.pdf_slot(me.uid) as mine:
        assert mine
        assert pdf(me, bank, "p") == 429  # one of mine is being read
        assert pdf(them, theirs) == 422  # the other slot is for someone else
    assert pdf(me, bank, "p") == 422  # not stored
    for _ in range(3):  # a refused file gives its slot back
        assert pdf(me, bank) == 422


def test_a_pdf_slot_is_given_back_after_an_error() -> None:
    user = uuid.uuid4()
    for _ in range(3):
        with pytest.raises(ZeroDivisionError), routes.pdf_slot(user) as got:
            assert got
            1 / 0  # noqa: B018


@pytest.mark.parametrize("day", ["0001-01-01", "9999-12-31", "1999-12-31"])
def test_a_date_far_outside_is_refused(me: Caller, day: str) -> None:
    i = start(me, me.account("Chase", "bank"))
    r = edit(me, i, rows(me, i)[0], occurred_on=day)
    assert (r.status_code, r.json()["code"]) == (422, "occurred_on")
    assert len(rows(me, i)) == 3


# --- Matching --------------------------------------------------------------------------------


def brute(found_rows: list[imports.Row], txns: list[imports.Txn]) -> dict[uuid.UUID, str]:
    """Every pair, best first: what `_match` must agree with."""
    pairs = []
    for row in found_rows:
        for txn in txns:
            apart = abs((row.day - txn.day).days)
            if row.amount == txn.amount and apart <= 3:
                rank = -1 if not apart and row.words == txn.words else apart
                pairs.append((rank, row.position, row.id, txn.id))
    found: dict[uuid.UUID, str] = {}
    used: set[uuid.UUID] = set()
    for rank, _, row_id, txn_id in sorted(pairs, key=lambda p: p[:2]):
        if row_id not in found and txn_id not in used:
            found[row_id] = "same" if rank < 0 else "likely"
            used.add(txn_id)
    return found


def made_up(rng: random.Random, n: int, m: int) -> tuple[list[imports.Row], list[imports.Txn]]:
    def day() -> date:
        return DAY + timedelta(days=rng.randrange(12))

    found = [
        imports.Row(uuid.uuid4(), p, day(), rng.choice([100, -200]), rng.choice("abc"))
        for p in range(1, n + 1)
    ]
    txns = [
        imports.Txn(uuid.uuid4(), day(), rng.choice([100, -200]), rng.choice("abc"))
        for _ in range(m)
    ]
    return found, sorted(txns, key=lambda t: (t.day, t.id))


def test_matching_agrees_with_trying_every_pair() -> None:
    rng = random.Random(7)
    for _ in range(2000):
        found, txns = made_up(rng, rng.randrange(1, 12), rng.randrange(12))
        assert imports._match(found, txns) == brute(found, txns)


def test_matching_many_equal_amounts_is_quick() -> None:
    found, txns = made_up(random.Random(1), 1000, 100_000)
    began = time.perf_counter()
    imports._match(found, txns)
    assert time.perf_counter() - began < 2


# --- With other writes at the same time ------------------------------------------------------


@pytest.fixture
def book(engine: Engine) -> Iterator[Book]:
    yield from make_book(engine)


def staged(b: Book, account: uuid.UUID, data: str = CSV) -> uuid.UUID:
    imp = imports.create(b.s, b.uid, account, "csv", data.encode())
    for row in b.s.scalars(select(StatementRow).where(StatementRow.import_id == imp.id)):
        kind = "Salary" if row.template == "income" else "Groceries"
        row.category_id = b.category(kind)
    b.s.commit()
    return imp.id


def commit_as(b: Book, import_id: uuid.UUID) -> Any:
    def call(s: Session) -> None:
        try:
            imports.commit(s, b.uid, import_id)
        except Conflict:
            raise RuleViolation("conflict", "already committed") from None

    return call


def written(engine: Engine, b: Book) -> int:
    with Session(engine) as s:
        q = select(func.count()).where(Transaction.user_id == b.uid, Transaction.memo != "")
        return s.scalar(q) or 0


@pytest.mark.parametrize(("same", "want"), [(True, "conflict"), (False, "imports")])
def test_two_commits_at_once_add_once(engine: Engine, book: Book, same: bool, want: str) -> None:
    b = book
    one = staged(b, b.chase)
    two = one if same else staged(b, b.chase)

    outcome, blocked = race(engine, commit_as(b, one), commit_as(b, two))

    assert (outcome, blocked) == (want, True)
    assert written(engine, b) == 3


def test_two_commits_over_http_at_once(me: Caller, engine: Engine) -> None:
    bank = me.account("Chase", "bank")
    i = start(me, bank)
    categorise(me, i)
    with ThreadPoolExecutor(2) as pool:
        codes = sorted(r.status_code for r in pool.map(commit, [me, me], [i, i]))
    assert codes == [200, 409]
    assert count(engine, me, Transaction) == 3


def test_a_typed_entry_in_flight_is_seen_by_the_commit(engine: Engine, book: Book) -> None:
    b = book
    i = staged(b, b.chase)
    food = b.category("Groceries")

    outcome, blocked = race(
        engine,
        lambda s: ledger.spend(
            s, b.uid, funding_id=b.chase, amount_minor=1200, category_id=food, occurred_on=DAY
        ),
        commit_as(b, i),
    )

    assert (outcome, blocked) == ("written", True)
    assert written(engine, b) == 2  # the grocer row is now a likely duplicate


def test_a_merge_moves_staged_rows_and_waits_for_a_commit(engine: Engine, book: Book) -> None:
    b = book
    old, new = b.category("Groceries"), b.category("Eating out")
    waiting = staged(b, b.chase)
    i = staged(b, b.chase, CSV.replace("2026", "2025"))

    outcome, blocked = race(engine, commit_as(b, i), lambda s: categories.merge(s, b.uid, old, new))

    assert (outcome, blocked) == ("written", True)
    with Session(engine) as s:
        q = select(StatementRow.category_id).where(StatementRow.import_id == waiting)
        assert old not in set(s.scalars(q))
        q2 = select(Transaction.category_id).where(Transaction.user_id == b.uid)
        assert old not in set(s.scalars(q2))


@pytest.mark.parametrize("what", ["archive", "commit"])
def test_commit_and_archive_of_a_category_do_not_deadlock(
    engine: Engine, book: Book, what: str
) -> None:
    b = book
    parent = b.category("Groceries")
    child = categories.create(
        b.s, b.uid, name="Snacks", kind=CategoryKind.expense, parent_id=parent
    ).id
    i = staged(b, b.chase)
    first_row = b.s.scalars(
        select(StatementRow).where(StatementRow.import_id == i).order_by(StatementRow.position)
    ).first()
    assert first_row
    first_row.category_id = child
    b.s.commit()

    def archive(s: Session) -> None:
        categories.set_archived(s, b.uid, parent, True)

    calls = [archive, commit_as(b, i)] if what == "archive" else [commit_as(b, i), archive]
    outcome, blocked = race(engine, *calls)

    assert blocked
    assert outcome == ("imports" if what == "archive" else "written")  # the row needs a category


def test_commit_and_a_card_edit_do_not_deadlock(engine: Engine, book: Book) -> None:
    b = book
    linked = ledger.create_account(b.s, b.uid, name="Other", subtype=AccountSubtype.bank).id
    b.s.commit()
    i = staged(b, b.chase, "Date,Description,Amount\n03/02/2026,Pay the card,-5.00\n")
    row = b.s.scalars(select(StatementRow).where(StatementRow.import_id == i)).one()
    imports.edit_row(
        b.s, b.uid, i, row.id, {"template": "card_payment", "other_account_id": b.amex}
    )
    b.s.commit()
    assert linked

    def edit_card(s: Session) -> None:
        ledger.edit_account(s, b.uid, b.amex, linked_bank_id=b.chase)

    assert race(engine, edit_card, commit_as(b, i)) == ("written", True)
    assert written(engine, b) == 1


def test_migration_0009_goes_down_and_up() -> None:
    url = recreate_database(f"{make_url(settings.database_url).database}_import_migration")

    def state() -> tuple[str, bool]:
        e = create_engine(url)
        with e.connect() as c:
            src = c.execute(text("SELECT prosrc FROM pg_proc WHERE proname = 'delete_account'"))
            found = " ".join(src.scalar_one().split()), inspect(c).has_table("statement_rows")
        e.dispose()
        return found

    migrate(url, "upgrade", "0008")
    before = state()
    migrate(url, "upgrade", "head")
    after = state()
    assert "statement_imports" in after[0] and after[1]
    migrate(url, "downgrade", "0008")
    assert state() == before
    migrate(url, "upgrade", "head")
    assert state() == after


def test_editing_or_nesting_a_category_waits_for_a_commit(engine: Engine, book: Book) -> None:
    """Neither category is one the commit touches, so only the user's lock can make them wait."""
    b = book
    parent = b.category("Eating out")
    lone = categories.create(b.s, b.uid, name="Pets", kind=CategoryKind.expense).id
    b.s.commit()
    one, two = staged(b, b.chase), staged(b, b.chase, CSV.replace("2026", "2025"))

    def rename(s: Session) -> None:
        categories.edit(s, b.uid, lone, name="Animals")

    def nest(s: Session) -> None:
        categories.create(s, b.uid, name="Snacks", kind=CategoryKind.expense, parent_id=parent)

    assert race(engine, commit_as(b, one), rename) == ("written", True)
    assert race(engine, commit_as(b, two), nest) == ("written", True)


def test_account_deletion_does_not_deadlock_with_the_sweep(me: Caller, engine: Engine) -> None:
    start(me, me.account("Chase", "bank"))
    with Session(engine) as s:
        sub = s.scalars(select(User.auth_sub).where(User.id == me.uid)).one()

    def delete_account() -> None:
        with engine.begin() as c:
            c.execute(text("SELECT delete_account(:s)"), {"s": sub})

    mine = StatementImport.user_id == me.uid
    with ThreadPoolExecutor(1) as pool, Session(engine) as sweep:
        sweep.execute(select(StatementImport.id).where(mine).with_for_update())
        holder = sweep.scalars(select(func.pg_backend_pid())).one()
        deletion = pool.submit(delete_account)
        blocked = text(
            "SELECT count(*) FROM pg_stat_activity WHERE :h = ANY (pg_blocking_pids(pid))"
        )
        with engine.connect() as c:
            deadline = time.monotonic() + 10
            while not c.execute(blocked, {"h": holder}).scalar_one():
                assert time.monotonic() < deadline and not deletion.done()
                time.sleep(0.01)
        sweep.execute(delete(StatementImport).where(mine))
        sweep.commit()
        deletion.result(10)


def test_every_foreign_key_of_the_drafts_is_indexed(conn: Connection) -> None:
    """Deleting a parent looks its children up by these; without an index, everyone's."""
    q = text("""
        SELECT c.conname FROM pg_constraint c
        WHERE c.contype = 'f'
          AND c.conrelid IN ('statement_rows'::regclass, 'statement_imports'::regclass)
          AND NOT EXISTS (
              SELECT 1 FROM pg_index i
              WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1])
    """)
    assert list(conn.execute(q).scalars()) == []
