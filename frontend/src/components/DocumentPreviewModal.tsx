import { useEffect, useRef, useState } from 'react';
import FileTypeBadge from './FileTypeBadge';
import { IconDownload, IconX } from './Icons';
import { API_URL, USE_MOCK_DATA } from '../config';

interface DocumentPreviewModalProps {
  /** The guideline source filename, e.g. "dengue_guidelines.pdf". */
  filename: string;
  /** Where the cited passage is, e.g. "pp. 3-4"; used to open the PDF at that page. */
  location?: string;
  /** The specific chunk of text that was cited, if any — gets highlighted and scrolled to. */
  highlight?: string;
  onClose: () => void;
}

interface PageText {
  page: number;
  text: string;
}

const LOAD_TIMEOUT_MS = 20000;

/** Page numbers named in a location such as "pp. 3-4", "p.16", "§4.2 p.20" or "pp.14,16". */
function citedPages(location?: string): number[] {
  const m = /\bpp?\.\s*(\d+(?:\s*[-–,]\s*\d+)*)/i.exec(location ?? '');
  if (!m) return [];
  const out = new Set<number>();
  for (const part of m[1].split(',')) {
    const r = part.split(/[-–]/).map((x) => parseInt(x, 10)).filter((n) => !Number.isNaN(n));
    if (r.length === 1) out.add(r[0]);
    if (r.length === 2) for (let n = Math.min(...r); n <= Math.min(Math.max(...r), Math.min(...r) + 5); n++) out.add(n);
  }
  return [...out].sort((x, y) => x - y);
}

/** A regex that finds `needle` in `text` however the whitespace is wrapped. */
function flexibleMatch(text: string, needle: string): RegExpExecArray | null {
  const words = needle.split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (words.length < 4) return null;
  try {
    return new RegExp(words.join('\\s+'), 'i').exec(text);
  } catch {
    return null;
  }
}

const paras = (text: string) => text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);

export default function DocumentPreviewModal({ filename, location, highlight, onClose }: DocumentPreviewModalProps) {
  const [sections, setSections] = useState<PageText[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const highlightRef = useRef<HTMLElement>(null);
  const cited = citedPages(location);
  const page = cited[0];
  const citedKey = cited.join(',');

  useEffect(() => {
    const ctrl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, LOAD_TIMEOUT_MS);
    setSections(null);
    setError(null);

    // Demo mode has no document server: show the cited passage itself.
    if (USE_MOCK_DATA) {
      clearTimeout(timer);
      setSections([{ page: page ?? 0, text: highlight ?? '' }]);
      return;
    }

    // Read only the cited pages and the page on either side (printed page numbers can differ from
    // PDF page numbers by a page or two). Without a page number, read the whole file.
    const qs = cited.length ? `?pages=${Math.max(1, cited[0] - 1)}-${cited[cited.length - 1] + 1}` : '';
    fetch(`${API_URL}/kb-docs/${encodeURIComponent(filename)}/content${qs}`, { signal: ctrl.signal })
      .then((res) => {
        if (res.status === 404) throw new Error('NOT_IN_FOLDER');
        if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
        return res.json();
      })
      .then((data) => {
        const secs: PageText[] = data.sections?.length ? data.sections : [{ page: 0, text: data.text ?? '' }];
        setSections(secs);
      })
      .catch((err) => {
        if (ctrl.signal.aborted && !timedOut) return; // closed or changed source: nothing to show
        setError(timedOut ? 'TIMEOUT' : String(err));
      })
      .finally(() => clearTimeout(timer));

    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filename, highlight, citedKey]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (sections != null) {
      // Wait a tick for the highlighted <mark> (if any) to be in the DOM.
      const handle = setTimeout(() => {
        highlightRef.current?.scrollIntoView({ behavior: 'auto', block: 'center' });
      }, 30);
      return () => clearTimeout(handle);
    }
  }, [sections]);

  const renderBody = () => {
    if (error) {
      return (
        <div className="doc-preview__empty">
          {error.includes('NOT_IN_FOLDER')
            ? `This guideline file (${filename}) is not in the app's guideline folder, so it can't be shown here. Copy the PDF into backend/data/guidelines with exactly this name.`
            : error === 'TIMEOUT'
              ? "This is taking too long to load. Use “Open PDF” above to read the cited page directly."
              : `Couldn't load this document: ${error}. You can still use “Open PDF” above.`}
        </div>
      );
    }
    if (sections == null) {
      return <div className="doc-preview__empty">Loading the cited page…</div>;
    }
    if (!sections.some((s) => s.text.trim())) {
      return <div className="doc-preview__empty">No extractable text found here. Use “Open PDF” above to read it.</div>;
    }

    const needle = highlight ? highlight.replace(/\s+/g, ' ').trim() : '';
    let found = false;
    const blocks = sections.map((s) => {
      const m = !found && needle.length > 20 ? flexibleMatch(s.text, needle) : null;
      if (m) found = true;
      const isCited = cited.length === 0 || cited.includes(s.page);
      return (
        <section key={s.page} className={`doc-page${isCited ? ' doc-page--cited' : ''}`}>
          {s.page > 0 && (
            <div className="doc-page__label">
              Page {s.page}
              {cited.length > 0 && isCited ? ' (cited)' : ''}
            </div>
          )}
          {m ? (
            <>
              {paras(s.text.slice(0, m.index)).map((p, i) => <p key={`b${i}`}>{p}</p>)}
              <p>
                <mark ref={highlightRef} className="doc-preview__highlight">{m[0]}</mark>
              </p>
              {paras(s.text.slice(m.index + m[0].length)).map((p, i) => <p key={`a${i}`}>{p}</p>)}
            </>
          ) : (
            paras(s.text).map((p, i) => <p key={i}>{p}</p>)
          )}
        </section>
      );
    });

    return (
      <>
        {highlight && !found && (
          <div className="doc-preview__no-match">
            Couldn't pinpoint the exact cited passage in the extracted text. The page{sections.length > 1 ? 's' : ''} it comes from {sections.length > 1 ? 'are' : 'is'} shown below.
          </div>
        )}
        {blocks}
      </>
    );
  };

  return (
    <div className="search-overlay" role="dialog" aria-modal="true" aria-label={`Preview of ${filename}`}>
      <div className="search-overlay__backdrop" onClick={onClose} />
      <div className="doc-preview__panel">
        <div className="doc-preview__header">
          <FileTypeBadge filename={filename} />
          <div className="doc-preview__title">{filename}</div>
          <a
            className="doc-preview__open"
            href={`${API_URL}/kb-docs/${encodeURIComponent(filename)}${page ? `#page=${page}` : ''}`}
            target="_blank"
            rel="noreferrer"
          >
            Open PDF{page ? ` at page ${page}` : ''}
          </a>
          <a
            className="doc-preview__action"
            href={`${API_URL}/kb-docs/${encodeURIComponent(filename)}`}
            download
            aria-label={`Download ${filename}`}
          >
            <IconDownload />
          </a>
          <button className="doc-preview__action" onClick={onClose} aria-label="Close preview">
            <IconX />
          </button>
        </div>
        <div className="doc-preview__body">{renderBody()}</div>
      </div>
    </div>
  );
}
