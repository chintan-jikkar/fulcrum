"""Restore from a JSON export (D-105). The file is untrusted. All data here is made up."""
# ruff: noqa: F811  (the imported `api` fixture is named again as a parameter)

import asyncio
import copy
import json
import time
import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from decimal import Decimal
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, func, select
from sqlalchemy.orm import Session

from app.auth import current_sub
from app.db import Base
from app.main import app
from app.models.ledger import (
    AccountSubtype,
    Category,
    CategoryKind,
    Counterparty,
    RecurringCadence,
    Transaction,
)
from app.seed import seed
from app.services import budgets, categories, figures, ledger, recurring, restore, split, wage
from app.services.users import provision_user
from tests.test_account import DAY, Login, _header_sub, api, make_login, rows  # noqa: F401
from tests.test_idempotency import client_for

Export = dict[str, Any]
RESTORED = restore.RESTORED


def new_login(api: TestClient, engine: Engine) -> Login:
    sub = f"restore|{uuid.uuid4()}"
    with Session(engine) as s:
        uid = provision_user(s, sub, "New", "Europe/London").id
        s.commit()
    return Login(api, sub, uid, uid, uid)


def send(who: Login, body: Export | bytes, key: str | None = None) -> httpx.Response:
    data = body if isinstance(body, bytes) else json.dumps(body).encode()
    headers = {"X-Sub": who.sub, "Idempotency-Key": key or str(uuid.uuid4())}
    r: httpx.Response = who.api.post("/me/restore", content=data, headers=headers)
    return r


def export(who: Login) -> Export:
    r = who.get("/me/export")
    assert r.status_code == 200, r.text
    body: Export = r.json()
    return body


def cat_id(s: Session, uid: uuid.UUID, name: str) -> uuid.UUID:
    q = select(Category.id).where(Category.user_id == uid, Category.name == name)
    return s.scalars(q).one()


def seeded(api: TestClient, engine: Engine) -> Login:
    who = new_login(api, engine)
    with Session(engine) as s:
        assert seed(s, who.uid)
        s.commit()
    return who


def rich(api: TestClient, engine: Engine) -> Login:
    """On top of every table: a split, an archived account, a merged category, a renamed
    default, both person openings, a card linked to its bank, a voided refund and payday."""
    who = make_login(api, engine)
    uid, bank = who.uid, who.bank
    with Session(engine) as s:
        food = cat_id(s, uid, "Groceries")
        card = ledger.create_account(
            s, uid, name="Card", subtype=AccountSubtype.credit_card,
            meta={"limit_minor": 100000, "linked_bank_id": str(bank), "due_day": 5,
                  "card_design": "#AABBCC", "last4": "0001", "apr_bps": 1999,
                  "issuer": None},
        ).id  # fmt: skip
        old = ledger.create_account(s, uid, name="Old", subtype=AccountSubtype.cash).id
        ledger.opening(s, uid, account_id=old, amount_minor=500, occurred_on=DAY)
        ledger.transfer(s, uid, from_id=old, to_id=bank, amount_minor=500, occurred_on=DAY)
        ledger.archive_account(s, uid, old)
        ledger.opening(s, uid, account_id=card, amount_minor=12000, occurred_on=DAY)
        pat = ledger.create_counterparty(s, uid, name="Pat").id
        split.split(
            s, uid, amount_minor=3001, occurred_on=DAY, funding_id=card, category_id=food,
            items=[split.Item(amount_minor=3001, units={pat: 1}, my_units=2)], memo="dinner",
        )  # fmt: skip
        ledger.person_opening(s, uid, pat, direction="i_owe", amount_minor=900, occurred_on=DAY)
        ledger.borrow(s, uid, counterparty_id=pat, dest_id=bank, amount_minor=100, occurred_on=DAY)
        ledger.repay_friend(
            s, uid, counterparty_id=pat, funding_id=bank, amount_minor=50, occurred_on=DAY
        )
        ledger.friend_repay(
            s, uid, counterparty_id=pat, funding_id=bank, amount_minor=60, occurred_on=DAY
        )
        ledger.card_payment(s, uid, card_id=card, funding_id=bank, amount_minor=1, occurred_on=DAY)
        undone = ledger.refund(
            s, uid, funding_id=bank, amount_minor=5, occurred_on=DAY, refund_of_id=who.spend
        ).id
        ledger.void(s, uid, undone)
        coffee = categories.create(
            s, uid, name="Coffee", kind=CategoryKind.expense, icon="cafe", color="#112233"
        )
        ledger.spend(
            s, uid, funding_id=bank, amount_minor=300, category_id=coffee.id, occurred_on=DAY
        )
        categories.merge(s, uid, coffee.id, cat_id(s, uid, "Eating out"))
        transport = cat_id(s, uid, "Transport")
        categories.edit(s, uid, transport, name="Travel", color="#445566")
        categories.edit(s, uid, cat_id(s, uid, "Health"), parent_id=cat_id(s, uid, "Other"))
        budgets.create(s, uid, category_id=transport, amount_minor=9000, rollover=True)
        recurring.create(
            s, uid, name="Gym", amount_minor=100, funding_id=card, category_id=transport,
            cadence=RecurringCadence.weekly, next_due_on=DAY,
        )  # fmt: skip
        job = wage.create_profile(
            s, uid, name="Library", hourly_rate_minor=999, pay_frequency="biweekly",
            period_anchor_date=DAY, payday_lag_days=1, holdback_periods=1, withholding_bps=0,
            default_destination_account_id=bank, category_id=cat_id(s, uid, "Other income"),
        )  # fmt: skip
        wage.create_shift(
            s, uid, profile_id=job.id, worked_on=DAY, hours=Decimal("7.25"),
            rate_override_minor=1100, note="late",
        )  # fmt: skip
        paid = wage.confirm(
            s, uid, job.id, period_start=DAY, amount_minor=7000, occurred_on=DAY
        ).payday
        assert paid is not None
        ledger.void(s, uid, paid.transaction_id)
        s.commit()
    assert who.post("/me", {"timezone": "Asia/Kolkata"}).status_code == 200
    return who


ID_KEYS = {
    "counterparty_id", "parent_id", "category_id", "refund_of_id", "transaction_id",
    "account_id", "funding_id", "default_destination_account_id", "profile_id",
    "linked_bank_id",
}  # fmt: skip


def normalised(data: Export) -> dict[str, Any]:
    """The export with every id replaced by what it points at, so two books can be compared."""
    by_id: dict[str, str] = {}
    data = copy.deepcopy(data)
    for row in data["accounts"]:  # world and opening stay the caller's own rows
        if row["subtype"] in ("world", "opening"):
            del row["created_at"]

    def label(table: str, row: dict[str, Any]) -> str:
        skip = ID_KEYS | {"id", "user_id", "meta"}
        return json.dumps([table, {k: v for k, v in row.items() if k not in skip}], sort_keys=True)

    for table in RESTORED:
        for row in data[table]:
            by_id[row["id"]] = label(table, row)
    for row in sorted(
        data["postings"], key=lambda p: p["amount_minor"]
    ):  # tells two otherwise identical transactions apart
        by_id[row["transaction_id"]] += f"|{by_id[row['account_id']]}:{row['amount_minor']}"

    def swap(k: str, v: Any) -> Any:
        if k == "meta":
            return {mk: swap(mk, mv) for mk, mv in v.items()}
        return by_id[v] if k in ID_KEYS and v is not None else v

    out: dict[str, Any] = {
        t: sorted(
            json.dumps(
                {k: swap(k, v) for k, v in r.items() if k not in ("id", "user_id")},
                sort_keys=True,
            )
            for r in data[t]
        )
        for t in RESTORED
    }
    out["user"] = {k: data["user"][k] for k in ("display_name", "timezone")}
    return out


def derived(engine: Engine, uid: uuid.UUID) -> Any:
    with Session(engine) as s:
        names = dict(s.execute(select(Category.id, Category.name)).tuples().all())
        totals = figures.category_totals(s, uid, start=date(2000, 1, 1), end=date(2100, 1, 1))
        people = dict(
            (p.name, figures.friend_positions(s, uid)[p.id])
            for p in s.scalars(select(Counterparty).where(Counterparty.user_id == uid))
        )
        return (
            figures.net_worth(s, uid),
            {names[k]: v for k, v in totals.by_category.items()},
            totals.expense,
            totals.income,
            people,
        )


# --- Round trips -----------------------------------------------------------------------------


@pytest.mark.parametrize("make", [seeded, rich])
def test_round_trip(
    api: TestClient,
    engine: Engine,
    make: Callable[[TestClient, Engine], Login],
) -> None:
    old = make(api, engine)
    new = new_login(api, engine)
    data = export(old)
    before = rows(engine, old.uid)

    r = send(new, data)

    assert r.status_code == 200, r.text
    assert rows(engine, old.uid) == before  # the source, still there, is untouched
    again = export(new)
    # The one difference allowed: the default that was renamed away is left, archived.
    left_over = [c for c in again["categories"] if c["name"] == "Transport" and c["is_archived"]]
    assert len(left_over) == (make is rich)
    kept = [c for c in again["categories"] if c not in left_over]
    assert normalised({**again, "categories": kept}) == normalised(data)
    assert derived(engine, new.uid) == derived(engine, old.uid)
    assert r.json()["counts"]["transactions"] == len(data["transactions"])
    assert r.json()["counts"]["accounts"] == len(data["accounts"]) - 2
    assert r.json()["net_worth"]["minor"] == derived(engine, old.uid)[0]
    old_ids = {row["id"] for t in RESTORED if t != "categories" for row in data[t]}
    new_ids = {row["id"] for t in RESTORED if t != "categories" for row in again[t]}
    assert not old_ids & new_ids
    assert again["statement_imports"] == []


def test_a_user_id_in_the_file_cannot_name_another_person(
    api: TestClient,
    engine: Engine,
) -> None:
    victim, source, new = make_login(api, engine), rich(api, engine), new_login(api, engine)
    before = rows(engine, victim.uid)
    text = json.dumps(export(source)).replace(str(source.uid), str(victim.uid))

    assert send(new, text.encode()).status_code == 200
    assert rows(engine, victim.uid) == before
    assert {r.user_id for r in rows(engine, new.uid)["transactions"]} == {new.uid}


def test_restoring_a_copy_of_another_tenants_ids_touches_nothing_of_theirs(
    api: TestClient,
    engine: Engine,
) -> None:
    victim, new = make_login(api, engine), new_login(api, engine)
    data = export(victim)
    before = rows(engine, victim.uid)

    assert send(new, data).status_code == 200
    assert rows(engine, victim.uid) == before


def test_the_default_categories_the_file_lacks_are_archived(
    api: TestClient,
    engine: Engine,
) -> None:
    old, new = seeded(api, engine), new_login(api, engine)
    with Session(engine) as s:
        categories.edit(s, old.uid, cat_id(s, old.uid, "Utilities"), name="Bills")
        categories.create(s, new.uid, name="Mine", kind=CategoryKind.expense)
        mine = categories.create(
            s, new.uid, name="Under utilities", kind=CategoryKind.expense,
            parent_id=cat_id(s, new.uid, "Utilities"),
        ).id  # fmt: skip
        s.commit()

    assert send(new, export(old)).status_code == 200

    with Session(engine) as s:
        q = select(Category).where(Category.user_id == new.uid)
        got = {c.name: c for c in s.scalars(q)}
        assert got["Utilities"].is_archived and got["Under utilities"].is_archived
        assert not got["Mine"].is_archived and not got["Bills"].is_archived
        assert got["Under utilities"].id == mine


# --- Refusals --------------------------------------------------------------------------------


@pytest.fixture
def good(api: TestClient, engine: Engine) -> Export:
    return export(rich(api, engine))


def find(data: Export, table: str, **where: Any) -> dict[str, Any]:
    return next(r for r in data[table] if all(r[k] == v for k, v in where.items()))


def txn(d: Export, template: str) -> dict[str, Any]:
    return find(d, "transactions", template=template, voided_at=None)


def legs(d: Export, template: str) -> list[dict[str, Any]]:
    tid = txn(d, template)["id"]
    return [p for p in d["postings"] if p["transaction_id"] == tid]


def account(d: Export, subtype: str, name: str | None = None) -> dict[str, Any]:
    return find(d, "accounts", subtype=subtype, **({"name": name} if name else {}))


def set_amount(d: Export, template: str, value: Any) -> None:
    for p in legs(d, template):
        p["amount_minor"] = value if p["amount_minor"] > 0 else -value


def repoint(d: Export, template: str, positive: bool, account_row: dict[str, Any]) -> None:
    next(p for p in legs(d, template) if (p["amount_minor"] > 0) == positive)["account_id"] = (
        account_row["id"]
    )


def again(d: Export, table: str, row: dict[str, Any], **over: Any) -> None:
    d[table].append({**row, "id": str(uuid.uuid4()), **over})


def second_opening(d: Export) -> None:
    t = txn(d, "opening")
    new = str(uuid.uuid4())
    d["transactions"].append({**t, "id": new})
    for p in legs(d, "opening"):
        if p["transaction_id"] == t["id"]:
            d["postings"].append({**p, "id": str(uuid.uuid4()), "transaction_id": new})


def card_meta(d: Export, **over: Any) -> None:
    account(d, "credit_card")["meta"].update(over)


def linked_refund(d: Export) -> dict[str, Any]:
    return next(t for t in d["transactions"] if t["refund_of_id"] and not t["voided_at"])


ELSEWHERE = str(uuid.UUID(int=7))

# Each changes one thing in a good export. The second item is what the message must name.
BROKEN: dict[str, tuple[Callable[[Export], Any], str]] = {
    "wrong format": (lambda d: d.update(format="other"), "export"),
    "wrong version": (lambda d: d.update(version=2), "version"),
    "bool version": (lambda d: d.update(version=True), "version"),
    "extra top key": (lambda d: d.update(SECRET=[]), "export"),
    "missing table": (lambda d: d.pop("budgets"), "budgets"),
    "missing skipped table": (lambda d: d.pop("statement_rows"), "statement_rows"),
    "table not a list": (lambda d: d.update(budgets={}), "budgets"),
    "row not an object": (lambda d: d["budgets"].append(1), "budgets row"),
    "unknown column": (lambda d: d["budgets"][0].update(SECRET=1), "budgets row 1"),
    "missing column": (lambda d: d["budgets"][0].pop("rollover"), "budgets row 1"),
    "bad export time": (lambda d: d.update(exported_at=1), "exported_at"),
    "bad timezone": (lambda d: d["user"].update(timezone="Mars/Base"), "user"),
    "blank display name": (lambda d: d["user"].update(display_name=" "), "user"),
    "wrong type": (lambda d: d["transactions"][0].update(memo=5), "transactions row 1"),
    "null where needed": (lambda d: d["accounts"][0].update(name=None), "accounts row 1"),
    "bool for int": (lambda d: set_amount(d, "spend", True), "postings row"),
    "float for int": (lambda d: set_amount(d, "spend", 5.0), "postings row"),
    "text for int": (lambda d: d["postings"][0].update(amount_minor="5"), "postings row 1"),
    "huge amount": (lambda d: set_amount(d, "transfer", 2**63), "postings row"),
    "zero amount": (lambda d: set_amount(d, "transfer", 0), "postings row"),
    "int for bool": (lambda d: d["budgets"][0].update(rollover=1), "budgets row 1"),
    "bad uuid": (lambda d: d["budgets"][0].update(id="x"), "budgets row 1"),
    "bad date": (
        lambda d: d["transactions"][0].update(occurred_on="2026-02-30"),
        "transactions row 1",
    ),
    "date too early": (
        lambda d: d["transactions"][0].update(occurred_on="1899-12-31"),
        "transactions row 1",
    ),
    "date too late": (lambda d: d["shift_logs"][0].update(worked_on="3000-01-01"), "shift_logs"),
    "naive timestamp": (
        lambda d: d["transactions"][0].update(created_at="2026-01-01T00:00:00"),
        "transactions row 1",
    ),
    "nul in text": (lambda d: d["transactions"][0].update(memo="a\x00b"), "transactions row 1"),
    "lone surrogate": (lambda d: d["transactions"][0].update(memo="\ud800"), "transactions row 1"),
    "surrogate in meta": (lambda d: card_meta(d, last4="\ud800"), "accounts row"),
    "surrogate in a meta key": (lambda d: card_meta(d, **{"\ud800": 1}), "accounts row"),
    "enum value": (lambda d: d["transactions"][0].update(template="gift"), "transactions row 1"),
    "duplicate id": (lambda d: d["budgets"].append(dict(d["budgets"][0])), "budgets row"),
    "mixed user ids": (lambda d: d["budgets"][0].update(user_id=ELSEWHERE), "budgets row 1"),
    "dangling category": (
        lambda d: d["budgets"][0].update(category_id=ELSEWHERE),
        "budgets row 1",
    ),
    "reference to the wrong table": (
        lambda d: d["budgets"][0].update(category_id=d["accounts"][0]["id"]),
        "budgets row 1",
    ),
    "dangling account": (lambda d: d["postings"][0].update(account_id=ELSEWHERE), "postings row 1"),
    "dangling transaction": (
        lambda d: d["postings"][0].update(transaction_id=ELSEWHERE),
        "postings row 1",
    ),
    "blank person": (lambda d: d["counterparties"][0].update(name=" "), "counterparties row 1"),
    "two people one name": (
        lambda d: again(d, "counterparties", find(d, "counterparties", name="Sam"), name="SAM"),
        "counterparties row",
    ),
    "unknown icon": (lambda d: d["categories"][0].update(icon="SECRET"), "categories row 1"),
    "bad colour": (lambda d: d["categories"][0].update(color="red"), "categories row 1"),
    "blank category": (lambda d: d["categories"][0].update(name=""), "categories row 1"),
    "nesting two deep": (
        lambda d: find(d, "categories", name="Other").update(
            parent_id=find(d, "categories", name="Travel")["id"]
        ),
        "categories row",
    ),
    "own parent": (
        lambda d: find(d, "categories", name="Travel").update(
            parent_id=find(d, "categories", name="Travel")["id"]
        ),
        "categories row",
    ),
    "parent of another kind": (
        lambda d: find(d, "categories", name="Travel").update(
            parent_id=find(d, "categories", name="Salary")["id"]
        ),
        "categories row",
    ),
    "not usd": (lambda d: d["accounts"][0].update(currency="EUR"), "accounts row 1"),
    "kind against subtype": (
        lambda d: account(d, "bank").update(kind="LIABILITY"),
        "accounts row",
    ),
    "two worlds": (lambda d: again(d, "accounts", account(d, "world")), "accounts"),
    "no opening account": (
        lambda d: d["accounts"].remove(account(d, "opening")),
        "row",
    ),
    "archived world": (lambda d: account(d, "world").update(is_active=False), "accounts row"),
    "person account without a person": (
        lambda d: account(d, "receivable").update(counterparty_id=None),
        "accounts row",
    ),
    "bank with a person": (
        lambda d: account(d, "bank").update(counterparty_id=d["counterparties"][0]["id"]),
        "accounts row",
    ),
    "person account misnamed": (
        lambda d: account(d, "receivable").update(name="Someone owes me"),
        "accounts row",
    ),
    "two receivables": (
        lambda d: again(d, "accounts", account(d, "receivable")),
        "accounts row",
    ),
    "meta on a person account": (
        lambda d: account(d, "receivable").update(meta={"last4": "0001"}),
        "accounts row",
    ),
    "unknown meta": (lambda d: card_meta(d, number="4111111111111111"), "accounts row"),
    "full card number": (lambda d: card_meta(d, last4="4111111111111111"), "accounts row"),
    "design as a list": (lambda d: card_meta(d, card_design=[1]), "accounts row"),
    "issuer as a list": (lambda d: card_meta(d, issuer=[1]), "accounts row"),
    "float limit": (lambda d: card_meta(d, limit_minor=1.5), "accounts row"),
    "huge limit": (lambda d: card_meta(d, limit_minor=2**70), "accounts row"),
    "bad due day": (lambda d: card_meta(d, due_day=32), "accounts row"),
    "due day on a bank": (
        lambda d: account(d, "bank").update(meta={"due_day": 3}),
        "accounts row",
    ),
    "linked bank is a card": (
        lambda d: card_meta(d, linked_bank_id=account(d, "credit_card")["id"]),
        "accounts row",
    ),
    "linked bank elsewhere": (lambda d: card_meta(d, linked_bank_id=ELSEWHERE), "accounts row"),
    "one posting": (lambda d: d["postings"].pop(), "transactions row"),
    "three postings": (
        lambda d: again(d, "postings", legs(d, "spend")[0]),
        "row",
    ),
    "unbalanced": (  # doubled, so it always changes: one posting here is for a single cent
        lambda d: d["postings"][0].update(amount_minor=2 * d["postings"][0]["amount_minor"]),
        "transactions row",
    ),
    "same account twice": (
        lambda d: repoint(d, "transfer", True, account(d, "cash")),
        "transactions row",
    ),
    "spend from a receivable": (
        lambda d: repoint(d, "spend", False, account(d, "receivable")),
        "transactions row",
    ),
    "transfer to a card": (
        lambda d: repoint(d, "transfer", True, account(d, "credit_card")),
        "transactions row",
    ),
    "signs swapped": (
        lambda d: [p.update(amount_minor=-p["amount_minor"]) for p in legs(d, "lend")],
        "transactions row",
    ),
    "spend without category": (
        lambda d: txn(d, "spend").update(category_id=None),
        "transactions row",
    ),
    "transfer with category": (
        lambda d: txn(d, "transfer").update(category_id=d["categories"][0]["id"]),
        "transactions row",
    ),
    "category of the wrong kind": (
        lambda d: txn(d, "spend").update(category_id=find(d, "categories", name="Salary")["id"]),
        "transactions row",
    ),
    "money left in an archived account": (
        lambda d: account(d, "bank").update(is_active=False),
        "accounts row",
    ),
    "two openings": (second_opening, "transactions row"),
    "refund link on a spend": (
        lambda d: txn(d, "spend").update(refund_of_id=txn(d, "spend")["id"]),
        "transactions row",
    ),
    "refund of a transfer": (
        lambda d: linked_refund(d).update(refund_of_id=txn(d, "transfer")["id"]),
        "transactions row",
    ),
    "refund of a void spend": (
        lambda d: find(d, "transactions", id=linked_refund(d)["refund_of_id"]).update(
            voided_at="2026-03-05T00:00:00+00:00"
        ),
        "transactions row",
    ),
    "refund in another category": (
        lambda d: linked_refund(d).update(category_id=find(d, "categories", name="Travel")["id"]),
        "transactions row",
    ),
    "refund above the spend": (
        lambda d: [
            p.update(amount_minor=p["amount_minor"] * 100)
            for p in d["postings"]
            if p["transaction_id"] == linked_refund(d)["id"]
        ],
        "transactions row",
    ),
    "rule with no name": (
        lambda d: d["recurring_rules"][0].update(name=" "),
        "recurring_rules row 1",
    ),
    "rule amount": (
        lambda d: d["recurring_rules"][0].update(amount_minor=0),
        "recurring_rules row 1",
    ),
    "rule anchor": (
        lambda d: d["recurring_rules"][0].update(anchor_day=32),
        "recurring_rules row 1",
    ),
    "rule remind": (
        lambda d: d["recurring_rules"][0].update(remind_days=15),
        "recurring_rules row 1",
    ),
    "rule funded by a person": (
        lambda d: d["recurring_rules"][0].update(funding_id=account(d, "receivable")["id"]),
        "recurring_rules row 1",
    ),
    "rule income category": (
        lambda d: d["recurring_rules"][0].update(
            category_id=find(d, "categories", name="Salary")["id"]
        ),
        "recurring_rules row 1",
    ),
    "budget amount": (lambda d: d["budgets"][0].update(amount_minor=-1), "budgets row 1"),
    "budget period": (lambda d: d["budgets"][0].update(period="weekly"), "budgets row 1"),
    "budget mid month": (lambda d: d["budgets"][0].update(starts_on="2026-03-02"), "budgets row 1"),
    "two budgets one category": (
        lambda d: again(d, "budgets", d["budgets"][0]),
        "budgets row",
    ),
    "job rate": (
        lambda d: d["wage_profiles"][0].update(hourly_rate_minor=0),
        "wage_profiles row 1",
    ),
    "job frequency": (
        lambda d: d["wage_profiles"][0].update(pay_frequency="semimonthly"),
        "wage_profiles row 1",
    ),
    "job holdback": (
        lambda d: d["wage_profiles"][0].update(holdback_periods=5),
        "wage_profiles row 1",
    ),
    "job paid into a card": (
        lambda d: d["wage_profiles"][0].update(
            default_destination_account_id=account(d, "credit_card")["id"]
        ),
        "wage_profiles row 1",
    ),
    "job expense category": (
        lambda d: d["wage_profiles"][0].update(
            category_id=find(d, "categories", name="Travel")["id"]
        ),
        "wage_profiles row 1",
    ),
    "two jobs one name": (
        lambda d: again(d, "wage_profiles", d["wage_profiles"][0]),
        "wage_profiles row",
    ),
    "shift hours": (lambda d: d["shift_logs"][0].update(hours="24.01"), "shift_logs row 1"),
    "shift hours as number": (lambda d: d["shift_logs"][0].update(hours=8), "shift_logs row 1"),
    "shift hours NaN": (lambda d: d["shift_logs"][0].update(hours="NaN"), "shift_logs row 1"),
    "shift rate": (
        lambda d: d["shift_logs"][0].update(rate_override_minor=-1),
        "shift_logs row 1",
    ),
    "payday not on income": (
        lambda d: d["paydays"][0].update(transaction_id=txn(d, "spend")["id"]),
        "paydays row 1",
    ),
    "payday amount": (lambda d: d["paydays"][0].update(actual_minor=0), "paydays row 1"),
    "payday backwards": (
        lambda d: d["paydays"][0].update(period_end="2001-01-01"),
        "paydays row 1",
    ),
    "payday twice": (lambda d: again(d, "paydays", d["paydays"][0]), "paydays row"),
}


@pytest.fixture(scope="module")
def shared(engine: Engine) -> Export:
    with client_for(engine, fake_auth=False) as c:
        app.dependency_overrides[current_sub] = _header_sub
        return export(rich(c, engine))


@pytest.mark.parametrize("name", BROKEN)
def test_a_broken_file_is_refused_and_leaves_nothing(
    api: TestClient,
    engine: Engine,
    shared: Export,
    name: str,
) -> None:
    break_it, names = BROKEN[name]
    data = copy.deepcopy(shared)
    break_it(data)
    new = new_login(api, engine)
    before = rows(engine, new.uid)

    r = send(new, data)

    assert r.status_code == 422, r.text
    assert names in r.json()["detail"], r.text
    assert "SECRET" not in r.text and "4111111111111111" not in r.text
    after = rows(engine, new.uid)
    after.pop("idempotency_keys")
    before.pop("idempotency_keys")
    assert after == before


@pytest.mark.parametrize(
    "body",
    [
        b"",
        b"not json",
        b"\xff\xfe\x00",
        b"[]",
        b"null",
        b"5",
        b'{"format": NaN}',
        b'{"format": Infinity}',
        b'{"version": ' + b"9" * 5000 + b"}",
        b"[" * 200_000 + b"]" * 200_000,
        b'{"a":' * 200_000 + b"1" + b"}" * 200_000,
    ],
    ids=lambda b: repr(b[:20]),
)
def test_a_body_that_is_no_export_is_422(
    api: TestClient,
    engine: Engine,
    body: bytes,
) -> None:
    r = send(new_login(api, engine), body)
    assert r.status_code == 422, r.text


def test_nan_and_huge_numbers_inside_a_row_are_422(
    api: TestClient,
    engine: Engine,
    shared: Export,
) -> None:
    for value in ("NaN", "1e999", "9" * 30, "[[[[1]]]]"):
        text = json.dumps(shared).replace('"rollover": true', f'"rollover": {value}')
        assert value in text
        assert send(new_login(api, engine), text.encode()).status_code == 422


def test_a_database_refusal_is_422_not_500(
    api: TestClient,
    engine: Engine,
    shared: Export,
) -> None:
    """A name too long for its index passes the service rules and is refused by Postgres."""
    data = copy.deepcopy(shared)
    long = "".join(uuid.uuid4().hex for _ in range(1000))
    find(data, "wage_profiles", name="Library")["name"] = long
    new = new_login(api, engine)

    r = send(new, data)

    assert r.status_code == 422, r.text
    assert long[:40] not in r.text
    assert rows(engine, new.uid)["accounts"][2:] == []


def test_the_raw_balances_must_match_the_file(
    api: TestClient,
    engine: Engine,
    shared: Export,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(figures, "balances", lambda *a, **k: {})
    new = new_login(api, engine)

    r = send(new, shared)

    assert r.status_code == 422, r.text
    assert rows(engine, new.uid)["transactions"] == []


@pytest.mark.parametrize("what", ["account", "person", "category only"])
def test_only_an_empty_account_is_filled(
    api: TestClient,
    engine: Engine,
    shared: Export,
    what: str,
) -> None:
    new = new_login(api, engine)
    with Session(engine) as s:
        if what == "account":
            ledger.create_account(s, new.uid, name="Bank", subtype=AccountSubtype.bank)
        elif what == "person":
            ledger.create_counterparty(s, new.uid, name="Kim")
        else:
            categories.create(s, new.uid, name="Coffee", kind=CategoryKind.expense)
        s.commit()

    r = send(new, shared)

    assert r.status_code == (200 if what == "category only" else 409), r.text


def test_a_second_restore_is_refused_and_the_same_key_replays(
    api: TestClient,
    engine: Engine,
    shared: Export,
) -> None:
    new = new_login(api, engine)
    first = send(new, shared, key="once")
    assert first.status_code == 200, first.text

    replay = send(new, shared, key="once")
    assert (replay.status_code, replay.json()) == (200, first.json())
    assert send(new, shared).status_code == 409
    assert send(new, {**shared, "version": 2}, key="once").status_code == 409
    assert len(rows(engine, new.uid)["transactions"]) == len(shared["transactions"])


def test_two_restores_at_once_give_one_success(
    api: TestClient,
    engine: Engine,
    shared: Export,
) -> None:
    new = new_login(api, engine)
    with ThreadPoolExecutor(2) as pool:
        codes = sorted(r.status_code for r in pool.map(lambda _: send(new, shared), range(2)))

    assert codes in ([200, 409], [200, 429])  # 429 if the second came while the first ran
    assert len(rows(engine, new.uid)["transactions"]) == len(shared["transactions"])


def test_over_20_mb_is_413(api: TestClient, engine: Engine) -> None:
    r = send(new_login(api, engine), b" " * (20 * 1024 * 1024 + 1))
    assert (r.status_code, r.json()["code"]) == (413, "too_large")


@pytest.mark.parametrize("length", [None, b"10"])
def test_a_long_body_is_cut_off_before_it_is_all_read(
    api: TestClient,
    engine: Engine,
    length: bytes | None,
) -> None:
    new = new_login(api, engine)
    taken, sent = 0, []

    async def receive() -> dict[str, Any]:
        nonlocal taken
        taken += 1
        assert taken < 60, "the body was read without limit"
        return {"type": "http.request", "body": b"x" * 1024 * 1024, "more_body": True}

    async def out(message: Any) -> None:
        sent.append(message)

    headers = [(b"x-sub", new.sub.encode()), (b"idempotency-key", b"big")]
    if length:
        headers.append((b"content-length", length))
    scope = {
        "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "POST",
        "scheme": "http", "path": "/me/restore", "raw_path": b"/me/restore", "root_path": "",
        "query_string": b"", "headers": headers, "client": ("t", 1), "server": ("t", 80),
    }  # fmt: skip
    asyncio.run(app(scope, receive, out))

    assert sent[0]["status"] == 413


# --- Coverage and speed ----------------------------------------------------------------------


def test_restore_knows_every_table_with_a_user_id() -> None:
    """A new table must be restored or be named as left out, on purpose."""
    owned = {t.name for t in Base.metadata.sorted_tables if "user_id" in t.c}
    assert set(restore.RESTORED) | set(restore.SKIPPED) == owned
    assert not set(restore.RESTORED) & set(restore.SKIPPED)


def test_ten_thousand_transactions(api: TestClient, engine: Engine) -> None:
    source = seeded(api, engine)
    data = export(source)
    one = find(data, "transactions", memo="Rent")
    pair = [p for p in data["postings"] if p["transaction_id"] == one["id"]]
    for _ in range(10_000 - len(data["transactions"])):
        tid = str(uuid.uuid4())
        data["transactions"].append({**one, "id": tid})
        data["postings"] += [{**p, "id": str(uuid.uuid4()), "transaction_id": tid} for p in pair]
    body = json.dumps(data, separators=(",", ":")).encode()
    new = new_login(api, engine)

    start = time.monotonic()
    r = send(new, body)
    took = time.monotonic() - start

    assert r.status_code == 200, r.text
    print(f"\n10,000 transactions: {took:.1f} s, {len(body) / 1e6:.1f} MB")
    assert took < 30
    with Session(engine) as s:
        q = select(func.count()).select_from(Transaction).where(Transaction.user_id == new.uid)
        assert s.scalar(q) == 10_000


@pytest.mark.parametrize("mine", [0, 1, 2])
def test_categories_of_one_name_are_all_restored(
    api: TestClient, engine: Engine, mine: int
) -> None:
    """Nothing in the database forbids them, so a genuine export can hold them."""
    old, new = new_login(api, engine), new_login(api, engine)
    with Session(engine) as s:
        twins = [
            Category(user_id=old.uid, name=n, kind=CategoryKind.expense) for n in ("Pets", "Pets")
        ]
        s.add_all(twins)
        s.add_all(
            Category(user_id=new.uid, name="pets", kind=CategoryKind.expense) for _ in range(mine)
        )
        s.flush()
        bank = ledger.create_account(s, old.uid, name="Chase", subtype=AccountSubtype.bank).id
        for amount, cat in zip((100, 200), twins, strict=True):
            ledger.spend(
                s, old.uid, funding_id=bank, amount_minor=amount, category_id=cat.id,
                occurred_on=DAY,
            )  # fmt: skip
        s.commit()
    data = export(old)

    r = send(new, data)

    assert r.status_code == 200, r.text
    after = rows(engine, new.uid)
    pets = [c for c in after["categories"] if c.name.lower() == "pets"]
    assert len(pets) == max(2, mine)
    named = [c for c in pets if c.name == "Pets"]
    assert len(named) == 2
    used = {t.category_id for t in after["transactions"]}
    assert used == {c.id for c in named}
