"""Transaction routes: one POST per template (§4), void, and the list the UI shows."""

import uuid
from datetime import date, datetime
from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StrictInt
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.brands import BrandOut, brand_out, merchant_of
from app.idempotency import idempotent
from app.models.ledger import (
    Account,
    AccountKind,
    AccountSubtype,
    Category,
    Counterparty,
    PaymentMethod,
    Posting,
    Transaction,
    TransactionTemplate,
)
from app.money import Money, money
from app.routers.deps import Db, IdempotencyKeyHeader, UserId
from app.services import ledger, split

router = APIRouter(prefix="/transactions", tags=["transactions"])


# --- Request bodies: the field names are the service functions' keyword arguments -------------


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")

    amount_minor: StrictInt  # never a float (§6)
    occurred_on: date
    memo: str = ""


class OpeningIn(_In):
    account_id: uuid.UUID


class _WithMethod(_In):
    """Every entry but an opening, which may also already be in a typed balance (D-112)."""

    method: PaymentMethod | None = None
    already_counted: bool = False


class SpendIn(_WithMethod):
    funding_id: uuid.UUID
    category_id: uuid.UUID


class IncomeIn(_WithMethod):
    dest_id: uuid.UUID
    category_id: uuid.UUID


class RefundIn(_WithMethod):
    funding_id: uuid.UUID
    category_id: uuid.UUID | None = None
    refund_of_id: uuid.UUID | None = None


class TransferIn(_WithMethod):
    from_id: uuid.UUID
    to_id: uuid.UUID


class CardPaymentIn(_WithMethod):
    card_id: uuid.UUID
    funding_id: uuid.UUID


class FriendOutIn(_WithMethod):
    """lend, friend_repay, repay_friend: money moves between a person and `funding`."""

    counterparty_id: uuid.UUID
    funding_id: uuid.UUID


class BorrowIn(_WithMethod):
    counterparty_id: uuid.UUID
    dest_id: uuid.UUID


BODIES: dict[TransactionTemplate, type[_In]] = {
    TransactionTemplate.spend: SpendIn,
    TransactionTemplate.income: IncomeIn,
    TransactionTemplate.refund: RefundIn,
    TransactionTemplate.transfer: TransferIn,
    TransactionTemplate.card_payment: CardPaymentIn,
    TransactionTemplate.lend: FriendOutIn,
    TransactionTemplate.friend_repay: FriendOutIn,
    TransactionTemplate.borrow: BorrowIn,
    TransactionTemplate.repay_friend: FriendOutIn,
    TransactionTemplate.opening: OpeningIn,
}


class TransactionOut(BaseModel):
    """What a write returns: the transaction row."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    template: TransactionTemplate
    occurred_on: date
    memo: str
    category_id: uuid.UUID | None
    method: PaymentMethod | None
    refund_of_id: uuid.UUID | None
    voided_at: datetime | None
    created_at: datetime


def _out(txn: Transaction) -> Any:
    return TransactionOut.model_validate(txn).model_dump(mode="json")


def request_id(request: Request, body: BaseModel | None = None) -> str:
    """What makes two requests the same for idempotency: method, path and the fields sent. An
    unset field differs from an explicit null, which clears something in the edit routes."""
    sent = body.model_dump_json(exclude_unset=True) if body else ""
    # Every write passes here. Postgres text cannot hold NUL, so it is refused, not a 500.
    # Escaped backslashes go first: the typed characters \\u0000 are ordinary text.
    if "\\u0000" in sent.replace("\\\\", ""):
        raise ledger.RuleViolation("text", "text cannot contain a NUL character")
    return f"{request.method} {request.url.path}\n{sent}"


def _add_template_route(template: TransactionTemplate, body_model: type[_In]) -> None:
    def post(
        body: body_model,  # type: ignore[valid-type]
        request: Request,
        user_id: UserId,
        engine: Db,
        key: IdempotencyKeyHeader,
    ) -> JSONResponse:
        def work(s: Session) -> tuple[int, Any]:
            # Looked up at call time so the service stays the single place the rules live.
            fields: dict[str, Any] = dict(body)
            counted = fields.pop("already_counted", False)
            txn = getattr(ledger, template)(s, user_id, **fields)
            if counted:
                ledger.mark_already_counted(s, user_id, txn)
            return 201, _out(txn)

        return idempotent(engine, user_id, key, request_id(request, body), work)

    router.post(f"/{template}", status_code=201, response_model=TransactionOut, name=template)(post)


for _template, _body in BODIES.items():
    _add_template_route(_template, _body)


@router.post("/{transaction_id}/void", response_model=TransactionOut)
def void(
    transaction_id: uuid.UUID,
    request: Request,
    user_id: UserId,
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    return idempotent(
        engine,
        user_id,
        key,
        request_id(request),
        lambda s: (200, _out(ledger.void(s, user_id, transaction_id))),
    )


# --- Splitting a bill (D-078) ----------------------------------------------------------------


class SplitUnits(BaseModel):
    model_config = ConfigDict(extra="forbid")

    counterparty_id: uuid.UUID
    units: StrictInt


class SplitItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    amount_minor: StrictInt | None  # null: the rest of the bill
    my_units: StrictInt = 0
    units: list[SplitUnits]


class SplitIn(_WithMethod):
    funding_id: uuid.UUID
    category_id: uuid.UUID
    items: list[SplitItem] = Field(max_length=20)
    preview: bool = False  # true: work the shares out and write nothing


class SplitShare(BaseModel):
    counterparty_id: uuid.UUID
    name: str
    amount: Money


class SplitOut(BaseModel):
    mine: Money  # your share: the spend
    shares: list[SplitShare]  # each friend's share: a lend
    transaction_ids: list[uuid.UUID]  # empty for a preview


@router.post("/split", status_code=201, response_model=SplitOut)
def split_bill(
    body: SplitIn, request: Request, user_id: UserId, engine: Db, key: IdempotencyKeyHeader
) -> JSONResponse:
    """Split a bill: your share as a spend, each friend's as a lend on the same account.
    With preview, answers 200 with the shares and writes nothing."""

    def work(s: Session) -> tuple[int, Any]:
        items = []
        for item in body.items:
            people = [u.counterparty_id for u in item.units]
            if len(set(people)) != len(people):
                raise ledger.RuleViolation("split", "a person appears twice in one item")
            units = {u.counterparty_id: u.units for u in item.units}
            items.append(split.Item(item.amount_minor, item.my_units, units))
        mine, theirs = split.allocate(body.amount_minor, items)
        names = dict(
            s.execute(
                select(Counterparty.id, Counterparty.name).where(
                    Counterparty.user_id == user_id, Counterparty.id.in_(list(theirs))
                )
            ).all()
        )
        missing = set(theirs) - set(names)
        if missing:
            raise ledger.NotFound(f"counterparty {missing.pop()}")
        written = []
        if not body.preview:
            fields = body.model_dump(exclude={"items", "preview", "already_counted"})
            written = split.split(s, user_id, items=items, **fields)
            if body.already_counted:
                for txn in written:
                    ledger.mark_already_counted(s, user_id, txn)
        out = SplitOut(
            mine=money(mine),
            shares=[
                SplitShare(counterparty_id=p, name=names[p], amount=money(n))
                for p, n in theirs.items()
            ],
            transaction_ids=[t.id for t in written],
        )
        return (200 if body.preview else 201), out.model_dump(mode="json")

    return idempotent(engine, user_id, key, request_id(request, body), work)


# --- One receipt, several categories (D-123) --------------------------------------------------


class ReceiptPart(BaseModel):
    model_config = ConfigDict(extra="forbid")

    category_id: uuid.UUID
    amount_minor: StrictInt | None  # null: the rest of the receipt


class ReceiptIn(_WithMethod):
    funding_id: uuid.UUID
    parts: list[ReceiptPart] = Field(max_length=20)
    preview: bool = False  # true: work the parts out and write nothing


class ReceiptShare(BaseModel):
    category_id: uuid.UUID
    name: str
    amount: Money


class ReceiptOut(BaseModel):
    parts: list[ReceiptShare]
    transaction_ids: list[uuid.UUID]  # empty for a preview


@router.post("/receipt", status_code=201, response_model=ReceiptOut)
def receipt(
    body: ReceiptIn, request: Request, user_id: UserId, engine: Db, key: IdempotencyKeyHeader
) -> JSONResponse:
    """One receipt across several categories: a spend per part on the same account.
    With preview, answers 200 with the parts and writes nothing."""

    def work(s: Session) -> tuple[int, Any]:
        lines = [(p.category_id, p.amount_minor) for p in body.parts]
        amounts = split.parts(body.amount_minor, [n for _, n in lines])
        categories = split.receipt_categories(s, user_id, [c for c, _ in lines])
        written = []
        if not body.preview:
            fields = body.model_dump(exclude={"parts", "preview", "already_counted"})
            written = split.receipt(s, user_id, lines=lines, **fields)
            if body.already_counted:
                for txn in written:
                    ledger.mark_already_counted(s, user_id, txn)
        out = ReceiptOut(
            parts=[
                ReceiptShare(category_id=c.id, name=c.name, amount=money(n))
                for c, n in zip(categories, amounts, strict=True)
            ],
            transaction_ids=[t.id for t in written],
        )
        return (200 if body.preview else 201), out.model_dump(mode="json")

    return idempotent(engine, user_id, key, request_id(request, body), work)


# --- The list -------------------------------------------------------------------------------


class CategoryRef(BaseModel):
    id: uuid.UUID
    name: str
    icon: str | None
    color: str | None


class Leg(BaseModel):
    account_id: uuid.UUID
    account_name: str
    subtype: AccountSubtype
    amount: Money  # signed; positive is a debit
    card_design: str | None  # a card's picked design, so a row shows which card paid (D-072)


class TransactionRow(BaseModel):
    id: uuid.UUID
    template: TransactionTemplate
    occurred_on: date
    memo: str
    method: PaymentMethod | None
    category: CategoryRef | None
    refund_of_id: uuid.UUID | None
    voided_at: datetime | None
    already_counted: bool  # already in a typed balance; its linked adjustments are not listed
    refundable: Money | None  # a live spend: what live linked refunds have not covered (D-083)
    brand: BrandOut | None  # a known merchant in the memo (D-066)
    amount: Money  # X, always positive
    net: Money  # change in net worth: negative for a spend, zero for a transfer
    legs: list[Leg]


@router.get("")
def list_transactions(user_id: UserId, engine: Db, limit: int = 200) -> list[TransactionRow]:
    """Newest first, voided ones included (§6: a void stays visible in history). Linked
    adjustments are not rows of their own: their entry says `already_counted`."""
    with Session(engine) as s:
        txns = s.scalars(
            select(Transaction)
            .where(Transaction.user_id == user_id, Transaction.offset_of_id.is_(None))
            .order_by(Transaction.occurred_on.desc(), Transaction.created_at.desc())
            .limit(max(1, min(limit, 1000)))
        ).all()
        legs: dict[uuid.UUID, list[tuple[Account, int]]] = {t.id: [] for t in txns}
        q = (
            select(Posting.transaction_id, Account, Posting.amount_minor)
            .join(Account, Account.id == Posting.account_id)
            .where(Posting.user_id == user_id, Posting.transaction_id.in_(legs))
            .order_by(Posting.amount_minor.desc())
        )
        for txn_id, acct, amount in s.execute(q):
            legs[txn_id].append((acct, amount))
        refs = {
            c.id: CategoryRef(id=c.id, name=c.name, icon=c.icon, color=c.color)
            for c in s.scalars(select(Category).where(Category.user_id == user_id))
        }
        # Live refunds per spend, summed as ledger._refunded does: X is each refund's + leg.
        spends = [t.id for t in txns if t.template is TransactionTemplate.spend and not t.voided_at]
        refund = Transaction.__table__.alias("refund")
        refunded: dict[uuid.UUID, int] = dict(
            s.execute(
                select(refund.c.refund_of_id, func.sum(Posting.amount_minor))
                .join(Posting, Posting.transaction_id == refund.c.id)
                .where(
                    refund.c.user_id == user_id,
                    refund.c.refund_of_id.in_(spends),
                    refund.c.voided_at.is_(None),
                    Posting.amount_minor > 0,
                )
                .group_by(refund.c.refund_of_id)
            ).all()
        )
        counted = set(
            s.scalars(
                select(Transaction.offset_of_id).where(
                    Transaction.user_id == user_id, Transaction.offset_of_id.in_(legs)
                )
            )
        )
        amounts = {t.id: max(n for _, n in legs[t.id]) for t in txns}
        return [
            TransactionRow(
                id=t.id,
                template=t.template,
                occurred_on=t.occurred_on,
                memo=t.memo,
                method=t.method,
                category=refs[t.category_id] if t.category_id else None,
                refund_of_id=t.refund_of_id,
                voided_at=t.voided_at,
                already_counted=t.id in counted,
                refundable=(
                    money(amounts[t.id] - int(refunded.get(t.id, 0))) if t.id in spends else None
                ),
                brand=brand_out(merchant_of(t.memo)),
                amount=money(amounts[t.id]),
                net=money(sum(n for a, n in legs[t.id] if a.kind is not AccountKind.EXTERNAL)),
                legs=[
                    Leg(
                        account_id=a.id,
                        account_name=a.name,
                        subtype=a.subtype,
                        amount=money(n),
                        card_design=a.meta.get("card_design"),
                    )
                    for a, n in legs[t.id]
                ],
            )
            for t in txns
        ]


# --- Editing (D-081) -------------------------------------------------------------------------
# Registered last so the fixed paths (/spend, /split, /receipt, ...) win over "/{transaction_id}".


class TransactionEdit(BaseModel):
    """Only memo, method and category may change (§6). Only the fields sent change; `method:
    null` clears it. Anything else (amount, date, accounts) is refused by extra="forbid"."""

    model_config = ConfigDict(extra="forbid")

    memo: str | None = None
    method: PaymentMethod | None = None
    category_id: uuid.UUID | None = None


@router.post("/{transaction_id}", response_model=TransactionOut)
def edit(
    transaction_id: uuid.UUID,
    body: TransactionEdit,
    request: Request,
    user_id: UserId,
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    def work(s: Session) -> tuple[int, Any]:
        sent = body.model_dump(exclude_unset=True)
        if "category_id" in sent:
            ledger.lock_user(s, user_id)  # before the transaction's row, as set_category does
        txn = ledger._transaction(s, user_id, transaction_id)  # 404 before anything else
        if "memo" in sent:
            txn = ledger.set_memo(s, user_id, transaction_id, (sent["memo"] or "").strip())
        if "method" in sent:
            txn = ledger.set_method(s, user_id, transaction_id, sent["method"])
        if "category_id" in sent:
            txn = ledger.set_category(s, user_id, transaction_id, sent["category_id"])
        return 200, _out(txn)

    return idempotent(engine, user_id, key, request_id(request, body), work)
