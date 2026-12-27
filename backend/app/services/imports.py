"""Statement import (docs/IMPORT.md, D-101): a file is read into staged rows, the user corrects
them, and commit writes them through the ledger templates. Nothing here writes a posting.

Another user's id is NotFound, as in the ledger. The caller commits. Every write takes
`ledger.lock_user` first.
"""

import uuid
from collections import deque
from collections.abc import Sequence
from datetime import date, timedelta
from typing import Any, Literal, NamedTuple

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app import statements
from app.models.ledger import (
    Account,
    AccountSubtype,
    Category,
    CategoryKind,
    Counterparty,
    Posting,
    StatementImport,
    StatementRow,
    Transaction,
)
from app.services import figures, ledger
from app.services.ledger import CARD, CASH_BANK, Conflict, NotFound, RuleViolation, T

EXPIRY = timedelta(days=7)
MAX_OPEN = 5
NEAR = timedelta(days=3)

CATEGORISED = frozenset({T.spend, T.income, T.refund})
TWO_ACCOUNTS = frozenset({T.transfer, T.card_payment})
PERSON = {
    T.lend: AccountSubtype.receivable,
    T.friend_repay: AccountSubtype.receivable,
    T.borrow: AccountSubtype.payable,
    T.repay_friend: AccountSubtype.payable,
}
# (on a card, money in) -> what a row can be.
TEMPLATES = {
    (False, False): {T.spend, T.transfer, T.card_payment, T.lend, T.repay_friend},
    (False, True): {T.income, T.refund, T.transfer, T.friend_repay, T.borrow},
    (True, False): {T.spend, T.lend},
    (True, True): {T.refund, T.card_payment},
}

Duplicate = Literal["same", "likely"]


class Seen(NamedTuple):
    """A staged row as it stands now."""

    row: StatementRow
    duplicate: Duplicate | None
    needs: Literal["category", "account", "person"] | None
    included: bool


# --- Reading ---------------------------------------------------------------------------------


def _account(session: Session, user_id: uuid.UUID, account_id: uuid.UUID) -> Account:
    q = select(Account).where(Account.id == account_id, Account.user_id == user_id)
    account = session.scalars(q).one_or_none()
    if account is None:
        raise NotFound(f"account {account_id}")
    return account


def find(
    session: Session, user_id: uuid.UUID, import_id: uuid.UUID, *, lock: bool = False
) -> StatementImport:
    """The user's import, unless it has expired."""
    q = select(StatementImport).where(
        StatementImport.id == import_id,
        StatementImport.user_id == user_id,
        StatementImport.created_at > func.now() - EXPIRY,
    )
    if lock:
        q = q.with_for_update().execution_options(populate_existing=True)
    found = session.scalars(q).one_or_none()
    if found is None:
        raise NotFound(f"import {import_id}")
    return found


def every(session: Session, user_id: uuid.UUID) -> Sequence[StatementImport]:
    q = (
        select(StatementImport)
        .where(
            StatementImport.user_id == user_id,
            StatementImport.created_at > func.now() - EXPIRY,
        )
        .order_by(StatementImport.created_at.desc(), StatementImport.id)
    )
    return session.scalars(q).all()


def _rows(session: Session, imp: StatementImport) -> Sequence[StatementRow]:
    q = (
        select(StatementRow)
        .where(StatementRow.user_id == imp.user_id, StatementRow.import_id == imp.id)
        .order_by(StatementRow.position)
        .execution_options(populate_existing=True)
    )
    return session.scalars(q).all()


class Row(NamedTuple):
    id: uuid.UUID
    position: int
    day: date
    amount: int
    words: str  # normalised


class Txn(NamedTuple):
    id: uuid.UUID
    day: date
    amount: int
    words: str


def _match(rows: Sequence[Row], txns: Sequence[Txn]) -> dict[uuid.UUID, Duplicate]:
    """Each transaction explains one row at most: exact matches first, then the nearest day.
    Rows come in position order and txns by (day, id). Linear: a used transaction is dropped from
    the front of a queue and not looked at again."""
    exact: dict[tuple[int, date, str], deque[uuid.UUID]] = {}
    daily: dict[tuple[int, date], deque[uuid.UUID]] = {}
    for t in txns:
        exact.setdefault((t.amount, t.day, t.words), deque()).append(t.id)
        daily.setdefault((t.amount, t.day), deque()).append(t.id)
    found: dict[uuid.UUID, Duplicate] = {}
    used: set[uuid.UUID] = set()

    def take(row: Row, queue: deque[uuid.UUID] | None, how: Duplicate) -> bool:
        while queue and queue[0] in used:
            queue.popleft()
        if not queue:
            return False
        found[row.id] = how
        used.add(queue.popleft())
        return True

    for row in rows:
        take(row, exact.get((row.amount, row.day, row.words)), "same")
    for apart in range(NEAR.days + 1):
        step = timedelta(days=apart)
        for row in rows:
            if row.id not in found:
                if not take(row, daily.get((row.amount, row.day - step)), "likely") and apart:
                    take(row, daily.get((row.amount, row.day + step)), "likely")
    return found


def _duplicates(
    session: Session, imp: StatementImport, rows: Sequence[StatementRow]
) -> dict[uuid.UUID, Duplicate]:
    """Which rows a live transaction on the account already explains."""
    if not rows:
        return {}
    q = (
        select(Transaction.id, Transaction.occurred_on, Posting.amount_minor, Transaction.memo)
        .join(Posting, Posting.transaction_id == Transaction.id)
        .where(
            Transaction.user_id == imp.user_id,
            Posting.account_id == imp.account_id,
            Transaction.voided_at.is_(None),
            Transaction.template.not_in((T.opening, T.adjustment)),  # not lines of a statement
            Transaction.occurred_on >= min(r.occurred_on for r in rows) - NEAR,
            Transaction.occurred_on <= max(r.occurred_on for r in rows) + NEAR,
            Posting.amount_minor.in_({r.amount_minor for r in rows}),
        )
        .order_by(Transaction.occurred_on, Transaction.id)
    )
    return _match(
        [
            Row(
                r.id,
                r.position,
                r.occurred_on,
                r.amount_minor,
                statements.normalise(r.description),
            )
            for r in rows
        ],
        [Txn(i, day, n, statements.normalise(memo)) for i, day, n, memo in session.execute(q)],
    )


def view(session: Session, imp: StatementImport) -> list[Seen]:
    rows = _rows(session, imp)
    if imp.committed_at:  # what happened, not what would happen
        return [Seen(r, None, None, r.transaction_id is not None) for r in rows]
    duplicates = _duplicates(session, imp, rows)
    archived = set(
        session.scalars(
            select(Category.id).where(Category.user_id == imp.user_id, Category.is_archived)
        )
    )
    out = []
    for r in rows:
        needs: Literal["category", "account", "person"] | None = None
        if r.template in CATEGORISED and (r.category_id is None or r.category_id in archived):
            needs = "category"
        elif r.template in TWO_ACCOUNTS and r.other_account_id is None:
            needs = "account"
        elif r.template in PERSON and r.counterparty_id is None:
            needs = "person"
        duplicate = duplicates.get(r.id)
        included = duplicate is None if r.include is None else r.include
        out.append(Seen(r, duplicate, needs, included))
    return out


# --- Suggestions -----------------------------------------------------------------------------


def _kind(template: T) -> CategoryKind:
    return CategoryKind.income if template is T.income else CategoryKind.expense


def _suggest(
    session: Session, account: Account, rows: Sequence[StatementRow], said: Sequence[str] = ()
) -> None:
    """What each row probably is, the category last used for the same words, and the other
    account when the line names one of the user's own (D-124). Failing both, the category the
    file itself gives in `said`, or the one the row already has (D-126)."""
    card = account.subtype is AccountSubtype.credit_card
    q = (
        select(Transaction.memo, Category.kind, Category.id)
        .join(Category, Category.id == Transaction.category_id)
        .where(
            Transaction.user_id == account.user_id,
            Transaction.voided_at.is_(None),
            Transaction.memo != "",
            Category.is_archived.is_(False),
        )
        .order_by(Transaction.occurred_on, Transaction.created_at)
    )
    # ponytail: the whole history each time; keep a normalised column if it gets slow.
    last = {(statements.normalise(memo), kind): cat for memo, kind, cat in session.execute(q)}
    # Cash is left out: "CASH APP PAYMENT" is not the wallet.
    others = session.scalars(
        select(Account).where(
            Account.user_id == account.user_id,
            Account.id != account.id,
            Account.is_active,
            Account.subtype.in_((AccountSubtype.bank, AccountSubtype.credit_card)),
        )
    ).all()
    q_live = select(Category).where(
        Category.user_id == account.user_id, Category.is_archived.is_(False)
    )
    live: dict[CategoryKind, list[Category]] = {kind: [] for kind in CategoryKind}
    for category in session.scalars(q_live.order_by(Category.id)):
        live[category.kind].append(category)

    def fallback(r: StatementRow, had: uuid.UUID | None, word: str) -> uuid.UUID | None:
        choices = live[_kind(r.template)]
        if had in {c.id for c in choices}:
            return had
        i = statements.which_category(word, [c.name for c in choices])
        return None if i is None else choices[i].id

    def own_account(r: StatementRow) -> Account | None:
        if r.category_id or r.template is T.refund or (card and r.template is T.spend):
            return None  # what the user called it before wins; a card only takes payments in
        named = [a for a in others if statements.names_account(r.description, a.name)]
        return named[0] if len(named) == 1 else None

    for r, word in zip(rows, said or [""] * len(rows), strict=True):
        had = r.category_id
        if r.amount_minor < 0:
            r.template = T.spend
        elif not card:
            r.template = T.income
        else:
            paid = statements.says_payment(r.description)
            r.template = T.card_payment if paid else T.refund
        words = statements.normalise(r.description)
        known = words and r.template in CATEGORISED
        r.category_id = last.get((words, _kind(r.template))) if known else None
        r.other_account_id = r.counterparty_id = None
        other = own_account(r)
        if other and other.subtype is AccountSubtype.bank:
            r.template, r.other_account_id = T.card_payment if card else T.transfer, other.id
        elif other and r.amount_minor < 0 and not card:
            r.template, r.other_account_id = T.card_payment, other.id
        elif r.category_id is None and r.template in CATEGORISED:
            r.category_id = fallback(r, had, word)


# --- Writing ---------------------------------------------------------------------------------


def create(
    session: Session,
    user_id: uuid.UUID,
    account_id: uuid.UUID,
    source: Literal["csv", "pdf"],
    data: bytes,
) -> StatementImport:
    account = _account(session, user_id, account_id)
    if account.subtype not in CASH_BANK | CARD:
        raise RuleViolation("account", "statements are for bank, cash and card accounts")
    if not account.is_active:
        raise RuleViolation("I4", f"account {account.name!r} is archived")
    is_card = account.subtype is AccountSubtype.credit_card
    try:  # before any lock: reading a PDF can take a while
        read = statements.read(source, data, is_card, figures.today(session, user_id))
    except RuleViolation:
        raise
    except Exception:  # whatever it was may quote the file, so it goes no further
        raise RuleViolation("statement", "this file could not be read") from None

    ledger.lock_user(session, user_id)
    # Drafts past their time go, everyone's: there is no scheduled job to do it.
    stale = (
        select(StatementImport.id)
        .where(StatementImport.created_at <= func.now() - EXPIRY)
        .with_for_update(skip_locked=True)
    )
    session.execute(delete(StatementImport).where(StatementImport.id.in_(stale)))
    if sum(i.committed_at is None for i in every(session, user_id)) >= MAX_OPEN:
        raise RuleViolation(
            "imports", f"{MAX_OPEN} imports are unfinished; add or discard one first"
        )
    imp = StatementImport(
        user_id=user_id, account_id=account_id, source=source, unread_lines=read.unread_lines
    )
    session.add(imp)
    session.flush()
    rows = [
        StatementRow(
            user_id=user_id,
            import_id=imp.id,
            position=position,
            occurred_on=line.occurred_on,
            amount_minor=line.amount_minor,
            description=line.description,
        )
        for position, line in enumerate(read.rows, 1)
    ]
    _suggest(session, account, rows, [line.category for line in read.rows])
    session.add_all(rows)
    session.flush()
    return imp


def _draft(session: Session, user_id: uuid.UUID, import_id: uuid.UUID) -> StatementImport:
    ledger.lock_user(session, user_id)
    imp = find(session, user_id, import_id, lock=True)
    if imp.committed_at:
        raise Conflict("this import was already added")
    return imp


def edit_row(
    session: Session,
    user_id: uuid.UUID,
    import_id: uuid.UUID,
    row_id: uuid.UUID,
    sent: dict[str, Any],
) -> StatementImport:
    """Change the fields in `sent`. A field that no longer fits (the category of what is now a
    transfer, say) is cleared; one sent that does not fit is refused."""
    imp = _draft(session, user_id, import_id)
    row = session.get(StatementRow, row_id)
    if row is None or row.user_id != user_id or row.import_id != imp.id:
        raise NotFound(f"row {row_id}")
    account = _account(session, user_id, imp.account_id)
    card = account.subtype is AccountSubtype.credit_card

    # Every id is looked up first, so another user's is 404 whatever else is wrong.
    category = other = None
    if sent.get("category_id"):
        q = select(Category).where(Category.id == sent["category_id"], Category.user_id == user_id)
        category = session.scalars(q.with_for_update(read=True)).one_or_none()
        if category is None:
            raise NotFound(f"category {sent['category_id']}")
    if sent.get("other_account_id"):
        other = _account(session, user_id, sent["other_account_id"])
    if sent.get("counterparty_id"):
        person = session.get(Counterparty, sent["counterparty_id"])
        if person is None or person.user_id != user_id:
            raise NotFound(f"counterparty {sent['counterparty_id']}")

    amount = sent.get("amount_minor")
    amount = row.amount_minor if amount is None else amount
    if not 0 < abs(amount) <= ledger.MAX_MINOR:
        raise RuleViolation("I3", "amount must be a whole number of cents, not zero")
    allowed = TEMPLATES[card, amount > 0]
    template = sent.get("template") or row.template
    if template not in allowed:
        if sent.get("template"):
            way = "in" if amount > 0 else "out"
            raise RuleViolation("template", f"money {way} here cannot be a {template}")
        template = (T.refund if card else T.income) if amount > 0 else T.spend
    row.amount_minor, row.template = amount, template
    day = sent.get("occurred_on")
    if day:  # the years the reader accepts; far outside them, date arithmetic overflows
        last = figures.today(session, user_id).year + 1
        if not 2000 <= day.year <= last:
            raise RuleViolation("occurred_on", f"the date must be from 2000 to {last}")
        row.occurred_on = day

    if category:
        if template not in CATEGORISED:
            raise RuleViolation("I5", f"a {template} cannot have a category")
        if category.kind is not _kind(template) or category.is_archived:
            raise RuleViolation("I8", f"category {category.name!r} does not fit a {template}")
    # What the other account must be: transfer between cash and bank, a payment from them to a card.
    fits = CASH_BANK if template is T.transfer or card else CARD
    if other:
        if template not in TWO_ACCOUNTS or other.subtype not in fits or other.id == account.id:
            raise RuleViolation("template", f"{other.name!r} cannot be the other side here")
    if sent.get("counterparty_id") and template not in PERSON:
        raise RuleViolation("template", f"a {template} has no person")

    for field in ("category_id", "other_account_id", "counterparty_id", "include"):
        if field in sent:
            setattr(row, field, sent[field])
    if row.category_id:
        kept = session.get_one(Category, row.category_id)
        if template not in CATEGORISED or kept.kind is not _kind(template):
            row.category_id = None
    if row.other_account_id:
        held = _account(session, user_id, row.other_account_id)
        if template not in TWO_ACCOUNTS or held.subtype not in fits:
            row.other_account_id = None
    if template not in PERSON:
        row.counterparty_id = None
    session.flush()
    return imp


def flip(session: Session, user_id: uuid.UUID, import_id: uuid.UUID) -> StatementImport:
    """Reverse every amount and suggest again. A row put back as "not a duplicate" is undecided
    again, since what it duplicates has changed; a row left out stays out."""
    imp = _draft(session, user_id, import_id)
    rows = _rows(session, imp)
    for r in rows:
        r.amount_minor = -r.amount_minor
        r.include = False if r.include is False else None
    _suggest(session, _account(session, user_id, imp.account_id), rows)
    session.flush()
    return imp


def _write(session: Session, account: Account, r: StatementRow) -> Transaction:
    user_id, card = account.user_id, account.subtype is AccountSubtype.credit_card
    fields: dict[str, Any] = {
        "amount_minor": abs(r.amount_minor),
        "occurred_on": r.occurred_on,
        "memo": r.description,
    }
    if r.template in CATEGORISED:
        side = "dest_id" if r.template is T.income else "funding_id"
        fields |= {side: account.id, "category_id": r.category_id}
    elif r.template is T.transfer:
        assert r.other_account_id
        ends = (account.id, r.other_account_id)
        fields["from_id"], fields["to_id"] = ends if r.amount_minor < 0 else ends[::-1]
    elif r.template is T.card_payment:
        assert r.other_account_id
        ends = (account.id, r.other_account_id)
        fields["card_id"], fields["funding_id"] = ends if card else ends[::-1]
    else:
        side = "dest_id" if r.template is T.borrow else "funding_id"
        fields |= {side: account.id, "counterparty_id": r.counterparty_id}
    txn: Transaction = getattr(ledger, r.template)(session, user_id, **fields)
    return txn


def commit(
    session: Session, user_id: uuid.UUID, import_id: uuid.UUID, *, already_counted: bool = False
) -> tuple[int, int]:
    """Write every included row, all or none (the caller's transaction). Returns how many were
    added and left out. `already_counted` applies to each row written (D-112)."""
    imp = _draft(session, user_id, import_id)
    target = imp.account_id
    # Every account to be posted to, locked before anything is read: the statement's FOR UPDATE,
    # so nothing is added to it between the duplicate check and the writes. Cards first, then by
    # id: the order edit_account takes a card and the bank that pays it.
    ids = {target} | {r.other_account_id for r in _rows(session, imp) if r.other_account_id}
    q = select(Account).where(Account.user_id == user_id, Account.id.in_(ids))
    for a in sorted(session.scalars(q), key=lambda a: (a.subtype not in CARD, a.id)):
        ledger._lock_account(session, user_id, a.id, exclusive=a.id == target)
    account = _account(session, user_id, target)

    seen = view(session, imp)
    adding = [s for s in seen if s.included]
    if not adding:
        raise RuleViolation("imports", "there is nothing to add; every row is left out")
    for s in adding:
        if s.needs:
            article = "an other" if s.needs == "account" else "a"
            raise RuleViolation("imports", f"row {s.row.position} needs {article} {s.needs}")
    # Person accounts are made on first use: in one order, so two writers cannot cross.
    people = {
        (s.row.counterparty_id, PERSON[s.row.template]) for s in adding if s.row.counterparty_id
    }
    for person, subtype in sorted(people):
        ledger.person_account(session, user_id, person, subtype)
    for s in adding:
        try:
            txn = _write(session, account, s.row)
            if already_counted:
                ledger.mark_already_counted(session, user_id, txn)
            s.row.transaction_id = txn.id
        except RuleViolation as e:
            reason = str(e).removeprefix(f"{e.rule}: ")
            raise RuleViolation(e.rule, f"row {s.row.position}: {reason}") from None
    imp.committed_at = func.now()
    session.flush()
    return len(adding), len(seen) - len(adding)


def discard(session: Session, user_id: uuid.UUID, import_id: uuid.UUID) -> int:
    """Delete a draft and its rows. Returns how many rows it had."""
    imp = _draft(session, user_id, import_id)
    n = len(_rows(session, imp))
    session.delete(imp)
    session.flush()
    return n
