from collections.abc import Awaitable, Callable
from typing import Literal

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response

from app.config import APP_NAME, settings
from app.idempotency import _ledger_error
from app.logos import logo_file
from app.routers import account, book, budgets, imports, recurring, transactions, wage
from app.services.ledger import LedgerError

# The schema is for development and the generated client; production does not publish it.
app = FastAPI(
    title=f"{APP_NAME} API",
    openapi_url=None if settings.environment == "production" else "/openapi.json",
)
# §7: exact origins only, and no credentials, because tokens travel in a header, never a cookie.
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Authorization", "Content-Type", "Idempotency-Key"],
)
app.include_router(transactions.router)
app.include_router(book.router)
app.include_router(recurring.router)
app.include_router(budgets.router)
app.include_router(wage.router)
app.include_router(imports.router)
app.include_router(account.router)


@app.middleware("http")
async def no_store(
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    """Answers hold someone's finances, and iOS keeps cacheable ones on disk, where sign-out does
    not reach. A route that sets its own rule (logos) keeps it."""
    response = await call_next(request)
    response.headers.setdefault("Cache-Control", "no-store")
    return response


@app.exception_handler(LedgerError)
def ledger_error(request: Request, e: LedgerError) -> JSONResponse:
    """A ledger error raised outside a write (a GET for another user's id, say) gets the same
    status and body a write would (404, not 403, §7)."""
    status, body = _ledger_error(e)
    return JSONResponse(body, status_code=status)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/brands/{key}/logo", tags=["brands"], response_class=FileResponse)
def brand_logo(key: str, theme: Literal["light", "dark"] = "light") -> FileResponse:
    """A brand's logo (D-067). Public, like a favicon: it is the same for everyone and says
    nothing about the caller. Only keys from the brand table are looked up."""
    path = logo_file(key, dark=theme == "dark")
    if path is None:
        raise HTTPException(status_code=404, detail="no logo")
    # A day in the browser's cache, so a scroll through Activity asks once per brand.
    return FileResponse(
        path, media_type="image/png", headers={"Cache-Control": "public, max-age=86400"}
    )
