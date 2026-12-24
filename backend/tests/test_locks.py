"""The account row locks of D-049, with two real transactions: opening versus opening (I10), and
archiving versus posting (I4, I9).

The first call is held open until Postgres itself reports that the second waits on it. Each test
checks the committed result before the waiting: without the service's locks the second call can
still wait, on a foreign key or on the UPDATE, and then write what the rule forbids.
"""

import time
import uuid
from collections.abc import Callable, Iterator
from concurrent.futures import Future, ThreadPoolExecutor, wait
from queue import SimpleQueue

import pytest
from sqlalchemy import Engine, func, select, text
from sqlalchemy.orm import Session

from app.models.ledger import Account, Posting
from app.services import ledger
from app.services.ledger import RuleViolation
from tests.test_ledger_service import DAY, Book, make_book

Call = Callable[[Session], object]


@pytest.fixture
def book(engine: Engine) -> Iterator[Book]:
    yield from make_book(engine)


def race(engine: Engine, first: Call, second: Call) -> tuple[str, bool]:
    """Run `second` while `first` is done but not committed, then commit `first`. Returns what
    became of `second` ("written" or the broken rule) and whether it was seen waiting on `first`."""
    pids: SimpleQueue[int] = SimpleQueue()

    def run_second() -> str:
        with Session(engine) as s2:
            pids.put(s2.scalars(select(func.pg_backend_pid())).one())
            try:
                second(s2)
                s2.commit()
            except RuleViolation as e:
                return e.rule
            return "written"

    # The pool is outermost: a failure in here rolls `first` back before waiting for the thread.
    with ThreadPoolExecutor(1) as pool, Session(engine) as s1:
        first(s1)
        holder = s1.scalars(select(func.pg_backend_pid())).one()
        racer = pool.submit(run_second)
        blocked = waits_on(engine, racer, pids.get(timeout=10), holder)
        s1.commit()
        return racer.result(10), blocked


def waits_on(engine: Engine, racer: Future[str], waiter: int, holder: int) -> bool:
    """True once Postgres lists `holder` as blocking `waiter`; False if the racer finishes."""
    q = text("SELECT :holder = ANY (pg_blocking_pids(:waiter))")
    deadline = time.monotonic() + 10
    with engine.connect() as c:
        while time.monotonic() < deadline:
            if c.execute(q, {"holder": holder, "waiter": waiter}).scalar_one():
                return True
            if wait([racer], timeout=0.01).done:
                return False
    return False


def state(engine: Engine, b: Book, account_id: uuid.UUID) -> tuple[bool, int, int]:
    """Committed: is it active, its balance, and how many postings it has."""
    with Session(engine) as s:
        n = s.scalar(
            select(func.count()).select_from(Posting).where(Posting.account_id == account_id)
        )
        active = s.get_one(Account, account_id).is_active
        return active, ledger.balance_raw(s, b.uid, account_id), n or 0


def test_two_openings_at_once_give_one(engine: Engine, book: Book) -> None:
    b = book

    def opening(amount: int) -> Call:
        return lambda s: ledger.opening(
            s, b.uid, account_id=b.amex, amount_minor=amount, occurred_on=DAY
        )

    outcome, blocked = race(engine, opening(1000), opening(2000))

    assert outcome == "I10"
    assert state(engine, b, b.amex) == (True, -1000, 1)
    assert blocked


@pytest.fixture(params=["spend", "lend"])
def target(request: pytest.FixtureRequest, book: Book) -> tuple[uuid.UUID, Call, int]:
    """An account at zero, a posting to it, and the balance that posting leaves. `lend` reaches
    its person account by a different path from the accounts a caller names."""
    b = book
    if request.param == "spend":
        food = b.category("Groceries")
        return (
            b.amex,
            lambda s: ledger.spend(
                s, b.uid, funding_id=b.amex, amount_minor=700, category_id=food, occurred_on=DAY
            ),
            -700,
        )
    owed = b.recv(b.raj)
    b.s.commit()
    return (
        owed,
        lambda s: ledger.lend(
            s, b.uid, counterparty_id=b.raj, funding_id=b.chase, amount_minor=700, occurred_on=DAY
        ),
        700,
    )


def test_archiving_waits_for_a_post_and_is_refused(
    engine: Engine, book: Book, target: tuple[uuid.UUID, Call, int]
) -> None:
    account_id, post, balance = target

    outcome, blocked = race(engine, post, lambda s: ledger.archive_account(s, book.uid, account_id))

    assert state(engine, book, account_id) == (True, balance, 1)
    assert outcome == "I9"
    assert blocked


def test_a_post_waits_for_archiving_and_is_refused(
    engine: Engine, book: Book, target: tuple[uuid.UUID, Call, int]
) -> None:
    account_id, post, _ = target

    outcome, blocked = race(engine, lambda s: ledger.archive_account(s, book.uid, account_id), post)

    assert state(engine, book, account_id) == (False, 0, 0)
    assert outcome == "I4"
    assert blocked
