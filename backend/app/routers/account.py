"""Export and account deletion (CLAUDE.md §7)."""

from decimal import Decimal
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from app.auth import current_sub
from app.config import APP_SLUG, settings
from app.identity import IdentityNotDeleted, delete_identity
from app.routers.deps import Db, IdempotencyKeyHeader, UserId
from app.services import account

router = APIRouter(prefix="/me", tags=["account"])


def _download(name: str) -> dict[str, str]:
    return {
        "Content-Disposition": f'attachment; filename="{name}"',
        "Cache-Control": "no-store",
    }


def _snapshot(engine: Engine) -> Session:
    """All reads see one moment, so a write during an export cannot leave half of itself in it."""
    return Session(engine.execution_options(isolation_level="REPEATABLE READ"))


@router.get("/export", response_model=dict[str, Any])
def export(user_id: UserId, engine: Db) -> JSONResponse:
    """Every row the caller owns, by table. Amounts are integer minor units."""
    with _snapshot(engine) as s:
        # Hours are the one non-integer number; as text, so they never pass through a float.
        body = jsonable_encoder(account.export(s, user_id), custom_encoder={Decimal: str})
    return JSONResponse(body, headers=_download(f"{APP_SLUG}-export.json"))


@router.get(
    "/export/transactions.csv",
    response_class=Response,
    responses={200: {"content": {"text/csv": {"schema": {"type": "string"}}}}},
)
def export_csv(user_id: UserId, engine: Db) -> Response:
    """The caller's transactions for a spreadsheet, voided ones included."""
    with _snapshot(engine) as s:
        # The byte order mark makes Excel read the file as UTF-8.
        body = account.transactions_csv(s, user_id).encode("utf-8-sig")
    return Response(body, media_type="text/csv", headers=_download(f"{APP_SLUG}-transactions.csv"))


class DeleteIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    confirm: Literal["DELETE"]


class Deleted(BaseModel):
    deleted: Literal[True] = True


class DeleteFailed(BaseModel):
    code: Literal["login_not_deleted"] = "login_not_deleted"
    detail: str = "Your data is deleted, but your sign-in is not removed yet. Try again."


@router.post("/delete", response_model=Deleted, responses={502: {"model": DeleteFailed}})
def delete_me(
    body: DeleteIn,
    sub: Annotated[str, Depends(current_sub)],
    engine: Db,
    key: IdempotencyKeyHeader,
) -> JSONResponse:
    """Delete the account: all its data in one transaction, then the login at the provider.

    200 only when both are gone. 502 means the data is gone and the login may not be; call again.
    The key is required as on every POST but not stored, because stored keys are the user's rows
    and go too. The account_deletions row does that job: any repeat, with any key, finishes what
    is left and gives the same answer. So this takes the login, not the user id, which is gone.
    """
    with Session(engine) as s:
        login_gone = account.delete(s, sub)
        s.commit()
    if not login_gone:
        if settings.dev_auth_sub is None:  # the local dev user (D-058) has no login anywhere
            try:
                delete_identity(sub)
            except IdentityNotDeleted:
                return JSONResponse(DeleteFailed().model_dump(), 502)
        with Session(engine) as s:
            account.identity_deleted(s, sub)
            s.commit()
    return JSONResponse(Deleted().model_dump())
