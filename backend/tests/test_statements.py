"""The statement reader (docs/IMPORT.md). Every bank, shop, name and number here is made up."""

import os
import re
import signal
import time
import zlib
from collections.abc import Sequence
from datetime import date
from io import BytesIO
from pathlib import Path

import pytest
from pypdf import PdfReader, PdfWriter

from app import statements
from app.services.ledger import MAX_MINOR, RuleViolation
from app.statements import Line, normalise, read, which_category

TODAY = date(2026, 3, 20)


def csv_rows(text: str | bytes, is_card: bool = False) -> list[tuple[str, int, str]]:
    data = text.encode() if isinstance(text, str) else text
    return flat(read("csv", data, is_card, TODAY).rows)


def flat(rows: Sequence[Line]) -> list[tuple[str, int, str]]:
    return [(r.occurred_on.isoformat(), r.amount_minor, r.description) for r in rows]


def make_pdf(*pages: bytes, extra: bytes = b"", kids: bytes | None = None) -> bytes:
    """A minimal PDF, one content stream a page. pypdf rebuilds the missing xref table."""
    out = [b"%PDF-1.4\n1 0 obj <</Type/Catalog/Pages 2 0 R>> endobj\n"]
    refs = b" ".join(b"%d 0 R" % (10 + 2 * i) for i in range(len(pages)))
    out.append(
        b"2 0 obj <</Type/Pages/Count %d/Kids[%s]>> endobj\n"
        % (len(pages), refs if kids is None else kids)
    )
    out.append(b"3 0 obj <</Type/Font/Subtype/Type1/BaseFont/Courier>> endobj\n")
    for i, content in enumerate(pages):
        packed = zlib.compress(content)
        out.append(
            b"%d 0 obj <</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents %d 0 R"
            b"/Resources<</Font<</F1 3 0 R>>>>>> endobj\n" % (10 + 2 * i, 11 + 2 * i)
        )
        out.append(
            b"%d 0 obj <</Length %d/Filter/FlateDecode>> stream\n" % (11 + 2 * i, len(packed))
            + packed
            + b"\nendstream endobj\n"
        )
    out.append(extra + b"trailer <</Root 1 0 R/Size 200>>\nstartxref\n0\n%%EOF\n")
    return b"".join(out)


def show(x: int, y: int, text: str) -> bytes:
    raw = text.encode("latin-1")
    for ch in (b"\\", b"(", b")"):
        raw = raw.replace(ch, b"\\" + ch)
    return b"BT /F1 9 Tf %d %d Td (%s) Tj ET\n" % (x, y, raw)


def page(text: str) -> bytes:
    lines = text.strip().splitlines()
    return b"".join(show(30, 770 - 12 * i, line.strip()) for i, line in enumerate(lines))


def read_pdf(text: str, is_card: bool = False) -> statements.Statement:
    return read("pdf", make_pdf(page(text)), is_card, TODAY)


def refused(source: str, data: bytes, match: str) -> None:
    with pytest.raises(RuleViolation, match=match):
        read(source, data, False, TODAY)  # type: ignore[arg-type]


# --- Amounts ---------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "want"),
    [
        ("12.34", (1234, "")),
        ("$1,234.56", (123456, "")),
        ("-12.34", (1234, "-")),
        ("\u221212.34", (1234, "-")),
        ("-$12.34", (1234, "-")),
        ("$-12.34", (1234, "-")),
        ("- $12.34", (1234, "-")),
        ("12.34-", (1234, "-")),
        ("(12.34)", (1234, "-")),
        ("($1,012.34)", (101234, "-")),
        ("+5", (500, "+")),
        ("12.5", (1250, "")),
        (".50", (50, "")),
        ("12.34 CR", (1234, "CR")),
        ("12.34dr", (1234, "DR")),
        ("0.29", (29, "")),  # 0.29 * 100 is 28.999... as a float
        ("92233720368547758.07", (MAX_MINOR, "")),
        ("92,233,720,368,547,758.07", (MAX_MINOR, "")),
    ],
)
def test_amount_is_read_by_its_digits(text: str, want: tuple[int, str]) -> None:
    assert statements._amount(text) == want


@pytest.mark.parametrize(
    "text",
    [
        *["", "-", "$", ".", "12.345", "1.234,56", "12,34", "1,23.45", "1234,567.00", "12.", "1e3"],
        *["NaN", "=1+1", "(12.34", "12.34)", "-(12.34)", "-12.34-", "-12.34 CR", "12.34 EUR"],
        *[
            "12.34" + " " * 50 + "x",
            "1 234.00",
            "\u0661\u0662.00",
            "92233720368547758.08",
            "9" * 5000,
        ],
    ],
)
def test_an_amount_that_is_not_exact_is_refused(text: str) -> None:
    assert statements._amount(text) is None


# --- Descriptions ----------------------------------------------------------------------------


@pytest.mark.parametrize(
    "number",
    [
        "4000123412341234",
        "4000 1234 1234 1234",
        "4000-1234-1234-1234",
        "4000\u20131234\u20131234\u20131234",
        "4000\u00a01234\u00a01234\u00a01234",
        "4000\x001234\u200b12341234",
        "400012341234",
        "4000123412341231234",
        "4000 1234 1234 1234 0042 1234",  # a store number after the card number
    ],
)
def test_long_numbers_are_cut_to_their_last_four(number: str) -> None:
    assert statements._clean(f"TO CARD {number} THANKS") == "TO CARD 1234 THANKS"


def test_description_is_cleaned_and_capped() -> None:
    dirty = " Blue\x00 \x1b[31mKettle\u202e\n\tCafe \ud800"
    assert statements._clean(dirty) == "Blue [31mKettle Cafe"
    assert statements._clean("CALL 800-555-0100") == "CALL 800-555-0100"
    # Masked before it is cut, so the cut cannot leave eleven digits of a card behind.
    assert statements._clean("x" * 189 + "4000123412341234") == "x" * 189 + "1234"
    assert len(statements._clean("word " * 100_000)) <= statements.MAX_DESCRIPTION


def test_normalise_for_duplicate_matching() -> None:
    assert normalise("BLUE KETTLE  #0412, Springfield") == "blue kettle springfield"
    assert normalise("Blue Kettle Springfield") == normalise("BLUE KETTLE* 9  Springfield")
    assert normalise("Caf\u00e9 7_7") == "caf\u00e9"


# --- CSV shapes ------------------------------------------------------------------------------

KETTLE = [("2026-03-02", -450, "Blue Kettle Cafe"), ("2026-03-03", 120000, "Payroll")]


@pytest.mark.parametrize(
    "text",
    [
        "Date,Description,Amount\n03/02/2026,Blue Kettle Cafe,-4.50\n"
        '03/03/2026,Payroll,"1,200.00"\n',
        "\ufeffDate;Payee;Amount\r\n2026-03-02;Blue Kettle Cafe;-$4.50\r\n"
        "2026-03-03;Payroll;$1200\r\n",
        "Posted Date\tMemo\tDebit\tCredit\n"
        "3/2/26\tBlue Kettle Cafe\t4.50\t\n3/3/26\tPayroll\t0.00\t1200.00\n",
        "Example Bank\nAccount,...1234\n\nDescription,,Summary Amt.\nTotal credits,,1200.00\n\n"
        "Date,Description,Amount,Running Bal.\n"
        "03/01/2026,Beginning balance as of 03/01/2026,,10.00\n"
        "03/02/2026,Blue Kettle Cafe,(4.50),5.50\n03/03/2026,Payroll,1200.00,1205.50\n",
        "Transaction Date,Name,Amount,Transaction Type\n"
        "03/02/2026,Blue Kettle Cafe,4.50,debit\n03/03/2026,Payroll,1200.00,credit\n",
        "Date,Name,Amount (USD)\n03/02,Blue Kettle Cafe,4.50 DR\n03/03,Payroll,1200.00 CR\n",
        # The purchase date, not the posting date; the memo only when there is no description.
        "Posting Date,Transaction Date,Memo,Description,Amount\n"
        "03/04/2026,03/02/2026,card,Blue Kettle Cafe,-4.50\n"
        "03/04/2026,03/03/2026,Payroll,,1200.00\n",
        'Date,Description,Withdrawals (-),Deposits (+)\n03/02/2026,"Blue\nKettle Cafe",-4.50,\n'
        "2026-03-03 09:15,Payroll,,1200.00\n",
    ],
)
def test_csv_shapes(text: str) -> None:
    assert csv_rows(text) == KETTLE


def test_csv_in_the_old_windows_encoding() -> None:
    data = "Date,Description,Amount\n03/02/2026,Caf\u00e9 Azul,-4.50\n".encode("cp1252")
    assert csv_rows(data) == [("2026-03-02", -450, "Caf\u00e9 Azul")]


def test_unread_csv_lines_are_counted_and_blank_ones_are_not() -> None:
    got = read(
        "csv",
        b"Date,Description,Amount\n03/02/2026,Corner Grocer,-4.50\n\n,,\n"
        b"03/02/2026,Zero,0.00\n02/30/2026,No such day,1.00\n03/02/2026,Not exact,1.005\n"
        b"03/02/2026,Short row\n03/02/1026,Long ago,1.00\n",
        False,
        TODAY,
    )
    assert (len(got.rows), got.unread_lines) == (1, 5)


def test_csv_rows_that_look_like_headings_are_kept() -> None:
    names = ["To 1/2 Price Books", "Totals for you", "Through 3/4 Cafe", "Total for Men"]
    text = "Date,Description,Amount\n" + "".join(f"03/02/2026,{n},-5.00\n" for n in names)
    got = read("csv", text.encode(), False, TODAY)
    assert ([r.description for r in got.rows], got.unread_lines) == (names, 0)


def test_range_and_total_lines_are_still_skipped() -> None:
    lines = ["- 01/04/2026", "thru 01/04", "to 2026-01-04", "Totals for this period"]
    text = "Date,Description,Amount\n" + "".join(f"03/02/2026,{n},-5.00\n" for n in lines)
    assert read("csv", f"{text}03/02/2026,A,-1.00\n".encode(), False, TODAY).unread_lines == 0
    assert csv_rows(f"{text}03/02/2026,A,-1.00\n") == [("2026-03-02", -100, "A")]


def test_a_row_with_both_debit_and_credit_is_not_guessed() -> None:
    text = (
        b"Date,Name,Debit,Credit\n03/02/2026,A,1.00,\n03/02/2026,B,1.00,2.00\n03/02/2026,C,x,2.00\n"
    )
    got = read("csv", text, False, TODAY)
    assert (flat(got.rows), got.unread_lines) == ([("2026-03-02", -100, "A")], 2)


def test_csv_card_where_a_purchase_is_negative() -> None:
    head = "Transaction Date,Post Date,Description,Category,Type,Amount\n"
    rows = (
        "03/02/2026,03/03/2026,Corner Grocer,Food,Sale,-12.00\n"
        "03/05/2026,03/05/2026,Payment Thank You,,Payment,50.00\n"
        "03/06/2026,03/07/2026,Corner Grocer,Food,Return,3.00\n"
    )
    assert [r[1] for r in csv_rows(head + rows, is_card=True)] == [-1200, 5000, 300]


@pytest.mark.parametrize(
    ("said", "want"),
    [
        ("groceries", "Groceries"),
        ("Bills & Utilities", "Utilities"),
        ("Food and Health", None),  # two fit
        ("Other Services", None),
        ("Other", "Other"),
        ("Épicerie", "Épicerie"),
        ("Merchandise", None),
        ("", None),
        ("***", None),
    ],
)
def test_the_banks_word_for_a_category(said: str, want: str | None) -> None:
    names = ["Groceries", "Utilities", "Food", "Health", "Other", "Épicerie", "!!"]
    i = which_category(said, names)
    assert (None if i is None else names[i]) == want
    assert which_category("Kids", ["Kids", "kids"]) is None  # the same name twice: not guessed


def test_csv_card_where_a_purchase_is_positive() -> None:
    text = (
        "Date,Description,Amount\n03/02/2026,Corner Grocer,12.00\n"
        "03/05/2026,AUTOPAY PAYMENT - THANK YOU,-50.00\n03/06/2026,Corner Grocer,-3.00\n"
    )
    assert [r[1] for r in csv_rows(text, is_card=True)] == [-1200, 5000, 300]
    # No payment to go by: most rows of a card file are purchases, so those are the charges.
    for signs in (("", "-"), ("-", "")):
        rows = "03/02/2026,A,{0}12.00\n03/02/2026,B,{0}7.00\n03/06/2026,A,{1}3.00".format(*signs)
        got = csv_rows("Date,Description,Amount\n" + rows, is_card=True)
        assert [r[1] for r in got] == [-1200, -700, 300]


def test_csv_card_without_signs_goes_by_the_type() -> None:
    text = "Date,Name,Type,Amount\n03/02/2026,A,Purchase,12.00\n03/05/2026,B,Payment,50.00\n"
    assert [r[1] for r in csv_rows(text, is_card=True)] == [-1200, 5000]


# --- PDF -------------------------------------------------------------------------------------


def test_pdf_bank_statement_with_sections_and_running_balance() -> None:
    got = read_pdf(
        """
        Example Bank   Statement period December 5, 2025 through January 4, 2026
        Beginning balance on 12/05/2025 $100.00
        Deposits and other credits
        Date Description Amount
        12/31 Payroll Example Works 1,200.00 1,300.00
        Total deposits and other credits $1,200.00
        Withdrawals and other debits
        12/30 Corner Grocer 0042 12.50 1,287.50
        01/02 01/03 Transfer to 4000 1234 1234 1234 100.00 1,187.50
        01/03 Rounding 0.00 1,187.50
        01/04 Not exact 1.234,56
        01/04 Ending balance 1,187.50
        Daily ending balance
        12/31 1,300.00 01/04 1,187.50
        """
    )
    assert flat(got.rows) == [
        ("2025-12-31", 120000, "Payroll Example Works"),
        ("2025-12-30", -1250, "Corner Grocer 0042"),
        ("2026-01-02", -10000, "Transfer to 1234"),
    ]
    assert got.unread_lines == 2


def test_pdf_card_statement() -> None:
    got = read_pdf(
        """
        Example Card   Opening/Closing Date 01/20/26 - 02/19/26
        PAYMENTS AND OTHER CREDITS
        02/10 Payment received 50.00
        02/11 Corner Grocer refund -3.00
        PURCHASES
        01/25 01/26 NEW BALANCE SHOES 12.00
        02/01/26 HOTEL 2 NIGHTS @ 40.00 $80.00
        02/02 Adjusted 5.00 CR
        INTEREST CHARGED
        02/19 Interest on purchases 1.07
        TOTAL INTEREST FOR THIS PERIOD $1.07
        """,
        is_card=True,
    )
    assert flat(got.rows) == [
        ("2026-02-10", 5000, "Payment received"),
        ("2026-02-11", 300, "Corner Grocer refund"),
        ("2026-01-25", -1200, "NEW BALANCE SHOES"),
        ("2026-02-01", -8000, "HOTEL 2 NIGHTS @ 40.00"),
        ("2026-02-02", 500, "Adjusted"),
        ("2026-02-19", -107, "Interest on purchases"),
    ]
    assert got.unread_lines == 0


def test_pdf_signs_without_headings() -> None:
    signed = "2026-03-02 Corner Grocer -12.00\n2026-03-03 Payroll 1,200.00"
    assert [r.amount_minor for r in read_pdf(signed).rows] == [-1200, 120000]
    unsigned = "03/02/2026 Corner Grocer 12.00\n03/03/2026 Direct deposit 1,200.00"
    assert [r.amount_minor for r in read_pdf(unsigned).rows] == [-1200, 120000]


def test_pdf_year_without_a_period_is_the_latest_not_after_today() -> None:
    got = read_pdf("03/20 Corner Grocer 1.00\n03/21 Corner Grocer 2.00\n02/29 No such day 3.00")
    assert [r.occurred_on for r in got.rows] == [date(2026, 3, 20), date(2025, 3, 21)]
    assert got.unread_lines == 1


@pytest.mark.parametrize(
    "words",
    [
        "Statement closing date: 01/04/2026",
        "Statement Date January 4, 2026",
        "For the period 2025-12-05 to 2026-01-04",
        "Dec 5 - Jan 4, 2026",
        "Offer valid 01/01/2026 - 12/31/2026. 12/05/2025 thru 01/04/2026",
    ],
)
def test_pdf_year_from_the_closing_date(words: str) -> None:
    got = read_pdf(f"{words}\n12/31 Corner Grocer 1.00\n01/04 Corner Grocer 2.00")
    assert [r.occurred_on for r in got.rows] == [date(2025, 12, 31), date(2026, 1, 4)]


def test_pdf_table_drawn_column_by_column() -> None:
    cells = [("03/02/2026", "Corner Grocer", "-12.00"), ("03/03/2026", "Payroll", "9.00")]
    content = b"".join(
        show(x, 700 - 14 * row, cells[row][col])
        for col, x in enumerate((30, 120, 400))
        for row in range(2)
    )
    got = read("pdf", make_pdf(content), False, TODAY)
    assert flat(got.rows) == [
        ("2026-03-02", -1200, "Corner Grocer"),
        ("2026-03-03", 900, "Payroll"),
    ]


def test_pdf_shops_named_like_other_lines_are_kept() -> None:
    names = ["PAGE 1 BOOKS", "TOTAL WINE CELLAR", "NEW BALANCE 0042"]
    got = read_pdf(
        "\n".join(f"03/02/2026 {name} 5.00" for name in names) + "\n03/02/2026 Page 1 of 4"
    )
    assert ([r.description for r in got.rows], got.unread_lines) == (names, 0)


def test_pdf_line_with_no_amount_is_counted() -> None:
    got = read_pdf("03/02/2026 Corner Grocer 12.00\n03/03/2026 Wrapped to the next line\n14.00")
    assert (len(got.rows), got.unread_lines) == (1, 1)


# --- Limits and hostile files ----------------------------------------------------------------


@pytest.mark.parametrize(
    "line",
    [
        "1042 03/05 125.00",
        "1042* 03/05/2026 $125.00 1043 03/06/2026 $8.00",
        "#1042 * 03/05 1,125.00",
        "1042 125.00 03/05",
    ],
)
def test_pdf_check_table_lines_are_counted_as_unread(line: str) -> None:
    got = read_pdf(f"Checks\n03/02/2026 Corner Grocer 12.00\n{line}")
    assert (len(got.rows), got.unread_lines) == (1, 1)


def test_pdf_other_lines_that_start_with_a_number_are_not_counted() -> None:
    got = read_pdf(
        "03/02/2026 Corner Grocer 12.00\n2026 Year to date fees 4.00\n100 Main Street Suite 5"
    )
    assert got.unread_lines == 0


def test_file_size_limit() -> None:
    refused("csv", b"x" * (5 * 1024 * 1024 + 1), "5 MB")
    refused("pdf", b"x" * (5 * 1024 * 1024 + 1), "5 MB")


def test_row_limit_is_an_error_not_a_partial_import() -> None:
    head, row = b"Date,Description,Amount\n", b"03/02/2026,Corner Grocer,-1.00\n"
    assert len(read("csv", head + row * 1000, False, TODAY).rows) == 1000
    refused("csv", head + row * 1001, "1,000")
    refused("csv", head + row * 1000 + b"unreadable,x,y\n", "1,000")


def test_page_limit() -> None:
    one = page("03/02/2026 Corner Grocer 1.00")
    assert len(read("pdf", make_pdf(*[one] * 50), False, TODAY).rows) == 50
    refused("pdf", make_pdf(*[one] * 51), "50 pages")


def test_formula_cells_are_only_text() -> None:
    text = 'Date,Description,Amount\n03/02/2026,"=HYPERLINK(""x"")",-1.00\n03/02/2026,B,=1+1\n'
    got = read("csv", text.encode(), False, TODAY)
    assert (flat(got.rows), got.unread_lines) == ([("2026-03-02", -100, '=HYPERLINK("x")')], 1)


def test_nul_bytes() -> None:
    assert csv_rows(b"Da\0te,Description,Amount\n03/02/2026,Cor\0ner,-1.00\n") == [
        ("2026-03-02", -100, "Corner")
    ]


@pytest.mark.parametrize(
    "data",
    [b"", b"a,b,c\n1,2,3\n", bytes(range(256)) * 50, b"\x00\xff\xfe" * 9999, b"," * 4_000_000],
)
def test_csv_without_a_usable_header(data: bytes) -> None:
    refused("csv", data, "CSV")


def test_csv_with_a_header_and_nothing_else() -> None:
    refused("csv", b"Date,Description,Amount\n", "no transactions")


def test_broken_quotes_cannot_swallow_rows() -> None:
    head = b"Date,Description,Amount\n03/02/2026,A,-1.00\n"
    refused("csv", head + b'03/02/2026,"B,-1.00\n03/02/2026,C,-1.00\n', "quotation")
    refused("csv", head + b'03/02/2026,"' + b"B" * 200_000 + b'",-1.00\n', "quotation")


def test_encrypted_pdf() -> None:
    writer = PdfWriter(clone_from=PdfReader(BytesIO(make_pdf(page("03/02/2026 A 1.00")))))
    writer.encrypt("made-up", algorithm="RC4-128")
    out = BytesIO()
    writer.write(out)
    refused("pdf", out.getvalue(), "password")


def test_damaged_pdfs() -> None:
    whole = make_pdf(*[page("03/02/2026 Corner Grocer 1.00")] * 3)
    refused("pdf", whole[: len(whole) // 2], "damaged")
    for junk in (b"", b"not a pdf", b"%PDF-1.4\n%%EOF", os.urandom(20_000)):
        refused("pdf", junk, "damaged")


def test_a_damaged_page_is_not_skipped() -> None:
    whole = make_pdf(*[page("03/02/2026 Corner Grocer 1.00\n03/02/2026 Payroll 2.00")] * 3)
    stream = whole.index(b"stream\n", whole.index(b"13 0 obj")) + 7
    for at in (stream, stream + 2):
        refused("pdf", whole[:at] + bytes([whole[at] ^ 0xFF]) + whole[at + 1 :], "damaged")


def test_pdf_that_is_a_picture() -> None:
    refused("pdf", make_pdf(b"0 0 100 100 re f"), "picture")


def test_pdf_page_tree_loop() -> None:
    started = time.monotonic()
    refused("pdf", make_pdf(kids=b"2 0 R 2 0 R"), "PDF")
    assert time.monotonic() - started < statements.PDF_SECONDS


def test_decompression_bomb() -> None:
    bomb = zlib.compress(zlib.compress(b"\0" * 400_000_000, 9), 9)
    extra = b"50 0 obj <</Length %d/Filter[/FlateDecode/FlateDecode]>> stream\n" % len(bomb)
    pages = make_pdf(b"x", extra=extra + bomb + b"\nendstream endobj\n")
    refused("pdf", pages.replace(b"/Contents 11 0 R", b"/Contents 50 0 R"), "too much")


def test_a_slow_pdf_is_stopped(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(statements, "PDF_SECONDS", 1.0)
    slow = page("03/02/2026 Corner Grocer 1.00") * 60_000
    started = time.monotonic()
    refused("pdf", make_pdf(*[slow] * 20), "too long")
    assert time.monotonic() - started < 5


def gone(pid: int) -> bool:
    for _ in range(100):
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return True
        time.sleep(0.05)
    return False


@pytest.mark.parametrize("reads_input", [True, False])
def test_the_time_limit_kills_the_child_and_its_children(
    reads_input: bool, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    child = tmp_path / "child.py"
    child.write_text(
        "import os, sys, time\n"
        f"if {reads_input}: sys.stdin.buffer.read()\n"
        "other = os.fork()\n"
        f"open({str(tmp_path)!r} + ('/b' if other else '/a'), 'w').write(str(os.getpid()))\n"
        "while True: time.sleep(1)\n"
    )
    monkeypatch.setattr(statements, "PDF_CHILD", str(child))
    monkeypatch.setattr(statements, "PDF_SECONDS", 1.5)
    refused("pdf", b"x" * 1_000_000, "too long")
    pids = [int((tmp_path / name).read_text()) for name in "ab"]
    try:
        assert all(gone(pid) for pid in pids)
    finally:
        for pid in pids:
            if not gone(pid):
                os.kill(pid, signal.SIGKILL)


def test_the_cpu_limit(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    child = tmp_path / "child.py"
    real = Path(statements.PDF_CHILD).read_text().split("if __name__")[0]
    child.write_text(real + "\nCPU_SECONDS = 1\n_limit()\nwhile True: pass\n")
    monkeypatch.setattr(statements, "PDF_CHILD", str(child))
    started = time.monotonic()
    refused("pdf", b"x", "too long")
    assert time.monotonic() - started < statements.PDF_SECONDS / 2


def test_endless_or_cut_off_output_is_refused(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    child = tmp_path / "child.py"
    monkeypatch.setattr(statements, "PDF_CHILD", str(child))
    child.write_text("import sys\nwhile True: sys.stdout.write('x' * 65536)\n")
    started = time.monotonic()
    refused("pdf", b"x", "too much")
    assert time.monotonic() - started < statements.PDF_SECONDS / 2
    child.write_text("""print('{"text": "03/02/2026 Corner Grocer 1.00', end='')""")
    refused("pdf", b"x", "too much")


def test_the_child_sees_no_environment_and_cannot_write_files(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("DATABASE_URL", "secret")
    child = tmp_path / "child.py"
    real = Path(statements.PDF_CHILD).read_text().split("if __name__")[0]
    child.write_text(
        real + f"\nimport os\nFILE = {str(tmp_path / 'out')!r}\n"
        "_limit()\ntry:\n    open(FILE, 'w').write('x' * 9999)\n"
        "    wrote = 'wrote'\nexcept OSError:\n    wrote = 'refused'\n"
        "cpu = resource.getrlimit(resource.RLIMIT_CPU)[0]\n"
        "seen = 'DATABASE_URL' in os.environ\n"
        "print(json.dumps({'text': f'03/02/2026 {seen} {wrote} cpu {cpu} 1.00'}))\n"
    )
    monkeypatch.setattr(statements, "PDF_CHILD", str(child))
    [row] = read("pdf", b"x", False, TODAY).rows
    assert re.fullmatch(r"False refused cpu \d\d", row.description)


@pytest.mark.parametrize(
    "line",
    [
        "03/02 " + "1,111" * 60,
        "03/02 " + "1,111," * 100_000,
        "03/02 " + "- $ " * 100_000,
        "03/02 " + "4 " * 200_000 + "x",
        "03/02 " + "12.00 " * 100_000 + "x",
        "Statement closing " * 50_000,
        "1 - January 4, " * 50_000,
        " " * 1_000_000 + "x",
    ],
)
def test_hostile_lines_take_linear_time(line: str, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(statements, "_pdf_text", lambda data: line)
    started = time.monotonic()
    refused("pdf", b"", "no transactions")
    statements._clean(line)
    normalise(line)
    assert time.monotonic() - started < 2


def test_many_hostile_lines(monkeypatch: pytest.MonkeyPatch) -> None:
    text = ("03/02 " + "1,111,111," * 28 + "\n") * 12_000
    monkeypatch.setattr(statements, "_pdf_text", lambda data: text)
    started = time.monotonic()
    refused("pdf", b"", "1,000")
    assert time.monotonic() - started < 2


# --- Text inside form XObjects (layout mode does not look there) ------------------------------


def make_form_pdf(
    direct: bytes, forms: dict[int, tuple[bytes, list[int]]], resources: bool = True
) -> bytes:
    """One page that draws `direct`, then the first of `forms`. A form is its content and the
    forms it can draw; they are named /X<object number>, listed in indirect dictionaries."""

    def named(numbers: list[int]) -> bytes:
        return b"".join(b"/X%d %d 0 R" % (n, n) for n in numbers)

    first = next(iter(forms))
    out = [
        b"%%PDF-1.4\n1 0 obj <</Type/Catalog/Pages 2 0 R>> endobj\n"
        b"2 0 obj <</Type/Pages/Count 1/Kids[10 0 R]>> endobj\n"
        b"3 0 obj <</Type/Font/Subtype/Type1/BaseFont/Courier>> endobj\n"
        b"4 0 obj <<%s>> endobj\n" % named([first]),
        b"10 0 obj <</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 11 0 R"
        b"/Resources<</Font<</F1 3 0 R>>/XObject 4 0 R>>>> endobj\n",
    ]
    content = direct + b"/X%d Do\n" % first
    out.append(b"11 0 obj <</Length %d>> stream\n%s\nendstream endobj\n" % (len(content), content))
    for number, (body, inner) in forms.items():
        own = b"/Resources<</Font<</F1 3 0 R>>/XObject<<%s>>>>" % named(inner)
        out.append(
            b"%d 0 obj <</Type/XObject/Subtype/Form/BBox[0 0 612 792]%s/Length %d>> stream\n"
            b"%s\nendstream endobj\n" % (number, own if resources else b"", len(body), body)
        )
    out.append(b"trailer <</Root 1 0 R/Size 200>>\nstartxref\n0\n%%EOF\n")
    return b"".join(out)


DIRECT = show(30, 750, "03/02/2026 Direct Shop 1.00")
IN_ROWS = show(30, 700, "03/03/2026 Form Shop 2.00") + show(30, 688, "03/04/2026 Form Cafe 3.00")


@pytest.mark.parametrize(
    "forms",
    [{20: (IN_ROWS, [])}, {20: (b"/X21 Do", [21]), 21: (IN_ROWS, [])}],
    ids=["one", "nested"],
)
def test_pdf_rows_inside_a_form_are_read(forms: dict[int, tuple[bytes, list[int]]]) -> None:
    got = read("pdf", make_form_pdf(DIRECT, forms), False, TODAY)
    assert [r.amount_minor for r in got.rows] == [-100, -200, -300]
    assert got.unread_lines == 0


@pytest.mark.parametrize(
    "body",
    [
        # drawn column by column
        show(30, 700, "03/03/2026")
        + show(30, 688, "03/04/2026")
        + show(100, 700, "Form Shop")
        + show(400, 700, "2.00"),
        # the amount drawn before its date
        show(400, 700, "2.00") + show(30, 700, "03/03/2026 Form Shop"),
        # the description, then a store number, drawn before the date
        show(100, 700, "Form Shop") + show(30, 700, "03/03/2026") + show(400, 700, "2.00"),
        show(100, 700, "Shop 0042") + show(30, 700, "03/03/2026") + show(400, 700, "2.00"),
    ],
    ids=["columns", "amount-first", "words-first", "number-first"],
)
def test_pdf_form_text_that_comes_out_in_pieces_is_refused(body: bytes) -> None:
    refused("pdf", make_form_pdf(DIRECT, {20: (body, [])}), "cannot be read")


def test_pdf_form_text_that_would_be_skipped_is_refused() -> None:
    refused("pdf", make_form_pdf(DIRECT, {20: (IN_ROWS, [])}, resources=False), "cannot be read")
    cycle = {20: (IN_ROWS + b"/X20 Do", [20])}
    refused("pdf", make_form_pdf(DIRECT, cycle), "cannot be read")


def test_pdf_form_without_text_changes_nothing() -> None:
    logo: dict[int, tuple[bytes, list[int]]] = {20: (b"0 0 10 10 re f", [])}
    got = read("pdf", make_form_pdf(DIRECT, logo), False, TODAY)
    assert [r.amount_minor for r in got.rows] == [-100]


# --- Card numbers with other separators -------------------------------------------------------


@pytest.mark.parametrize(
    "number",
    [
        "4111 - 1111 - 1111 - 1234",
        "4111.1111.1111.1234",
        "4111/1111/1111/1234",
        "4111_1111_1111_1234",
        "4111*1111*1111*1234",
        "4111 . 1111 . 1111 . 1234",
        "3711.111111.11234",
        "4111--1111--1111--1234",
    ],
)
def test_card_numbers_with_other_separators_are_cut(number: str) -> None:
    assert statements._clean(f"PAY {number} OK") == "PAY 1234 OK"


@pytest.mark.parametrize(
    "text",
    [
        "PAID 03/02/2026 1234.56",
        "03/02/2026 - 03/31/2026",
        "2026.03.02 2026.03.31",
        "1,234.56 / 2,345.67 / 3,456.78",
        "REF 123456 - 789012",
        "INV 2026/000123/45",
        "TEL 800.555.0100 ID 4455.66",
        "ORDER 112-1234567.1234567",
    ],
)
def test_dates_amounts_and_references_are_left_alone(text: str) -> None:
    assert statements._clean(text) == text


@pytest.mark.parametrize("day", ["0001-01-01", "9999-12-31"])
def test_a_date_far_outside_is_unread(day: str) -> None:
    got = read(
        "csv", f"Date,Description,Amount\n{day},A,1.00\n03/02/2026,B,1.00\n".encode(), False, TODAY
    )
    assert (len(got.rows), got.unread_lines) == (1, 1)
