"""Editing and erasing a person (A7). The ledger is never touched."""

from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.models.ledger import Account, Counterparty, Posting
from tests.test_api import Caller


def person_with_both_accounts(me: Caller, name: str = "Sam") -> str:
    """Sam owes 2000 and is owed 500."""
    bank = me.account("Bank", "bank", opening=10000)
    sam: str = me.post("/counterparties", name=name)["id"]
    me.txn("lend", 2000, counterparty_id=sam, funding_id=bank, memo="concert")
    me.txn("borrow", 500, counterparty_id=sam, dest_id=bank)
    return sam


def account_names(me: Caller) -> set[str]:
    return {a["name"] for a in me.get("/accounts") if a["counterparty_id"]}


def money_of(engine: Engine, me: Caller) -> list[tuple[Any, ...]]:
    q = select(Posting.id, Posting.account_id, Posting.amount_minor).where(
        Posting.user_id == me.uid
    )
    with Session(engine) as s:
        return sorted(tuple(r) for r in s.execute(q))


def stored(engine: Engine, person: str) -> tuple[str, str | None]:
    with Session(engine) as s:
        p = s.get_one(Counterparty, person)
        return p.name, p.contact


def test_rename_keeps_the_account_names_in_step(me: Caller) -> None:
    sam = person_with_both_accounts(me)

    r = me.post_raw(f"/counterparties/{sam}", name="  Priya ", contact="priya@example.com")

    assert r.status_code == 200, r.text
    assert r.json() == {"id": sam, "name": "Priya", "contact": "priya@example.com"}
    assert account_names(me) == {"Priya owes me", "I owe Priya"}
    assert me.get("/counterparties") == [r.json()]


def test_a_person_can_be_added_with_a_contact(me: Caller, engine: Engine) -> None:
    r = me.post_raw("/counterparties", name="Sam", contact="+14155550132")

    assert r.status_code == 201, r.text
    assert stored(engine, r.json()["id"]) == ("Sam", "+14155550132")
    assert me.post_raw("/counterparties", name="Kim", contact="a\0b").status_code == 422


def test_only_the_fields_sent_change_and_contact_can_be_cleared(me: Caller, engine: Engine) -> None:
    sam: str = me.post("/counterparties", name="Sam")["id"]
    me.post_raw(f"/counterparties/{sam}", contact="sam@example.com")
    assert stored(engine, sam) == ("Sam", "sam@example.com")
    me.post_raw(f"/counterparties/{sam}", name="SAM")  # own name in another case is no duplicate
    assert stored(engine, sam) == ("SAM", "sam@example.com")
    me.post_raw(f"/counterparties/{sam}", contact=None)
    assert stored(engine, sam) == ("SAM", None)


def test_a_duplicate_or_empty_name_is_refused_as_at_creation(me: Caller) -> None:
    me.post("/counterparties", name="Priya")
    sam = person_with_both_accounts(me)
    created = me.post_raw("/counterparties", name="priya")

    r = me.post_raw(f"/counterparties/{sam}", name="priya")

    assert (r.status_code, r.json()) == (created.status_code, created.json())
    assert account_names(me) == {"Sam owes me", "I owe Sam"}
    assert me.post_raw(f"/counterparties/{sam}", name="  ").status_code == 422


def test_erase_removes_the_name_and_contact_and_nothing_else(me: Caller, engine: Engine) -> None:
    sam = person_with_both_accounts(me)
    me.post_raw(f"/counterparties/{sam}", contact="sam@example.com")
    money, ledger_before = money_of(engine, me), me.get(f"/counterparties/{sam}/ledger")

    r = me.post_raw(f"/counterparties/{sam}/erase")

    assert r.status_code == 200, r.text
    name = r.json()["name"]
    assert name.startswith("Removed person ") and r.json()["contact"] is None
    assert stored(engine, sam) == (name, None)
    assert account_names(me) == {f"{name} owes me", f"I owe {name}"}
    with Session(engine) as s:
        names = s.scalars(select(Account.name).where(Account.user_id == me.uid)).all()
        assert not any("Sam" in n for n in names)
    assert money_of(engine, me) == money
    after = me.get(f"/counterparties/{sam}/ledger")
    assert after["position"]["minor"] == 1500
    assert after["rows"] == ledger_before["rows"]  # memos the user typed stay
    assert me.post_raw(f"/counterparties/{sam}/erase").json() == r.json()


def test_two_erased_people_get_different_names(me: Caller) -> None:
    ids = [me.post("/counterparties", name=n)["id"] for n in ("Sam", "Priya")]

    names = {me.post_raw(f"/counterparties/{i}/erase").json()["name"] for i in ids}

    assert len(names) == 2


def test_another_tenants_person_is_404(me: Caller, api: TestClient, engine: Engine) -> None:
    them = Caller(api, engine)
    theirs = them.post("/counterparties", name="Sam")["id"]

    assert me.post_raw(f"/counterparties/{theirs}", name="X").status_code == 404
    assert me.post_raw(f"/counterparties/{theirs}/erase").status_code == 404
    assert stored(engine, theirs) == ("Sam", None)
