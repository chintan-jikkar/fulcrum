"""PDF text, read in a process of its own (docs/IMPORT.md, hostile files).

`app.statements` runs this file as a script, never as part of the API: the PDF arrives on stdin and
one JSON object leaves on stdout, {"text": ...} or {"error": ...}. No whole object means the reader
ran out of time or memory. With `-I` neither the environment nor this directory is on the import
path, so nothing here may import `app`; `pypdf` is found because the interpreter is the venv's own.
"""

import contextlib
import json
import logging.handlers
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


def _page(page: "PageObject") -> str:
    # Layout mode keeps a table row on one line even when the PDF draws column by column. It does
    # not look inside form objects and fails on some fonts; plain mode covers those.
    from pypdf.errors import LimitReachedError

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
    except Exception:
        return {"error": "damaged"}
    if repairs.buffer:
        return {"error": "damaged"}
    return {"text": text} if text.strip() else {"error": "picture"}


if __name__ == "__main__":
    _limit()
    sys.stdout.write(json.dumps(_read(sys.stdin.buffer.read())))
