"""Fill an empty account from its JSON export (D-105). The file is untrusted.

The one writer of postings besides ledger.py: they are written from the file, not by re-running
the templates, so dates, voids and entry times survive. Every row is therefore checked here
against what the services normally guarantee, and the database re-checks I1, I2, I3, I5 and I6
before the answer. Nothing from the file is ever put in an error message: only the table, the
row number (from 1) and our own words. The caller commits, or rolls all of it back.
"""

import json
import re
import uuid
from collections.abc import Iterable
from datetime import date, datetime
from decimal import Decimal
from typing import Any, NoReturn, cast
from zoneinfo import available_timezones

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    Enum,
    Integer,
    Numeric,
    String,
    Table,
    Uuid,
    insert,
    select,
    text,
    update,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from app.config import APP_NAME, APP_SLUG
from app.db import Base
from app.models.ledger import (
    Account,
    AccountKind,
    AccountSubtype,
    Budget,
    Category,
    CategoryKind,
    Counterparty,
    Payday,
    PayFrequency,
    Posting,
    RecurringRule,
    ShiftLog,
    StatementImport,
    Transaction,
    User,
    WageProfile,
)
from app.models.ledger import TransactionTemplate as T
from app.services import categories, figures, ledger, wage
from app.services.ledger import (
    CARD,
    CASH_BANK,
    CASH_BANK_CARD,
    FIRST_YEAR,
    LAST_YEAR,
    MAX_MINOR,
    Conflict,
    RuleViolation,
)
from app.services.users import DEFAULT_CATEGORIES

Sub = AccountSubtype
Row = dict[str, Any]

# In the order they can be inserted.
MODELS: tuple[type[Base], ...] = (
    Counterparty, Category, Account, Transaction, Posting, RecurringRule, Budget,
    WageProfile, ShiftLog, Payday,
)  # fmt: skip
RESTORED = tuple(m.__tablename__ for m in MODELS)
# Saved request keys and unfinished statement imports: in the export, never restored.
SKIPPED = ("idempotency_keys", "statement_imports", "statement_rows")

# Nested lists and objects cost many times their bytes once parsed. This counts `[`, `{` and `,`,
# those inside text too; 20 MB of a genuine export has well under half as many.
MAX_PARTS = 1_500_000

PERSON = frozenset({Sub.receivable, Sub.payable})
OUTSIDE = frozenset({Sub.world, Sub.opening})
OPENING = frozenset({Sub.opening})
WORLD = frozenset({Sub.world})
RECEIVABLE = frozenset({Sub.receivable})
PAYABLE = frozenset({Sub.payable})

# §4: the (debit, credit) subtypes each template may join.
SHAPES: dict[T, list[tuple[frozenset[Sub], frozenset[Sub]]]] = {
    T.spend: [(WORLD, CASH_BANK_CARD)],
    T.income: [(CASH_BANK, WORLD)],
    T.refund: [(CASH_BANK_CARD, WORLD)],
    T.transfer: [(CASH_BANK, CASH_BANK)],
    T.card_payment: [(CARD, CASH_BANK)],
    T.lend: [(RECEIVABLE, CASH_BANK_CARD)],
    T.friend_repay: [(CASH_BANK, RECEIVABLE)],
    T.borrow: [(CASH_BANK, PAYABLE)],
    T.repay_friend: [(PAYABLE, CASH_BANK)],
    T.opening: [(CASH_BANK | RECEIVABLE, OPENING), (OPENING, CARD | PAYABLE)],
    T.adjustment: [(CASH_BANK_CARD, OPENING), (OPENING, CASH_BANK_CARD)],
}
CATEGORY_KIND = {
    T.spend: CategoryKind.expense,
    T.refund: CategoryKind.expense,
    T.income: CategoryKind.income,
}

# What the account routes let meta hold (routers/book.py _Details), and as which type.
META: dict[str, type] = {
    "limit_minor": int, "due_day": int, "statement_day": int, "apr_bps": int,
    "last4": str, "card_design": str, "linked_bank_id": str, "issuer": str,
}  # fmt: skip


def _refuse(message: str) -> NoReturn:
    raise RuleViolation("restore", message)


def _bad(table: str, n: int, why: str) -> NoReturn:
    _refuse(f"{table} row {n}: {why}")


# --- Reading: the right shape and types ------------------------------------------------------


def _clean(value: str) -> str:
    """Text Postgres can hold: no NUL, no lone surrogate."""
    if "\x00" in value:
        raise ValueError
    value.encode()  # UnicodeEncodeError, a ValueError, on a lone surrogate
    return value


def _is(value: Any, want: type) -> bool:
    """Exactly this type: a bool is not an integer."""
    return type(value) is want


def _value(kind: Any, value: Any) -> Any:
    """`value` from JSON as the column type holds it; ValueError or TypeError if it cannot be."""
    want: type = str
    if isinstance(kind, Boolean):
        want = bool
    elif isinstance(kind, Integer):
        want = int
    elif isinstance(kind, JSONB):
        want = dict
    if not _is(value, want):
        raise TypeError
    if isinstance(kind, Boolean):
        return value
    if isinstance(kind, Integer):
        if abs(value) > MAX_MINOR:
            raise ValueError
        return value
    if isinstance(kind, JSONB):  # only account meta: flat, text and whole numbers
        for k, v in value.items():
            _clean(k)
            if type(v) is str:
                _clean(v)
            elif v is not None and type(v) is not int:
                raise TypeError
        return dict(value)
    if isinstance(kind, Enum):  # before String, which it extends
        assert kind.enum_class is not None
        return kind.enum_class(value)
    if isinstance(kind, Uuid):
        return uuid.UUID(value)
    if isinstance(kind, DateTime):
        moment = datetime.fromisoformat(value)
        if moment.tzinfo is None or not FIRST_YEAR <= moment.year <= LAST_YEAR:
            raise ValueError
        return moment
    if isinstance(kind, Date):
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value, re.ASCII):
            raise ValueError
        day = date.fromisoformat(value)
        if not FIRST_YEAR <= day.year <= LAST_YEAR:
            raise ValueError
        return day
    if isinstance(kind, Numeric):
        if not re.fullmatch(r"\d{1,3}(\.\d{1,2})?", value, re.ASCII):
            raise ValueError
        return Decimal(value)
    assert isinstance(kind, String)
    return _clean(value)


def _row(model: type[Base], raw: Any, name: str, n: int) -> Row:
    columns = model.__table__.columns
    if type(raw) is not dict:
        _bad(name, n, "is not a row")
    if raw.keys() - columns.keys():
        _bad(name, n, "has a column that an export does not")
    out: Row = {}
    for column in columns:
        if column.name not in raw:
            _bad(name, n, f"has no {column.name}")
        value = raw[column.name]
        try:
            if value is None:
                if not column.nullable:
                    raise TypeError
                out[column.name] = None
            else:
                out[column.name] = _value(column.type, value)
        except (TypeError, ValueError):
            _bad(name, n, f"{column.name} is not valid")
    return out


def _no_constant(_: str) -> NoReturn:
    raise ValueError("NaN or Infinity")


def _parse(data: bytes) -> tuple[Row, dict[str, list[Row]]]:
    """(the user row, table name -> typed rows)."""
    if sum(map(data.count, (b"[", b"{", b","))) > MAX_PARTS:
        _refuse("the file has far more parts than an export of its size")
    try:
        body = json.loads(data.decode("utf-8-sig"), parse_constant=_no_constant)
    except (ValueError, RecursionError):
        _refuse("the file is not a JSON export")
    if type(body) is not dict or body.get("format") != f"{APP_SLUG}-export":
        _refuse(f"this is not a {APP_NAME} export")
    if type(body.get("version")) is not int or body["version"] != 1:
        _refuse("only version 1 exports can be restored")
    parts = ("format", "version", "exported_at", "user", *RESTORED, *SKIPPED)
    for part in parts:
        if part not in body:
            _refuse(f"the file has no {part}")
    if body.keys() - set(parts):
        _refuse("the file has a part that an export does not")

    try:
        _value(DateTime(), body["exported_at"])
    except (TypeError, ValueError):
        _refuse("exported_at is not a time")
    user = _row(User, body["user"], "user", 1)
    if not user["display_name"].strip():
        _bad("user", 1, "display_name is empty")
    if user["timezone"] not in available_timezones():
        _bad("user", 1, "timezone is not a known one")

    for name in SKIPPED:
        if type(body[name]) is not list:
            _refuse(f"{name} is not a list")
    tables: dict[str, list[Row]] = {}
    for model, name in zip(MODELS, RESTORED, strict=True):
        if type(body[name]) is not list:
            _refuse(f"{name} is not a list")
        if name == "transactions":  # exports from before D-112 have no offset_of_id
            for raw in body[name]:
                if type(raw) is dict:
                    raw.setdefault("offset_of_id", None)
        tables[name] = [_row(model, raw, name, n) for n, raw in enumerate(body[name], 1)]
        seen: set[uuid.UUID] = set()
        for n, row in enumerate(tables[name], 1):
            if row["id"] in seen:
                _bad(name, n, "repeats an id")
            seen.add(row["id"])
            if row["user_id"] != user["id"]:
                _bad(name, n, "belongs to a different user from the rest of the file")
    return user, tables


# --- Checking: the rules the services keep ---------------------------------------------------


def _lowered(session: Session, names: list[str]) -> list[str]:
    """Each name as the database folds it, which its unique indexes and name checks use."""
    q = text(
        "SELECT lower(n) FROM unnest(CAST(:names AS text[])) WITH ORDINALITY AS t(n, i) ORDER BY i"
    )
    return list(session.scalars(q, {"names": names}))


def _unique(name: str, keys: Iterable[object], why: str) -> None:
    seen: set[object] = set()
    for n, key in enumerate(keys, 1):
        if key in seen:
            _bad(name, n, why)
        seen.add(key)


def _by_id(rows: list[Row]) -> dict[uuid.UUID, Row]:
    return {row["id"]: row for row in rows}


def _ref(found: dict[uuid.UUID, Row], name: str, n: int, row: Row, column: str) -> Row:
    target = found.get(row[column])
    if target is None:
        _bad(name, n, f"{column} points at nothing in the file")
    return target


def _category_for(
    cats: dict[uuid.UUID, Row], name: str, n: int, row: Row, kind: CategoryKind
) -> None:
    if _ref(cats, name, n, row, "category_id")["kind"] is not kind:
        _bad(name, n, f"needs an {kind} category")


def _account_for(
    accounts: dict[uuid.UUID, Row],
    name: str,
    n: int,
    row: Row,
    column: str,
    allowed: frozenset[Sub],
) -> None:
    if _ref(accounts, name, n, row, column)["subtype"] not in allowed:
        _bad(name, n, f"{column} is the wrong kind of account")


def _amount(name: str, n: int, row: Row, column: str, least: int = 1) -> None:
    if not least <= row[column] <= MAX_MINOR:
        _bad(name, n, f"{column} is out of range")


def _named(name: str, n: int, row: Row) -> None:
    if not row["name"].strip():
        _bad(name, n, "name is empty")


def _check_people_and_categories(session: Session, tables: dict[str, list[Row]]) -> None:
    people = tables["counterparties"]
    for n, row in enumerate(people, 1):
        _named("counterparties", n, row)
    _unique(
        "counterparties",
        _lowered(session, [p["name"] for p in people]),
        "another person has this name",
    )

    cats = _by_id(tables["categories"])
    for n, row in enumerate(tables["categories"], 1):
        _named("categories", n, row)
        try:
            row["color"] = categories._check_looks(row["icon"], row["color"])
        except RuleViolation:
            _bad("categories", n, "icon or color is not valid")
        if row["parent_id"] is not None:
            parent = _ref(cats, "categories", n, row, "parent_id")
            if parent is row or parent["parent_id"] is not None:
                _bad("categories", n, "subcategories go one level only")
            if parent["kind"] is not row["kind"]:
                _bad("categories", n, "its parent is of the other kind")


def _check_meta(accounts: dict[uuid.UUID, Row], n: int, row: Row) -> None:
    meta, subtype = row["meta"], row["subtype"]
    wrong = "account details are not valid"
    if meta and subtype not in CASH_BANK_CARD:
        _bad("accounts", n, wrong)
    for key, value in meta.items():
        if key not in META or (value is not None and type(value) is not META[key]):
            _bad("accounts", n, wrong)
    limit = meta.get("limit_minor")
    if limit is not None and not 0 < limit <= MAX_MINOR:
        _bad("accounts", n, wrong)
    try:
        ledger._check_details(subtype, meta)  # the account routes' own check
        linked = meta.get("linked_bank_id")
        bank = None if linked is None else accounts.get(uuid.UUID(linked))
    except (RuleViolation, ValueError):
        _bad("accounts", n, wrong)
    if linked is not None and (bank is None or bank["subtype"] is not Sub.bank):
        _bad("accounts", n, "linked_bank_id is not a bank account in the file")


def _check_accounts(tables: dict[str, list[Row]]) -> None:
    people = _by_id(tables["counterparties"])
    accounts = _by_id(tables["accounts"])
    for n, row in enumerate(tables["accounts"], 1):
        subtype = row["subtype"]
        if row["kind"] is not ledger.KIND_OF[subtype]:
            _bad("accounts", n, "kind does not match subtype")
        if row["currency"] != "USD":
            _bad("accounts", n, "only USD is supported")
        if (subtype in PERSON) != (row["counterparty_id"] is not None):
            _bad("accounts", n, "only a person's account has a person")
        if subtype in PERSON:
            person = _ref(people, "accounts", n, row, "counterparty_id")
            if row["name"] != ledger._person_label(person["name"], subtype):
                _bad("accounts", n, "is not named for its person")
        if subtype in OUTSIDE and not row["is_active"]:
            _bad("accounts", n, "cannot be archived")
        _check_meta(accounts, n, row)
    _unique(
        "accounts",
        [
            (a["counterparty_id"], a["subtype"]) if a["subtype"] in PERSON | OUTSIDE else a["id"]
            for a in tables["accounts"]
        ],
        "there can be only one of these",
    )
    if not OUTSIDE <= {a["subtype"] for a in tables["accounts"]}:
        _refuse("accounts: the world or opening row is missing")


def _check_ledger(tables: dict[str, list[Row]]) -> dict[uuid.UUID, int]:
    """Returns each account's raw balance as the file has it."""
    cats = _by_id(tables["categories"])
    accounts = _by_id(tables["accounts"])
    txns = _by_id(tables["transactions"])
    legs: dict[uuid.UUID, list[Row]] = {i: [] for i in txns}
    for n, row in enumerate(tables["postings"], 1):
        _ref(accounts, "postings", n, row, "account_id")
        _ref(txns, "postings", n, row, "transaction_id")
        if not 0 < abs(row["amount_minor"]) <= MAX_MINOR:
            _bad("postings", n, "amount_minor is out of range")
        legs[row["transaction_id"]].append(row)

    raw = dict.fromkeys(accounts, 0)
    size: dict[uuid.UUID, int] = {}  # X of each transaction
    opened: set[uuid.UUID] = set()
    for n, t in enumerate(tables["transactions"], 1):

        def bad(why: str, n: int = n) -> NoReturn:
            _bad("transactions", n, why)

        pair = sorted(legs[t["id"]], key=lambda p: -p["amount_minor"])
        if len(pair) != 2 or pair[0]["account_id"] == pair[1]["account_id"]:
            bad("needs two sides, on two accounts")
        debit, credit = pair
        if debit["amount_minor"] + credit["amount_minor"] != 0:
            bad("its two sides do not balance")
        size[t["id"]] = debit["amount_minor"]
        template = t["template"]
        sides = (
            accounts[debit["account_id"]]["subtype"],
            accounts[credit["account_id"]]["subtype"],
        )
        if not any(sides[0] in d and sides[1] in c for d, c in SHAPES[template]):
            bad(f"a {template} cannot move money between these accounts")
        kind = CATEGORY_KIND.get(template)
        if kind is None:
            if t["category_id"] is not None:
                bad(f"a {template} cannot have a category")
        else:
            _category_for(cats, "transactions", n, t, kind)
        if t["voided_at"] is None:
            for p in pair:
                raw[p["account_id"]] += p["amount_minor"]
                if (
                    template is T.opening
                    and accounts[p["account_id"]]["subtype"] is not Sub.opening
                ):
                    if p["account_id"] in opened:
                        bad("the account already has an opening balance")
                    opened.add(p["account_id"])

    refunded: dict[uuid.UUID, int] = {}
    for n, t in enumerate(tables["transactions"], 1):
        if t["refund_of_id"] is None:
            continue
        if t["template"] is not T.refund:
            _bad("transactions", n, "only a refund links to a spend")
        spend = _ref(txns, "transactions", n, t, "refund_of_id")
        if spend["template"] is not T.spend:
            _bad("transactions", n, "only a spend can be refunded")
        if spend["category_id"] != t["category_id"]:
            _bad("transactions", n, "a refund takes its spend's category")
        if t["voided_at"] is not None:
            continue
        if spend["voided_at"] is not None:
            _bad("transactions", n, "refunds a void spend")
        total = refunded.get(spend["id"], 0) + size[t["id"]]
        if total > size[spend["id"]]:
            _bad("transactions", n, "refunds come to more than the spend")
        refunded[spend["id"]] = total

    offset: set[tuple[uuid.UUID, uuid.UUID]] = set()
    for n, t in enumerate(tables["transactions"], 1):
        if t["offset_of_id"] is None:
            continue
        if t["template"] is not T.adjustment:
            _bad("transactions", n, "only an adjustment offsets an entry")
        entry = _ref(txns, "transactions", n, t, "offset_of_id")
        if entry["template"] in (T.adjustment, T.opening):
            _bad("transactions", n, f"an {entry['template']} cannot be already in a balance")
        if entry["occurred_on"] != t["occurred_on"]:
            _bad("transactions", n, "is not on its entry's date")
        if (entry["voided_at"] is None) != (t["voided_at"] is None):
            _bad("transactions", n, "must be void exactly when its entry is")
        leg = next(
            p for p in legs[t["id"]] if accounts[p["account_id"]]["subtype"] is not Sub.opening
        )
        if (leg["account_id"], -leg["amount_minor"]) not in [
            (p["account_id"], p["amount_minor"]) for p in legs[entry["id"]]
        ]:
            _bad("transactions", n, "does not reverse its entry")
        if (entry["id"], leg["account_id"]) in offset:
            _bad("transactions", n, "the entry is already offset on this account")
        offset.add((entry["id"], leg["account_id"]))

    for n, row in enumerate(tables["accounts"], 1):
        if not row["is_active"] and raw[row["id"]] != 0:
            _bad("accounts", n, "an archived account must be at zero")
    return raw


def _check_plans(session: Session, tables: dict[str, list[Row]]) -> None:
    """Recurring rules, budgets and the wage engine: what their services check on create."""
    cats = _by_id(tables["categories"])
    accounts = _by_id(tables["accounts"])
    txns = _by_id(tables["transactions"])
    jobs = _by_id(tables["wage_profiles"])

    name = "recurring_rules"
    for n, row in enumerate(tables[name], 1):
        _named(name, n, row)
        _amount(name, n, row, "amount_minor")
        _account_for(accounts, name, n, row, "funding_id", CASH_BANK_CARD)
        _category_for(cats, name, n, row, CategoryKind.expense)
        if not 1 <= row["anchor_day"] <= 31 or not 0 <= row["remind_days"] <= 14:
            _bad(name, n, "anchor_day or remind_days is out of range")

    name = "budgets"
    for n, row in enumerate(tables[name], 1):
        _amount(name, n, row, "amount_minor")
        _category_for(cats, name, n, row, CategoryKind.expense)
        if row["period"] != "monthly" or row["starts_on"].day != 1:
            _bad(name, n, "must be monthly, from the first of a month")
    _unique(name, [b["category_id"] for b in tables[name]], "the category already has a budget")

    name = "wage_profiles"
    for n, row in enumerate(tables[name], 1):
        _named(name, n, row)
        _amount(name, n, row, "hourly_rate_minor")
        if row["pay_frequency"] not in {f.value for f in wage.PERIOD_DAYS}:
            _bad(name, n, f"pay_frequency must be {PayFrequency.weekly} or biweekly")
        for column, top in (
            ("payday_lag_days", 31),
            ("holdback_periods", 4),
            ("withholding_bps", 10000),
        ):
            if not 0 <= row[column] <= top:
                _bad(name, n, f"{column} is out of range")
        _account_for(accounts, name, n, row, "default_destination_account_id", CASH_BANK)
        _category_for(cats, name, n, row, CategoryKind.income)
    _unique(name, _lowered(session, [j["name"] for j in tables[name]]), "another job has this name")

    name = "shift_logs"
    for n, row in enumerate(tables[name], 1):
        _ref(jobs, name, n, row, "profile_id")
        if not 0 < row["hours"] <= 24:
            _bad(name, n, "hours is out of range")
        if row["rate_override_minor"] is not None:
            _amount(name, n, row, "rate_override_minor")

    name = "paydays"
    for n, row in enumerate(tables[name], 1):
        _ref(jobs, name, n, row, "profile_id")
        if _ref(txns, name, n, row, "transaction_id")["template"] is not T.income:
            _bad(name, n, "transaction_id is not an income")
        _amount(name, n, row, "actual_minor")
        _amount(name, n, row, "projected_gross_minor", 0)
        _amount(name, n, row, "projected_net_minor", 0)
        if row["period_end"] < row["period_start"]:
            _bad(name, n, "the period ends before it starts")
    _unique(
        name,
        [(d["profile_id"], d["period_start"]) for d in tables[name]],
        "the period is already confirmed",
    )


# --- Writing ---------------------------------------------------------------------------------


def _check_empty(session: Session, user_id: uuid.UUID) -> None:
    accounts = select(Account.id).where(
        Account.user_id == user_id, Account.kind != AccountKind.EXTERNAL
    )
    queries = [accounts] + [
        select(m.id).where(m.user_id == user_id)
        for m in (
            Transaction, Counterparty, Budget, RecurringRule, WageProfile, ShiftLog, Payday,
            StatementImport,
        )
    ]  # fmt: skip
    for query in queries:
        if session.scalar(query.limit(1)) is not None:
            raise Conflict("restore only fills an empty account; this one already has data")


def _add(session: Session, model: type[Base], rows: list[Row]) -> None:
    if rows:
        session.execute(insert(cast(Table, model.__table__)), rows)


def _categories(
    session: Session, user_id: uuid.UUID, rows: list[Row], ids: dict[uuid.UUID, uuid.UUID]
) -> None:
    """The caller's category of the same kind and name is reused and made like the file's (the
    API cannot delete one). The rest are added. A default the file lacks is archived.
    A name can be there more than once on either side: each is used at most once."""
    mine = list(session.scalars(select(Category).where(Category.user_id == user_id)))
    keys = zip(mine, _lowered(session, [c.name for c in mine]), strict=True)
    existing: dict[tuple[CategoryKind, str], list[Category]] = {}
    for c, name in keys:
        existing.setdefault((c.kind, name), []).append(c)
    lower = _lowered(session, [r["name"] for r in rows])
    matched: list[tuple[Category, Row]] = []
    new: list[Row] = []
    for row, name in zip(rows, lower, strict=True):
        same = existing.get((row["kind"], name))
        found = same.pop() if same else None
        if found is None:
            ids[row["id"]] = uuid.uuid4()
            new.append(row)
        else:
            ids[row["id"]] = found.id
            matched.append((found, row))
    _add(
        session,
        Category,
        [{**r, "id": ids[r["id"]], "user_id": user_id, "parent_id": None} for r in new],
    )
    for cat, row in matched:
        cat.name, cat.icon, cat.color = row["name"], row["icon"], row["color"]
        cat.is_archived, cat.parent_id = row["is_archived"], None
    session.flush()
    parents = [
        {"id": ids[r["id"]], "parent_id": ids[r["parent_id"]]}
        for r in rows
        if r["parent_id"] is not None
    ]
    if parents:
        session.execute(update(Category), parents)

    defaults = {(kind, name.lower()) for name, kind in DEFAULT_CATEGORIES}
    by_id = {c.id: c for c in mine}
    for key, left in existing.items():
        if key in defaults:
            for cat in left:
                cat.is_archived = True
    parent_rows = {ids[r["id"]]: r for r in rows}
    for cat in (c for left in existing.values() for c in left):  # the file does not know these
        if cat.parent_id is None:
            continue
        theirs = parent_rows.get(cat.parent_id)
        if theirs is not None and theirs["parent_id"] is not None:
            cat.parent_id = None  # its parent is now a subcategory; one level only
        elif (theirs or {}).get("is_archived") or (
            theirs is None and by_id[cat.parent_id].is_archived
        ):
            cat.is_archived = True
    session.flush()


def _write(
    session: Session, user_id: uuid.UUID, user: Row, tables: dict[str, list[Row]]
) -> dict[uuid.UUID, uuid.UUID]:
    """Every row under a new id and the caller's user_id. Returns file account id -> new id."""
    ids: dict[str, dict[uuid.UUID, uuid.UUID]] = {
        name: {r["id"]: uuid.uuid4() for r in rows}
        for name, rows in tables.items()
        if name != "categories"
    }
    ids["categories"] = {}
    outside = select(Account.subtype, Account.id).where(
        Account.user_id == user_id, Account.kind == AccountKind.EXTERNAL
    )
    own = dict(session.execute(outside).tuples().all())
    for row in tables["accounts"]:
        if row["subtype"] in OUTSIDE:
            ids["accounts"][row["id"]] = own[row["subtype"]]

    session.execute(
        update(User)
        .where(User.id == user_id)
        .values(display_name=user["display_name"].strip(), timezone=user["timezone"])
    )

    # column -> the table whose new ids it takes
    refs = {
        "counterparty_id": "counterparties", "category_id": "categories",
        "account_id": "accounts", "transaction_id": "transactions",
        "refund_of_id": "transactions", "offset_of_id": "transactions",
        "funding_id": "accounts", "profile_id": "wage_profiles",
        "default_destination_account_id": "accounts",
    }  # fmt: skip

    def moved(name: str, row: Row) -> Row:
        out = {**row, "id": ids[name][row["id"]], "user_id": user_id}
        for column, table in refs.items():
            if out.get(column) is not None:
                out[column] = ids[table][out[column]]
        return out

    for model, name in zip(MODELS, RESTORED, strict=True):
        if model is Category:
            _categories(session, user_id, tables[name], ids[name])
            continue
        rows = tables[name]
        if model is Account:
            rows = [r for r in rows if r["subtype"] not in OUTSIDE]
        out = [moved(name, r) for r in rows]
        if model is Account:
            for r in out:
                linked = r["meta"].get("linked_bank_id")
                if linked is not None:
                    new_bank = ids["accounts"][uuid.UUID(linked)]
                    r["meta"] = {**r["meta"], "linked_bank_id": str(new_bank)}
        if model is Transaction:  # a row before the rows that point at it
            plain = [r for r in out if r["offset_of_id"] is None]
            _add(session, model, [r for r in plain if r["refund_of_id"] is None])
            _add(session, model, [r for r in plain if r["refund_of_id"] is not None])
            out = [r for r in out if r["offset_of_id"] is not None]
        _add(session, model, out)
    return ids["accounts"]


def restore(session: Session, user_id: uuid.UUID, data: bytes) -> tuple[dict[str, int], int]:
    """(rows restored per table, net worth). Conflict unless the account is empty;
    RuleViolation for anything wrong with the file."""
    # No other write of this user's between the emptiness check and the commit. Over the API
    # idempotent() holds it already; taking it after a share lock could deadlock.
    session.execute(select(User.id).where(User.id == user_id).with_for_update())
    _check_empty(session, user_id)
    user, tables = _parse(data)
    try:
        _check_people_and_categories(session, tables)
        _check_accounts(tables)
        raw = _check_ledger(tables)
        _check_plans(session, tables)
        account_ids = _write(session, user_id, user, tables)
        # The deferred triggers run now, while a refusal can still be the answer.
        session.execute(text("SET CONSTRAINTS ALL IMMEDIATE"))
    except DBAPIError as e:
        # Bad data, a broken constraint, or a value too big for an index. Anything else is ours.
        if (getattr(e.orig, "sqlstate", None) or "")[:2] not in ("22", "23", "54"):
            raise
        raise RuleViolation(
            "restore", "the file breaks a rule of the ledger, so nothing was restored"
        ) from None

    expected = {account_ids[old]: total for old, total in raw.items()}
    if figures.balances(session, user_id, as_of=date.max) != expected:
        _refuse("the balances do not add up to the file's, so nothing was restored")
    counts = {name: len(rows) for name, rows in tables.items()}
    counts["accounts"] -= len(OUTSIDE)
    return counts, figures.net_worth(session, user_id)
