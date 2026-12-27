"""A balance typed as "today's" (D-112): "already in your balance" and "match my bank"
(SCENARIOS.md §F). All data here is made up."""
# ruff: noqa: F811  (an imported fixture is named again as a parameter)

import copy
import uuid
from datetime import timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Connection, Engine, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import settings
from app.models.ledger import Account, AccountSubtype, Transaction
from app.services import account, figures, ledger
from tests.conftest import migrate, recreate_database
from tests.test_account import Login, make_login
from tests.test_account import api as login_api  # noqa: F401
from tests.test_api import Caller
from tests.test_imports import categorise, start
from tests.test_ledger_schema import insert, make_tenant
from tests.test_restore import export, new_login, send


@pytest.fixture
def them(me: Caller, engine: Engine) -> Caller:
    return Caller(me.api, engine)


def ago(who: Caller, days: int) -> str:
    return (who.today - timedelta(days=days)).isoformat()


def spend(who: Caller, account: str, amount: int, days: int, counted: bool = False) -> Any:
    return who.post(
        "/transactions/spend",
        funding_id=account,
        amount_minor=amount,
        category_id=who.cat["Groceries"],
        occurred_on=ago(who, days),
        already_counted=counted,
    )


def accounts(who: Caller) -> dict[str, dict[str, Any]]:
    return {a["id"]: a for a in who.get("/accounts")}


def bal(who: Caller, account: str) -> int:
    return int(accounts(who)[account]["balance"]["minor"])


def set_on(who: Caller, account: str) -> str | None:
    day: str | None = accounts(who)[account]["balance_set_on"]
    return day


def worth(who: Caller) -> int:
    return int(who.get("/summary")["net_worth"]["minor"])


def rows(who: Caller) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = who.get("/transactions")
    return found


def match(who: Caller, account: str, minor: int) -> Any:
    r = who.post_raw(f"/accounts/{account}/balance", balance_minor=minor)
    assert r.status_code == 200, r.text
    return r.json()


def stored(engine: Engine, who: Caller, **where: Any) -> list[Transaction]:
    with Session(engine) as s:
        q = select(Transaction).where(Transaction.user_id == who.uid).filter_by(**where)
        return list(s.scalars(q))


def as_of(engine: Engine, who: Caller, account: str, days: int) -> int:
    with Session(engine) as s:
        day = who.today - timedelta(days=days)
        return ledger.balance_raw(s, who.uid, uuid.UUID(account), day)


def assert_forms_agree(engine: Engine, who: Caller) -> None:
    with Session(engine) as s:
        assert figures.net_worth(s, who.uid) == figures.net_worth_outside(s, who.uid)


# --- Already counted ------------------------------------------------------------------------


def test_backdated_spend_already_counted_keeps_the_typed_balance(
    me: Caller, engine: Engine
) -> None:
    checking = me.account("Checking", "bank", opening=21200)
    assert set_on(me, checking) == me.today.isoformat()

    spend(me, checking, 4000, 3, counted=True)
    assert bal(me, checking) == 21200
    assert worth(me) == 21200
    with Session(engine) as s:
        day = me.today - timedelta(days=3)
        assert figures.category_totals(s, me.uid, start=day, end=me.today).expense == 4000
    # Zero on the account at every date from the entry's, not only today.
    assert as_of(engine, me, checking, 3) == 0
    assert_forms_agree(engine, me)

    listed = rows(me)
    assert [(r["template"], r["already_counted"]) for r in listed] == [
        ("opening", False),
        ("spend", True),
    ]
    (linked,) = stored(engine, me, template="adjustment")
    assert linked.memo == "Already in balance"
    assert linked.occurred_on.isoformat() == ago(me, 3)
    assert str(linked.offset_of_id) == listed[1]["id"]
    assert set_on(me, checking) == me.today.isoformat()  # linked ones do not set the balance


def test_backdated_spend_not_counted_changes_the_balance(me: Caller, engine: Engine) -> None:
    checking = me.account("Checking", "bank", opening=21200)
    spend(me, checking, 4000, 3)
    assert bal(me, checking) == 17200
    assert worth(me) == 17200
    assert stored(engine, me, template="adjustment") == []


def test_same_day_and_accounts_with_no_typed_balance_are_never_adjusted(
    me: Caller, engine: Engine
) -> None:
    checking = me.account("Checking", "bank", opening=21200)
    bare = me.account("Bare", "bank")
    assert set_on(me, bare) is None
    spend(me, checking, 4000, 0, counted=True)
    spend(me, bare, 100, 3, counted=True)
    assert bal(me, checking) == 17200
    assert bal(me, bare) == -100
    assert stored(engine, me, template="adjustment") == []


def test_card_payment_and_transfer_adjust_both_sides(me: Caller, engine: Engine) -> None:
    checking = me.account("Checking", "bank", opening=21200)
    savings = me.account("Savings", "bank", opening=5000)
    card = me.account("Card", "credit_card", opening=8000)
    me.post(
        "/transactions/card_payment",
        card_id=card,
        funding_id=checking,
        amount_minor=3000,
        occurred_on=ago(me, 2),
        already_counted=True,
    )
    me.post(
        "/transactions/transfer",
        from_id=checking,
        to_id=savings,
        amount_minor=1000,
        occurred_on=ago(me, 2),
        already_counted=True,
    )
    assert (bal(me, checking), bal(me, savings), bal(me, card)) == (21200, 5000, 8000)
    assert len(stored(engine, me, template="adjustment")) == 4
    assert [r["already_counted"] for r in rows(me) if r["template"] != "opening"] == [True, True]
    assert_forms_agree(engine, me)


def test_only_the_side_whose_balance_was_set_later_is_adjusted(me: Caller, engine: Engine) -> None:
    checking = me.account("Checking", "bank", opening=21200)
    savings = me.account("Savings", "bank")  # no balance typed
    me.post(
        "/transactions/transfer",
        from_id=checking,
        to_id=savings,
        amount_minor=1000,
        occurred_on=ago(me, 2),
        already_counted=True,
    )
    assert (bal(me, checking), bal(me, savings)) == (21200, 1000)
    assert len(stored(engine, me, template="adjustment")) == 1


def test_lend_counted_adjusts_the_funding_account_only(me: Caller, engine: Engine) -> None:
    checking = me.account("Checking", "bank", opening=21200)
    raj = me.post("/counterparties", name="Raj")["id"]
    me.post(
        "/transactions/lend",
        counterparty_id=raj,
        funding_id=checking,
        amount_minor=2000,
        occurred_on=ago(me, 2),
        already_counted=True,
    )
    assert bal(me, checking) == 21200
    assert me.get("/summary")["friends"][0]["position"]["minor"] == 2000
    assert worth(me) == 23200
    assert len(stored(engine, me, template="adjustment")) == 1


def test_split_counted_adjusts_every_share(me: Caller, engine: Engine) -> None:
    checking = me.account("Checking", "bank", opening=21200)
    raj = me.post("/counterparties", name="Raj")["id"]
    me.post(
        "/transactions/split",
        amount_minor=3000,
        occurred_on=ago(me, 2),
        funding_id=checking,
        category_id=me.cat["Groceries"],
        items=[
            {"amount_minor": 3000, "my_units": 1, "units": [{"counterparty_id": raj, "units": 1}]}
        ],
        already_counted=True,
    )
    assert bal(me, checking) == 21200
    assert len(stored(engine, me, template="adjustment")) == 2


def test_void_of_the_entry_restores_exactly(me: Caller, engine: Engine) -> None:
    checking = me.account("Checking", "bank", opening=21200)
    txn = spend(me, checking, 4000, 3, counted=True)
    (linked,) = stored(engine, me, template="adjustment")

    r = me.post_raw(f"/transactions/{linked.id}/void")
    assert r.status_code == 422, r.text
    assert "cross out the entry" in r.json()["detail"]
    assert bal(me, checking) == 21200

    assert me.post_raw(f"/transactions/{txn['id']}/void").status_code == 200
    assert bal(me, checking) == 21200
    assert as_of(engine, me, checking, 3) == 0
    assert all(t.voided_at for t in stored(engine, me, template="adjustment"))
    voided = next(r for r in rows(me) if r["id"] == txn["id"])
    assert voided["already_counted"] is True and voided["voided_at"]
    with Session(engine) as s:
        day = me.today - timedelta(days=3)
        assert figures.category_totals(s, me.uid, start=day, end=me.today).expense == 0


def test_refund_counted_and_refunding_a_counted_spend(me: Caller, engine: Engine) -> None:
    checking = me.account("Checking", "bank", opening=21200)
    txn = spend(me, checking, 4000, 3, counted=True)
    me.post(
        "/transactions/refund",
        funding_id=checking,
        refund_of_id=txn["id"],
        amount_minor=1000,
        occurred_on=ago(me, 2),
        already_counted=True,
    )
    assert bal(me, checking) == 21200
    # Linked adjustments are not refunds: the spend still has 30.00 left.
    spent = next(r for r in rows(me) if r["id"] == txn["id"])
    assert spent["refundable"]["minor"] == 3000


def test_linked_rows_are_left_out_of_the_list_before_the_limit(me: Caller) -> None:
    checking = me.account("Checking", "bank", opening=21200)
    for n in range(3):
        spend(me, checking, 100 + n, 3, counted=True)
    assert [r["template"] for r in me.get("/transactions?limit=3")] == ["opening", "spend", "spend"]


# --- Match my bank --------------------------------------------------------------------------


@pytest.mark.parametrize("target", [25000, 17000, 0, -500])
def test_match_sets_a_bank_balance(me: Caller, engine: Engine, target: int) -> None:
    checking = me.account("Checking", "bank", opening=21200)
    out = match(me, checking, target)
    assert out["balance"]["minor"] == target
    assert out["balance_set_on"] == me.today.isoformat()
    assert bal(me, checking) == target == worth(me)
    (adj,) = stored(engine, me, template="adjustment")
    assert adj.offset_of_id is None and adj.category_id is None
    listed = next(r for r in rows(me) if r["template"] == "adjustment")
    assert listed["amount"]["minor"] == abs(target - 21200)
    assert listed["net"]["minor"] == target - 21200
    month = me.get("/summary")["month"]
    assert (month["expense"]["minor"], month["income"]["minor"]) == (0, 0)
    assert_forms_agree(engine, me)


@pytest.mark.parametrize("owed", [9000, 100, 0, -2500])
def test_match_sets_what_a_card_owes(me: Caller, engine: Engine, owed: int) -> None:
    card = me.account("Card", "credit_card", opening=8000)
    assert match(me, card, owed)["balance"]["minor"] == owed
    assert worth(me) == -owed
    assert_forms_agree(engine, me)


def test_match_with_no_difference_writes_nothing(me: Caller, engine: Engine) -> None:
    checking = me.account("Checking", "bank")
    assert match(me, checking, 0)["balance_set_on"] is None
    assert rows(me) == []
    other = me.account("Other", "bank", opening=500)
    match(me, other, 500)
    assert stored(engine, me, template="adjustment") == []


def test_entry_before_a_match_is_asked_against_the_match_date(me: Caller) -> None:
    checking = me.account("Checking", "bank")
    me.post(
        "/transactions/opening",
        account_id=checking,
        amount_minor=10000,
        occurred_on=ago(me, 10),
    )
    match(me, checking, 12000)
    assert set_on(me, checking) == me.today.isoformat()
    spend(me, checking, 4000, 3, counted=True)
    assert bal(me, checking) == 12000


def test_voiding_a_match_is_allowed(me: Caller, engine: Engine) -> None:
    checking = me.account("Checking", "bank", opening=21200)
    match(me, checking, 100)
    (adj,) = stored(engine, me, template="adjustment")
    assert me.post_raw(f"/transactions/{adj.id}/void").status_code == 200
    assert bal(me, checking) == 21200


def test_match_refusals(me: Caller, them: Caller, engine: Engine) -> None:
    checking = me.account("Checking", "bank")
    raj = me.post("/counterparties", name="Raj")["id"]
    me.post("/counterparties/" + raj + "/opening", direction="owes_me", amount_minor=100,
            occurred_on=me.today.isoformat())  # fmt: skip
    person = next(a for a, v in accounts(me).items() if v["subtype"] == "receivable")
    with Session(engine) as s:
        q = select(Account.id).where(Account.user_id == me.uid)
        world = str(s.scalars(q.where(Account.subtype == AccountSubtype.world)).one())

    def status(who: Caller, account: str, **body: Any) -> int:
        return who.post_raw(f"/accounts/{account}/balance", **body).status_code

    assert status(them, checking, balance_minor=5) == 404
    assert status(me, str(uuid.uuid4()), balance_minor=5) == 404
    assert status(me, person, balance_minor=5) == 422
    assert status(me, world, balance_minor=5) == 422
    for bad in (1.5, "5", True, None, 2**63, -(2**63)):
        assert status(me, checking, balance_minor=bad) == 422, bad
    # The difference itself must fit too.
    assert status(me, checking, balance_minor=2**63 - 1) == 200
    assert status(me, checking, balance_minor=-(2**63 - 1)) == 422
    assert status(me, checking, balance_minor=0) == 200
    me.post_raw(f"/accounts/{checking}/archive")
    assert status(me, checking, balance_minor=5) == 422
    assert stored(engine, them) == []


def test_the_difference_is_told_before_it_is_written(me: Caller, engine: Engine) -> None:
    checking = me.account("Checking", "bank", opening=363018)
    card = me.account("Amex", "credit_card", opening=20000)

    def told(account: str, minor: int) -> tuple[int, int]:
        r = me.post_raw(f"/accounts/{account}/balance/check", balance_minor=minor)
        assert r.status_code == 200, r.text
        return r.json()["now"]["minor"], r.json()["change"]["minor"]

    assert told(checking, 366733) == (363018, 3715)  # 3667.33 - 3630.18
    assert told(checking, 363018) == (363018, 0)
    # A card speaks of what is owed: 250.00 - 200.00, and 50.00 in credit.
    assert told(card, 25000) == (20000, 5000)
    assert told(card, -5000) == (20000, -25000)
    assert stored(engine, me, template="adjustment") == []
    match(me, checking, 366733)
    assert told(checking, 366733) == (366733, 0)


def test_the_check_refuses_what_the_match_would(me: Caller, them: Caller) -> None:
    checking = me.account("Checking", "bank")
    url = f"/accounts/{checking}/balance/check"
    assert them.post_raw(url, balance_minor=5).status_code == 404
    assert me.post_raw(url, balance_minor=2**63).status_code == 422
    me.post_raw(f"/accounts/{checking}/archive")
    assert me.post_raw(url, balance_minor=5).status_code == 422


def test_match_replay_writes_once(me: Caller, engine: Engine) -> None:
    checking = me.account("Checking", "bank", opening=21200)
    headers = {"X-Test-User": str(me.uid), "Idempotency-Key": str(uuid.uuid4())}
    url = f"/accounts/{checking}/balance"
    first = me.api.post(url, json={"balance_minor": 100}, headers=headers)
    spend(me, checking, 50, 0)
    again = me.api.post(url, json={"balance_minor": 100}, headers=headers)
    assert first.status_code == 200 and again.json() == first.json()
    assert bal(me, checking) == 50
    assert len(stored(engine, me, template="adjustment")) == 1
    missing = me.api.post(url, json={"balance_minor": 1}, headers={"X-Test-User": str(me.uid)})
    assert missing.status_code in (400, 422)


def test_tenants_do_not_see_each_others_balance_date(me: Caller, them: Caller) -> None:
    me.account("Checking", "bank", opening=21200)
    theirs = them.account("Checking", "bank")
    assert set_on(them, theirs) is None
    assert rows(them) == []


# --- Recurring and paydays ------------------------------------------------------------------


def test_recurring_paid_can_be_already_counted(me: Caller) -> None:
    checking = me.account("Checking", "bank", opening=21200)
    rule = me.post(
        "/recurring",
        name="Gym",
        amount_minor=3000,
        funding_id=checking,
        category_id=me.cat["Groceries"],
        cadence="monthly",
        next_due_on=ago(me, 5),
    )
    r = me.post_raw(f"/recurring/{rule['id']}/confirm", already_counted=True)
    assert r.status_code == 200, r.text
    assert bal(me, checking) == 21200


def test_payday_confirm_can_be_already_counted(me: Caller) -> None:
    checking = me.account("Checking", "bank", opening=21200)
    anchor = me.today - timedelta(days=28)
    job = me.post(
        "/wage/profiles",
        name="Cafe",
        hourly_rate_minor=2000,
        pay_frequency="weekly",
        period_anchor_date=anchor.isoformat(),
        payday_lag_days=3,
        holdback_periods=0,
        withholding_bps=0,
        default_destination_account_id=checking,
        category_id=me.cat["Salary"],
    )
    me.post("/wage/shifts", profile_id=job["id"], worked_on=anchor.isoformat(), hours="1")
    r = me.post_raw(
        f"/wage/profiles/{job['id']}/paydays/confirm",
        period_start=anchor.isoformat(),
        amount_minor=2000,
        occurred_on=ago(me, 18),
        already_counted=True,
    )
    assert r.status_code == 200, r.text
    assert bal(me, checking) == 21200


# --- Statement import -----------------------------------------------------------------------


def statement(who: Caller, *lines: tuple[int, str, str]) -> str:
    out = ["Date,Description,Amount"]
    for days, words, amount in lines:
        day = who.today - timedelta(days=days)
        out.append(f"{day:%m/%d/%Y},{words},{amount}")
    return "\n".join(out) + "\n"


@pytest.mark.parametrize(("counted", "want"), [(True, 20700), (False, 19500)])
def test_import_with_mixed_dates(me: Caller, engine: Engine, counted: bool, want: int) -> None:
    checking = me.account("Checking", "bank", opening=21200)
    data = statement(me, (5, "CORNER GROCER", "-12.00"), (0, "BLUE CAFE", "-5.00"))
    imp = start(me, checking, data)
    categorise(me, imp)
    r = me.post_raw(f"/imports/{imp}/commit", already_counted=counted)
    assert r.status_code == 200, r.text
    assert bal(me, checking) == want
    assert len(stored(engine, me, template="adjustment")) == int(counted)


def test_adjustments_are_not_duplicates_of_statement_lines(me: Caller) -> None:
    checking = me.account("Checking", "bank", opening=21200)
    txn = spend(me, checking, 4000, 3, counted=True)  # writes a linked +40.00
    me.post_raw(f"/transactions/{txn['id']}/void")
    spend(me, checking, 4000, 3, counted=True)
    match(me, checking, 22200)  # an unlinked +10.00
    data = statement(me, (3, "Already in balance", "40.00"), (0, "BANK ADJ", "10.00"))
    imp = start(me, checking, data)
    assert [r["duplicate"] for r in me.get(f"/imports/{imp}")["rows"]] == [None, None]


# --- Export and restore ---------------------------------------------------------------------


def book(api: TestClient, engine: Engine) -> Login:
    """make_login plus a typed balance, two counted entries (one voided) and a match."""
    who = make_login(api, engine)
    with Session(engine) as s:
        uid = who.uid
        today = figures.today(s, uid)
        card = ledger.create_account(s, uid, name="Visa", subtype=AccountSubtype.credit_card).id
        ledger.opening(s, uid, account_id=card, amount_minor=8000, occurred_on=today)
        ledger.match_balance(s, uid, who.bank, balance_minor=50000, today=today)
        for amount, void in ((700, False), (900, True)):
            txn = ledger.card_payment(
                s, uid, card_id=card, funding_id=who.bank, amount_minor=amount,
                occurred_on=today - timedelta(days=4),
            )  # fmt: skip
            ledger.mark_already_counted(s, uid, txn)
            if void:
                ledger.void(s, uid, txn.id)
        s.commit()
    return who


def shape(body: dict[str, Any]) -> list[tuple[Any, ...]]:
    memo = {t["id"]: (t["occurred_on"], t["memo"], t["template"]) for t in body["transactions"]}
    return sorted(
        (
            memo[t["id"]],
            bool(t["voided_at"]),
            memo[t["offset_of_id"]] if t["offset_of_id"] else ("",),
        )
        for t in body["transactions"]
    )


def test_export_and_restore_keep_adjustments(login_api: TestClient, engine: Engine) -> None:
    old = book(login_api, engine)
    body = export(old)
    links = [t for t in body["transactions"] if t["offset_of_id"]]
    assert len(links) == 4
    other = new_login(login_api, engine)
    r = send(other, body)
    assert r.status_code == 200, r.text
    assert shape(export(other)) == shape(body)
    with Session(engine) as s:
        assert figures.net_worth(s, other.uid) == figures.net_worth(s, old.uid)
    csv = old.get("/me/export/transactions.csv").text
    assert '"adjustment"' in csv and "Already in balance" in csv
    assert old.get("/me/export/workbook.xlsx").status_code == 200
    # Deleting the account still works with the self-referring link.
    with Session(engine) as s:
        account.delete(s, old.sub)
        s.commit()
        assert s.scalars(select(Transaction).where(Transaction.user_id == old.uid)).all() == []


def test_an_older_export_without_the_column_restores(login_api: TestClient, engine: Engine) -> None:
    body = export(make_login(login_api, engine))
    for t in body["transactions"]:
        del t["offset_of_id"]
    r = send(new_login(login_api, engine), body)
    assert r.status_code == 200, r.text


def test_tampered_adjustments_are_refused(login_api: TestClient, engine: Engine) -> None:
    body = export(book(login_api, engine))
    txns = body["transactions"]
    live = next(t for t in txns if t["offset_of_id"] and not t["voided_at"])
    parent = next(t for t in txns if t["id"] == live["offset_of_id"])
    opening = next(t for t in txns if t["template"] == "opening")
    match_ = next(t for t in txns if t["template"] == "adjustment" and not t["offset_of_id"])
    spent = next(t for t in txns if t["template"] == "spend")

    def of(b: dict[str, Any], txn: dict[str, Any]) -> dict[str, Any]:
        return next(t for t in b["transactions"] if t["id"] == txn["id"])

    def legs(b: dict[str, Any], txn: dict[str, Any]) -> list[dict[str, Any]]:
        return [p for p in b["postings"] if p["transaction_id"] == txn["id"]]

    def change(field: str, value: Any, txn: dict[str, Any] = live) -> Any:
        return lambda b: of(b, txn).update({field: value})

    def amount(b: dict[str, Any]) -> None:
        for p in legs(b, live):
            p["amount_minor"] *= 2

    def twice(b: dict[str, Any]) -> None:
        extra = copy.deepcopy(of(b, live)) | {"id": str(uuid.uuid4())}
        b["transactions"].append(extra)
        for p in legs(b, live):
            b["postings"].append(p | {"id": str(uuid.uuid4()), "transaction_id": extra["id"]})

    tampers = {
        "amount": amount,
        "date": change("occurred_on", opening["occurred_on"]),
        "not voided with its entry": change("voided_at", body["exported_at"]),
        "entry voided alone": change("voided_at", body["exported_at"], parent),
        "to an opening": change("offset_of_id", opening["id"]),
        "to an adjustment": change("offset_of_id", match_["id"]),
        "to nothing": change("offset_of_id", str(uuid.uuid4())),
        "another entry": change("offset_of_id", spent["id"]),
        "not an adjustment": change("offset_of_id", parent["id"], spent),
        "two for one": twice,
    }
    for name, tamper in tampers.items():
        bad = copy.deepcopy(body)
        tamper(bad)
        other = new_login(login_api, engine)
        r = send(other, bad)
        assert r.status_code == 422, (name, r.text)
        assert "row" in r.json()["detail"], (name, r.text)


# --- The database ---------------------------------------------------------------------------


def test_the_database_guards_the_link(conn: Connection) -> None:
    a, b = make_tenant(conn), make_tenant(conn)

    def txn(user: uuid.UUID, template: str, **extra: Any) -> uuid.UUID:
        return insert(
            conn,
            "transactions",
            user_id=user,
            template=template,
            occurred_on="2026-03-01",
            **extra,
        )

    mine, theirs = txn(a.user, "spend", category_id=a.food), txn(b.user, "transfer")
    linked = txn(a.user, "adjustment", offset_of_id=mine)
    for bad in (
        lambda: txn(a.user, "adjustment", offset_of_id=theirs),
        lambda: txn(a.user, "transfer", offset_of_id=mine),
        lambda: conn.execute(
            text("UPDATE transactions SET offset_of_id = NULL WHERE id = :i"), {"i": linked}
        ),
    ):
        with pytest.raises(IntegrityError), conn.begin_nested():
            bad()


def test_migration_0010_down_and_up() -> None:
    url = recreate_database(f"{make_url(settings.database_url).database}_balance_migration")
    migrate(url, "upgrade", "head")
    migrate(url, "downgrade", "0009")
    migrate(url, "upgrade", "head")
