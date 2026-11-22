// Xuất bài sáng tác: .piem, MIDI, MusicXML (.musicxml / .mxl), WAV (dựng offline), PDF (in SVG OSMD chế độ trang).
// Desktop chưa có hộp lưu tệp (không có plugin dialog) → tải về như web; WebView của Tauri tự hỏi nơi lưu.

import type { InstrumentRack } from '../audio/InstrumentRack';
import { renderToWav } from '../audio/renderWav';
import { compositionPlayOrder, compositionToMidi, compositionToMusicXml } from '../core/compose';
import { loadOsmd } from '../score/osmd';
import { t } from '../i18n';
import { compileComposition, findPart, hasBarMarks, withPianoVolume } from './model';
import { exportPiem, piemFileName } from './storage';
import type { Composition } from './types';

export type ExportKind = 'piem' | 'midi' | 'musicxml' | 'mxl' | 'wav' | 'pdf';

export const EXPORT_KINDS: readonly ExportKind[] = ['piem', 'midi', 'musicxml', 'mxl', 'wav', 'pdf'];

export interface ExportOptions {
  /** Chỉ các bè này (MusicXML / .mxl / PDF / MIDI / WAV). Mặc định: mọi bè. */
  partIds?: readonly string[];
  /** WAV: sampler piano đã nạp (dùng lại mẫu Salamander). */
  piano?: unknown;
  /** WAV: rack đang dùng (mẫu đã nạp + trộn từng bè). */
  rack?: InstrumentRack | null;
  /** PDF: chỉ dựng trang in, không mở hộp in (kiểm thử). */
  noPrint?: boolean;
}

export interface ExportResult {
  kind: ExportKind;
  fileName: string;
  /** null với PDF (mở hộp in, không có tệp). */
  blob: Blob | null;
  size: number;
  /** PDF: số trang A4 đã dựng. */
  pages?: number;
}

/** Tên tệp an toàn từ tên bài. */
export function safeFileName(title: string): string {
  const s = title
    .normalize('NFC')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return s || 'bai';
}

/** Bản sao bài chỉ gồm các bè được chọn (giữ đầu bài, đoạn, hợp âm). */
export function withParts(c: Composition, partIds?: readonly string[]): Composition {
  if (!partIds?.length) return c;
  const keep = new Set(partIds);
  const parts = c.parts.filter((p) => keep.has(p.id));
  return parts.length ? { ...c, parts } : c;
}

const EXT: Record<ExportKind, string> = {
  piem: '.piem',
  midi: '.mid',
  musicxml: '.musicxml',
  mxl: '.mxl',
  wav: '.wav',
  pdf: '.pdf',
};

/** Đuôi tệp theo loại xuất. */
export const exportExt = (kind: ExportKind): string => EXT[kind];

/** Dựng tệp xuất (PDF: mở hộp in, blob = null). Ném Error (đã dịch) nếu lỗi. */
export async function buildExport(c: Composition, kind: ExportKind, opts: ExportOptions = {}): Promise<ExportResult> {
  const sub = withParts(c, opts.partIds);
  const suffix = sub !== c && sub.parts.length === 1 ? ` - ${sub.parts[0].name}` : '';
  const base = safeFileName(c.title + suffix);
  let blob: Blob | null;
  let fileName = base + EXT[kind];
  switch (kind) {
    case 'piem':
      blob = await exportPiem(c);
      fileName = piemFileName(c);
      break;
    case 'midi': {
      const bytes = await compositionToMidi(sub);
      blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'audio/midi' });
      break;
    }
    case 'musicxml': {
      const xml = await compositionToMusicXml(sub);
      blob = new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' });
      break;
    }
    case 'mxl': {
      const xml = await compositionToMusicXml(sub);
      blob = new Blob([mxlBytes(xml, base + '.musicxml') as Uint8Array<ArrayBuffer>], { type: 'application/vnd.recordare.musicxml' });
      break;
    }
    case 'wav': {
      // Bài có dấu lặp: chờ WASM nạp (compositionPlayOrder) để compileComposition lấy thứ tự phát đồng bộ trên đúng
      // lưới ô của nó → WAV trải dấu lặp (kể cả dừng ở Fine) đúng như lúc phát.
      if (hasBarMarks(sub)) await compositionPlayOrder(sub);
      const compiled = compileComposition(sub);
      // Âm lượng bè piano vào cường độ nốt đúng như lúc phát (nếu không, WAV luôn phát piano ở mức mặc định).
      const piano = compiled.pianoPartId ? findPart(sub, compiled.pianoPartId) : undefined;
      const song = compiled.song && piano ? withPianoVolume(compiled.song, piano.volume) : compiled.song;
      blob = await renderToWav(song, compiled.accompaniment, {
        piano: opts.piano,
        rack: opts.rack ?? null,
        pianoPan: piano?.pan ?? 0,
        pianoMuted: compiled.pianoMuted,
      });
      break;
    }
    case 'pdf': {
      const xml = await compositionToMusicXml(sub);
      const page = await buildPrintHtml(xml, c.title + suffix);
      if (!opts.noPrint) await printHtml(page.html);
      return { kind, fileName, blob: null, size: page.html.length, pages: page.pages };
    }
  }
  return { kind, fileName, blob, size: blob?.size ?? 0 };
}

/** Tải tệp về máy (web / Android / desktop: WebView hỏi nơi lưu hoặc lưu vào Tải xuống). */
export function downloadBlob(blob: Blob, fileName: string): void {
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 30_000);
}

/** Dựng rồi tải về (PDF: mở hộp in). */
export async function exportAndSave(c: Composition, kind: ExportKind, opts: ExportOptions = {}): Promise<ExportResult> {
  const r = await buildExport(c, kind, opts);
  if (r.blob) downloadBlob(r.blob, r.fileName);
  return r;
}

// ───────────────────────── .mxl (ZIP không nén) ─────────────────────────

let crcTable: Uint32Array | null = null;
function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = crcTable[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** ZIP "stored" (không nén) — đủ cho .mxl, mọi trình đọc MusicXML mở được. */
export function zipStored(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new Uint8Array(30 + name.length);
    const dv = new DataView(local.buffer);
    dv.setUint32(0, 0x04034b50, true);
    dv.setUint16(4, 20, true); // version needed
    dv.setUint16(6, 0x0800, true); // UTF-8 names
    dv.setUint16(8, 0, true); // stored
    dv.setUint16(10, 0, true);
    dv.setUint16(12, 0x21, true); // 1980-01-01
    dv.setUint32(14, crc, true);
    dv.setUint32(18, f.data.length, true);
    dv.setUint32(22, f.data.length, true);
    dv.setUint16(26, name.length, true);
    dv.setUint16(28, 0, true);
    local.set(name, 30);
    const cen = new Uint8Array(46 + name.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x21, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, f.data.length, true);
    cv.setUint32(24, f.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    cen.set(name, 46);
    chunks.push(local, f.data);
    central.push(cen);
    offset += local.length + f.data.length;
  }
  const cenSize = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cenSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cenSize + end.length);
  let p = 0;
  for (const c of [...chunks, ...central, end]) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

/** Gói MusicXML thành .mxl (META-INF/container.xml trỏ tới bản nhạc). */
export function mxlBytes(xml: string, innerName = 'score.musicxml'): Uint8Array {
  const enc = new TextEncoder();
  const name = innerName.replace(/[^\w.-]+/g, '_');
  const container =
    '<?xml version="1.0" encoding="UTF-8"?>\n<container><rootfiles><rootfile full-path="' +
    name +
    '" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles></container>\n';
  return zipStored([
    { name: 'mimetype', data: enc.encode('application/vnd.recordare.musicxml') },
    { name: 'META-INF/container.xml', data: enc.encode(container) },
    { name, data: enc.encode(xml) },
  ]);
}

// ───────────────────────── PDF / in ─────────────────────────

/**
 * Vẽ MusicXML bằng OSMD chế độ trang A4 (nền trắng, có tiêu đề, lời) trong khung ẩn rồi in qua iframe: người dùng chọn
 * "Lưu thành PDF" trong hộp in của trình duyệt / hệ điều hành.
 */
export async function printMusicXml(xml: string, title: string): Promise<void> {
  await printHtml((await buildPrintHtml(xml, title)).html);
}

/** Trang HTML để in: mỗi trang A4 một SVG của OSMD. */
export async function buildPrintHtml(xml: string, title: string): Promise<{ html: string; pages: number }> {
  const { OpenSheetMusicDisplay } = await loadOsmd();
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px;background:#fff;';
  document.body.appendChild(host);
  try {
    const osmd = new OpenSheetMusicDisplay(host, {
      autoResize: false,
      backend: 'svg',
      pageFormat: 'A4_P',
      pageBackgroundColor: '#FFFFFF',
      drawTitle: true,
      drawComposer: true,
      drawPartNames: true,
      drawLyrics: true,
      drawFingerings: true,
      drawMeasureNumbers: true,
      autoGenerateMultipleRestMeasuresFromRestMeasures: false,
    });
    osmd.setLogLevel('warn');
    await osmd.load(xml);
    osmd.render();
    const pages = [...host.querySelectorAll('svg')].map((svg) => {
      const w = svg.getAttribute('width');
      const h = svg.getAttribute('height');
      if (w && h && !svg.getAttribute('viewBox')) svg.setAttribute('viewBox', `0 0 ${parseFloat(w)} ${parseFloat(h)}`);
      svg.setAttribute('width', '100%');
      svg.removeAttribute('height');
      return svg.outerHTML;
    });
    if (!pages.length) throw new Error(t('Không vẽ được bản nhạc để in'));
    const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
    const html =
      '<!doctype html><html><head><meta charset="utf-8"><title>' +
      esc(title) +
      '</title><style>@page{size:A4;margin:0}html,body{margin:0;background:#fff}' +
      '.page{width:210mm;height:297mm;overflow:hidden;page-break-after:always;break-after:page}' +
      '.page:last-child{page-break-after:auto;break-after:auto}svg{display:block;width:100%;height:auto}</style></head><body>' +
      pages.map((p) => `<div class="page">${p}</div>`).join('') +
      '</body></html>';
    return { html, pages: pages.length };
  } finally {
    host.remove();
  }
}

/** In một trang HTML qua iframe ẩn (không bị chặn cửa sổ bật lên). */
function printHtml(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
    document.body.appendChild(frame);
    const doc = frame.contentDocument;
    const win = frame.contentWindow;
    if (!doc || !win) {
      frame.remove();
      reject(new Error(t('Trình duyệt không cho in')));
      return;
    }
    doc.open();
    doc.write(html);
    doc.close();
    const done = () => setTimeout(() => frame.remove(), 1000);
    win.addEventListener('afterprint', done, { once: true });
    setTimeout(() => {
      try {
        win.focus();
        win.print();
        resolve();
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)));
      }
      // Một số WebView không phát afterprint → dọn sau 60 s.
      setTimeout(() => frame.isConnected && frame.remove(), 60_000);
    }, 200);
  });
}
