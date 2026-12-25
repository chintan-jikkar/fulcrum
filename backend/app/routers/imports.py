"""Statement import (docs/IMPORT.md). The rules live in services/imports.py.

The file is the raw request body. It is never stored or logged, and a stored idempotent response
holds only ids and counts, never a description.
"""

import hashlib
import threading
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date, datetime
from typing import Any, Literal

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, StrictBool, StrictInt
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app import statements
from app.idempotency import idempotent
from app.models.ledger import StatementImport, TransactionTemplate
from app.money import Money, money
from app.routers.deps import Db, IdempotencyKeyHeader, UserId
from app.routers.transactions import request_id
from app.services import imports

router = APIRouter(prefix="/imports", tags=["imports"])

# One PDF read a user and two in all, so one person cannot hold both.
# ponytail: per process; a shared limit when there is more than one.
_PDF_READERS: set[uuid.UUID] = set()
_PDF_LOCK = threading.Lock()


@contextmanager
def pdf_slot(user_id: uuid.UUID) -> Iterator[bool]:
    """Whether this user may read a PDF now; if so, the place is held until the block ends."""
    with _PDF_LOCK:
        free = user_id not in _PDF_READERS and len(_PDF_READERS) < 2
        if free:
            _PDF_READERS.add(user_id)
    try:
        yield free
    finally:
        if free:
            with _PDF_LOCK:
                _PDF_READERS.remove(user_id)


class ImportCounts(BaseModel):
    id: uuid.UUID
    rows: int
    unread_lines: int
    included: int
    duplicates: int


class ImportSummary(ImportCounts):
    account_id: uuid.UUID
    source: Literal["csv", "pdf"]
    created_at: datetime
    expires_at: datetime
    committed_at: datetime | None


class RowOut(BaseModel):
    id: uuid.UUID
    position: int
    occurred_on: date
    amount: Money  # signed; positive is money in, or a card paid down
    description: str
    template: TransactionTemplate
    category_id: uuid.UUID | None
    other_account_id: uuid.UUID | None
    counterparty_id: uuid.UUID | None
    include: bool | None  # null: added unless it looks like a duplicate
    included: bool  # what commit would do, or did
    duplicate: imports.Duplicate | None
    needs: Literal["category", "account", "person"] | None
    transaction_id: uuid.UUID | None


class ImportOut(BaseModel):
    id: uuid.UUID
    account_id: uuid.UUID
    source: Literal["csv", "pdf"]
    unread_lines: int
    created_at: datetime
    expires_at: datetime
    committed_at: datetime | None
    rows: list[RowOut]


class RowEdit(BaseModel):
    """Only the fields sent change. A null id or include clears it."""

    model_config = ConfigDict(extra="forbid")

    template: TransactionTemplate | None = None
    occurred_on: date | None = None
    amount_minor: StrictInt | None = None
    category_id: uuid.UUID | None = None
    other_account_id: uuid.UUID | None = None
    counterparty_id: uuid.UUID | None = None
    include: StrictBool | None = None


class CommitOut(BaseModel):
    id: uuid.UUID
    added: int
    left_out: int


class DiscardOut(BaseModel):
    id: uuid.UUID
    rows: int


def _counts(imp: StatementImport, seen: list[imports.Seen]) -> dict[str, Any]:
    return {
        "id": imp.id,
        "rows": len(seen),
        "unread_lines": imp.unread_lines,
        "included": sum(s.included for s in seen),
        "duplicates": sum(s.duplicate is not None for s in seen),
    }


def _summary(imp: StatementImport, seen: list[imports.Seen]) -> dict[str, Any]:
    return {
        **_counts(imp, seen),
        "account_id": imp.account_id,
        "source": imp.source,
        "created_at": imp.created_at,
        "expires_at": imp.created_at + imports.EXPIRY,
        "committed_at": imp.committed_at,
    }


def _answer(s: Session, imp: StatementImport) -> dict[str, Any]:
    return ImportCounts(**_counts(imp, imports.view(s, imp))).model_dump(mode="json")


async def _body(request: Request) -> bytes | None:
    """The body, or None as soon as it is over the limit. Counted as it arrives: the
    Content-Length header can be missing or wrong."""
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > statements.MAX_BYTES:
        return None
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > statements.MAX_BYTES:
            return None
        data += chunk
    return bytes(data)


@router.post(
    "",
    status_code=201,
    response_model=ImportCounts,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "application/octet-stream": {"schema": {"type": "string", "format": "binary"}}
            },
        }
    },
)
async def create_import(
    account_id: uuid.UUID,
    source: Literal["csv", "pdf"],
    request: Request,
    user_id: UserId,
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    data = await _body(request)
    if data is None:
        detail = "the file is over 5 MB; choose a shorter period"
        return JSONResponse({"code": "too_large", "detail": detail}, 413)
    digest = hashlib.sha256(data).hexdigest()
    what = f"POST /imports?account_id={account_id}&source={source}\n{digest}"

    def work(s: Session) -> tuple[int, Any]:
        return 201, _answer(s, imports.create(s, user_id, account_id, source, data))

    def run() -> JSONResponse:
        if source != "pdf":
            return idempotent(engine, user_id, key, what, work)
        # Refused, not queued, and outside idempotent(), so the same key can try again.
        with pdf_slot(user_id) as free:
            if not free:
                detail = "another statement is being read; try again in a moment"
                return JSONResponse({"code": "busy", "detail": detail}, 429)
            return idempotent(engine, user_id, key, what, work)

    return await run_in_threadpool(run)


@router.get("")
def list_imports(user_id: UserId, engine: Db) -> list[ImportSummary]:
    with Session(engine) as s:
        return [ImportSummary(**_summary(i, imports.view(s, i))) for i in imports.every(s, user_id)]


@router.get("/{import_id}")
def get_import(import_id: uuid.UUID, user_id: UserId, engine: Db) -> ImportOut:
    with Session(engine) as s:
        imp = imports.find(s, user_id, import_id)
        seen = imports.view(s, imp)
        rows = [
            RowOut(
                id=r.id,
                position=r.position,
                occurred_on=r.occurred_on,
                amount=money(r.amount_minor),
                description=r.description,
                template=r.template,
                category_id=r.category_id,
                other_account_id=r.other_account_id,
                counterparty_id=r.counterparty_id,
                include=r.include,
                included=included,
                duplicate=duplicate,
                needs=needs,
                transaction_id=r.transaction_id,
            )
            for r, duplicate, needs, included in seen
        ]
        return ImportOut(**{**_summary(imp, seen), "rows": rows})


@router.post("/{import_id}/rows/{row_id}", response_model=ImportCounts)
def edit_row(
    import_id: uuid.UUID,
    row_id: uuid.UUID,
    body: RowEdit,
    request: Request,
    user_id: UserId,
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    def work(s: Session) -> tuple[int, Any]:
        sent = body.model_dump(exclude_unset=True)
        return 200, _answer(s, imports.edit_row(s, user_id, import_id, row_id, sent))

    return idempotent(engine, user_id, key, request_id(request, body), work)


@router.post("/{import_id}/flip", response_model=ImportCounts)
def flip(
    import_id: uuid.UUID,
    request: Request,
    user_id: UserId,
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    def work(s: Session) -> tuple[int, Any]:
        return 200, _answer(s, imports.flip(s, user_id, import_id))

    return idempotent(engine, user_id, key, request_id(request), work)


@router.post("/{import_id}/commit", response_model=CommitOut)
def commit(
    import_id: uuid.UUID,
    request: Request,
    user_id: UserId,
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    def work(s: Session) -> tuple[int, Any]:
        added, left_out = imports.commit(s, user_id, import_id)
        return 200, {"id": str(import_id), "added": added, "left_out": left_out}

    return idempotent(engine, user_id, key, request_id(request), work)


@router.post("/{import_id}/discard", response_model=DiscardOut)
def discard(
    import_id: uuid.UUID,
    request: Request,
    user_id: UserId,
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    def work(s: Session) -> tuple[int, Any]:
        return 200, {"id": str(import_id), "rows": imports.discard(s, user_id, import_id)}

    return idempotent(engine, user_id, key, request_id(request), work)
