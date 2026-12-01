"""Source preview: reading only the cited pages of a guideline PDF."""
import time

import pytest
from reportlab.pdfgen import canvas

from app import config, kb_files


@pytest.fixture
def pdf_dir(tmp_path, monkeypatch):
    path = tmp_path / "big.pdf"
    c = canvas.Canvas(str(path))
    for n in range(1, 301):                       # a 300-page guideline
        c.drawString(72, 750, f"Marker for page {n}. NS1 antigen in the first five days.")
        c.showPage()
    c.save()
    monkeypatch.setattr(config, "KB_DOCS_DIR", tmp_path)
    kb_files._reader.cache_clear(); kb_files._page_text.cache_clear()
    return tmp_path


def test_parse_pages():
    assert kb_files.parse_pages("3-5") == [3, 4, 5]
    assert kb_files.parse_pages("14,16") == [14, 16]
    assert kb_files.parse_pages("31-32,40") == [31, 32, 40]
    assert len(kb_files.parse_pages("1-900")) == kb_files.MAX_PAGES      # capped
    assert kb_files.parse_pages("abc") == [] and kb_files.parse_pages(None) == []


def test_only_the_requested_pages_are_read_and_fast(pdf_dir):
    t0 = time.perf_counter()
    d = kb_files.document_text("big.pdf", kb_files.parse_pages("149-151"))
    assert d["pageCount"] == 300 and d["pages"] == [149, 150, 151]
    assert [s["page"] for s in d["sections"]] == [149, 150, 151]
    assert "Marker for page 150" in d["text"] and "Marker for page 152" not in d["text"]
    assert time.perf_counter() - t0 < 5


def test_out_of_range_pages_are_ignored_and_unsafe_names_rejected(pdf_dir):
    assert kb_files.document_text("big.pdf", [299, 300, 305])["pages"] == [299, 300]
    assert kb_files.document_text("nope.pdf") is None
    assert kb_files.document_text("../big.pdf") is None


def test_without_pages_the_whole_file_is_still_returned(pdf_dir):
    d = kb_files.document_text("big.pdf")
    assert "Marker for page 1." in d["text"] and "Marker for page 300" in d["text"] and d["sections"] == []


def test_route_reads_only_cited_pages(pdf_dir):
    pytest.importorskip("fastapi")
    from fastapi.testclient import TestClient
    from app.main import app
    c = TestClient(app)
    d = c.get("/kb-docs/big.pdf/content", params={"pages": "10-11"}).json()
    assert d["pages"] == [10, 11] and "Marker for page 12" not in d["text"]
    assert c.get("/kb-docs/nope.pdf/content").status_code == 404
