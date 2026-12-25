"""The Excel export (D-104): the zip and its XML are read back. All data here is made up."""
# ruff: noqa: F811  (the imported `api` fixture is named again as a parameter)

import io
import uuid
import zipfile
from datetime import date, timedelta
from xml.etree import ElementTree

from fastapi.testclient import TestClient
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app import xlsx
from app.models.ledger import Category
from app.services import ledger
from app.services.users import provision_user
from tests.test_account import DAY, Login, a, api, b, make_login  # noqa: F401  (fixtures)

NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
NAMES = [
    "Accounts", "Transactions", "People", "Budgets", "Subscriptions", "Shifts", "Paydays",
]  # fmt: skip


def read(data: bytes) -> dict[str, list[list[str | None]]]:
    """Sheet name -> rows of cell texts (the number text exactly as written)."""
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        assert z.testzip() is None
        parts = {n: ElementTree.fromstring(z.read(n)) for n in z.namelist()}
    names = [s.attrib["name"] for s in parts["xl/workbook.xml"].iterfind("m:sheets/m:sheet", NS)]
    out: dict[str, list[list[str | None]]] = {}
    for i, name in enumerate(names, 1):
        sheet = parts[f"xl/worksheets/sheet{i}.xml"]
        pane = sheet.find("m:sheetViews/m:sheetView/m:pane", NS)
        assert pane is not None and pane.attrib["state"] == "frozen"
        rows = sheet.findall("m:sheetData/m:row", NS)
        assert {c.attrib["s"] for c in rows[0]} == {str(xlsx.BOLD)}
        assert sheet.find("m:sheetData/m:row/m:c/m:f", NS) is None
        out[name] = [
            [c.findtext("m:v", namespaces=NS) or c.findtext("m:is/m:t", namespaces=NS) for c in r]
            for r in rows
        ]
    return out


def serial(day: date) -> str:
    return str((day - date(1899, 12, 30)).days)


def get(who: Login) -> dict[str, list[list[str | None]]]:
    r = who.get("/me/export/workbook.xlsx")
    assert r.status_code == 200, r.text
    assert "attachment" in r.headers["Content-Disposition"]
    assert r.headers["Cache-Control"] == "no-store"
    return read(r.content)


def test_the_workbook_holds_the_callers_book(a: Login, b: Login) -> None:
    book = get(a)

    assert list(book) == NAMES
    assert book["Accounts"][1:] == [
        # 1500.00 - 40.05 + 10.00 - 20.00 + 100.00
        ["Chase", "bank", "USD", "1549.95", "no"],
        ["Sam owes me", "receivable", "USD", "20.00", "no"],
    ]
    txns = book["Transactions"][1:]
    assert [(t[1], t[2]) for t in txns] == [
        ("opening", "1500.00"), ("spend", "40.05"), ("refund", "10.00"), ("spend", "7.00"),
        ("lend", "20.00"), ("income", "100.00"),
    ]  # fmt: skip
    assert txns[1][0] == serial(DAY)
    assert txns[1][8] == "=1+1"  # a plain string, no apostrophe
    assert [t[9] is not None for t in txns] == [False, False, False, True, False, False]
    assert book["People"][1:] == [["Sam", "sam@example.com", "20.00"]]
    assert book["Budgets"][1][:2] == ["Groceries", "400.00"]
    assert book["Subscriptions"][1][:5] == ["Netflix", "15.49", "Chase", "Groceries", "monthly"]
    assert book["Shifts"][1:] == [["Cafe", serial(DAY), "8.00", "15.00", ""]]
    paid = book["Paydays"][1]
    assert paid[:3] == ["Cafe", serial(DAY), serial(DAY + timedelta(days=6))]
    assert paid[4:] == ["120.00", "108.00", "100.00", "no"]
    assert str(b.uid) not in str(book)


def test_hostile_text_and_large_amounts(
    api: TestClient,
    engine: Engine,
) -> None:
    who = make_login(api, engine)
    memo = '<&> "q" 😀 a\x01b￾ _x0041_\r\nend  '
    with Session(engine) as s:
        ledger.spend(
            s, who.uid, funding_id=who.bank, amount_minor=ledger.MAX_MINOR,
            category_id=_category(s, who.uid),
            occurred_on=DAY, memo=memo,
        )  # fmt: skip
        s.commit()

    book = get(who)

    big = [t for t in book["Transactions"][1:] if t[2] == "92233720368547758.07"]
    assert [t[8] for t in big] == ['<&> "q" 😀 ab _x005F_x0041_\r\nend  ']


def _category(s: Session, user_id: uuid.UUID) -> uuid.UUID:
    q = select(Category.id).where(Category.user_id == user_id, Category.name == "Groceries")
    return s.scalars(q).one()


def test_an_empty_book_has_every_sheet(api: TestClient, engine: Engine) -> None:
    sub = f"empty|{uuid.uuid4()}"
    with Session(engine) as s:
        uid = provision_user(s, sub, "Alex", "America/New_York").id
        s.commit()

    r = api.get("/me/export/workbook.xlsx", headers={"X-Sub": sub})

    book = read(r.content)
    assert list(book) == NAMES, uid
    assert all(len(rows) == 1 for rows in book.values())


def test_writer_limits() -> None:
    long = "x" * 40000 + "y"
    pairs = "\U0001f600" * 20000
    data = xlsx.write(
        [xlsx.Sheet("S", ["a"], [[long], [pairs], [xlsx.Cents(-5)], [date(1850, 1, 2)]])]
    )

    cells = [row[0] for row in read(data)["S"][1:]]
    assert cells[0] == "x" * 32767
    assert cells[1] == "\U0001f600" * 16383  # whole characters only
    assert cells[2:] == ["-0.05", "1850-01-02"]
