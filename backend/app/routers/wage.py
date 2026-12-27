"""The wage engine's routes (CLAUDE.md §11). The rules live in services/wage.py."""

import uuid
from datetime import date
from decimal import Decimal
from typing import Annotated, Any

from fastapi import APIRouter, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StrictInt
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.idempotency import idempotent
from app.models.ledger import PayFrequency, ShiftLog, WageProfile
from app.money import Money, money, percent
from app.routers.deps import Db, IdempotencyKeyHeader, UserId
from app.routers.transactions import request_id
from app.services import ahead, wage

router = APIRouter(prefix="/wage", tags=["wage"])

# Hours travel as text so they are never a float anywhere.
Hours = Annotated[str, Field(pattern=r"^[0-9]{1,2}(\.[0-9]{1,2})?$", examples=["7.50"])]


def _hours(value: Decimal) -> str:
    return f"{value:.2f}"


class ProfileOut(BaseModel):
    id: uuid.UUID
    name: str
    hourly_rate: Money
    pay_frequency: PayFrequency
    period_anchor_date: date
    payday_lag_days: int
    holdback_periods: int
    withholding_bps: int
    withholding_display: str
    default_destination_account_id: uuid.UUID
    category_id: uuid.UUID
    is_active: bool


class ProfileIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    hourly_rate_minor: StrictInt
    pay_frequency: PayFrequency
    period_anchor_date: date  # first day of any one pay period
    payday_lag_days: StrictInt = 0
    holdback_periods: StrictInt = 0
    withholding_bps: StrictInt = 0
    default_destination_account_id: uuid.UUID
    category_id: uuid.UUID


class ProfileEdit(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    hourly_rate_minor: StrictInt | None = None
    pay_frequency: PayFrequency | None = None
    period_anchor_date: date | None = None
    payday_lag_days: StrictInt | None = None
    holdback_periods: StrictInt | None = None
    withholding_bps: StrictInt | None = None
    default_destination_account_id: uuid.UUID | None = None
    category_id: uuid.UUID | None = None


class ShiftOut(BaseModel):
    id: uuid.UUID
    profile_id: uuid.UUID
    worked_on: date
    hours: str
    rate_override: Money | None
    note: str


class ShiftIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    profile_id: uuid.UUID
    worked_on: date
    hours: Hours
    rate_override_minor: StrictInt | None = None
    note: str = ""


class ShiftEdit(BaseModel):
    """Only the fields sent change; `rate_override_minor: null` goes back to the job's rate."""

    model_config = ConfigDict(extra="forbid")

    worked_on: date | None = None
    hours: Hours | None = None
    rate_override_minor: StrictInt | None = None
    note: str | None = None


class ShiftDeleted(BaseModel):
    deleted: bool


class PeriodOut(BaseModel):
    profile_id: uuid.UUID
    profile_name: str
    period_start: date
    period_end: date
    payday_on: date
    status: str  # open | expected | due | confirmed
    hours: str
    gross: Money
    net: Money  # projected
    actual: Money | None  # what arrived, once confirmed
    difference: Money | None  # actual - projected net
    transaction_id: uuid.UUID | None


class DueOut(BaseModel):
    name: str
    due_on: date
    days_until_due: int  # below 0 when it is late
    amount: Money | None  # None: a card whose bill is not known
    account_id: uuid.UUID | None  # the card; None for a recurring payment


class AheadOut(BaseModel):
    """What is due by the next payday, and today's cash after it (D-127)."""

    payday_on: date
    days_until_payday: int
    jobs: list[str]
    pay: Money  # estimated, from the hours logged so far
    in_hand: Money  # cash and bank accounts today
    due: list[DueOut]  # soonest first
    due_total: Money
    left: Money  # in_hand - due_total
    unknown: int  # how many due amounts are missing from the total
    on_cards: int  # recurring payments a card takes, left out


class ConfirmIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    period_start: date
    amount_minor: StrictInt  # what actually arrived
    occurred_on: date
    account_id: uuid.UUID | None = None  # defaults to the job's account
    already_counted: bool = False  # already in a typed balance (D-112)


def _profile(p: WageProfile) -> ProfileOut:
    return ProfileOut(
        id=p.id,
        name=p.name,
        hourly_rate=money(p.hourly_rate_minor),
        pay_frequency=PayFrequency(p.pay_frequency),
        period_anchor_date=p.period_anchor_date,
        payday_lag_days=p.payday_lag_days,
        holdback_periods=p.holdback_periods,
        withholding_bps=p.withholding_bps,
        withholding_display=percent(p.withholding_bps),
        default_destination_account_id=p.default_destination_account_id,
        category_id=p.category_id,
        is_active=p.is_active,
    )


def _shift(x: ShiftLog) -> ShiftOut:
    rate = x.rate_override_minor
    return ShiftOut(
        id=x.id,
        profile_id=x.profile_id,
        worked_on=x.worked_on,
        hours=_hours(x.hours),
        rate_override=None if rate is None else money(rate),
        note=x.note,
    )


def _period(p: wage.Period) -> PeriodOut:
    paid = p.payday
    return PeriodOut(
        profile_id=p.profile.id,
        profile_name=p.profile.name,
        period_start=p.start,
        period_end=p.end,
        payday_on=p.payday_on,
        status=p.status,
        hours=f"{p.hundredths // 100}.{p.hundredths % 100:02d}",
        gross=money(p.gross),
        net=money(p.net),
        actual=None if paid is None else money(paid.actual_minor),
        difference=None if paid is None else money(paid.actual_minor - p.net),
        transaction_id=None if paid is None else paid.transaction_id,
    )


def _json(out: BaseModel) -> Any:
    return out.model_dump(mode="json")


@router.get("/profiles")
def list_profiles(user_id: UserId, engine: Db) -> list[ProfileOut]:
    """Every job, archived ones included."""
    with Session(engine) as s:
        q = select(WageProfile).where(WageProfile.user_id == user_id).order_by(WageProfile.name)
        return [_profile(p) for p in s.scalars(q)]


@router.post("/profiles", status_code=201, response_model=ProfileOut)
def create_profile(
    body: ProfileIn, request: Request, user_id: UserId, engine: Db, key: IdempotencyKeyHeader
) -> JSONResponse:
    def work(s: Session) -> tuple[int, Any]:
        return 201, _json(_profile(wage.create_profile(s, user_id, **dict(body))))

    return idempotent(engine, user_id, key, request_id(request, body), work)


@router.post("/profiles/{profile_id}", response_model=ProfileOut)
def edit_profile(
    profile_id: uuid.UUID,
    body: ProfileEdit,
    request: Request,
    user_id: UserId,
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    def work(s: Session) -> tuple[int, Any]:
        changes = body.model_dump(exclude_none=True)
        return 200, _json(_profile(wage.edit_profile(s, user_id, profile_id, **changes)))

    return idempotent(engine, user_id, key, request_id(request, body), work)


def _add_archive_route(action: str) -> None:
    def post(
        profile_id: uuid.UUID,
        request: Request,
        user_id: UserId,
        engine: Db,
        key: IdempotencyKeyHeader,
    ) -> JSONResponse:
        def work(s: Session) -> tuple[int, Any]:
            active = action == "unarchive"
            return 200, _json(_profile(wage.edit_profile(s, user_id, profile_id, is_active=active)))

        return idempotent(engine, user_id, key, request_id(request), work)

    router.add_api_route(
        f"/profiles/{{profile_id}}/{action}",
        post,
        methods=["POST"],
        response_model=ProfileOut,
        name=f"{action}_wage_profile",
    )


for _action in ("archive", "unarchive"):
    _add_archive_route(_action)


@router.get("/shifts")
def list_shifts(
    user_id: UserId,
    engine: Db,
    profile_id: uuid.UUID | None = None,
    start: Annotated[date | None, Query(alias="from")] = None,
    end: Annotated[date | None, Query(alias="to")] = None,
) -> list[ShiftOut]:
    """Shifts, newest first, for one job and/or a date range (inclusive)."""
    q = select(ShiftLog).where(ShiftLog.user_id == user_id)
    with Session(engine) as s:
        if profile_id is not None:
            wage.get_profile(s, user_id, profile_id)  # another user's is 404
            q = q.where(ShiftLog.profile_id == profile_id)
        if start is not None:
            q = q.where(ShiftLog.worked_on >= start)
        if end is not None:
            q = q.where(ShiftLog.worked_on <= end)
        q = q.order_by(ShiftLog.worked_on.desc(), ShiftLog.created_at.desc())
        return [_shift(x) for x in s.scalars(q)]


@router.post("/shifts", status_code=201, response_model=ShiftOut)
def create_shift(
    body: ShiftIn, request: Request, user_id: UserId, engine: Db, key: IdempotencyKeyHeader
) -> JSONResponse:
    def work(s: Session) -> tuple[int, Any]:
        fields = dict(body) | {"hours": Decimal(body.hours)}
        return 201, _json(_shift(wage.create_shift(s, user_id, **fields)))

    return idempotent(engine, user_id, key, request_id(request, body), work)


@router.post("/shifts/{shift_id}", response_model=ShiftOut)
def edit_shift(
    shift_id: uuid.UUID,
    body: ShiftEdit,
    request: Request,
    user_id: UserId,
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    def work(s: Session) -> tuple[int, Any]:
        changes = body.model_dump(exclude_unset=True)
        if changes.get("hours") is not None:
            changes["hours"] = Decimal(changes["hours"])
        return 200, _json(_shift(wage.edit_shift(s, user_id, shift_id, **changes)))

    return idempotent(engine, user_id, key, request_id(request, body), work)


@router.post("/shifts/{shift_id}/delete", response_model=ShiftDeleted)
def delete_shift(
    shift_id: uuid.UUID,
    request: Request,
    user_id: UserId,
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    def work(s: Session) -> tuple[int, Any]:
        wage.delete_shift(s, user_id, shift_id)
        return 200, {"deleted": True}

    return idempotent(engine, user_id, key, request_id(request), work)


@router.get("/paydays")
def list_paydays(user_id: UserId, engine: Db) -> list[PeriodOut]:
    """Pay periods, newest first. Projections are worked out here and never stored."""
    with Session(engine) as s:
        return [_period(p) for p in wage.periods(s, user_id)]


@router.get("/ahead")
def before_payday(user_id: UserId, engine: Db) -> AheadOut | None:
    """What is due by the next payday, or null when no pay is on its way."""
    with Session(engine) as s:
        a = ahead.before_payday(s, user_id)
        if a is None:
            return None
        return AheadOut(
            payday_on=a.payday_on,
            days_until_payday=(a.payday_on - a.today).days,
            jobs=sorted(p.profile.name for p in a.pay),
            pay=money(sum(p.net for p in a.pay)),
            in_hand=money(a.in_hand),
            due=[
                DueOut(
                    name=d.name,
                    due_on=d.on,
                    days_until_due=(d.on - a.today).days,
                    amount=None if d.amount is None else money(d.amount),
                    account_id=d.account_id,
                )
                for d in a.due
            ],
            due_total=money(a.due_total),
            left=money(a.in_hand - a.due_total),
            unknown=sum(d.amount is None for d in a.due),
            on_cards=a.on_cards,
        )


@router.post("/profiles/{profile_id}/paydays/confirm", response_model=PeriodOut)
def confirm_payday(
    profile_id: uuid.UUID,
    body: ConfirmIn,
    request: Request,
    user_id: UserId,
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    """The money arrived: writes one income and marks the period confirmed."""

    def work(s: Session) -> tuple[int, Any]:
        return 200, _json(_period(wage.confirm(s, user_id, profile_id, **dict(body))))

    return idempotent(engine, user_id, key, request_id(request, body), work)
