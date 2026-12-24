"""Budgets (CLAUDE.md §12). The rules live in services/budgets.py."""

import uuid
from datetime import date
from typing import Annotated, Any

from fastapi import APIRouter, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, StrictBool, StrictInt
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.idempotency import idempotent
from app.models.ledger import Category
from app.money import Money, money, percent
from app.routers.deps import Db, IdempotencyKeyHeader, UserId
from app.routers.transactions import request_id
from app.services import budgets, figures

router = APIRouter(tags=["budgets"])


class BudgetOut(BaseModel):
    """One budget as it stands in the requested month."""

    id: uuid.UUID
    category_id: uuid.UUID
    category_name: str
    rollover: bool
    starts_on: date
    amount: Money
    spent: Money  # less refunds, so it can be negative
    carry: Money  # from earlier months; negative after overspending
    available: Money  # amount + carry
    left: Money  # available - spent
    used_bps: int | None  # None when nothing is available
    used_display: str | None


class BudgetIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    category_id: uuid.UUID
    amount_minor: StrictInt
    rollover: StrictBool = False


class BudgetEdit(BaseModel):
    model_config = ConfigDict(extra="forbid")

    amount_minor: StrictInt | None = None
    rollover: StrictBool | None = None


class BudgetDeleted(BaseModel):
    deleted: bool


def _out(s: Session, m: budgets.Month) -> BudgetOut:
    b = m.budget
    return BudgetOut(
        id=b.id,
        category_id=b.category_id,
        category_name=s.scalars(select(Category.name).where(Category.id == b.category_id)).one(),
        rollover=b.rollover,
        starts_on=b.starts_on,
        amount=money(b.amount_minor),
        spent=money(m.spent),
        carry=money(m.carry),
        available=money(m.available),
        left=money(m.left),
        used_bps=m.used_bps,
        used_display=None if m.used_bps is None else percent(m.used_bps),
    )


def _now(s: Session, user_id: uuid.UUID, budget_id: uuid.UUID) -> Any:
    first = figures.today(s, user_id).replace(day=1)
    month = budgets.in_month(s, user_id, budgets.get(s, user_id, budget_id), first)
    return _out(s, month).model_dump(mode="json")


MonthQuery = Annotated[str | None, Query(pattern=r"^[1-9]\d{3}-(0[1-9]|1[0-2])$")]


@router.get("/budgets")
def list_budgets(user_id: UserId, engine: Db, month: MonthQuery = None) -> list[BudgetOut]:
    """Budgets in `month` (YYYY-MM, default this month)."""
    first = None if month is None else date.fromisoformat(f"{month}-01")
    with Session(engine) as s:
        return [_out(s, m) for m in budgets.list_month(s, user_id, first)]


@router.post("/budgets", status_code=201, response_model=BudgetOut)
def create_budget(
    body: BudgetIn, request: Request, user_id: UserId, engine: Db, key: IdempotencyKeyHeader
) -> JSONResponse:
    def work(s: Session) -> tuple[int, Any]:
        budget = budgets.create(s, user_id, **dict(body))
        return 201, _now(s, user_id, budget.id)

    return idempotent(engine, user_id, key, request_id(request, body), work)


@router.post("/budgets/{budget_id}", response_model=BudgetOut)
def edit_budget(
    budget_id: uuid.UUID,
    body: BudgetEdit,
    request: Request,
    user_id: UserId,
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    def work(s: Session) -> tuple[int, Any]:
        budgets.edit(s, user_id, budget_id, **body.model_dump(exclude_none=True))
        return 200, _now(s, user_id, budget_id)

    return idempotent(engine, user_id, key, request_id(request, body), work)


@router.post("/budgets/{budget_id}/delete", response_model=BudgetDeleted)
def delete_budget(
    budget_id: uuid.UUID,
    request: Request,
    user_id: UserId,
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    def work(s: Session) -> tuple[int, Any]:
        budgets.delete(s, user_id, budget_id)
        return 200, {"deleted": True}

    return idempotent(engine, user_id, key, request_id(request), work)
