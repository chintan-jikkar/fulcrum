"""PDF text, read in a process of its own (docs/IMPORT.md, hostile files).

`app.statements` runs this file as a script, never as part of the API: the PDF arrives on stdin and
one JSON object leaves on stdout, {"text": ...} or {"error": ...}. No whole object means the reader
ran out of time or memory. With `-I` neither the environment nor this directory is on the import
path, so nothing here may import `app`; `pypdf` is found because the interpreter is the venv's own.
"""

import contextlib
import json
import logging.handlers
import re
import resource
import sys
from io import BytesIO
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from pypdf import PageObject

MAX_PAGES = 50
CPU_SECONDS = 15
MEMORY_BYTES = 512 * 1024 * 1024


def _limit() -> None:
    for what, most in (
        (resource.RLIMIT_CPU, CPU_SECONDS),
        (resource.RLIMIT_AS, MEMORY_BYTES),
        (resource.RLIMIT_FSIZE, 0),
    ):
        # macOS refuses RLIMIT_AS; production is Linux, which enforces it.
        with contextlib.suppress(ValueError, OSError):
            resource.setrlimit(what, (most, most))


# In a page's text made from forms, the signs that a table came out in pieces, which the reader
# would pass over without a word: a date on its own, an amount before its date, or a date run onto
# the end of whatever was drawn before it.
_DAY = r"(?:\d{4}-\d\d-\d\d|\d{1,2}/\d{1,2}(?:/\d\d(?:\d\d)?)?)"
_PIECES = re.compile(
    rf"^[ \t]*(?:{_DAY}(?:[ \t]+{_DAY})?[ \t]*$|\(?-?\$?-?[\d,]*\.\d\d.*?{_DAY})"
    rf"|(?:[A-Za-z]|\.\d\d){_DAY}|\d{{3}}/\d\d?/\d\d",
    re.ASCII | re.MULTILINE,
)


class _Unreadable(Exception):
    pass


def _forms_with_text(page: "PageObject") -> bool:
    """Whether the page, or a form inside it at any depth, can draw a form that holds text."""
    found, seen, todo = False, set(), [page]
    while todo:
        resources = todo.pop().get("/Resources")
        xobjects = resources.get_object().get("/XObject") if resources else None
        for ref in xobjects.get_object().values() if xobjects else ():
            form = ref.get_object()
            if form.get("/Subtype") != "/Form" or id(form) in seen:
                continue
            seen.add(id(form))
            todo.append(form)
            if re.search(rb"\bBT\b", form.get_data()):
                if "/Resources" not in form:  # pypdf reads nothing from it
                    raise _Unreadable
                found = True
    return found


def _page(page: "PageObject") -> str:
    # Layout mode keeps a table row on one line even when the PDF draws column by column. It does
    # not look inside form objects and fails on some fonts; plain mode covers those.
    from pypdf.errors import LimitReachedError

    if _forms_with_text(page):
        # Plain mode goes into forms, and only warns when it has to leave one out.
        skipped = logging.handlers.BufferingHandler(capacity=sys.maxsize)
        log = logging.getLogger("pypdf._page")
        log.addHandler(skipped)
        try:
            text = page.extract_text()
        finally:
            log.removeHandler(skipped)
        if skipped.buffer or _PIECES.search(text):
            raise _Unreadable
        return text
    try:
        text = page.extract_text(extraction_mode="layout", layout_mode_space_vertically=False)
    except (MemoryError, LimitReachedError):
        raise
    except Exception:
        text = ""
    return text if text.strip() else page.extract_text()


def _read(data: bytes) -> dict[str, str]:
    from pypdf import PdfReader
    from pypdf.errors import LimitReachedError

    # pypdf repairs a cut-off file and returns what is left; half a statement must not pass.
    if b"%%EOF" not in data[-1024:]:
        return {"error": "damaged"}
    # The same for a damaged stream: pypdf keeps what it could unpack and only logs a warning.
    # ponytail: a stream that unpacks but fails its checksum is not logged, so it passes; checking
    # that means unpacking every stream ourselves.
    repairs = logging.handlers.BufferingHandler(capacity=sys.maxsize)  # never flushes
    logging.getLogger("pypdf.filters").addHandler(repairs)
    try:
        reader = PdfReader(BytesIO(data))
        if reader.is_encrypted:
            return {"error": "encrypted"}
        if len(reader.pages) > MAX_PAGES:
            return {"error": "pages"}
        if not reader.pages:
            return {"error": "damaged"}
        text = "\n".join(map(_page, reader.pages))
    except (MemoryError, LimitReachedError):
        raise
    except _Unreadable:
        return {"error": "layout"}
    except Exception:
        return {"error": "damaged"}
    if repairs.buffer:
        return {"error": "damaged"}
    return {"text": text} if text.strip() else {"error": "picture"}


if __name__ == "__main__":
    _limit()
    sys.stdout.write(json.dumps(_read(sys.stdin.buffer.read())))
