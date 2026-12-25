import threading
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated

from fastapi import Depends, Header, Request
from sqlalchemy import Engine

from app.auth import current_user_id
from app.db import get_engine

UserId = Annotated[uuid.UUID, Depends(current_user_id)]
Db = Annotated[Engine, Depends(get_engine)]
IdempotencyKeyHeader = Annotated[str, Header(alias="Idempotency-Key", min_length=1, max_length=255)]


async def read_body(request: Request, limit: int) -> bytes | None:
    """The body, or None as soon as it is over `limit` bytes. Counted as it arrives: the
    Content-Length header can be missing or wrong."""
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > limit:
        return None
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > limit:
            return None
        data += chunk
    return bytes(data)


_SLOTS = threading.Lock()


@contextmanager
def slot[K](held: set[K], key: K, limit: int) -> Iterator[bool]:
    """Whether there is a place in `held` for `key`, one a key and `limit` in all; if so, it is
    held until the block ends. Refused, not queued.
    ponytail: per process; a shared limit when there is more than one."""
    with _SLOTS:
        free = key not in held and len(held) < limit
        if free:
            held.add(key)
    try:
        yield free
    finally:
        if free:
            with _SLOTS:
                held.remove(key)
