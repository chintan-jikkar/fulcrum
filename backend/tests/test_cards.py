"""Card details the user sets up: due and statement days, last four digits, the card's design.

Never the full card number or the security code: Parity does not store them (D-071)."""

from datetime import date

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from app.services import figures
from app.services.figures import next_due, statement_before
from tests.test_api import Caller


@pytest.mark.parametrize(
    ("today", "due_day", "want"),
    [
        (date(2026, 11, 10), 15, date(2026, 11, 15)),  # later this month
        (date(2026, 11, 15), 15, date(2026, 11, 15)),  # today counts
        (date(2026, 11, 16), 15, date(2026, 12, 15)),  # passed: next month
        (date(2026, 12, 20), 5, date(2027, 1, 5)),  # over the year end
        (date(2026, 2, 10), 31, date(2026, 2, 28)),  # a short month uses its last day
        (date(2026, 1, 31), 30, date(2026, 2, 28)),  # passed, and next month is short too
    ],
)
def test_next_due(today: date, due_day: int, want: date) -> None:
    assert next_due(today, due_day) == want


def test_a_card_keeps_its_details_and_shows_the_next_due_date(me: Caller) -> None:
    card = me.post(
        "/accounts",
        name="Juniper Card",
        subtype="credit_card",
        limit_minor=500000,
        due_day=28,
        statement_day=3,
        last4="4242",
        card_design="aurora",
    )

    assert card["last4"] == "4242"
    credit = card["credit"]
    assert (credit["due_day"], credit["statement_day"], credit["design"]) == (28, 3, "aurora")
    assert credit["next_due_on"] >= me.get("/summary")["as_of"]
    assert 0 <= credit["days_until_due"] <= 31

    edited = me.post_raw(f"/accounts/{card['id']}", due_day=1, last4="0005")
    assert edited.status_code == 200, edited.text
    assert edited.json()["credit"]["due_day"] == 1
    assert edited.json()["last4"] == "0005"
    assert edited.json()["credit"]["statement_day"] == 3  # untouched fields stay
    assert edited.json()["credit"]["design"] == "aurora"


def test_a_card_without_details_has_none(me: Caller) -> None:
    card = me.post("/accounts", name="Plain", subtype="credit_card")

    assert card["last4"] is None
    assert card["credit"]["next_due_on"] is None
    assert card["credit"]["days_until_due"] is None
    assert card["credit"]["design"] is None


def test_a_bank_may_have_last4_but_no_card_fields(me: Caller) -> None:
    bank = me.post("/accounts", name="Harbor", subtype="bank", last4="9876")
    assert bank["last4"] == "9876"

    cases = {
        "due day on a bank": me.post_raw(f"/accounts/{bank['id']}", due_day=5),
        "design on a bank": me.post_raw(f"/accounts/{bank['id']}", card_design="aurora"),
    }
    assert {k: (r.status_code, r.json()["code"]) for k, r in cases.items()} == {
        k: (422, "account") for k in cases
    }


@pytest.mark.parametrize(
    "bad",
    [
        {"due_day": 0},
        {"due_day": 32},
        {"statement_day": -1},
        {"last4": "123"},
        {"last4": "12345"},
        {"last4": "12a4"},
        {"last4": "4111111111111111"},  # a full number is refused, never stored
        {"card_design": "not-a-design"},
        {"card_design": "#12345"},
    ],
)
def test_bad_card_details_are_refused(me: Caller, bad: dict[str, object]) -> None:
    r = me.post_raw("/accounts", name="Card", subtype="credit_card", **bad)

    assert r.status_code == 422, r.text
    assert all(a["name"] != "Card" for a in me.get("/accounts"))


def test_the_api_has_no_field_for_a_full_number_or_security_code(me: Caller) -> None:
    for field in ("number", "card_number", "pan", "cvv", "cvc", "security_code"):
        r = me.post_raw("/accounts", name="Card", subtype="credit_card", **{field: "x"})
        assert r.status_code == 422, field  # extra fields are forbidden, so nothing slips in


def test_transaction_rows_show_which_card_design_paid(me: Caller) -> None:
    card = me.post("/accounts", name="Card", subtype="credit_card", card_design="sunset")
    me.txn("spend", 1200, funding_id=card["id"], category_id=me.cat["Groceries"])

    legs = me.get("/transactions")[0]["legs"]

    assert {leg["account_name"]: leg["card_design"] for leg in legs}["Card"] == "sunset"
    assert all(leg["card_design"] is None for leg in legs if leg["account_name"] != "Card")


def test_every_design_name_is_accepted(me: Caller) -> None:
    from app.services.ledger import CARD_DESIGNS

    card = me.post("/accounts", name="Card", subtype="credit_card")["id"]
    for design in sorted(CARD_DESIGNS):
        r = me.post_raw(f"/accounts/{card}", card_design=design)
        assert r.status_code == 200, design


def test_a_plain_colour_is_a_design_too(me: Caller) -> None:
    card = me.post("/accounts", name="Card", subtype="credit_card", card_design="#1A2b3c")

    assert card["credit"]["design"] == "#1a2b3c"  # stored lower-case
    for bad in ("red", "#12345", "#1234567", "#12345g", "1a2b3c"):
        r = me.post_raw(f"/accounts/{card['id']}", card_design=bad)
        assert r.status_code == 422, bad


def test_a_card_may_carry_an_apr(me: Caller) -> None:
    card = me.post("/accounts", name="Card", subtype="credit_card", apr_bps=2499)
    assert card["credit"]["apr_bps"] == 2499
    path = f"/accounts/{card['id']}"

    assert me.post_raw(path, name="Visa").json()["credit"]["apr_bps"] == 2499
    for value in (0, 10000):
        assert me.post_raw(path, apr_bps=value).json()["credit"]["apr_bps"] == value
    assert me.post_raw(path, apr_bps=None).json()["credit"]["apr_bps"] is None


def test_a_bad_apr_is_refused(me: Caller) -> None:
    card = me.account("Card", "credit_card")
    bank = me.account("Bank", "bank")

    for bad in (-1, 10001, True, 1.5, "100"):
        assert me.post_raw(f"/accounts/{card}", apr_bps=bad).status_code == 422, bad
    r = me.post_raw(f"/accounts/{bank}", apr_bps=100)
    assert (r.status_code, r.json()["code"]) == (422, "account")


def test_another_tenants_apr_cannot_be_set(me: Caller, api: TestClient, engine: Engine) -> None:
    them = Caller(api, engine)
    theirs = them.account("Card", "credit_card")

    assert me.post_raw(f"/accounts/{theirs}", apr_bps=100).status_code == 404
    assert them.get("/accounts")[0]["credit"]["apr_bps"] is None


@pytest.mark.parametrize(
    ("due", "statement_day", "want"),
    [
        (date(2026, 12, 28), 3, date(2026, 12, 3)),  # earlier the same month
        (date(2027, 1, 4), 9, date(2026, 12, 9)),  # the month before, over the year end
        (date(2026, 3, 1), 31, date(2026, 2, 28)),  # a short month uses its last day
        (date(2026, 12, 15), 15, date(2026, 11, 15)),  # closing on the due day is the next bill
    ],
)
def test_statement_before(due: date, statement_day: int, want: date) -> None:
    assert statement_before(due, statement_day) == want


def test_the_bill_behind_the_next_payment(me: Caller, monkeypatch: pytest.MonkeyPatch) -> None:
    """Due the 28th, statement the 3rd. Owed on Dec 3: 50000 + 2500 = 52500."""
    monkeypatch.setattr(figures, "today", lambda s, u: date(2026, 12, 26))
    bank = me.account("Bank", "bank")
    card = me.account("Card", "credit_card", due_day=28, statement_day=3)
    food = me.cat["Groceries"]

    def on(day: str, template: str, amount: int, **body: str) -> str:
        path = f"/transactions/{template}"
        out: str = me.post(path, amount_minor=amount, occurred_on=day, **body)["id"]
        return out

    def bill() -> tuple[str, int, int, int] | None:
        b = next(a for a in me.get("/accounts") if a["id"] == card)["credit"]["bill"]
        if b is None:
            return None
        return b["closed_on"], b["amount"]["minor"], b["paid"]["minor"], b["left"]["minor"]

    on("2026-11-20", "opening", 50000, account_id=card)
    on("2026-12-03", "spend", 2500, funding_id=card, category_id=food)  # the closing day counts
    on("2026-12-04", "spend", 9900, funding_id=card, category_id=food)  # on the next bill
    assert bill() == ("2026-12-03", 52500, 0, 52500)
    on("2026-12-10", "card_payment", 20000, card_id=card, funding_id=bank)
    on("2026-12-27", "card_payment", 1000, card_id=card, funding_id=bank)  # tomorrow: not yet
    assert bill() == ("2026-12-03", 52500, 20000, 32500)
    # A refund is not a payment: 62400 - 20000 - 1000 = 41400 owed now, still over 32500.
    on("2026-12-11", "refund", 1000, funding_id=card, category_id=food)
    assert bill() == ("2026-12-03", 52500, 20000, 32500)
    # But never more than is owed: 41400 - 40000 = 1400.
    on("2026-12-12", "refund", 40000, funding_id=card, category_id=food)
    assert bill() == ("2026-12-03", 52500, 20000, 1400)
    gone = on("2026-12-13", "card_payment", 32500, card_id=card, funding_id=bank)
    assert bill() == ("2026-12-03", 52500, 52500, 0)
    assert me.post_raw(f"/transactions/{gone}/void").status_code == 200
    assert bill() == ("2026-12-03", 52500, 20000, 1400)
    # Typed in after the statement closed: what was owed then is not known any more.
    assert me.post_raw(f"/accounts/{card}/balance", balance_minor=60000).status_code == 200
    assert bill() is None


def test_no_bill_before_the_statement_closes(me: Caller, monkeypatch: pytest.MonkeyPatch) -> None:
    """Due the 15th, statement the 5th: on Dec 26 the next payment, Jan 15, is for Jan 5."""
    monkeypatch.setattr(figures, "today", lambda s, u: date(2026, 12, 26))
    card = me.account("Card", "credit_card", due_day=15, statement_day=5)
    credit = next(a for a in me.get("/accounts") if a["id"] == card)["credit"]
    assert (credit["next_due_on"], credit["bill"]) == ("2027-01-15", None)
