"""A small .xlsx writer (D-104): zip of XML parts, standard library only.

A cell is a str, int, bool, Decimal, date, datetime (aware), Cents or None. Text is written as
an inline string, so a spreadsheet never runs it as a formula. Money is Cents: its number text
is made from the integer, never through a float.
"""

import io
import re
import zipfile
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal
from xml.sax.saxutils import escape, quoteattr

MAX_CELL = 32_767  # characters, counted by Excel in UTF-16 units


class Cents(int):
    """Money in minor units, shown with two decimals."""


Cell = str | int | Decimal | date | None


@dataclass
class Sheet:
    name: str  # up to 31 characters, none of []:*?/\
    headers: Sequence[str]
    rows: Sequence[Sequence[Cell]]


# Cell styles, by their position in <cellXfs> below.
PLAIN, BOLD, MONEY, DATE, DATETIME = range(5)

# What XML 1.0 cannot hold, surrogates included.
_FORBIDDEN = re.compile("[^\t\n\r\x20-\ud7ff\ue000-�\U00010000-\U0010ffff]")
# Excel reads _x0041_ in a string as "A", so a literal one has its underscore escaped.
_ESCAPE_LIKE = re.compile(r"_(?=x[0-9a-fA-F]{4}_)")
_EPOCH = date(1899, 12, 30)
_FIRST_SERIAL = date(1900, 3, 1)  # before this Excel's calendar has a day that never was


def _clean(value: str) -> str:
    value = _ESCAPE_LIKE.sub("_x005F_", _FORBIDDEN.sub("", value))
    if len(value) * 2 > MAX_CELL:
        units = value.encode("utf-16-le")[: MAX_CELL * 2]
        value = units.decode("utf-16-le", "ignore")  # drops half a surrogate pair at the cut
    return value


def _text(value: str, style: int = PLAIN) -> str:
    body = escape(_clean(value), {"\r": "&#13;"})
    return f'<c s="{style}" t="inlineStr"><is><t xml:space="preserve">{body}</t></is></c>'


def _number(text: str, style: int = PLAIN) -> str:
    return f'<c s="{style}"><v>{text}</v></c>'


def _cell(value: Cell) -> str:
    if value is None:
        return "<c/>"
    if isinstance(value, str):
        return _text(value)
    if isinstance(value, Cents):
        whole, part = divmod(abs(value), 100)
        return _number(f"{'-' if value < 0 else ''}{whole}.{part:02d}", MONEY)
    if isinstance(value, bool):
        return _text("yes" if value else "no")
    if isinstance(value, int | Decimal):
        return _number(str(value))
    day = value.astimezone(UTC).date() if isinstance(value, datetime) else value
    if day < _FIRST_SERIAL:
        return _text(value.isoformat())
    days = (day - _EPOCH).days
    if isinstance(value, datetime):
        t = value.astimezone(UTC)
        seconds = t.hour * 3600 + t.minute * 60 + t.second
        return _number(f"{days + seconds / 86400:.10f}", DATETIME)  # a time, not money
    return _number(str(days), DATE)


def _width(sheet: Sheet, column: int) -> int:
    def shown(value: Cell) -> int:
        if isinstance(value, datetime):
            return 16
        if isinstance(value, date):
            return 11
        if isinstance(value, Cents):
            return len(f"{abs(value) // 100:,}") + 4
        return 0 if value is None else len(str(value)[:60])

    longest = max((shown(row[column]) for row in sheet.rows), default=0)
    return min(max(longest, len(sheet.headers[column])) + 2, 60)


_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
_PACKAGE = "http://schemas.openxmlformats.org/package/2006"
_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml"
_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'

_STYLES = (
    f'{_HEAD}<styleSheet xmlns="{_NS}">'
    '<numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/>'
    '<numFmt numFmtId="165" formatCode="yyyy-mm-dd hh:mm"/></numFmts>'
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>'
    '<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
    '<fills count="2"><fill><patternFill patternType="none"/></fill>'
    '<fill><patternFill patternType="gray125"/></fill></fills>'
    '<borders count="1"><border/></borders>'
    '<cellStyleXfs count="1"><xf/></cellStyleXfs>'
    '<cellXfs count="5"><xf xfId="0"/>'
    '<xf xfId="0" fontId="1" applyFont="1"/>'
    '<xf xfId="0" numFmtId="4" applyNumberFormat="1"/>'  # 4 is #,##0.00
    '<xf xfId="0" numFmtId="164" applyNumberFormat="1"/>'
    '<xf xfId="0" numFmtId="165" applyNumberFormat="1"/></cellXfs>'
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
    "</styleSheet>"
)


def _sheet_xml(sheet: Sheet) -> str:
    cols = "".join(
        f'<col min="{i + 1}" max="{i + 1}" width="{_width(sheet, i)}" customWidth="1"/>'
        for i in range(len(sheet.headers))
    )
    head = "".join(_text(h, BOLD) for h in sheet.headers)
    body = "".join(f"<row>{''.join(map(_cell, row))}</row>" for row in sheet.rows)
    return (
        f'{_HEAD}<worksheet xmlns="{_NS}"><sheetViews><sheetView workbookViewId="0">'
        '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
        f"</sheetView></sheetViews><cols>{cols}</cols>"
        f"<sheetData><row>{head}</row>{body}</sheetData></worksheet>"
    )


def write(sheets: Sequence[Sheet]) -> bytes:
    numbers = range(1, len(sheets) + 1)
    overrides = "".join(
        f'<Override PartName="/xl/worksheets/sheet{n}.xml" ContentType="{_TYPE}.worksheet+xml"/>'
        for n in numbers
    )
    types = (
        f'{_HEAD}<Types xmlns="{_PACKAGE}/content-types">'
        '<Default Extension="rels" '
        'ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        f'<Override PartName="/xl/workbook.xml" ContentType="{_TYPE}.sheet.main+xml"/>'
        f'<Override PartName="/xl/styles.xml" ContentType="{_TYPE}.styles+xml"/>'
        f"{overrides}</Types>"
    )
    root = (
        f'{_HEAD}<Relationships xmlns="{_PACKAGE}/relationships">'
        f'<Relationship Id="rId1" Type="{_REL}/officeDocument" Target="xl/workbook.xml"/>'
        "</Relationships>"
    )
    listed = "".join(
        f'<sheet name={quoteattr(s.name)} sheetId="{n}" r:id="rId{n}"/>'
        for n, s in zip(numbers, sheets, strict=True)
    )
    workbook = (
        f'{_HEAD}<workbook xmlns="{_NS}" xmlns:r="{_REL}"><sheets>{listed}</sheets></workbook>'
    )
    links = "".join(
        f'<Relationship Id="rId{n}" Type="{_REL}/worksheet" Target="worksheets/sheet{n}.xml"/>'
        for n in numbers
    )
    links += f'<Relationship Id="rId{len(sheets) + 1}" Type="{_REL}/styles" Target="styles.xml"/>'
    rels = f'{_HEAD}<Relationships xmlns="{_PACKAGE}/relationships">{links}</Relationships>'

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", types)
        z.writestr("_rels/.rels", root)
        z.writestr("xl/workbook.xml", workbook)
        z.writestr("xl/_rels/workbook.xml.rels", rels)
        z.writestr("xl/styles.xml", _STYLES)
        for n, sheet in zip(numbers, sheets, strict=True):
            z.writestr(f"xl/worksheets/sheet{n}.xml", _sheet_xml(sheet))
    return buf.getvalue()
