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

from app.models.ledger import Account, Budget, Category, CategoryKind, Posting, Transaction
from app.services import budgets, categories, ledger
from app.services.ledger import RuleViolation
from tests.test_api import Caller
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


def test_two_person_openings_at_once_give_one(engine: Engine, book: Book) -> None:
    b = book

    def opening(amount: int) -> Call:
        return lambda s: ledger.person_opening(
            s, b.uid, b.raj, direction="owes_me", amount_minor=amount, occurred_on=DAY
        )

    outcome, blocked = race(engine, opening(1000), opening(2000))

    assert outcome == "I10"
    assert blocked
    owed = b.recv(b.raj)
    b.s.commit()
    assert state(engine, b, owed) == (True, 1000, 1)


@pytest.fixture
def pair(book: Book) -> tuple[uuid.UUID, uuid.UUID, Call]:
    """A category, another to merge it into, and a spend on the first."""
    b = book
    source, into = b.category("Groceries"), b.category("Eating out")
    b.s.commit()

    def post(s: Session) -> None:
        ledger.spend(
            s, b.uid, funding_id=b.amex, amount_minor=700, category_id=source, occurred_on=DAY
        )

    return source, into, post


def spent_in(engine: Engine, b: Book) -> list[uuid.UUID | None]:
    with Session(engine) as s:
        q = select(Transaction.category_id).where(Transaction.user_id == b.uid)
        return list(s.scalars(q.where(Transaction.template == "spend")))


def test_a_merge_waits_for_a_spend_and_takes_it_along(
    engine: Engine, book: Book, pair: tuple[uuid.UUID, uuid.UUID, Call]
) -> None:
    source, into, post = pair

    outcome, blocked = race(engine, post, lambda s: categories.merge(s, book.uid, source, into))

    assert (outcome, blocked) == ("written", True)
    assert spent_in(engine, book) == [into]


def test_a_spend_waits_for_a_merge_and_is_refused(
    engine: Engine, book: Book, pair: tuple[uuid.UUID, uuid.UUID, Call]
) -> None:
    source, into, post = pair

    outcome, blocked = race(engine, lambda s: categories.merge(s, book.uid, source, into), post)

    assert (outcome, blocked) == ("I8", True)
    assert spent_in(engine, book) == []


def test_a_new_budget_waits_for_a_merge_and_is_refused(
    engine: Engine, book: Book, pair: tuple[uuid.UUID, uuid.UUID, Call]
) -> None:
    source, into, _ = pair

    outcome, blocked = race(
        engine,
        lambda s: categories.merge(s, book.uid, source, into),
        lambda s: budgets.create(s, book.uid, category_id=source, amount_minor=5000),
    )

    assert (outcome, blocked) == ("I8", True)
    with Session(engine) as s:
        assert s.get_one(Category, source).kind is CategoryKind.expense
        assert list(s.scalars(select(Budget).where(Budget.user_id == book.uid))) == []


def test_recategorising_a_spend_and_merging_its_category_do_not_deadlock(
    me: Caller, engine: Engine
) -> None:
    """The refund's id sorts before its spend's, so a merge, locking by id, reaches it first. A
    third category is held, to stop the recategorisation between the spend and the refund."""
    cash = me.account("Wallet", "cash", opening=10000)
    food, out, other = (me.cat[n] for n in ("Groceries", "Eating out", "Shopping"))
    while True:
        sp = me.txn("spend", 100, funding_id=cash, category_id=food)["id"]
        rf = me.txn("refund", 50, funding_id=cash, refund_of_id=sp)["id"]
        if uuid.UUID(rf) < uuid.UUID(sp):
            break
    waiting = text(
        "SELECT count(*) FROM pg_stat_activity"
        " WHERE datname = current_database() AND wait_event_type = 'Lock'"
    )

    def queued(n: int) -> None:
        deadline = time.monotonic() + 10
        with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as c:
            while c.execute(waiting).scalar_one() < n:
                assert time.monotonic() < deadline, f"never saw {n} waiting"
                time.sleep(0.01)

    with ThreadPoolExecutor(2) as pool, Session(engine) as holder:
        holder.execute(select(Category).where(Category.id == uuid.UUID(other)).with_for_update())
        edit = pool.submit(me.post_raw, f"/transactions/{sp}", category_id=other)
        queued(1)
        merge = pool.submit(me.post_raw, f"/categories/{food}/merge", into_id=out)
        queued(2)
        holder.commit()
        responses = [edit.result(20), merge.result(20)]

    assert [r.status_code for r in responses] == [200, 200], [r.text for r in responses]


def test_two_new_categories_of_one_name_give_one(engine: Engine, book: Book) -> None:
    def new(name: str) -> Call:
        return lambda s: categories.create(s, book.uid, name=name, kind=CategoryKind.expense)

    assert race(engine, new("Pets"), new("pets")) == ("category", True)
