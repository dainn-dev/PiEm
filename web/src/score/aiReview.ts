// AI soát bản nhận dạng PDF (OMR): cắt ảnh đúng một ô nhịp từ bản gốc (PDF / ảnh), gửi kèm MusicXML của ô lên máy chủ
// (POST /api/ai/omr-measure — điểm gọi, khoá, mô hình chỉ ở máy chủ, xem apps/server/src/ai.rs), nhận đề xuất rồi —
// khi người dùng bấm Nhận — dựng lại ô trong MusicXML từ danh sách nốt (không bao giờ dùng XML do mô hình viết).
//
// Vị trí ô trên trang lấy từ bố cục Audiveris ghi trong MusicXML (đơn vị tenths): <defaults> (khổ trang, lề), <print>
// (new-page / new-system, system-margins, top-system-distance, system-distance, staff-distance) và width của từng ô.
// Mỗi khuông cao 40 tenths (4 khoảng). Khung cắt nới thêm lề trên / dưới cho dòng kẻ phụ, 8va…
import { aiReviewMeasure, type AiNote, type AiReview } from '../account/api';
import { loadPdfJs } from './pdf';

/** Khung một ô nhịp trên trang (tenths, gốc ở góc trên trái trang). */
export interface MeasureBox {
  page: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface Layout {
  pageWidth: number;
  pageHeight: number;
  boxes: MeasureBox[];
}

const STAFF_HEIGHT = 40;
const num = (el: Element | null | undefined, sel: string): number | null => {
  const v = el?.querySelector(sel)?.textContent;
  const n = v == null ? NaN : parseFloat(v);
  return Number.isFinite(n) ? n : null;
};
const kids = (el: Element, name: string): Element[] => Array.from(el.children).filter((c) => c.localName === name);

export function parseXml(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('MusicXML không đọc được');
  return doc;
}

/** Part theo tên (part-name trong part-list); không thấy thì part đầu tiên. */
export function findPart(doc: Document, name?: string | null): Element | null {
  const parts = Array.from(doc.getElementsByTagName('part'));
  if (name) {
    for (const sp of Array.from(doc.getElementsByTagName('score-part'))) {
      if (sp.querySelector('part-name')?.textContent?.trim() === name) {
        const p = parts.find((x) => x.getAttribute('id') === sp.getAttribute('id'));
        if (p) return p;
      }
    }
  }
  return parts[0] ?? null;
}

/** Số khuông của part (thẻ <staves> đầu tiên; không có = 1). */
function stavesOf(part: Element): number {
  const s = part.querySelector('attributes > staves')?.textContent;
  return s ? Math.max(1, parseInt(s, 10) || 1) : 1;
}

/** Khung từng ô của `part` theo bố cục trang. null nếu MusicXML không có khổ trang (không phải bản OMR). */
export function measureLayout(doc: Document, part: Element): Layout | null {
  const defaults = doc.querySelector('defaults');
  const pageWidth = num(defaults, 'page-layout > page-width');
  const pageHeight = num(defaults, 'page-layout > page-height');
  if (!pageWidth || !pageHeight) return null;
  const left = num(defaults, 'page-layout > page-margins > left-margin') ?? 0;
  const top = num(defaults, 'page-layout > page-margins > top-margin') ?? 0;
  const defSystem = defaults?.querySelector('system-layout') ?? null;
  const staves = stavesOf(part);
  const staffDist = new Map<number, number>();
  const defStaff = num(defaults, 'staff-layout > staff-distance') ?? 65;

  let page = 0;
  let sysLeft = num(defSystem, 'system-margins > left-margin') ?? 0;
  let yTop = top + (num(defSystem, 'top-system-distance') ?? 70);
  let x = left + sysLeft;
  let height = 0;
  const systemHeight = () => {
    let h = staves * STAFF_HEIGHT;
    for (let s = 2; s <= staves; s++) h += staffDist.get(s) ?? defStaff;
    return h;
  };
  const boxes: MeasureBox[] = [];
  kids(part, 'measure').forEach((m, i) => {
    const print = kids(m, 'print')[0];
    if (print) {
      for (const sl of kids(print, 'staff-layout')) {
        const n = parseInt(sl.getAttribute('number') ?? '2', 10);
        const d = num(sl, 'staff-distance');
        if (d != null) staffDist.set(n, d);
      }
      const sys = kids(print, 'system-layout')[0];
      const margin = num(sys, 'system-margins > left-margin');
      if (margin != null) sysLeft = margin;
      const newPage = print.getAttribute('new-page') === 'yes';
      const newSystem = newPage || print.getAttribute('new-system') === 'yes';
      if (newPage) page++;
      if (i === 0 || newPage) {
        yTop = top + (num(sys, 'top-system-distance') ?? num(defSystem, 'top-system-distance') ?? 70);
        x = left + sysLeft;
      } else if (newSystem) {
        yTop = yTop + height + (num(sys, 'system-distance') ?? num(defSystem, 'system-distance') ?? 120);
        x = left + sysLeft;
      }
    }
    height = systemHeight();
    const w = parseFloat(m.getAttribute('width') ?? '') || 200;
    boxes.push({ page, x0: x, x1: x + w, y0: yTop, y1: yTop + height });
    x += w;
  });
  return { pageWidth, pageHeight, boxes };
}

/** Thuộc tính có hiệu lực ở ô `index` + độ dài ô phải đạt (theo divisions). */
export interface MeasureContext {
  divisions: number;
  expectedDuration: number;
  staves: number;
  context: string;
  number: string;
  xml: string;
}

const CLEF_NAMES: Record<string, string> = { G: 'treble (G)', F: 'bass (F)', C: 'C clef', percussion: 'percussion' };

export function measureContext(part: Element, index: number): MeasureContext | null {
  const measures = kids(part, 'measure');
  const m = measures[index];
  if (!m) return null;
  let divisions = 1;
  let beats = 4;
  let beatType = 4;
  let fifths = 0;
  let mode = 'major';
  const clefs = new Map<number, string>();
  for (let i = 0; i <= index; i++) {
    for (const a of kids(measures[i], 'attributes')) {
      divisions = num(a, 'divisions') ?? divisions;
      beats = num(a, 'time > beats') ?? beats;
      beatType = num(a, 'time > beat-type') ?? beatType;
      fifths = num(a, 'key > fifths') ?? fifths;
      mode = a.querySelector('key > mode')?.textContent?.trim() || mode;
      for (const c of kids(a, 'clef')) {
        const n = parseInt(c.getAttribute('number') ?? '1', 10);
        const sign = c.querySelector('sign')?.textContent?.trim() ?? '?';
        const line = c.querySelector('line')?.textContent?.trim() ?? '';
        const oct = num(c, 'clef-octave-change');
        clefs.set(n, `${CLEF_NAMES[sign] ?? sign}${line ? ` line ${line}` : ''}${oct ? ` octave ${oct > 0 ? '+' : ''}${oct}` : ''}`);
      }
    }
  }
  const staves = stavesOf(part);
  const full = Math.round((beats * 4 * divisions) / beatType);
  const expectedDuration = m.getAttribute('implicit') === 'yes' ? Math.max(1, Math.min(full, contentLength(m))) : full;
  const clefText = Array.from({ length: staves }, (_, i) => `staff ${i + 1}: ${clefs.get(i + 1) ?? 'treble (G) line 2'}`).join(', ');
  const context = `${clefText}; key signature: ${fifths} (${fifths > 0 ? `${fifths} sharps` : fifths < 0 ? `${-fifths} flats` : 'no accidentals'}, ${mode}); time signature: ${beats}/${beatType}`;
  return {
    divisions,
    expectedDuration,
    staves,
    context,
    number: m.getAttribute('number') ?? String(index + 1),
    xml: new XMLSerializer().serializeToString(m),
  };
}

/** Độ dài thật của ô (theo divisions): vị trí xa nhất mà nốt / backup / forward đạt tới. */
function contentLength(m: Element): number {
  let pos = 0;
  let max = 0;
  for (const c of Array.from(m.children)) {
    const d = num(c, ':scope > duration') ?? 0;
    if (c.localName === 'note') {
      if (kids(c, 'grace').length || kids(c, 'chord').length) continue;
      pos += d;
    } else if (c.localName === 'backup') pos -= d;
    else if (c.localName === 'forward') pos += d;
    max = Math.max(max, pos);
  }
  return max;
}

/** Ảnh cắt quanh ô (PNG base64, không có tiền tố data:) — kèm một chút ô bên cạnh và lề trên / dưới. */
export async function cropMeasure(original: File, layout: Layout, box: MeasureBox): Promise<{ data: string; mediaType: string; url: string }> {
  const padX = 40;
  const padY = 90;
  const tx0 = Math.max(0, box.x0 - padX);
  const tx1 = Math.min(layout.pageWidth, box.x1 + padX);
  const ty0 = Math.max(0, box.y0 - padY);
  const ty1 = Math.min(layout.pageHeight, box.y1 + padY);
  let source: CanvasImageSource;
  let srcW: number;
  let srcH: number;
  if (/\.pdf$/i.test(original.name) || original.type === 'application/pdf') {
    const pdfjs = await loadPdfJs();
    const task = pdfjs.getDocument({ data: new Uint8Array(await original.arrayBuffer()) });
    const doc = await task.promise;
    try {
      const page = await doc.getPage(Math.min(box.page + 1, doc.numPages));
      const base = page.getViewport({ scale: 1 });
      // Ô rộng khoảng 1200 px trên ảnh (đủ nét để đọc nốt, ảnh vẫn nhỏ).
      const scale = Math.min(4, Math.max(1, (1200 / ((tx1 - tx0) / layout.pageWidth)) / base.width));
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(vp.width);
      canvas.height = Math.ceil(vp.height);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, viewport: vp }).promise;
      source = canvas;
      srcW = canvas.width;
      srcH = canvas.height;
    } finally {
      void task.destroy();
    }
  } else {
    const bmp = await createImageBitmap(original);
    source = bmp;
    srcW = bmp.width;
    srcH = bmp.height;
  }
  const sx = srcW / layout.pageWidth;
  const sy = srcH / layout.pageHeight;
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round((tx1 - tx0) * sx));
  out.height = Math.max(1, Math.round((ty1 - ty0) * sy));
  const ctx = out.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(source, tx0 * sx, ty0 * sy, out.width, out.height, 0, 0, out.width, out.height);
  let url = out.toDataURL('image/png');
  let mediaType = 'image/png';
  if (url.length > 2_500_000) {
    url = out.toDataURL('image/jpeg', 0.9);
    mediaType = 'image/jpeg';
  }
  return { data: url.slice(url.indexOf(',') + 1), mediaType, url };
}

export interface AiResult {
  review: AiReview;
  cached: boolean;
  /** Ảnh đã gửi (data: URL) để hiện cạnh đề xuất. */
  image: string;
}

/** Soát một ô: cắt ảnh, gửi máy chủ. Ném Error (tiếng Việt / ApiError) nếu không làm được. */
export async function reviewMeasure(
  original: File,
  xml: string,
  partName: string | null | undefined,
  scoreIndex: number,
  warnings: string[],
): Promise<AiResult> {
  const doc = parseXml(xml);
  const part = findPart(doc, partName);
  if (!part) throw new Error('Không tìm thấy part trong bản nhận dạng');
  const layout = measureLayout(doc, part);
  if (!layout || !layout.boxes[scoreIndex]) throw new Error('Bản nhận dạng không có thông tin vị trí ô trên trang');
  const ctx = measureContext(part, scoreIndex);
  if (!ctx) throw new Error('Không có ô nhịp này');
  const img = await cropMeasure(original, layout, layout.boxes[scoreIndex]);
  const res = await aiReviewMeasure({
    image: img.data,
    mediaType: img.mediaType,
    measureXml: ctx.xml,
    context: ctx.context,
    divisions: ctx.divisions,
    expectedDuration: ctx.expectedDuration,
    staves: ctx.staves,
    measure: ctx.number,
    warnings,
  });
  return { ...res, image: img.url };
}

/** Dựng lại ô `scoreIndex` của part từ danh sách nốt đề xuất → MusicXML mới (chuỗi). */
export function applyNotes(xml: string, partName: string | null | undefined, scoreIndex: number, notes: AiNote[]): string {
  const doc = parseXml(xml);
  const part = findPart(doc, partName);
  const m = part ? kids(part, 'measure')[scoreIndex] : undefined;
  if (!m) throw new Error('Không có ô nhịp này');
  const el = (name: string, text?: string | number, attrs?: Record<string, string>) => {
    const e = doc.createElementNS(m.namespaceURI, name);
    if (text !== undefined) e.textContent = String(text);
    for (const [k, v] of Object.entries(attrs ?? {})) e.setAttribute(k, v);
    return e;
  };
  // Giữ phần không phải nốt: print / attributes / vạch nhịp trái / direction… ở đầu, vạch nhịp phải ở cuối.
  const head: Element[] = [];
  const tail: Element[] = [];
  for (const c of Array.from(m.children)) {
    if (c.localName === 'note' || c.localName === 'backup' || c.localName === 'forward') continue;
    if (c.localName === 'barline' && c.getAttribute('location') !== 'left') tail.push(c);
    else head.push(c);
  }
  while (m.firstChild) m.removeChild(m.firstChild);
  head.forEach((c) => m.appendChild(c));

  let voiceTotal = 0;
  let voice: number | null = null;
  let tupletOpen = false;
  notes.forEach((n, i) => {
    if (n.voice !== voice) {
      if (voice !== null && voiceTotal > 0) {
        const b = el('backup');
        b.appendChild(el('duration', voiceTotal));
        m.appendChild(b);
      }
      voice = n.voice;
      voiceTotal = 0;
      tupletOpen = false;
    }
    if (!n.chord) voiceTotal += n.duration;
    const note = el('note');
    if (n.chord) note.appendChild(el('chord'));
    if (n.rest) note.appendChild(el('rest'));
    else {
      const p = el('pitch');
      p.appendChild(el('step', n.step));
      if (n.alter) p.appendChild(el('alter', n.alter));
      p.appendChild(el('octave', n.octave));
      note.appendChild(p);
    }
    note.appendChild(el('duration', n.duration));
    if (n.tieStop) note.appendChild(el('tie', undefined, { type: 'stop' }));
    if (n.tieStart) note.appendChild(el('tie', undefined, { type: 'start' }));
    note.appendChild(el('voice', n.voice));
    note.appendChild(el('type', n.type));
    for (let d = 0; d < n.dots; d++) note.appendChild(el('dot'));
    const tuplet = n.tupletActual > 0 && n.tupletNormal > 0;
    if (tuplet) {
      const tm = el('time-modification');
      tm.appendChild(el('actual-notes', n.tupletActual));
      tm.appendChild(el('normal-notes', n.tupletNormal));
      note.appendChild(tm);
    }
    note.appendChild(el('staff', n.staff));
    // Ngoặc liên ba: mở ở nốt đầu của một dãy liên ba liên tiếp trong bè, đóng ở nốt cuối.
    const notations: Element[] = [];
    if (n.tieStop) notations.push(el('tied', undefined, { type: 'stop' }));
    if (n.tieStart) notations.push(el('tied', undefined, { type: 'start' }));
    if (tuplet && !n.chord) {
      const next = notes.slice(i + 1).find((x) => !x.chord);
      const continues = !!next && next.voice === n.voice && next.tupletActual > 0;
      if (!tupletOpen) {
        notations.push(el('tuplet', undefined, { type: 'start' }));
        tupletOpen = true;
      }
      if (!continues) {
        notations.push(el('tuplet', undefined, { type: 'stop' }));
        tupletOpen = false;
      }
    }
    if (notations.length) {
      const ns = el('notations');
      notations.forEach((x) => ns.appendChild(x));
      note.appendChild(ns);
    }
    m.appendChild(note);
  });
  tail.forEach((c) => m.appendChild(c));
  return new XMLSerializer().serializeToString(doc);
}
