"""Reads a bank or card statement, CSV or PDF, into signed lines (docs/IMPORT.md).

Pure: no database, no files, no network, and nothing from the file is ever logged or put in an
error message. The file is hostile until read: sizes are checked first, patterns are linear, and a
PDF is opened only by `app/pdftext.py` in a process that can be killed.

Sign: a line is positive when money came in (or a card was paid down) and negative when it went out
(or a card was charged). In order:
1. Separate debit and credit columns, or CR / DR beside the amount, say it outright.
2. A CSV with no minus or plus anywhere goes by its type column ("debit", "Sale"), if it has one.
3. A bank file is as written: minus is out.
4. A card CSV follows its bank's habit: purchases negative (Chase) or positive (Amex). Every row
   whose type, or a description that says "payment", tells its direction votes. With no vote either
   way, most rows are taken to be purchases.
5. A card PDF writes charges without a sign and credits with a minus.
6. An unsigned PDF amount takes the section it is under ("Deposits", "Purchases"). With no section
   and no sign in the whole file, the description's words decide, else it is money out.
A wrong guess is what the import's flip button is for.
"""

import contextlib
import csv
import io
import json
import os
import re
import signal
import subprocess
import sys
import threading
import unicodedata
from collections.abc import Iterator, Sequence
from datetime import date
from itertools import islice
from typing import Literal, NamedTuple

from app import pdftext
from app.services.ledger import MAX_MINOR, RuleViolation

MAX_BYTES = 5 * 1024 * 1024
MAX_ROWS = 1000  # read and unread together
MAX_DESCRIPTION = 200
MAX_LINE = 300  # characters of one PDF line, spaces collapsed
MAX_PDF_TEXT = 4_000_000  # bytes accepted from the child
PDF_SECONDS = 20.0  # wall clock; the child's own CPU limit is lower
PDF_CHILD = pdftext.__file__


class Line(NamedTuple):
    occurred_on: date
    amount_minor: int  # signed from the user's side, never 0
    description: str
    category: str = ""  # the bank's own word for it; only compared, never stored


class Statement(NamedTuple):
    rows: list[Line]
    unread_lines: int


class _Raw(NamedTuple):
    """A line before its sign is settled, which can depend on the rest of the file."""

    day: date
    minor: int
    mark: str  # "", "-", "+", "CR" or "DR"
    clue: int  # what the type column or section says: 1 in, -1 out, 0 nothing
    description: str
    category: str = ""


def _refuse(message: str) -> RuleViolation:
    return RuleViolation("statement", message)


def read(source: Literal["csv", "pdf"], data: bytes, is_card: bool, today: date) -> Statement:
    """Every line of the statement, or a RuleViolation saying why not. Never part of a file:
    lines that look like transactions and cannot be read are counted in `unread_lines`."""
    if len(data) > MAX_BYTES:
        raise _refuse("the file is over 5 MB; choose a shorter period")
    parse = _csv if source == "csv" else _pdf
    lines = list(islice(parse(data, is_card, today), MAX_ROWS + 1))
    if len(lines) > MAX_ROWS:
        raise _refuse(f"the file has over {MAX_ROWS:,} lines; choose a shorter period")
    found = [line for line in lines if line]
    if not found:
        raise _refuse("no transactions could be read from this file")

    has_signs = any(r.mark in ("-", "+") for r in found)
    if source == "csv":
        plain = -1 if is_card and _charges_are_positive(found) else 1
    else:
        plain = -1 if is_card else 1
    rows = []
    for r in found:
        clue = r.clue
        if source == "csv":
            clue = 0 if has_signs else clue
        elif not clue and not has_signs:
            clue = _direction(r.description, is_card) or -1
        sign = {"CR": 1, "DR": -1, "-": -plain, "+": plain}.get(r.mark) or clue or plain
        rows.append(Line(r.day, sign * r.minor, r.description, r.category))
    return Statement(rows, len(lines) - len(found))


def normalise(description: str) -> str:
    """For duplicate matching: lower case, digits and punctuation dropped, spaces collapsed."""
    return " ".join(re.sub(r"[^\w\s]|[\d_]", "", description.lower()).split())


# --- Pieces both kinds share ---------------------------------------------------------------

_DASHES = dict.fromkeys(map(ord, "\u2010\u2011\u2012\u2013\u2014\u2212\ufe63\uff0d"), "-")
# Repeats are bounded, so an attempt from any position in a line is short.
_WHOLE = r"(?:\d{1,3}(?:,\d{3}){1,6}|\d{1,17})"
_AMOUNT = re.compile(
    rf"(\()?([-+])? ?\$? ?([-+])?({_WHOLE}?(?:\.\d{{1,2}})?)(\))?([-+])?(?: ?(CR|DR))?",
    re.ASCII | re.IGNORECASE,
)
_DAY = r"(?:\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}(?:/(?:\d{4}|\d{2}))?)"
# "New balance" is left out: it is also a shoe shop.
_NOT_A_LINE = re.compile(
    r"(?:beginning|starting|opening|previous|closing|ending|daily|ledger) (?:\w{1,9} )?balance\b"
    r"|balance (?:brought |carried )?(?:forward|as of)\b"
    r"|totals? (?:of|fees|interest|charges|purchases|payments|deposits|withdrawals|credits"
    r"|debits|amount)\b"
    r"|totals? for (?:this|the) (?:billing )?(?:period|statement|month|year|cycle)\b"
    rf"|(?:-|to|through|thru) ?{_DAY}$|page \d+ of \d",
    re.ASCII | re.IGNORECASE,
)


def _amount(text: str) -> tuple[int, str] | None:
    """Cents by digits, never a float, and the sign as written. None unless it reads exactly."""
    text = text.strip()
    m = _AMOUNT.fullmatch(text.translate(_DASHES)) if len(text) <= 40 else None
    if not m or not m[4] or bool(m[1]) != bool(m[5]):
        return None
    marks = [mark for mark in ("-" if m[1] else "", m[2], m[3], m[6], m[7]) if mark]
    if len(marks) > 1:
        return None
    whole, _, part = m[4].replace(",", "").partition(".")
    minor = int(whole or "0") * 100 + int(part.ljust(2, "0"))
    return (minor, marks[0].upper() if marks else "") if minor <= MAX_MINOR else None


def _date(text: str, latest: date) -> date | None:
    """A US or ISO date. Without a year, the last such day not after `latest`."""
    if not re.fullmatch(_DAY, text, re.ASCII):
        return None
    try:
        if "-" in text:
            day = date.fromisoformat(text)
        else:
            month, dom, *rest = map(int, text.split("/"))
            if rest:
                day = date(rest[0] + 2000 if rest[0] < 100 else rest[0], month, dom)
            else:
                year = latest.year - ((month, dom) > (latest.month, latest.day))
                day = date(year, month, dom)
    except ValueError:
        return None
    return day if 2000 <= day.year <= latest.year + 1 else None


# A card number split by more than a space or hyphen. Only in the card's own groups (4-4-4 and
# on, or 4-6-4/5), so that dates and amounts beside each other are not taken for one.
_SEP = r"[ \-./_*]{1,3}"
_CARD = re.compile(
    rf"(?<!\d)(?:\d{{4}}(?:{_SEP}\d{{4}}){{2,}}(?:{_SEP}\d{{1,4}})?"
    rf"|\d{{4}}{_SEP}\d{{6}}{_SEP}\d{{4,5}})(?!\d)"
)


def _last_four(m: re.Match[str]) -> str:
    return re.sub(r"\D", "", m[0])[-4:]


def _clean(text: str) -> str:
    """One line of printable text, card numbers cut to their last four (D-071), at most 200 long."""
    text = "".join(
        " " if ch.isspace() else ch
        for ch in text[:2000].translate(_DASHES)
        if ch.isspace() or unicodedata.category(ch)[0] != "C"
    )
    text = _CARD.sub(_last_four, " ".join(text.split()))
    # 12 digits or more, not 12 to 19: a store number after a card number must not hide it.
    text = re.sub(r"\d(?:[ -]?\d){11,}", _last_four, text)
    return text[:MAX_DESCRIPTION].strip()


_IN = {"credit", "deposit", "addition", "refund", "return"}
_OUT = {"debit", "withdrawal", "purchase", "sale", "fee", "charge", "check", "advance"}
_PAID = {"payment", "autopay"}


def _words(text: str) -> set[str]:
    return {w.removesuffix("s") for w in re.findall(r"[a-z]+", text.lower())}


def _direction(text: str, is_card: bool) -> int:
    """1 when the words mean money in, -1 when out, 0 when they say neither or both. A payment
    reduces a card and leaves a bank; interest is the other way round."""
    words = _words(text.lower().replace("credit card", ""))
    money_in = words & (_IN | (_PAID if is_card else {"interest"}))
    money_out = words & (_OUT | ({"interest"} if is_card else _PAID))
    return bool(money_in) - bool(money_out)


_MOVES = _PAID | {"transfer", "xfer", "tfr", "pmt"}


def names_account(description: str, name: str) -> bool:
    """Whether a line says money moved and holds every word of an account's name."""
    words, wanted = _words(description), _words(name)
    return bool(wanted) and wanted <= words and bool((words - wanted) & _MOVES)


def which_category(said: str, names: Sequence[str]) -> int | None:
    """Which of the user's category names the bank's word means: the same name, else the only one
    whose every word is in it ("Utilities" in "Bills & Utilities"). None when unsure."""
    same = [i for i, name in enumerate(names) if normalise(name) == normalise(said)]
    if normalise(said) and same:
        return same[0] if len(same) == 1 else None
    words = _words(said)
    # "Other" inside a longer name ("Other Services") says nothing.
    held = [i for i, name in enumerate(names) if {"other"} != _words(name) and _words(name)]
    held = [i for i in held if _words(names[i]) <= words]
    return held[0] if len(held) == 1 else None


def says_payment(description: str) -> bool:
    """Whether a card line calls itself a payment."""
    return bool(_words(description) & _PAID)


def _charges_are_positive(rows: list[_Raw]) -> bool:
    votes = lean = 0
    for r in rows:
        if r.mark in ("CR", "DR"):
            continue
        written = -1 if r.mark == "-" else 1
        clue = r.clue
        if not clue and _words(r.description) & _PAID:
            clue = max(0, _direction(r.description, is_card=True))
        votes += clue * written
        lean += written
    return votes < 0 or (votes == 0 and lean > 0)


# --- CSV -----------------------------------------------------------------------------------

# Best first. The day of the purchase is preferred to the day the bank posted it.
_DATE_HEADS = ("transaction date", "trans date", "date", "posted date", "posting date", "post date")
_TEXT_HEADS = ("description", "transaction description", "payee", "merchant", "name", "memo")
_AMOUNT_HEADS = ("amount", "transaction amount", "amount usd")
_DEBIT_HEADS = ("debit", "debits", "debit amount", "withdrawal", "withdrawals", "money out")
_CREDIT_HEADS = ("credit", "credits", "credit amount", "deposit", "deposits", "money in")
_TYPE_HEADS = ("type", "transaction type")
_CATEGORY_HEADS = ("category", "transaction category")


class _Columns(NamedTuple):
    day: int
    text: list[int]
    amount: list[int]  # one column, or debit then credit
    kind: list[int]
    category: list[int]


def _columns(row: list[str]) -> _Columns | None:
    """Where things are, if this row is the header."""
    if len(row) > 100:
        return None
    heads = [" ".join(re.findall(r"[a-z]+", cell[:100].lower())) for cell in row]

    def pick(names: tuple[str, ...]) -> list[int]:
        return [heads.index(name) for name in names if name in heads]

    day, text, amount = pick(_DATE_HEADS), pick(_TEXT_HEADS), pick(_AMOUNT_HEADS)[:1]
    debit, credit = pick(_DEBIT_HEADS), pick(_CREDIT_HEADS)
    if not amount and debit and credit:
        amount = [debit[0], credit[0]]
    if not (day and text and amount):
        return None
    return _Columns(day[0], text, amount, pick(_TYPE_HEADS), pick(_CATEGORY_HEADS))


def _csv(data: bytes, is_card: bool, today: date) -> Iterator[_Raw | None]:
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        # Bytes cp1252 does not define mean this is not text; the header check then says so.
        text = data.decode("cp1252", errors="replace")
    text = text.replace("\0", "")
    for delimiter in ",;\t":
        # strict: a stray quotation mark is an error, not a cell that swallows the rows after it.
        reader = csv.reader(io.StringIO(text, newline=""), delimiter=delimiter, strict=True)
        try:
            columns = next(filter(None, map(_columns, islice(reader, 50))), None)
        except csv.Error:
            continue
        if columns:
            break
    else:
        raise _refuse(
            "this CSV has no header row with a date, a description and an amount;"
            " download the transactions as CSV from the bank's website"
        )
    try:
        for row in reader:
            cells = [cell.strip() for cell in row]
            if not any(cells):
                continue
            last = max(columns.day, *(i for some in columns[1:] for i in some))
            cells += [""] * (last + 1)
            description = next(filter(None, (_clean(cells[i]) for i in columns.text)), "")
            if not _NOT_A_LINE.match(description):
                yield _csv_row(cells, columns, description, is_card, today)
    except csv.Error:
        raise _refuse("a quotation mark in this CSV is never closed, or is misplaced") from None


def _csv_row(
    cells: list[str], columns: _Columns, description: str, is_card: bool, today: date
) -> _Raw | None:
    day = _date(re.split("[ T]", cells[columns.day], maxsplit=1)[0], today)
    if len(columns.amount) == 1:
        amounts = [_amount(cells[columns.amount[0]])]
    else:
        # Banks fill the empty side with nothing or 0.00, and some write debits with a minus.
        debit, credit = (_amount(cells[i] or "0") for i in columns.amount)
        sides = [(debit, "DR"), (credit, "CR")]
        amounts = [a and (a[0], mark) for a, mark in sides if a is None or a[0]]
    if day is None or len(amounts) != 1 or not amounts[0] or not amounts[0][0]:
        return None
    clue = _direction(cells[columns.kind[0]][:100], is_card) if columns.kind else 0
    category = cells[columns.category[0]][:100] if columns.category else ""
    return _Raw(day, *amounts[0], clue, description or "(no description)", category)


# --- PDF -----------------------------------------------------------------------------------

_PDF_ERRORS = {
    "encrypted": "this PDF is locked with a password; download the CSV instead",
    "damaged": "this PDF is damaged or is not a PDF; download it again",
    "layout": "part of this PDF is laid out in a way that cannot be read; download the CSV instead",
    "pages": f"this PDF has over {pdftext.MAX_PAGES} pages; choose a shorter period",
    "picture": "this PDF is a picture, with no text to read; download the CSV instead",
}

_LINE = re.compile(rf"({_DAY})(?: {_DAY})?(?: (.*))?", re.ASCII)
_MONEY = rf"\(?[-+]? ?\$? ?[-+]?{_WHOLE}?\.\d\d\)?[-+]?(?: ?(?:CR|DR))?"
_CARD_TAIL = re.compile(rf"(?:^| )({_MONEY})$", re.ASCII | re.IGNORECASE)
# A bank line may end with the running balance; a card line does not have one.
_BANK_TAIL = re.compile(rf"(?:^| )({_MONEY})(?: {_MONEY})?$", re.ASCII | re.IGNORECASE)

# A line of a table of checks starts with the number, not the date.
_CHECK_LINE = re.compile(rf"#?\d{{3,10}} ?\*? (?=.*?{_DAY})(?=.*?\.\d\d(?!\d)).*", re.ASCII)

_MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split()
_FULL_DAY = (
    r"(\d{4}-\d\d-\d\d|\d{1,2}/\d{1,2}/(?:\d{4}|\d\d)"
    rf"|(?:{'|'.join(_MONTHS)})[a-z]{{0,6}}\.? \d{{1,2}}, ?\d{{4}})(?!\d)"
)
_CLOSINGS = [
    re.compile(before + _FULL_DAY, re.ASCII | re.IGNORECASE)
    for before in (
        r"\d ?(?:-|to|through|thru) ?",  # the end of a period
        r"(?:closing|statement|ending)(?: date)?:? ",
    )
]

# A heading is made of these words only, so a wrapped description is not taken for one.
_HEADING = (
    _IN
    | _OUT
    | _PAID
    | set(
        "and other interest charged atm card electronic paid balance transfer cash adjustment"
        " transaction activity account daily ending ledger summary detail continued your new"
        " subtraction purchased service".split()
    )
)


def _closing(text: str, today: date) -> date:
    """The day the statement closed, for dates without a year. Today if it does not say."""
    for pattern in _CLOSINGS:
        for m in pattern.finditer(text):
            found = m[1].lower()
            if found[:3] in _MONTHS:
                dom, year = re.findall(r"\d+", found)
                found = f"{_MONTHS.index(found[:3]) + 1}/{dom}/{year}"
            day = _date(found, today)
            if day and day <= today:  # an offer's end date can be later
                return day
    return today


def _pdf(data: bytes, is_card: bool, today: date) -> Iterator[_Raw | None]:
    lines = [" ".join(x.split()) for x in _pdf_text(data).translate(_DASHES).splitlines()]
    closing = _closing(" ".join(lines), today)
    tail = _CARD_TAIL if is_card else _BANK_TAIL
    section, balances = 0, False
    for line in lines:
        m = _LINE.fullmatch(line)
        if not m:
            words = _words(line) if len(line) <= 60 and not re.search(r"\d", line) else set()
            if words and words <= _HEADING:
                section = _direction(line, is_card)
                balances = "balance" in words and "transfer" not in words
            elif len(line) <= MAX_LINE and _CHECK_LINE.fullmatch(line):
                yield None  # not read, but counted, so the gap shows
            continue
        rest = m[2] or ""
        has_letters = re.search(r"[^\W\d_]", rest[:MAX_LINE])
        if not rest or _NOT_A_LINE.match(rest) or (balances and not has_letters):
            continue
        money = tail.search(rest) if len(line) <= MAX_LINE else None
        amount = _amount(money[1]) if money else None
        description = _clean(rest[: money.start()]) if money else ""
        day = _date(m[1], closing)
        # Without a letter only a check number is a description; figures are some other table.
        named = re.search(r"[^\W\d_]|^[\d #*-]+$", description)
        if day and amount and amount[0] and named:
            yield _Raw(day, *amount, section, description)
        else:
            yield None


def _pdf_text(data: bytes) -> str:
    """The text of every page, from a process with no environment and limits of its own, killed
    with anything it started when the time is up."""
    child = subprocess.Popen(
        [sys.executable, "-I", "-B", PDF_CHILD],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        env={},
        cwd="/",
        start_new_session=True,
    )
    assert child.stdin and child.stdout

    def kill() -> None:
        with contextlib.suppress(OSError):
            os.killpg(child.pid, signal.SIGKILL)

    timer = threading.Timer(PDF_SECONDS, kill)
    timer.start()
    try:
        # The child reads all of its input before it writes, so these cannot wait on each other,
        # and the timer ends either one if the child stops responding.
        with contextlib.suppress(BrokenPipeError):
            child.stdin.write(data)
        with contextlib.suppress(BrokenPipeError):
            child.stdin.close()
        out = child.stdout.read(MAX_PDF_TEXT + 1)
    finally:
        timer.cancel()
        timer.join()
        kill()  # before wait(), while the process id is certainly still this child's
        child.stdout.close()
        child.wait()
    try:
        answer = json.loads(out)  # cut-off or oversized output is not a whole object
    except ValueError:
        raise _refuse(
            "this PDF takes too long or too much memory to read; download the CSV instead"
        ) from None
    if "error" in answer:
        raise _refuse(_PDF_ERRORS[answer["error"]])
    return str(answer["text"])
