"""Limits on restore and its locking. All data here is made up."""
# ruff: noqa: F811  (the imported `api` fixture is named again as a parameter)

import asyncio
import json
import threading
import uuid
from collections.abc import Iterator
from concurrent.futures import Future, ThreadPoolExecutor, wait
from contextlib import contextmanager
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from app.main import app
from app.models.ledger import Counterparty
from app.routers import account as routes
from app.routers import imports as import_routes
from app.services import account, ledger, restore
from tests.test_account import DAY, Login, api, rows  # noqa: F401
from tests.test_restore import Export, export, new_login, seeded, send

MB = 1024 * 1024


@pytest.fixture
def data(api: TestClient, engine: Engine) -> Export:
    return export(seeded(api, engine))


# --- One restore at a time -------------------------------------------------------------------


async def call(who: Login, receive: Any, length: int | None = None) -> tuple[int, dict[str, Any]]:
    """POST /me/restore with a body that arrives the way `receive` says."""
    sent: list[Any] = []

    async def out(message: Any) -> None:
        sent.append(message)

    headers = [(b"x-sub", who.sub.encode()), (b"idempotency-key", str(uuid.uuid4()).encode())]
    if length is not None:
        headers.append((b"content-length", str(length).encode()))
    scope = {
        "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "POST",
        "scheme": "http", "path": "/me/restore", "raw_path": b"/me/restore", "root_path": "",
        "query_string": b"", "headers": headers, "client": ("t", 1), "server": ("t", 80),
    }  # fmt: skip
    await app(scope, receive, out)
    body = b"".join(m.get("body", b"") for m in sent[1:])
    return sent[0]["status"], json.loads(body)


def test_a_second_upload_is_refused_before_its_body_is_read(
    api: TestClient, engine: Engine
) -> None:
    first, second = new_login(api, engine), new_login(api, engine)

    async def run() -> None:
        reading, go = asyncio.Event(), asyncio.Event()

        async def slow() -> dict[str, Any]:
            reading.set()
            await go.wait()
            return {"type": "http.request", "body": b"{}", "more_body": False}

        async def unread() -> dict[str, Any]:
            raise AssertionError("a refused upload was read")

        one = asyncio.create_task(call(first, slow))
        await asyncio.wait_for(reading.wait(), 10)
        status, body = await asyncio.wait_for(call(second, unread), 10)
        assert (status, body["code"]) == (429, "busy")
        go.set()
        assert (await one)[0] == 422  # read to the end, and no export

    asyncio.run(run())
    assert send(second, b"{}").status_code == 422  # the place is free again


def test_a_restore_does_not_hold_up_statement_reads(api: TestClient, engine: Engine) -> None:
    with routes.restore_slot() as free:
        assert free
        with import_routes.pdf_slot(uuid.uuid4()) as pdf:
            assert pdf
    with import_routes.pdf_slot(uuid.uuid4()) as a, import_routes.pdf_slot(uuid.uuid4()) as b:
        assert a and b
        assert send(new_login(api, engine), b"{}").status_code == 422


@pytest.mark.parametrize("how", ["disconnect", "too large", "error", "too slow"])
def test_the_place_is_given_back(
    api: TestClient, engine: Engine, monkeypatch: pytest.MonkeyPatch, how: str
) -> None:
    who = new_login(api, engine)
    monkeypatch.setattr(routes, "RESTORE_BODY_SECONDS", 0.2)

    async def receive() -> dict[str, Any]:
        if how == "disconnect":
            return {"type": "http.disconnect"}
        if how == "error":
            raise ZeroDivisionError
        if how == "too slow":  # a byte now and then, for ever
            await asyncio.sleep(0.05)
        return {"type": "http.request", "body": b"x", "more_body": True}

    async def run() -> None:
        if how == "too large":
            assert (await call(who, receive, 21 * MB))[0] == 413
        elif how == "too slow":
            status, body = await asyncio.wait_for(call(who, receive), 10)
            assert (status, body["code"]) == (408, "timeout")
        else:
            with pytest.raises(Exception):  # noqa: B017, PT011
                await call(who, receive)

    asyncio.run(run())
    assert send(who, b"{}").status_code == 422


@pytest.mark.parametrize("mark", [b"[", b"{", b","])
def test_a_body_of_too_many_parts_is_refused_unparsed(
    api: TestClient, engine: Engine, monkeypatch: pytest.MonkeyPatch, mark: bytes
) -> None:
    def never(*_: Any, **__: Any) -> None:
        raise AssertionError("parsed")

    who = new_login(api, engine)
    body = mark * (restore.MAX_PARTS + 1)
    monkeypatch.setattr(restore, "json", SimpleNamespace(loads=never))
    r = send(who, body)
    assert (r.status_code, r.json()["code"]) == (422, "restore")


def test_a_genuine_export_is_far_below_the_part_limit(data: Export) -> None:
    body = json.dumps(data, separators=(",", ":")).encode()
    parts = sum(body.count(m) for m in (b"[", b"{", b","))
    in_20_mb = parts * 20 * MB // len(body)
    print(f"\n{in_20_mb:,} parts in 20 MB of genuine export")
    assert in_20_mb < restore.MAX_PARTS / 2


# --- Writes during a restore -----------------------------------------------------------------


def waiting_on_a_lock(engine: Engine, racer: Future[Any]) -> bool:
    """True once Postgres shows another connection of this database waiting on a lock."""
    q = text(
        "SELECT count(*) FROM pg_stat_activity"
        " WHERE datname = current_database() AND wait_event_type = 'Lock'"
    )
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as c:
        for _ in range(1000):
            if c.execute(q).scalar_one():
                return True
            if wait([racer], timeout=0.01).done:
                return False
    return False


@contextmanager
def paused(monkeypatch: pytest.MonkeyPatch, step: str) -> Iterator[tuple[Any, Any]]:
    """Restores stop at `step` of services/restore.py until `go` is set."""
    there, go = threading.Event(), threading.Event()
    real = getattr(restore, step)

    def stop(*args: Any) -> Any:
        there.set()
        assert go.wait(20)
        return real(*args)

    monkeypatch.setattr(restore, step, stop)
    try:
        yield there, go
    finally:
        go.set()


def person(api: TestClient, who: Login) -> Any:
    return who.post("/counterparties", {"name": "Robin"})


def insert_person(engine: Engine, who: Login) -> None:
    """Not through the API: only the foreign key takes the share lock."""
    with Session(engine) as s:
        s.add(Counterparty(user_id=who.uid, name="Robin"))
        s.commit()


@pytest.mark.parametrize("path", ["api", "foreign key"])
def test_a_write_during_a_restore_waits_for_it(
    api: TestClient, engine: Engine, data: Export, monkeypatch: pytest.MonkeyPatch, path: str
) -> None:
    who = new_login(api, engine)
    with ThreadPoolExecutor(2) as pool, paused(monkeypatch, "_parse") as (there, go):
        restoring = pool.submit(send, who, data)
        assert there.wait(10)
        if path == "api":
            write: Future[Any] = pool.submit(person, api, who)
        else:
            write = pool.submit(insert_person, engine, who)
        blocked = waiting_on_a_lock(engine, write)
        go.set()
        assert restoring.result(20).status_code == 200, restoring.result().text
        write.result(20)

    assert blocked
    assert "Robin" in {p.name for p in rows(engine, who.uid)["counterparties"]}


def test_a_restore_waits_for_a_write_in_flight_and_is_then_refused(
    api: TestClient, engine: Engine, data: Export
) -> None:
    who = new_login(api, engine)
    with ThreadPoolExecutor(1) as pool, Session(engine) as s:
        s.add(Counterparty(user_id=who.uid, name="Robin"))
        s.flush()
        restoring = pool.submit(send, who, data)
        blocked = waiting_on_a_lock(engine, restoring)
        # A writer that goes on to take the user's own lock must not deadlock with the restore.
        ledger.lock_user(s, who.uid)
        s.commit()
        assert restoring.result(20).status_code == 409, restoring.result().text

    assert blocked
    assert rows(engine, who.uid)["transactions"] == []


def test_two_restores_of_one_account_do_not_deadlock(
    api: TestClient, engine: Engine, data: Export, monkeypatch: pytest.MonkeyPatch
) -> None:
    """As from two processes: the limit of one is per process."""
    monkeypatch.setattr(routes, "RESTORE_LIMIT", 2, raising=False)
    who = new_login(api, engine)
    with ThreadPoolExecutor(2) as pool, paused(monkeypatch, "_parse") as (there, go):
        first = pool.submit(send, who, data)
        assert there.wait(10)
        second = pool.submit(send, who, data)
        blocked = waiting_on_a_lock(engine, second)
        go.set()
        codes = [first.result(20).status_code, second.result(20).status_code]

    assert (blocked, codes) == (True, [200, 409])


def delete(engine: Engine, who: Login, s: Session | None = None) -> None:
    with Session(engine) as own:
        account.delete(s or own, who.sub)
        own.commit()


def test_deleting_during_a_restore_waits_for_it(
    api: TestClient, engine: Engine, data: Export, monkeypatch: pytest.MonkeyPatch
) -> None:
    who = new_login(api, engine)
    with ThreadPoolExecutor(2) as pool, paused(monkeypatch, "_parse") as (there, go):
        restoring = pool.submit(send, who, data)
        assert there.wait(10)
        deleting = pool.submit(delete, engine, who)
        blocked = waiting_on_a_lock(engine, deleting)
        go.set()
        assert restoring.result(20).status_code == 200
        deleting.result(20)

    assert blocked
    assert all(not found for found in rows(engine, who.uid).values())


def test_restoring_during_a_deletion_finds_the_account_gone(
    api: TestClient, engine: Engine, data: Export
) -> None:
    who = new_login(api, engine)
    with ThreadPoolExecutor(1) as pool, Session(engine) as s:
        account.delete(s, who.sub)
        restoring = pool.submit(send, who, data)
        blocked = waiting_on_a_lock(engine, restoring)
        s.commit()
        assert restoring.result(20).status_code == 410

    assert blocked


def draft(who: Login) -> str:
    bank = who.post("/accounts", {"name": "Chase", "subtype": "bank"}).json()["id"]
    r = who.api.post(
        f"/imports?account_id={bank}&source=csv",
        content=b"Date,Description,Amount\n03/02/2026,Corner Grocer,-1.00\n",
        headers={"X-Sub": who.sub, "Idempotency-Key": str(uuid.uuid4())},
    )
    assert r.status_code == 201, r.text
    path = f"/imports/{r.json()['id']}"
    row = who.get(path).json()["rows"][0]["id"]
    food = next(c["id"] for c in who.get("/categories").json() if c["name"] == "Groceries")
    assert who.post(f"{path}/rows/{row}", {"category_id": food}).status_code == 200
    return str(r.json()["id"])


@pytest.mark.parametrize("first", ["restore", "commit"])
def test_import_commit_and_restore_do_not_deadlock(
    api: TestClient, engine: Engine, data: Export, monkeypatch: pytest.MonkeyPatch, first: str
) -> None:
    who = new_login(api, engine)
    path = f"/imports/{draft(who)}/commit"
    with ThreadPoolExecutor(2) as pool:
        if first == "restore":
            with paused(monkeypatch, "_check_empty") as (there, go):
                restoring = pool.submit(send, who, data)
                assert there.wait(10)
                committing = pool.submit(who.post, path, {})
                blocked = waiting_on_a_lock(engine, committing)
                go.set()
        else:
            with Session(engine) as s:  # holds the commit after it has locked the user
                s.execute(text("LOCK TABLE transactions IN SHARE MODE"))
                committing = pool.submit(who.post, path, {})
                assert waiting_on_a_lock(engine, committing)
                restoring = pool.submit(send, who, data)
                blocked = not wait([restoring], timeout=0.5).done
                s.rollback()
        assert restoring.result(20).status_code == 409, restoring.result().text
        assert committing.result(20).status_code == 200, committing.result().text

    assert blocked
