// Hình học và tính toán thuần của piano roll (không đụng DOM): bố cục vùng vẽ, toạ độ tick ↔ px, hàng phím / hàng
// trống, tìm nốt trong vùng thấy, đoạn pedal, lật trang theo vạch phát, màu bè. PianoRoll.tsx / rollDraw.ts dùng chung.

import { t, type MsgKey } from '../../i18n';
import { handCss } from '../../appearance';
import { inScale } from '../../compose/harmony';
import { measureList, snapTick, type MeasureInfo } from '../../compose/model';
import type { CNote, Composition, Part, PedalMark } from '../../compose/types';

// ───────────────────────── Kích thước ─────────────────────────

export const RULER_H = 26;
export const KEYS_W = 54;
export const DRUM_KEYS_W = 118;
export const VEL_H = 72;
export const PED_H = 30;
/** Khe giữa các vùng (px). */
export const GAP = 1;

/** Chiều cao hàng phím mặc định: chuột / màn hình cảm ứng (≥ 24 px để chạm trúng nốt). */
export const ROW_H_FINE = 14;
export const ROW_H_COARSE = 24;
export const ROW_H_MIN = 6;
export const ROW_H_MAX = 44;

/** Độ rộng một phách đen (px) mặc định và giới hạn thu phóng. */
export const QUARTER_PX_DEFAULT = 72;
export const QUARTER_PX_MIN = 4;
export const QUARTER_PX_MAX = 600;

/** Dải phím mặc định của bè có cao độ (88 phím); nới thêm nếu bè có nốt ngoài dải. */
export const PITCH_LO = 21;
export const PITCH_HI = 108;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

// ───────────────────────── Hàng (trục dọc) ─────────────────────────

/** Các hàng trống General MIDI thông dụng, từ trên xuống (chũm chọe ở trên, trống cái dưới cùng). */
export const DRUM_ROWS: readonly { midi: number; name: MsgKey }[] = [
  { midi: 49, name: 'Chũm chọe crash' },
  { midi: 51, name: 'Chũm chọe ride' },
  { midi: 46, name: 'Hi-hat mở' },
  { midi: 44, name: 'Hi-hat đạp' },
  { midi: 42, name: 'Hi-hat đóng' },
  { midi: 50, name: 'Tom cao' },
  { midi: 47, name: 'Tom giữa' },
  { midi: 45, name: 'Tom thấp' },
  { midi: 41, name: 'Tom sàn' },
  { midi: 39, name: 'Vỗ tay' },
  { midi: 38, name: 'Trống lẫy (snare)' },
  { midi: 37, name: 'Gõ vành' },
  { midi: 36, name: 'Trống cái (kick)' },
];

/** Tên hiển thị của một phím trống GM. */
export function drumName(midi: number): string {
  const r = DRUM_ROWS.find((d) => d.midi === midi);
  return r ? t(r.name) : t('Trống GM {n}', { n: midi });
}

export interface RowModel {
  drums: boolean;
  /** midi của từng hàng, từ trên xuống. */
  rows: number[];
  /** midi → chỉ số hàng. */
  index: Map<number, number>;
}

function makeRows(drums: boolean, rows: number[]): RowModel {
  const index = new Map<number, number>();
  rows.forEach((m, i) => index.set(m, i));
  return { drums, rows, index };
}

/** Hàng của bè: trống → danh sách trống GM thông dụng + các phím trống khác bè đang dùng; còn lại → 88 phím (nới theo nốt). */
export function rowModelFor(part: Part | undefined): RowModel {
  if (part?.instrument === 'drums') {
    const rows = DRUM_ROWS.map((d) => d.midi);
    const extra = new Set<number>();
    for (const n of part.notes) if (!rows.includes(n.midi)) extra.add(n.midi);
    // Phím lạ xếp theo cao độ, chèn lên trên cùng để không xáo các hàng quen thuộc.
    return makeRows(true, [...[...extra].sort((a, b) => b - a), ...rows]);
  }
  let lo = PITCH_LO;
  let hi = PITCH_HI;
  for (const n of part?.notes ?? []) {
    if (n.midi < lo) lo = n.midi;
    if (n.midi > hi) hi = n.midi;
  }
  const rows: number[] = [];
  for (let m = hi; m >= lo; m--) rows.push(m);
  return makeRows(false, rows);
}

/** Chỉ số hàng của midi (−1 nếu bè không có hàng đó). */
export const rowOf = (rows: RowModel, midi: number): number => rows.index.get(midi) ?? -1;

// ───────────────────────── Bố cục ─────────────────────────

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RollLayout {
  w: number;
  h: number;
  ruler: Rect;
  keys: Rect;
  grid: Rect;
  /** Làn cường độ (null = tắt). x / w trùng lưới; cột trái là nhãn. */
  vel: Rect | null;
  ped: Rect | null;
}

export function computeLayout(
  w: number,
  h: number,
  opts: { drums: boolean; velocity: boolean; pedal: boolean; compact?: boolean },
): RollLayout {
  const keysW = Math.min(opts.drums ? DRUM_KEYS_W : KEYS_W, Math.max(32, Math.round(w * 0.3)));
  const rulerH = RULER_H;
  // Màn hình thấp: làn nhỏ lại, chừa ít nhất ~45 % cho lưới.
  const room = Math.max(0, h - rulerH);
  let velH = opts.velocity ? VEL_H : 0;
  let pedH = opts.pedal ? PED_H : 0;
  const maxLanes = room * 0.45;
  if (velH + pedH > maxLanes && velH + pedH > 0) {
    const k = maxLanes / (velH + pedH);
    velH = velH ? Math.max(28, Math.floor(velH * k)) : 0;
    pedH = pedH ? Math.max(18, Math.floor(pedH * k)) : 0;
  }
  const lanesH = (velH ? velH + GAP : 0) + (pedH ? pedH + GAP : 0);
  const gridY = rulerH + GAP;
  const gridH = Math.max(0, h - gridY - lanesH);
  const gridX = keysW + GAP;
  const gridW = Math.max(0, w - gridX);
  let y = gridY + gridH;
  let vel: Rect | null = null;
  let ped: Rect | null = null;
  if (velH) {
    vel = { x: gridX, y: y + GAP, w: gridW, h: velH };
    y += velH + GAP;
  }
  if (pedH) ped = { x: gridX, y: y + GAP, w: gridW, h: pedH };
  return {
    w,
    h,
    ruler: { x: gridX, y: 0, w: gridW, h: rulerH },
    keys: { x: 0, y: gridY, w: keysW, h: gridH },
    grid: { x: gridX, y: gridY, w: gridW, h: gridH },
    vel,
    ped,
  };
}

export const inRect = (r: Rect | null, x: number, y: number): boolean =>
  !!r && x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;

// ───────────────────────── Khung nhìn ─────────────────────────

export interface RollView {
  /** tick ở mép trái lưới */
  scrollTick: number;
  /** px mỗi tick */
  pxPerTick: number;
  /** px đã cuộn dọc (hàng 0 ở y = grid.y − scrollY) */
  scrollY: number;
  rowH: number;
}

export const tickToX = (v: RollView, l: RollLayout, tick: number): number => l.grid.x + (tick - v.scrollTick) * v.pxPerTick;
export const xToTick = (v: RollView, l: RollLayout, x: number): number => v.scrollTick + (x - l.grid.x) / v.pxPerTick;
export const rowToY = (v: RollView, l: RollLayout, row: number): number => l.grid.y + row * v.rowH - v.scrollY;
export const yToRow = (v: RollView, l: RollLayout, y: number): number => Math.floor((y - l.grid.y + v.scrollY) / v.rowH);
/** Số tick thấy được trên lưới. */
export const visibleTicks = (v: RollView, l: RollLayout): number => l.grid.w / v.pxPerTick;

/** Kẹp khung nhìn: không cuộn quá đầu bài / quá hàng cuối; cuộn ngang tối đa tới `endTick` + một khung. */
export function clampView(v: RollView, l: RollLayout, rowCount: number, endTick: number, ppq: number): RollView {
  const rowH = clamp(v.rowH, ROW_H_MIN, ROW_H_MAX);
  const pxPerTick = clamp(v.pxPerTick, QUARTER_PX_MIN / ppq, QUARTER_PX_MAX / ppq);
  const maxY = Math.max(0, rowCount * rowH - l.grid.h);
  const span = l.grid.w / pxPerTick;
  const maxTick = Math.max(0, endTick - span * 0.5);
  return {
    rowH,
    pxPerTick,
    scrollY: clamp(v.scrollY, 0, maxY),
    scrollTick: clamp(v.scrollTick, 0, maxTick),
  };
}

/** Thu phóng ngang quanh điểm x (px), giữ nguyên tick dưới con trỏ. */
export function zoomAt(v: RollView, l: RollLayout, x: number, factor: number, ppq: number): RollView {
  const anchor = xToTick(v, l, x);
  const pxPerTick = clamp(v.pxPerTick * factor, QUARTER_PX_MIN / ppq, QUARTER_PX_MAX / ppq);
  return { ...v, pxPerTick, scrollTick: Math.max(0, anchor - (x - l.grid.x) / pxPerTick) };
}

/** Thu phóng dọc quanh điểm y, giữ nguyên hàng dưới con trỏ. */
export function zoomRowsAt(v: RollView, l: RollLayout, y: number, factor: number): RollView {
  const anchor = (y - l.grid.y + v.scrollY) / v.rowH;
  const rowH = clamp(v.rowH * factor, ROW_H_MIN, ROW_H_MAX);
  return { ...v, rowH, scrollY: Math.max(0, anchor * rowH - (y - l.grid.y)) };
}

/** Cuộn dọc để hàng `row` nằm giữa lưới. */
export function centerOnRow(v: RollView, l: RollLayout, row: number): RollView {
  return { ...v, scrollY: Math.max(0, (row + 0.5) * v.rowH - l.grid.h / 2) };
}

/**
 * Lật trang theo vạch phát: vạch ra ngoài [mép trái, 92 % khung] → khung mới bắt đầu ngay trước vạch (5 % khung).
 * Trả null nếu không cần cuộn.
 */
export function pageFlip(scrollTick: number, span: number, playTick: number): number | null {
  if (playTick >= scrollTick && playTick <= scrollTick + span * 0.92) return null;
  return Math.max(0, playTick - span * 0.05);
}

// ───────────────────────── Tìm nốt ─────────────────────────

const maxDurCache = new WeakMap<readonly CNote[], number>();

/** Độ dài nốt dài nhất của mảng (cache theo tham chiếu mảng — mảng nốt là bất biến). */
export function maxDur(notes: readonly CNote[]): number {
  let m = maxDurCache.get(notes);
  if (m === undefined) {
    m = 0;
    for (const n of notes) if (n.dur > m) m = n.dur;
    maxDurCache.set(notes, m);
  }
  return m;
}

/** Chỉ số đầu tiên có tick ≥ t (notes sắp theo tick). */
export function lowerBound(notes: readonly CNote[], t: number): number {
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (notes[mid].tick < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** [i0, i1): các nốt có thể giao [t0, t1) — đầu nốt < t1 và đầu nốt ≥ t0 − nốt dài nhất. */
export function visibleRange(notes: readonly CNote[], t0: number, t1: number): [number, number] {
  return [lowerBound(notes, t0 - maxDur(notes)), lowerBound(notes, t1)];
}

// ───────────────────────── Ô nhịp (cache) ─────────────────────────

/** Danh sách ô nhịp kéo tới ít nhất `endTick`, tính lại khi đổi nhịp hoặc cần xa hơn. */
export class MeasureCache {
  private meters: unknown = null;
  private ppq = 0;
  private end = 0;
  private list: MeasureInfo[] = [];

  get(c: Composition, endTick: number): MeasureInfo[] {
    if (c.meters !== this.meters || c.ppq !== this.ppq || endTick > this.end) {
      this.meters = c.meters;
      this.ppq = c.ppq;
      // Chỉ cần nhịp, không cần nốt → tính trên bài rỗng để khỏi duyệt mọi nốt mỗi lần.
      const need = Math.max(endTick * 1.5, c.ppq * 4 * 16);
      this.list = measureList({ ...c, parts: [], marks: [] }, { endTick: need });
      this.end = this.list.length ? this.list[this.list.length - 1].end : need;
    }
    return this.list;
  }
}

/** Bám tick theo lưới (snap = 0 → làm tròn tick). */
export function snapTo(tick: number, snap: number, measures: readonly MeasureInfo[], mode: 'round' | 'floor' | 'ceil' = 'round'): number {
  if (!(snap > 0)) return Math.round(tick);
  return snapTick(tick, snap, { measures, mode });
}

// ───────────────────────── Pedal ─────────────────────────

export interface PedalSpan {
  start: number;
  /** Infinity = đạp tới hết bài */
  end: number;
}

/** Sự kiện pedal (đạp / nhả) → các đoạn nhấn. Đạp lại khi đang đạp = nhả rồi đạp ngay. */
export function pedalSpans(events: readonly PedalMark[] | undefined): PedalSpan[] {
  const out: PedalSpan[] = [];
  let open: number | null = null;
  const sorted = [...(events ?? [])].sort((a, b) => a.tick - b.tick || Number(a.down) - Number(b.down));
  for (const e of sorted) {
    if (e.down) {
      if (open !== null && e.tick > open) out.push({ start: open, end: e.tick });
      open = e.tick;
    } else if (open !== null) {
      if (e.tick > open) out.push({ start: open, end: e.tick });
      open = null;
    }
  }
  if (open !== null) out.push({ start: open, end: Infinity });
  return out;
}

/** Đoạn nhấn → sự kiện (đoạn chồng nhau được nối lại). */
export function spansToEvents(spans: readonly PedalSpan[]): PedalMark[] {
  const sorted = spans.filter((s) => s.end > s.start).sort((a, b) => a.start - b.start);
  const merged: PedalSpan[] = [];
  for (const s of sorted) {
    const last = merged[merged.length - 1];
    if (last && s.start < last.end) last.end = Math.max(last.end, s.end);
    else merged.push({ ...s });
  }
  const out: PedalMark[] = [];
  for (const s of merged) {
    out.push({ tick: Math.round(s.start), down: true });
    if (Number.isFinite(s.end)) out.push({ tick: Math.round(s.end), down: false });
  }
  return out;
}

// ───────────────────────── Màu ─────────────────────────

/** Màu tay theo Cài đặt → Giao diện. */
export const handR = (): string => handCss('R');
export const handL = (): string => handCss('L');
/** Màu bè (theo vị trí bè); bè piano dùng màu tay như phần còn lại của app. */
export const PART_COLORS = ['#a78bfa', '#4ade80', '#f472b6', '#facc15', '#2dd4bf', '#fb923c', '#818cf8', '#f87171', '#a3e635', '#22d3ee'];

/** Màu đại diện của bè (chấm màu trong danh sách bè…): piano = màu tay phải, bè khác theo thứ tự bè không phải piano. */
export function partColor(c: Composition, partId: string): string {
  let k = 0;
  for (const p of c.parts) {
    if (p.id === partId) return p.instrument === 'piano' ? handR() : PART_COLORS[k % PART_COLORS.length];
    if (p.instrument !== 'piano') k++;
  }
  return PART_COLORS[0];
}

/** Màu một nốt: piano 2 khuông → theo tay (khuông 1 = phải, 2 = trái); bè khác → màu bè. */
export function noteColor(part: Part, n: CNote, color: string): string {
  if (part.instrument === 'piano' && part.staves === 2) return n.staff === 2 ? handL() : handR();
  return color;
}

/** 12 cờ "lớp cao độ nằm trong gam". */
export function scaleMask(scale: { fifths: number; mode: 'major' | 'minor' } | null | undefined): boolean[] | null {
  if (!scale) return null;
  return Array.from({ length: 12 }, (_, pc) => inScale(60 + pc, scale));
}

export const BLACK_PCS: readonly boolean[] = [false, true, false, true, false, false, true, false, true, false, true, false];
export const isBlackKey = (midi: number): boolean => BLACK_PCS[((midi % 12) + 12) % 12];
