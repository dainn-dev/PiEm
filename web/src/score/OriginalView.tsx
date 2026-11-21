import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { loadPdfJs } from './pdf';
import { scoreFileKind } from './scoreFiles';
import { t } from '../i18n';

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 3;
const ZOOM_STEP = 1.25;

/** Bản gốc người dùng đưa vào OMR: PDF (pdf.js, mọi trang xếp dọc) hoặc ảnh. Zoom 1 = vừa chiều rộng khung. */
export function OriginalView({ file }: { file: File | null }) {
  const kind = file ? scoreFileKind(file.name) : null;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(0);

  // Chiều rộng nội dung của khung cuộn (trừ lề) — trang PDF/ảnh vừa đúng bề ngang này ở zoom 1.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setWidth(Math.max(100, el.clientWidth - 24)));
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  const goTo = useCallback((n: number) => {
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-page="${n}"]`);
    el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, []);

  // Trang đang xem = trang có phần trên gần mép trên khung nhất.
  const onScroll = useCallback(() => {
    const sc = scrollRef.current;
    if (!sc) return;
    const top = sc.getBoundingClientRect().top + sc.clientHeight * 0.3;
    let current = 1;
    for (const el of sc.querySelectorAll<HTMLElement>('[data-page]')) {
      if (el.getBoundingClientRect().top <= top) current = Number(el.dataset.page);
    }
    setPage(current);
  }, []);

  const pageWidth = Math.round(width * zoom);

  return (
    <div className="orig">
      <div className="pane-tools">
        <span className="pane-title">
          {t('Bản gốc')}
          {file ? ` · ${file.name}` : ''}
        </span>
        {kind === 'pdf' && pages > 0 && (
          <span className="pane-group">
            <button type="button" className="btn tiny" disabled={page <= 1} onClick={() => goTo(page - 1)} title={t('Trang trước')}>
              ‹
            </button>
            <span className="pane-page">
              Trang {page}/{pages}
            </span>
            <button
              type="button"
              className="btn tiny"
              disabled={page >= pages}
              onClick={() => goTo(page + 1)}
              title={t('Trang sau')}
            >
              ›
            </button>
          </span>
        )}
        {file && <ZoomControls zoom={zoom} onZoom={setZoom} />}
      </div>
      <div ref={scrollRef} className="pane-scroll paper-bg" onScroll={onScroll}>
        {!file ? (
          <div className="pane-msg">{t('Không có bản gốc (bài mở từ file MusicXML)')}</div>
        ) : kind === 'pdf' ? (
          <PdfPages file={file} width={pageWidth} onPages={setPages} />
        ) : (
          <ImageOriginal file={file} width={pageWidth} />
        )}
      </div>
    </div>
  );
}

export function ZoomControls({ zoom, onZoom }: { zoom: number; onZoom: (z: number) => void }) {
  const clamp = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
  return (
    <span className="pane-group">
      <button type="button" className="btn tiny" title={t('Thu nhỏ')} onClick={() => onZoom(clamp(zoom / ZOOM_STEP))}>
        −
      </button>
      <button
        type="button"
        className={`btn tiny${zoom === 1 ? ' active' : ''}`}
        title={t('Vừa chiều rộng')}
        onClick={() => onZoom(1)}
      >
        {Math.round(zoom * 100)}%
      </button>
      <button type="button" className="btn tiny" title={t('Phóng to')} onClick={() => onZoom(clamp(zoom * ZOOM_STEP))}>
        +
      </button>
    </span>
  );
}

function PdfPages({ file, width, onPages }: { file: File; width: number; onPages: (n: number) => void }) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canvases = useRef<(HTMLCanvasElement | null)[]>([]);

  useEffect(() => {
    let cancelled = false;
    let task: PDFDocumentLoadingTask | null = null;
    setDoc(null);
    setError(null);
    (async () => {
      const pdfjs = await loadPdfJs();
      // pdf.js chuyển (transfer) buffer sang worker → đưa bản sao, không đụng dữ liệu của File.
      const data = new Uint8Array(await file.arrayBuffer());
      if (cancelled) return;
      task = pdfjs.getDocument({ data });
      const d = await task.promise;
      if (cancelled) return;
      setDoc(d);
      onPages(d.numPages);
    })().catch((err) => !cancelled && setError(t('Không đọc được PDF: {e}', { e: err instanceof Error ? err.message : String(err) })));
    return () => {
      cancelled = true;
      void task?.destroy(); // huỷ cả worker của tài liệu
    };
  }, [file, onPages]);

  // Vẽ lần lượt từng trang ở đúng bề ngang × devicePixelRatio; đổi cỡ thì huỷ lượt vẽ cũ.
  useEffect(() => {
    if (!doc || width <= 0) return;
    let cancelled = false;
    let task: RenderTask | null = null;
    (async () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      for (let n = 1; n <= doc.numPages && !cancelled; n++) {
        const page = await doc.getPage(n);
        const canvas = canvases.current[n - 1];
        if (cancelled || !canvas) return;
        const base = page.getViewport({ scale: 1 });
        const scale = width / base.width;
        const viewport = page.getViewport({ scale: scale * dpr });
        // Vẽ vào canvas tạm rồi chép sang, để trang cũ không bị xoá trắng trong lúc vẽ lại.
        const off = document.createElement('canvas');
        off.width = Math.floor(viewport.width);
        off.height = Math.floor(viewport.height);
        task = page.render({ canvas: off, viewport });
        await task.promise;
        if (cancelled) return;
        canvas.width = off.width;
        canvas.height = off.height;
        canvas.style.width = `${Math.floor(base.width * scale)}px`;
        canvas.style.height = `${Math.floor(base.height * scale)}px`;
        canvas.getContext('2d')?.drawImage(off, 0, 0);
      }
    })().catch((err) => {
      if (!cancelled && (err as { name?: string })?.name !== 'RenderingCancelledException') {
        setError(t('Không vẽ được PDF: {e}', { e: err instanceof Error ? err.message : String(err) }));
      }
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, width]);

  if (error) return <div className="pane-msg error">{error}</div>;
  if (!doc) return <div className="pane-msg">{t('Đang mở PDF…')}</div>;
  return (
    <div className="pdf-pages">
      {Array.from({ length: doc.numPages }, (_, i) => (
        <div key={i} className="pdf-page" data-page={i + 1}>
          <canvas
            ref={(el) => {
              canvases.current[i] = el;
            }}
            style={{ width, height: Math.round(width * 1.414) }}
          />
        </div>
      ))}
    </div>
  );
}

function ImageOriginal({ file, width }: { file: File; width: number }) {
  const url = useMemo(() => URL.createObjectURL(file), [file]);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  if (failed) {
    return (
      <div className="pane-msg">
        {t('Trình duyệt không hiển thị được ảnh này{tiff}. Bản nhận dạng vẫn dùng được.', { tiff: /\.tiff?$/i.test(file.name) ? ' (TIFF)' : '' })}
      </div>
    );
  }
  return (
    <div className="pdf-pages">
      <div className="pdf-page" data-page={1}>
        <img src={url} alt={file.name} style={{ width }} onError={() => setFailed(true)} />
      </div>
    </div>
  );
}
