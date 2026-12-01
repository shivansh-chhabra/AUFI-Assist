"""Serves guideline files for the source-preview modal. Looks only inside AUFI_KB_DOCS_DIR."""
import re
from functools import lru_cache
from pathlib import Path
from typing import Optional

from . import config

MAX_PAGES = 12   # a preview never extracts more than this many pages at once


def document_path(filename: str) -> Optional[Path]:
    """Safe lookup: bare filenames only, must exist inside the guideline folder."""
    if not filename or filename != Path(filename).name:
        return None
    p = (config.KB_DOCS_DIR / filename).resolve()
    if config.KB_DOCS_DIR.resolve() not in p.parents or not p.is_file():
        return None
    return p


def parse_pages(spec: Optional[str]) -> list[int]:
    """'3-5', '14,16' or '31-32,40' -> [3, 4, 5], [14, 16], ... (1-based, sorted, capped)."""
    pages: set[int] = set()
    for part in re.split(r"[,\s]+", spec or ""):
        m = re.fullmatch(r"(\d{1,4})(?:-(\d{1,4}))?", part)
        if not m:
            continue
        a = int(m.group(1))
        b = int(m.group(2) or a)
        pages.update(range(min(a, b), min(max(a, b), min(a, b) + MAX_PAGES - 1) + 1))
    return sorted(p for p in pages if p >= 1)[:MAX_PAGES]


@lru_cache(maxsize=8)
def _reader(path: str, mtime: float):
    from pypdf import PdfReader
    return PdfReader(path)


@lru_cache(maxsize=256)
def _page_text(path: str, mtime: float, page: int) -> str:
    r = _reader(path, mtime)
    return (r.pages[page - 1].extract_text() or "") if 1 <= page <= len(r.pages) else ""


def document_text(filename: str, pages: Optional[list[int]] = None) -> Optional[dict]:
    """{"text", "pages", "pageCount", "sections": [{"page", "text"}]} for a guideline file, or None if it is not there.

    With `pages` only those pages are read, which takes a fraction of a second even for a large PDF
    (reading every page of a 300-page guideline on each click is what used to make the preview hang).
    Without it the whole file is read, as before."""
    p = document_path(filename)
    if p is None:
        return None
    if p.suffix.lower() != ".pdf":
        return {"text": p.read_text(encoding="utf-8", errors="replace"), "pages": [], "pageCount": None, "sections": []}
    mtime = p.stat().st_mtime
    count = len(_reader(str(p), mtime).pages)
    wanted = [n for n in (pages or range(1, count + 1)) if 1 <= n <= count]
    sections = [{"page": n, "text": _page_text(str(p), mtime, n)} for n in wanted]
    return {"text": "\n\n".join(s["text"] for s in sections), "pages": wanted if pages else [],
            "pageCount": count, "sections": sections if pages else []}
