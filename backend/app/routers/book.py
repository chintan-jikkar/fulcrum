"""Accounts, people, categories and the summary figures (§3, §5)."""

import calendar
import datetime as dt
import uuid
from datetime import date
from typing import Any, Literal

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, StrictInt
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.brands import BY_KEY, ISSUERS, BrandOut, bank_of, brand_out, merchant_of
from app.idempotency import idempotent
from app.models.ledger import (
    Account,
    AccountKind,
    AccountSubtype,
    Category,
    CategoryKind,
    Counterparty,
    PaymentMethod,
    TransactionTemplate,
    User,
)
from app.money import Money, money, percent
from app.routers.deps import Db, IdempotencyKeyHeader, UserId
from app.routers.transactions import TransactionOut, request_id
from app.services import categories, figures, ledger, users

router = APIRouter(tags=["book"])

SUBTYPE_ORDER = list(AccountSubtype)


def month_bounds(day: date) -> tuple[date, date]:
    """First and last day of the calendar month containing `day`."""
    return day.replace(day=1), day.replace(day=calendar.monthrange(day.year, day.month)[1])


# --- Accounts -------------------------------------------------------------------------------


class CardBill(BaseModel):
    closed_on: date
    amount: Money  # owed when the statement closed
    paid: Money  # payments since then, up to today
    left: Money  # still to pay of it


class CardCredit(BaseModel):
    limit: Money | None
    available: Money | None
    utilization_bps: int | None
    utilization_display: str | None
    due_day: int | None
    statement_day: int | None
    apr_bps: int | None  # display only
    next_due_on: date | None  # today in the user's timezone counts as not yet passed
    days_until_due: int | None  # 0 means due today
    bill: CardBill | None  # what the next payment is for; None when it can't be known (D-121)
    design: str | None  # the drawn design the user picked for this card (D-072)
    linked_bank_id: uuid.UUID | None  # the bank account that pays this card off (D-075)
    linked_bank_name: str | None


class AccountOut(BaseModel):
    id: uuid.UUID
    name: str
    subtype: AccountSubtype
    kind: AccountKind
    is_active: bool
    counterparty_id: uuid.UUID | None
    balance: Money  # an asset's balance, or what a liability owes (§3.9)
    balance_set_on: date | None  # cash, bank or card: when the user last said what is in it
    last4: str | None  # the only part of a card or account number Fulcrum keeps (D-071)
    credit: CardCredit | None  # active credit cards only
    brand: BrandOut | None  # a known bank in the name (D-066)


class _Details(BaseModel):
    """Display details (D-071). extra="forbid" means a full card number or security code sent
    by mistake is refused outright, never stored."""

    model_config = ConfigDict(extra="forbid")

    limit_minor: StrictInt | None = None
    last4: str | None = None
    due_day: StrictInt | None = None
    statement_day: StrictInt | None = None
    apr_bps: StrictInt | None = None  # credit cards only, 0 to 10000
    card_design: str | None = None
    linked_bank_id: uuid.UUID | None = None
    issuer: str | None = None  # a key from GET /brands/issuers


class AccountIn(_Details):
    name: str
    subtype: AccountSubtype


def _opt(minor: int | None) -> Money | None:
    return None if minor is None else money(minor)


def _pct(bps: int | None) -> str | None:
    return None if bps is None else percent(bps)


def _bank_names(s: Session, user_id: uuid.UUID) -> dict[str, str]:
    """Bank account names by id (as text, the way meta stores linked_bank_id)."""
    q = select(Account.id, Account.name).where(
        Account.user_id == user_id, Account.subtype == AccountSubtype.bank
    )
    return {str(i): n for i, n in s.execute(q)}


def _account_out(
    acct: Account,
    raw: int,
    credit: figures.Credit | None,
    today: date,
    banks: dict[str, str],
    set_on: date | None,
    bill: figures.Bill | None,
) -> AccountOut:
    due_day = acct.meta.get("due_day")
    due = None if due_day is None else figures.next_due(today, due_day)
    return AccountOut(
        id=acct.id,
        name=acct.name,
        subtype=acct.subtype,
        kind=acct.kind,
        is_active=acct.is_active,
        counterparty_id=acct.counterparty_id,
        # The bank the user picked as issuer, else the one the name mentions.
        brand=brand_out(BY_KEY.get(acct.meta.get("issuer", "")) or bank_of(acct.name))
        if acct.counterparty_id is None
        else None,
        balance=money(-raw if acct.kind is AccountKind.LIABILITY else raw),
        balance_set_on=set_on,
        last4=acct.meta.get("last4"),
        credit=None
        if credit is None
        else CardCredit(
            limit=_opt(credit.limit_minor),
            available=_opt(credit.available),
            utilization_bps=credit.utilization_bps,
            utilization_display=_pct(credit.utilization_bps),
            due_day=due_day,
            statement_day=acct.meta.get("statement_day"),
            apr_bps=acct.meta.get("apr_bps"),
            next_due_on=due,
            days_until_due=None if due is None else (due - today).days,
            bill=None
            if bill is None
            else CardBill(
                closed_on=bill.closed_on,
                amount=money(bill.amount),
                paid=money(bill.paid),
                left=money(bill.left),
            ),
            design=acct.meta.get("card_design"),
            linked_bank_id=acct.meta.get("linked_bank_id"),
            linked_bank_name=banks.get(acct.meta.get("linked_bank_id", "")),
        ),
    )


@router.get("/accounts")
def list_accounts(user_id: UserId, engine: Db) -> list[AccountOut]:
    """Every account the user sees, with today's balance. World and opening never appear."""
    with Session(engine) as s:
        raw = figures.balances(s, user_id)
        cards, _ = figures.credit(s, user_id)
        accounts = s.scalars(
            select(Account).where(Account.user_id == user_id, Account.kind != AccountKind.EXTERNAL)
        ).all()
        accounts = sorted(accounts, key=lambda a: (SUBTYPE_ORDER.index(a.subtype), a.name))
        today = figures.today(s, user_id)
        banks = _bank_names(s, user_id)
        typed = ledger.balance_set_on(s, user_id)
        return [
            _account_out(
                a,
                raw[a.id],
                cards.get(a.id),
                today,
                banks,
                typed.get(a.id),
                figures.card_bill(s, user_id, a, today, typed.get(a.id)) if a.id in cards else None,
            )
            for a in accounts
        ]


@router.post("/accounts", status_code=201, response_model=AccountOut)
def create_account(
    body: AccountIn, request: Request, user_id: UserId, engine: Db, key: IdempotencyKeyHeader
) -> JSONResponse:
    def work(s: Session) -> tuple[int, Any]:
        meta = body.model_dump(mode="json", exclude_none=True, exclude={"name", "subtype"})
        acct = ledger.create_account(s, user_id, name=body.name, subtype=body.subtype, meta=meta)
        cards, _ = figures.credit(s, user_id)
        today, banks = figures.today(s, user_id), _bank_names(s, user_id)
        out = _account_out(acct, 0, cards.get(acct.id), today, banks, None, None)
        return 201, out.model_dump(mode="json")

    return idempotent(engine, user_id, key, request_id(request, body), work)


class AccountEdit(_Details):
    name: str | None = None


def _account_now(s: Session, user_id: uuid.UUID, acct: Account) -> dict[str, Any]:
    cards, _ = figures.credit(s, user_id)
    raw = figures.balances(s, user_id)[acct.id]
    today, banks = figures.today(s, user_id), _bank_names(s, user_id)
    set_on = ledger.balance_set_on(s, user_id).get(acct.id)
    bill = figures.card_bill(s, user_id, acct, today, set_on) if acct.id in cards else None
    out = _account_out(acct, raw, cards.get(acct.id), today, banks, set_on, bill)
    return out.model_dump(mode="json")


@router.post("/accounts/{account_id}", response_model=AccountOut)
def edit_account(
    account_id: uuid.UUID,
    body: AccountEdit,
    request: Request,
    user_id: UserId,
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    """Rename an account, or change its details. Only the fields sent change; null clears a
    detail (a null name is ignored: every account has one)."""

    def work(s: Session) -> tuple[int, Any]:
        sent = body.model_dump(exclude_unset=True)
        acct = ledger.edit_account(s, user_id, account_id, **sent)
        return 200, _account_now(s, user_id, acct)

    return idempotent(engine, user_id, key, request_id(request, body), work)


class BalanceIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    balance_minor: StrictInt  # as shown: the balance, or what a card owes; may be negative


@router.post("/accounts/{account_id}/balance", response_model=AccountOut)
def match_balance(
    account_id: uuid.UUID,
    body: BalanceIn,
    request: Request,
    user_id: UserId,
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    """ "Match my bank": record the difference from today's balance as a correction (D-112)."""

    def work(s: Session) -> tuple[int, Any]:
        today = figures.today(s, user_id)
        acct = ledger.match_balance(
            s, user_id, account_id, balance_minor=body.balance_minor, today=today
        )
        return 200, _account_now(s, user_id, acct)

    return idempotent(engine, user_id, key, request_id(request, body), work)


class BalanceCheck(BaseModel):
    now: Money  # as shown today: the balance, or what a card owes
    change: Money  # what matching would add to that


@router.post("/accounts/{account_id}/balance/check", response_model=BalanceCheck)
def check_balance(
    account_id: uuid.UUID,
    body: BalanceIn,
    request: Request,
    user_id: UserId,
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    """The difference "Match my bank" would record. Writes nothing."""

    def work(s: Session) -> tuple[int, Any]:
        today = figures.today(s, user_id)
        acct, raw = ledger.match_change(
            s, user_id, account_id, balance_minor=body.balance_minor, today=today
        )
        change = -raw if acct.kind is AccountKind.LIABILITY else raw
        out = BalanceCheck(now=money(body.balance_minor - change), change=money(change))
        return 200, out.model_dump(mode="json")

    return idempotent(engine, user_id, key, request_id(request, body), work)


def _add_archive_route(action: str) -> None:
    def post(
        account_id: uuid.UUID,
        request: Request,
        user_id: UserId,
        engine: Db,
        key: IdempotencyKeyHeader,
    ) -> JSONResponse:
        def work(s: Session) -> tuple[int, Any]:
            acct = getattr(ledger, f"{action}_account")(s, user_id, account_id)
            return 200, _account_now(s, user_id, acct)

        return idempotent(engine, user_id, key, request_id(request), work)

    router.add_api_route(
        f"/accounts/{{account_id}}/{action}",
        post,
        methods=["POST"],
        response_model=AccountOut,
        name=f"{action}_account",
    )


for _action in ("archive", "unarchive"):
    _add_archive_route(_action)


@router.get("/brands/issuers", tags=["brands"])
def list_issuers(_: UserId) -> list[BrandOut]:
    """Banks a card or account can be tied to as its issuer (D-077)."""
    return [b for b in (brand_out(i) for i in ISSUERS) if b is not None]


# --- Profile ----------------------------------------------------------------------------------


class Profile(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    display_name: str
    timezone: str


class ProfileEdit(BaseModel):
    model_config = ConfigDict(extra="forbid")

    display_name: str | None = None
    timezone: str | None = None


@router.get("/me")
def get_profile(user_id: UserId, engine: Db) -> Profile:
    with Session(engine) as s:
        return Profile.model_validate(s.get_one(User, user_id))


@router.post("/me", response_model=Profile)
def edit_profile(
    body: ProfileEdit, request: Request, user_id: UserId, engine: Db, key: IdempotencyKeyHeader
) -> JSONResponse:
    def work(s: Session) -> tuple[int, Any]:
        user = users.update_profile(s, user_id, **body.model_dump())
        return 200, Profile.model_validate(user).model_dump(mode="json")

    return idempotent(engine, user_id, key, request_id(request, body), work)


# --- People and categories ------------------------------------------------------------------


class CounterpartyOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    contact: str | None


class CounterpartyIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    contact: str | None = None


@router.get("/counterparties")
def list_counterparties(user_id: UserId, engine: Db) -> list[CounterpartyOut]:
    with Session(engine) as s:
        q = select(Counterparty).where(Counterparty.user_id == user_id).order_by(Counterparty.name)
        return [CounterpartyOut.model_validate(p) for p in s.scalars(q)]


@router.post("/counterparties", status_code=201, response_model=CounterpartyOut)
def create_counterparty(
    body: CounterpartyIn, request: Request, user_id: UserId, engine: Db, key: IdempotencyKeyHeader
) -> JSONResponse:
    def work(s: Session) -> tuple[int, Any]:
        person = ledger.create_counterparty(s, user_id, name=body.name, contact=body.contact)
        return 201, CounterpartyOut.model_validate(person).model_dump(mode="json")

    return idempotent(engine, user_id, key, request_id(request, body), work)


class CounterpartyEdit(BaseModel):
    """Only the fields sent change; `contact: null` clears it."""

    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    contact: str | None = None


@router.post("/counterparties/{counterparty_id}", response_model=CounterpartyOut)
def edit_counterparty(
    counterparty_id: uuid.UUID,
    body: CounterpartyEdit,
    request: Request,
    user_id: UserId,
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    def work(s: Session) -> tuple[int, Any]:
        changes = body.model_dump(exclude_unset=True)
        person = ledger.edit_counterparty(s, user_id, counterparty_id, **changes)
        return 200, CounterpartyOut.model_validate(person).model_dump(mode="json")

    return idempotent(engine, user_id, key, request_id(request, body), work)


@router.post("/counterparties/{counterparty_id}/erase", response_model=CounterpartyOut)
def erase_counterparty(
    counterparty_id: uuid.UUID,
    request: Request,
    user_id: UserId,
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    """Forget who a person was; the money history stays."""

    def work(s: Session) -> tuple[int, Any]:
        person = ledger.erase_counterparty(s, user_id, counterparty_id)
        return 200, CounterpartyOut.model_validate(person).model_dump(mode="json")

    return idempotent(engine, user_id, key, request_id(request), work)


class PersonOpeningIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    direction: Literal["owes_me", "i_owe"]
    amount_minor: StrictInt
    occurred_on: date
    memo: str = ""


@router.post(
    "/counterparties/{counterparty_id}/opening", status_code=201, response_model=TransactionOut
)
def open_with_counterparty(
    counterparty_id: uuid.UUID,
    body: PersonOpeningIn,
    request: Request,
    user_id: UserId,
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    """What was already owed, either way, before the first transaction. Once per direction."""

    def work(s: Session) -> tuple[int, Any]:
        txn = ledger.person_opening(s, user_id, counterparty_id, **body.model_dump())
        return 201, TransactionOut.model_validate(txn).model_dump(mode="json")

    return idempotent(engine, user_id, key, request_id(request, body), work)


class FriendLedgerRow(BaseModel):
    transaction_id: uuid.UUID
    occurred_on: date
    template: TransactionTemplate
    memo: str
    method: PaymentMethod | None
    voided: bool  # listed, but did not move the position
    change: Money  # positive: they owe you more
    position_after: Money  # positive: they owe you; negative: you owe them


class FriendLedger(BaseModel):
    counterparty_id: uuid.UUID
    name: str
    position: Money  # after every transaction listed, future-dated ones included
    rows: list[FriendLedgerRow]  # newest first


@router.get("/counterparties/{counterparty_id}/ledger")
def friend_ledger(counterparty_id: uuid.UUID, user_id: UserId, engine: Db) -> FriendLedger:
    """One person's history with a running position: the friends ledger screen (P3)."""
    with Session(engine) as s:
        rows = figures.friend_ledger(s, user_id, counterparty_id)  # NotFound: 404
        name = s.scalars(select(Counterparty.name).where(Counterparty.id == counterparty_id)).one()
        return FriendLedger(
            counterparty_id=counterparty_id,
            name=name,
            position=money(rows[-1].position_after if rows else 0),
            rows=[
                FriendLedgerRow(
                    transaction_id=r.txn.id,
                    occurred_on=r.txn.occurred_on,
                    template=r.txn.template,
                    memo=r.txn.memo,
                    method=r.txn.method,
                    voided=r.txn.voided_at is not None,
                    change=money(r.change),
                    position_after=money(r.position_after),
                )
                for r in reversed(rows)
            ],
        )


class CategoryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    kind: CategoryKind
    parent_id: uuid.UUID | None
    is_archived: bool
    icon: str | None  # a key from categories.ICONS
    color: str | None  # "#rrggbb"


@router.get("/categories")
def list_categories(user_id: UserId, engine: Db) -> list[CategoryOut]:
    with Session(engine) as s:
        q = select(Category).where(Category.user_id == user_id).order_by(Category.name)
        return [CategoryOut.model_validate(c) for c in s.scalars(q)]


class CategoryIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    kind: CategoryKind
    parent_id: uuid.UUID | None = None
    icon: str | None = None
    color: str | None = None


class CategoryEdit(BaseModel):
    """Only the fields sent change; `parent_id: null` moves it back to the top, and a null icon
    or color clears it."""

    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    parent_id: uuid.UUID | None = None
    kind: CategoryKind | None = None  # refused if it differs: a kind is fixed
    icon: str | None = None
    color: str | None = None


@router.post("/categories", status_code=201, response_model=CategoryOut)
def create_category(
    body: CategoryIn, request: Request, user_id: UserId, engine: Db, key: IdempotencyKeyHeader
) -> JSONResponse:
    def work(s: Session) -> tuple[int, Any]:
        cat = categories.create(s, user_id, **body.model_dump())
        return 201, CategoryOut.model_validate(cat).model_dump(mode="json")

    return idempotent(engine, user_id, key, request_id(request, body), work)


@router.post("/categories/{category_id}", response_model=CategoryOut)
def edit_category(
    category_id: uuid.UUID,
    body: CategoryEdit,
    request: Request,
    user_id: UserId,
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    def work(s: Session) -> tuple[int, Any]:
        cat = categories.edit(s, user_id, category_id, **body.model_dump(exclude_unset=True))
        return 200, CategoryOut.model_validate(cat).model_dump(mode="json")

    return idempotent(engine, user_id, key, request_id(request, body), work)


class CategoryMerge(BaseModel):
    model_config = ConfigDict(extra="forbid")

    into_id: uuid.UUID


@router.post("/categories/{category_id}/merge", response_model=CategoryOut)
def merge_category(
    category_id: uuid.UUID,
    body: CategoryMerge,
    request: Request,
    user_id: UserId,
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    """Move everything from this category into `into_id` and archive this one. Answers with
    the category merged into."""

    def work(s: Session) -> tuple[int, Any]:
        cat = categories.merge(s, user_id, category_id, body.into_id)
        return 200, CategoryOut.model_validate(cat).model_dump(mode="json")

    return idempotent(engine, user_id, key, request_id(request, body), work)


def _add_category_archive_route(action: str) -> None:
    def post(
        category_id: uuid.UUID,
        request: Request,
        user_id: UserId,
        engine: Db,
        key: IdempotencyKeyHeader,
    ) -> JSONResponse:
        def work(s: Session) -> tuple[int, Any]:
            cat = categories.set_archived(s, user_id, category_id, action == "archive")
            return 200, CategoryOut.model_validate(cat).model_dump(mode="json")

        return idempotent(engine, user_id, key, request_id(request), work)

    router.add_api_route(
        f"/categories/{{category_id}}/{action}",
        post,
        methods=["POST"],
        response_model=CategoryOut,
        name=f"{action}_category",
    )


for _action in ("archive", "unarchive"):
    _add_category_archive_route(_action)


# --- Net worth trend ------------------------------------------------------------------------


class NetWorthPoint(BaseModel):
    date: dt.date
    net_worth: Money
    change: Money | None  # from the point before; None for the first
    big_rise: bool  # up a lot from the point before (D-116)


@router.get("/net-worth/trend")
def net_worth_trend(user_id: UserId, engine: Db, months: int = 12) -> list[NetWorthPoint]:
    """Net worth at each month end, today last (1 to 60 months)."""
    with Session(engine) as s:
        points = figures.net_worth_trend(s, user_id, months)
    out: list[NetWorthPoint] = []
    previous: int | None = None
    for day, worth in points:
        change = None if previous is None else money(worth - previous)
        big = figures.big_rise(previous, worth)
        out.append(NetWorthPoint(date=day, net_worth=money(worth), change=change, big_rise=big))
        previous = worth
    return out


# --- Summary --------------------------------------------------------------------------------


class CreditSummary(BaseModel):
    limit: Money | None
    owed: Money
    available: Money | None
    utilization_bps: int | None
    utilization_display: str | None


class CategoryTotal(BaseModel):
    id: uuid.UUID
    name: str
    kind: CategoryKind
    parent_id: uuid.UUID | None
    icon: str | None
    color: str | None
    total: Money
    share_bps: int  # share of the month's total for its kind, 0 to 10000; the UI's bar width


class MerchantTotal(BaseModel):
    key: str
    name: str
    color: str
    mark: str
    total: Money  # spend less refunds this month
    count: int  # transactions, refunds included


class MonthSummary(BaseModel):
    start: date
    end: date
    expense: Money
    income: Money
    categories: list[CategoryTotal]  # largest first
    merchants: list[MerchantTotal]  # known brands only, largest first


class FriendPosition(BaseModel):
    counterparty_id: uuid.UUID
    name: str
    position: Money  # positive: they owe you
    amount: Money  # the same without the sign, for "you owe $25.00"


class Summary(BaseModel):
    as_of: date
    net_worth: Money
    credit: CreditSummary
    month: MonthSummary
    friends: list[FriendPosition]


def _share(part: int, whole: int) -> int:
    """part / whole in basis points, rounded half up, kept within 0 to 10000. Refunds can push
    a category below zero or the whole below one of its parts; the bar just stops at the ends."""
    if whole <= 0:
        return 0
    return min(figures.utilization_bps(part, whole) or 0, 10000)


def _merchants(rows: list[tuple[str, int]]) -> list[MerchantTotal]:
    totals: dict[str, tuple[Any, int, int]] = {}
    for memo, amount in rows:
        brand = merchant_of(memo)
        if brand:
            _, total, count = totals.get(brand.key, (brand, 0, 0))
            totals[brand.key] = (brand, total + amount, count + 1)
    return sorted(
        (
            MerchantTotal(
                key=b.key, name=b.name, color=b.color, mark=b.mark, total=money(t), count=n
            )
            for b, t, n in totals.values()
        ),
        key=lambda m: (-m.total.minor, m.name),
    )


def _period(s: Session, user_id: uuid.UUID, start: date, end: date) -> MonthSummary:
    totals = figures.category_totals(s, user_id, start=start, end=end)
    categories = s.scalars(select(Category).where(Category.id.in_(totals.by_category))).all()
    return MonthSummary(
        start=start,
        end=end,
        expense=money(totals.expense),
        income=money(totals.income),
        categories=sorted(
            (
                CategoryTotal(
                    id=c.id,
                    name=c.name,
                    kind=c.kind,
                    parent_id=c.parent_id,
                    icon=c.icon,
                    color=c.color,
                    total=money(totals.by_category[c.id]),
                    share_bps=_share(
                        totals.by_category[c.id],
                        totals.expense if c.kind is CategoryKind.expense else totals.income,
                    ),
                )
                for c in categories
            ),
            key=lambda c: (-c.total.minor, c.name),
        ),
        merchants=_merchants(figures.expense_by_memo(s, user_id, start=start, end=end)),
    )


@router.get("/totals")
def totals(user_id: UserId, engine: Db, start: date, end: date) -> MonthSummary:
    """Money in and out by category between two dates, both included (§5)."""
    if start > end:
        raise ledger.RuleViolation("period", "the first day must not come after the last")
    with Session(engine) as s:
        return _period(s, user_id, start, end)


@router.get("/summary")
def summary(user_id: UserId, engine: Db) -> Summary:
    """The dashboard figures as of today in the user's timezone (§5)."""
    with Session(engine) as s:
        today = figures.today(s, user_id)
        start, end = month_bounds(today)
        _, total = figures.credit(s, user_id, today)
        positions = figures.friend_positions(s, user_id, today)
        people = s.scalars(
            select(Counterparty).where(Counterparty.user_id == user_id).order_by(Counterparty.name)
        ).all()
        return Summary(
            as_of=today,
            net_worth=money(figures.net_worth(s, user_id, today)),
            credit=CreditSummary(
                limit=_opt(total.limit_minor),
                owed=money(total.owed),
                available=_opt(total.available),
                utilization_bps=total.utilization_bps,
                utilization_display=_pct(total.utilization_bps),
            ),
            month=_period(s, user_id, start, end),
            friends=[
                FriendPosition(
                    counterparty_id=p.id,
                    name=p.name,
                    position=money(positions[p.id]),
                    amount=money(abs(positions[p.id])),
                )
                for p in people
            ],
        )
