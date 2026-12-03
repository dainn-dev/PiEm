// Vẽ piano roll lên Canvas 2D (phong cách Minimap: màu tay, nền tối, vẽ thẳng không qua React).
// drawRoll vẽ toàn bộ phần tĩnh (lưới, nốt, cột phím, thước, làn) — chỉ gọi khi có gì đổi; drawPlayhead vẽ đè mỗi frame.
// Chỉ vẽ vùng thấy: nốt tìm bằng tìm nhị phân theo tick, hàng chỉ duyệt các hàng trong khung.

import { t } from '../../i18n';
import { cssVar } from '../../appearance';
import { noteLabel, type NamingStyle } from '../../learn/notes';
import type { BarLayout, MeasureInfo } from '../../compose/model';
import type { Composition, Part } from '../../compose/types';
import {
  BLACK_PCS,
  drumName,
  handL,
  isBlackKey,
  noteColor,
  partColor,
  pedalSpans,
  rowOf,
  tickToX,
  visibleRange,
  type PedalSpan,
  type Rect,
  type RollLayout,
  type RollView,
  type RowModel,
} from './pianoRollMath';

/** Nền khung (theo theme, xem --stage-bg). */
const bg = () => cssVar('--stage-bg', '#141519');
const PANEL = '#1a1b20';
const ROW_WHITE = '#1d1e23';
const ROW_BLACK = '#17181c';
const LINE_MEASURE = 'rgba(255, 255, 255, 0.22)';
const LINE_BEAT = 'rgba(255, 255, 255, 0.09)';
const LINE_GRID = 'rgba(255, 255, 255, 0.04)';
const LOOP = '#a78bfa';
const USER = '#4ade80';
const FG = '#e8e6e1';
const MUTED = '#8b8d96';
const FONT = '11px system-ui, -apple-system, "Segoe UI", sans-serif';
const FONT_SMALL = '10px system-ui, -apple-system, "Segoe UI", sans-serif';
/** Dấu lặp / khung volta / chỉ dẫn nhảy. */
const REPEAT = '#fb923c';
const PROBLEM = '#f87171';
/** 𝄋 𝄌 nằm ở vùng ký hiệu âm nhạc của Unicode — liệt kê font có sẵn trên Windows / macOS / Android / Linux. */
const FONT_SYMBOL = '15px "Segoe UI Symbol", "Apple Symbols", "Noto Music", "Noto Sans Symbols 2", "Bravura Text", serif';

/** Không vẽ chữ trong nốt khi khung có quá nhiều nốt (giữ 60 fps). */
const LABEL_MAX_NOTES = 800;

export interface DrawInput {
  layout: RollLayout;
  view: RollView;
  comp: Composition;
  part: Part | undefined;
  rows: RowModel;
  measures: readonly MeasureInfo[];
  snap: number;
  selection: ReadonlySet<string>;
  showOtherParts: boolean;
  /** 12 cờ lớp cao độ trong gam (null = không tô). */
  scale: boolean[] | null;
  naming: NamingStyle;
  /** Phím đang bấm ở cột phím (nghe thử). */
  pressed: ReadonlySet<number>;
  /** Hàng dưới con trỏ (−1 = không). */
  hoverRow: number;
  /** Khung chọn (px). */
  marquee: { x0: number; y0: number; x1: number; y1: number } | null;
  loop: readonly [number, number] | null;
  /** Vùng lặp + khung volta (barLayout) — null / thiếu = bài không có dấu lặp. */
  bars?: BarLayout | null;
  /** Chỉ số ô viết có cảnh báo cấu trúc dấu lặp (problems của thứ tự phát). */
  barProblems?: ReadonlySet<number> | null;
  /** Đoạn pedal đang vẽ (xem trước). */
  pedalPreview: PedalSpan | null;
  /** Đang kéo cường độ: hiện số. */
  velHint: { x: number; vel: number } | null;
}

function clip(ctx: CanvasRenderingContext2D, r: Rect) {
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.w, r.h);
  ctx.clip();
}

/** Vẽ toàn bộ phần tĩnh. ctx đã setTransform(dpr). */
export function drawRoll(ctx: CanvasRenderingContext2D, d: DrawInput): void {
  const { layout: l } = d;
  ctx.fillStyle = bg();
  ctx.fillRect(0, 0, l.w, l.h);
  ctx.font = FONT;
  ctx.textBaseline = 'middle';

  const t0 = d.view.scrollTick;
  const t1 = t0 + l.grid.w / d.view.pxPerTick;

  ctx.save();
  clip(ctx, l.grid);
  drawRows(ctx, d);
  drawVerticalLines(ctx, d, l.grid, t0, t1, true);
  drawRepeatRegions(ctx, d, t0, t1);
  if (d.loop) {
    const x0 = tickToX(d.view, l, d.loop[0]);
    const x1 = tickToX(d.view, l, d.loop[1]);
    ctx.fillStyle = 'rgba(167, 139, 250, 0.07)';
    ctx.fillRect(x0, l.grid.y, x1 - x0, l.grid.h);
  }
  if (d.showOtherParts) drawOtherParts(ctx, d, t0, t1);
  drawNotes(ctx, d, t0, t1);
  if (d.marquee) {
    const m = d.marquee;
    const x = Math.min(m.x0, m.x1);
    const y = Math.min(m.y0, m.y1);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
    ctx.fillRect(x, y, Math.abs(m.x1 - m.x0), Math.abs(m.y1 - m.y0));
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.9)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, Math.abs(m.x1 - m.x0), Math.abs(m.y1 - m.y0));
  }
  ctx.restore();

  ctx.save();
  clip(ctx, l.keys);
  drawKeys(ctx, d);
  ctx.restore();

  ctx.save();
  clip(ctx, { x: l.ruler.x, y: 0, w: l.ruler.w, h: l.ruler.h });
  drawRuler(ctx, d, t0, t1);
  ctx.restore();

  // góc trái trên
  ctx.fillStyle = PANEL;
  ctx.fillRect(0, 0, l.keys.w, l.ruler.h);

  if (l.vel) drawVelocityLane(ctx, d, l.vel, t0, t1);
  if (l.ped) drawPedalLane(ctx, d, l.ped, t0, t1);
}

/** Vạch phát (vẽ đè mỗi frame). */
export function drawPlayhead(ctx: CanvasRenderingContext2D, l: RollLayout, v: RollView, tick: number): void {
  const x = Math.round(tickToX(v, l, tick)) + 0.5;
  if (x < l.grid.x || x > l.grid.x + l.grid.w) return;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.fillRect(x - 0.5, 0, 1.5, l.h);
  ctx.beginPath();
  ctx.moveTo(x - 6, 0);
  ctx.lineTo(x + 6, 0);
  ctx.lineTo(x, 8);
  ctx.closePath();
  ctx.fill();
}

// ───────────────────────── Lưới ─────────────────────────

function drawRows(ctx: CanvasRenderingContext2D, d: DrawInput) {
  const { layout: l, view: v, rows } = d;
  const r0 = Math.max(0, Math.floor(v.scrollY / v.rowH));
  const r1 = Math.min(rows.rows.length - 1, Math.floor((v.scrollY + l.grid.h) / v.rowH));
  for (let r = r0; r <= r1; r++) {
    const y = l.grid.y + r * v.rowH - v.scrollY;
    const midi = rows.rows[r];
    if (rows.drums) {
      ctx.fillStyle = r % 2 ? ROW_BLACK : ROW_WHITE;
      ctx.fillRect(l.grid.x, y, l.grid.w, v.rowH);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
      ctx.fillRect(l.grid.x, y + v.rowH - 1, l.grid.w, 1);
      continue;
    }
    const pc = midi % 12;
    ctx.fillStyle = BLACK_PCS[pc] ? ROW_BLACK : ROW_WHITE;
    ctx.fillRect(l.grid.x, y, l.grid.w, v.rowH);
    if (d.scale) {
      ctx.fillStyle = d.scale[pc] ? 'rgba(56, 189, 248, 0.07)' : 'rgba(0, 0, 0, 0.18)';
      ctx.fillRect(l.grid.x, y, l.grid.w, v.rowH);
    }
    if (r === d.hoverRow) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
      ctx.fillRect(l.grid.x, y, l.grid.w, v.rowH);
    }
    // vạch dưới Đô (ranh giới quãng tám) đậm, dưới Fa nhạt
    if (pc === 0) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.fillRect(l.grid.x, y + v.rowH - 1, l.grid.w, 1);
    } else if (pc === 5) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.fillRect(l.grid.x, y + v.rowH - 1, l.grid.w, 1);
    }
  }
}

/** Vạch ô nhịp / phách / lưới trong vùng `r` (lưới hoặc làn). */
function drawVerticalLines(ctx: CanvasRenderingContext2D, d: DrawInput, r: Rect, t0: number, t1: number, withGrid: boolean) {
  const { view: v, layout: l, measures } = d;
  const ppq = d.comp.ppq;
  const px = v.pxPerTick;
  const first = measureAt(measures, t0);
  for (let i = first; i < measures.length; i++) {
    const m = measures[i];
    if (m.start > t1) break;
    const beat = (ppq * 4) / m.beatType;
    // lưới bám
    if (withGrid && d.snap > 0 && d.snap * px >= 6 && d.snap < beat) {
      ctx.fillStyle = LINE_GRID;
      for (let tk = m.start + d.snap; tk < m.end - 0.5; tk += d.snap) {
        if (tk < t0 || tk > t1) continue;
        if (Math.abs(((tk - m.start) / beat) % 1) < 1e-6) continue;
        ctx.fillRect(Math.round(tickToX(v, l, tk)), r.y, 1, r.h);
      }
    }
    // phách
    if (beat * px >= 5) {
      ctx.fillStyle = LINE_BEAT;
      for (let tk = m.start + beat; tk < m.end - 0.5; tk += beat) {
        if (tk < t0 || tk > t1) continue;
        ctx.fillRect(Math.round(tickToX(v, l, tk)), r.y, 1, r.h);
      }
    }
    ctx.fillStyle = LINE_MEASURE;
    ctx.fillRect(Math.round(tickToX(v, l, m.start)), r.y, 1, r.h);
  }
}

function measureAt(measures: readonly MeasureInfo[], tick: number): number {
  let lo = 0;
  let hi = measures.length - 1;
  let f = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (measures[mid].start <= tick) {
      f = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return f;
}

// ───────────────────────── Nốt ─────────────────────────

function drawOtherParts(ctx: CanvasRenderingContext2D, d: DrawInput, t0: number, t1: number) {
  const { layout: l, view: v, rows } = d;
  ctx.globalAlpha = 0.26;
  for (const p of d.comp.parts) {
    if (p.id === d.part?.id) continue;
    // Trống và bè có cao độ không chung trục dọc.
    if ((p.instrument === 'drums') !== rows.drums) continue;
    const color = partColor(d.comp, p.id);
    const [i0, i1] = visibleRange(p.notes, t0, t1);
    for (let i = i0; i < i1; i++) {
      const n = p.notes[i];
      if (n.tick + n.dur < t0) continue;
      const row = rowOf(rows, n.midi);
      if (row < 0) continue;
      const y = l.grid.y + row * v.rowH - v.scrollY;
      if (y + v.rowH < l.grid.y || y > l.grid.y + l.grid.h) continue;
      const x = tickToX(v, l, n.tick);
      const w = Math.max(2, n.dur * v.pxPerTick - 1);
      ctx.fillStyle = noteColor(p, n, color);
      ctx.fillRect(x, y + 1, w, Math.max(1, v.rowH - 2));
    }
  }
  ctx.globalAlpha = 1;
}

function drawNotes(ctx: CanvasRenderingContext2D, d: DrawInput, t0: number, t1: number) {
  const { layout: l, view: v, rows, part } = d;
  if (!part) return;
  const color = partColor(d.comp, part.id);
  const [i0, i1] = visibleRange(part.notes, t0, t1);
  const labels = !rows.drums && v.rowH >= 12 && i1 - i0 <= LABEL_MAX_NOTES;
  const gTop = l.grid.y;
  const gBot = l.grid.y + l.grid.h;
  const h = Math.max(2, v.rowH - 1);
  for (let i = i0; i < i1; i++) {
    const n = part.notes[i];
    if (n.tick + n.dur < t0) continue;
    const row = rowOf(rows, n.midi);
    if (row < 0) continue;
    const y = gTop + row * v.rowH - v.scrollY;
    if (y + v.rowH < gTop || y > gBot) continue;
    const x = tickToX(v, l, n.tick);
    const w = Math.max(3, n.dur * v.pxPerTick - 1);
    const sel = d.selection.has(n.id);
    // viền tối rồi thân nốt (2 fillRect nhanh hơn stroke)
    ctx.fillStyle = sel ? '#ffffff' : 'rgba(8, 9, 12, 0.9)';
    ctx.fillRect(x, y, w, h);
    ctx.globalAlpha = sel ? 1 : 0.5 + (0.5 * n.vel) / 127;
    ctx.fillStyle = noteColor(part, n, color);
    ctx.fillRect(x + 1, y + 1, Math.max(1, w - 2), Math.max(1, h - 2));
    ctx.globalAlpha = 1;
    if (sel) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.fillRect(x + 1, y + 1, Math.max(1, w - 2), Math.max(1, h - 2));
    }
    // tay cầm đổi độ dài (mép phải)
    if (w >= 14) {
      ctx.fillStyle = 'rgba(8, 9, 12, 0.35)';
      ctx.fillRect(x + w - 4, y + 2, 2, Math.max(1, h - 4));
    }
    if (labels && w >= 30) {
      ctx.fillStyle = 'rgba(8, 9, 12, 0.85)';
      ctx.font = FONT_SMALL;
      ctx.fillText(noteLabel(n.midi, d.naming, true), x + 4, y + h / 2 + 0.5, w - 10);
    }
  }
  ctx.font = FONT;
}

// ───────────────────────── Cột phím ─────────────────────────

function drawKeys(ctx: CanvasRenderingContext2D, d: DrawInput) {
  const { layout: l, view: v, rows } = d;
  const k = l.keys;
  ctx.fillStyle = PANEL;
  ctx.fillRect(k.x, k.y, k.w, k.h);
  const r0 = Math.max(0, Math.floor(v.scrollY / v.rowH));
  const r1 = Math.min(rows.rows.length - 1, Math.floor((v.scrollY + k.h) / v.rowH));
  ctx.textAlign = 'right';
  for (let r = r0; r <= r1; r++) {
    const y = k.y + r * v.rowH - v.scrollY;
    const midi = rows.rows[r];
    const down = d.pressed.has(midi);
    if (rows.drums) {
      ctx.fillStyle = down ? USER : r === d.hoverRow ? '#2a2c33' : r % 2 ? '#1f2025' : '#24252b';
      ctx.fillRect(k.x, y, k.w, v.rowH);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.fillRect(k.x, y + v.rowH - 1, k.w, 1);
      if (v.rowH >= 9) {
        ctx.fillStyle = down ? '#0b0c0f' : FG;
        ctx.font = v.rowH >= 13 ? FONT : FONT_SMALL;
        ctx.fillText(drumName(midi), k.x + k.w - 6, y + v.rowH / 2 + 0.5, k.w - 10);
      }
      continue;
    }
    const black = isBlackKey(midi);
    const pc = midi % 12;
    // phím trắng: cả hàng sáng; phím đen: phần trái tối (như phím đen thật ngắn hơn), phần phải nối phím trắng
    ctx.fillStyle = !black && down ? USER : r === d.hoverRow && !black ? '#ecebe6' : '#d6d3cc';
    ctx.fillRect(k.x, y, k.w, v.rowH);
    if (black) {
      ctx.fillStyle = down ? USER : r === d.hoverRow ? '#3a3c44' : '#1d1e23';
      ctx.fillRect(k.x, y, Math.round(k.w * 0.62), v.rowH);
    }
    // ranh giới hai phím trắng liền nhau (B|C, E|F) và giữa các phím trắng
    if (pc === 0 || pc === 5) {
      ctx.fillStyle = 'rgba(20, 21, 25, 0.55)';
      ctx.fillRect(k.x, y + v.rowH - 1, k.w, 1);
    } else if (!black) {
      ctx.fillStyle = 'rgba(20, 21, 25, 0.18)';
      ctx.fillRect(k.x + Math.round(k.w * 0.62), y + v.rowH - 1, k.w, 1);
    }
    if (d.scale && d.scale[pc]) {
      ctx.fillStyle = 'rgba(56, 189, 248, 0.85)';
      ctx.fillRect(k.x + k.w - 3, y + 1, 2, Math.max(1, v.rowH - 2));
    }
    if (pc === 0 && v.rowH >= 8) {
      ctx.fillStyle = 'rgba(20, 21, 25, 0.8)';
      ctx.font = v.rowH >= 12 ? FONT : FONT_SMALL;
      ctx.fillText(noteLabel(midi, d.naming, true), k.x + k.w - 5, y + v.rowH / 2 + 0.5, k.w - 8);
    }
  }
  ctx.textAlign = 'left';
  ctx.font = FONT;
  // viền phải
  ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
  ctx.fillRect(k.x + k.w - 1, k.y, 1, k.h);
}

// ───────────────────────── Thước ─────────────────────────

function drawRuler(ctx: CanvasRenderingContext2D, d: DrawInput, t0: number, t1: number) {
  const { layout: l, view: v, measures } = d;
  const r = l.ruler;
  ctx.fillStyle = PANEL;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  if (d.loop) {
    const x0 = tickToX(v, l, d.loop[0]);
    const x1 = tickToX(v, l, d.loop[1]);
    ctx.fillStyle = 'rgba(167, 139, 250, 0.22)';
    ctx.fillRect(x0, r.y, x1 - x0, r.h);
    ctx.fillStyle = LOOP;
    ctx.fillRect(x0, r.y, x1 - x0, 3);
    ctx.fillRect(Math.round(x0), r.y, 2, r.h);
    ctx.fillRect(Math.round(x1) - 2, r.y, 2, r.h);
  }
  const ppq = d.comp.ppq;
  // bỏ bớt số ô khi ô quá hẹp
  const avgPx = ((measures[0] ? measures[0].end - measures[0].start : ppq * 4) * v.pxPerTick) || 1;
  const every = avgPx >= 34 ? 1 : avgPx >= 16 ? 2 : avgPx >= 8 ? 4 : avgPx >= 4 ? 8 : 16;
  const first = measureAt(measures, t0);
  let prevMeter = first > 0 ? measures[first - 1] : null;
  // Ô mở đầu bằng |: → số ô lùi sang phải để không đè dấu.
  const openAt = new Set((d.comp.bars ?? []).filter((b) => b.repeatStart).map((b) => b.tick));
  ctx.textAlign = 'left';
  for (let i = first; i < measures.length; i++) {
    const m = measures[i];
    if (m.start > t1) break;
    const x = Math.round(tickToX(v, l, m.start));
    const numbered = (m.index + 1) % every === 0 || m.index === 0 || every === 1;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.fillRect(x, numbered ? r.y + r.h * 0.35 : r.y + r.h * 0.6, 1, r.h);
    if (numbered) {
      ctx.fillStyle = FG;
      ctx.font = FONT;
      ctx.fillText(String(m.index + 1), x + (openAt.has(m.start) ? 13 : 4), r.y + r.h * 0.62);
    }
    const meterChanged = !prevMeter || prevMeter.beats !== m.beats || prevMeter.beatType !== m.beatType;
    if (meterChanged && i > 0) {
      ctx.fillStyle = MUTED;
      ctx.font = FONT_SMALL;
      ctx.fillText(`${m.beats}/${m.beatType}`, x + 4, r.y + 7);
    }
    prevMeter = m;
    const beat = (ppq * 4) / m.beatType;
    if (beat * v.pxPerTick >= 10) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
      for (let tk = m.start + beat; tk < m.end - 0.5; tk += beat) {
        ctx.fillRect(Math.round(tickToX(v, l, tk)), r.y + r.h * 0.75, 1, r.h * 0.25);
      }
    }
  }
  // mốc đoạn / hợp âm / chữ
  ctx.font = FONT_SMALL;
  for (const mk of d.comp.marks) {
    if (mk.tick < t0 - ppq * 8 || mk.tick > t1) continue;
    const x = tickToX(v, l, mk.tick);
    const color = mk.kind === 'section' ? '#facc15' : mk.kind === 'chord' ? '#38bdf8' : MUTED;
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), r.y, 2, 9);
    ctx.fillText(mk.text, x + 4, r.y + 6, 120);
  }
  drawBarMarks(ctx, d, t0, t1, every);
  ctx.font = FONT;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
  ctx.fillRect(r.x, r.y + r.h - 1, r.w, 1);
}

// ───────────────────────── Dấu lặp ─────────────────────────

/** Lưới: tô nhẹ vùng lặp, vạch cam ở |: và :|. */
function drawRepeatRegions(ctx: CanvasRenderingContext2D, d: DrawInput, t0: number, t1: number) {
  const lay = d.bars;
  if (!lay?.repeats.length) return;
  const { layout: l, view: v } = d;
  for (const rp of lay.repeats) {
    if (rp.end < t0 || rp.start > t1) continue;
    const x0 = Math.round(tickToX(v, l, rp.start));
    const x1 = Math.round(tickToX(v, l, rp.end));
    ctx.fillStyle = 'rgba(251, 146, 60, 0.05)';
    ctx.fillRect(x0, l.grid.y, x1 - x0, l.grid.h);
    ctx.fillStyle = 'rgba(251, 146, 60, 0.45)';
    ctx.fillRect(x0, l.grid.y, 2, l.grid.h);
    ctx.fillRect(x1 - 2, l.grid.y, 2, l.grid.h);
  }
}

/** Thước: |: :| (×N nếu khác 2), khung volta có số, 𝄋 𝄌, D.C. / D.S. / To Coda / Fine, cảnh báo cấu trúc. */
function drawBarMarks(ctx: CanvasRenderingContext2D, d: DrawInput, t0: number, t1: number, every: number) {
  const bars = d.comp.bars;
  if (!bars?.length) return;
  const { layout: l, view: v, measures } = d;
  const r = l.ruler;
  const mid = r.y + r.h * 0.62;
  ctx.textAlign = 'left';
  // Khung volta: móc trái + gạch trên (+ móc phải nếu khung đóng), số lượt ở góc trái.
  for (const e of d.bars?.endings ?? []) {
    if (e.end < t0 || e.start > t1) continue;
    const x0 = Math.round(tickToX(v, l, e.start)) + 2.5;
    const x1 = Math.round(tickToX(v, l, e.end)) - 2.5;
    ctx.strokeStyle = REPEAT;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x0, r.y + r.h * 0.5);
    ctx.lineTo(x0, r.y + 1.5);
    ctx.lineTo(x1, r.y + 1.5);
    if (e.closed) ctx.lineTo(x1, r.y + r.h * 0.5);
    ctx.stroke();
    ctx.fillStyle = REPEAT;
    ctx.font = FONT_SMALL;
    ctx.fillText(`${e.numbers.join(', ')}.`, x0 + 3, r.y + 8, Math.max(8, x1 - x0 - 4));
  }
  for (const b of bars) {
    const i = measureAt(measures, b.tick);
    const m = measures[i];
    if (!m || m.start !== b.tick || m.end < t0 || m.start > t1) continue;
    const xs = Math.round(tickToX(v, l, m.start));
    const xe = Math.round(tickToX(v, l, m.end));
    ctx.fillStyle = REPEAT;
    if (b.repeatStart) {
      ctx.fillRect(xs, r.y + r.h * 0.3, 3, r.h * 0.7);
      ctx.fillRect(xs + 5, r.y + r.h * 0.3, 1, r.h * 0.7);
      dot(ctx, xs + 9, mid - 3.5);
      dot(ctx, xs + 9, mid + 3.5);
    }
    if (b.repeatEnd) {
      ctx.fillRect(xe - 3, r.y + r.h * 0.3, 3, r.h * 0.7);
      ctx.fillRect(xe - 6, r.y + r.h * 0.3, 1, r.h * 0.7);
      dot(ctx, xe - 10, mid - 3.5);
      dot(ctx, xe - 10, mid + 3.5);
    }
    // Mốc 𝄋 / 𝄌 sau số ô.
    let lx = xs + (b.repeatStart ? 13 : 4);
    const numbered = (m.index + 1) % every === 0 || m.index === 0 || every === 1;
    if (numbered) {
      ctx.font = FONT;
      lx += ctx.measureText(String(m.index + 1)).width + 4;
    }
    if (b.segno || b.coda) {
      ctx.font = FONT_SYMBOL;
      const sym = `${b.segno ? '\u{1D10B}' : ''}${b.coda ? '\u{1D10C}' : ''}`;
      ctx.fillText(sym, lx, mid + 1);
      lx += ctx.measureText(sym).width + 3;
    }
    // Chỉ dẫn ở cuối ô (căn phải, trước :| nếu có).
    const words = [b.repeatEnd && b.repeatEnd !== 2 ? `×${b.repeatEnd}` : '', b.jump === 'dc' ? 'D.C.' : b.jump === 'ds' ? 'D.S.' : '', b.toCoda ? 'To Coda' : '', b.fine ? 'Fine' : '']
      .filter(Boolean)
      .join(' ');
    if (words) {
      ctx.font = FONT_SMALL;
      ctx.textAlign = 'right';
      const right = xe - (b.repeatEnd ? 14 : 4);
      ctx.fillText(words, right, mid + 1, Math.max(12, right - lx));
      ctx.textAlign = 'left';
    }
  }
  // Cảnh báo cấu trúc (vd. :| không có lượt nào, D.S. thiếu segno): "!" đỏ ở góc phải trên của ô.
  if (d.barProblems?.size) {
    ctx.font = 'bold 11px system-ui, -apple-system, "Segoe UI", sans-serif';
    ctx.fillStyle = PROBLEM;
    ctx.textAlign = 'right';
    for (const i of d.barProblems) {
      const m = measures[i];
      if (!m || m.end < t0 || m.start > t1) continue;
      ctx.fillText('!', Math.round(tickToX(v, l, m.end)) - 4, r.y + 8);
    }
    ctx.textAlign = 'left';
  }
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.beginPath();
  ctx.arc(x, y, 1.6, 0, Math.PI * 2);
  ctx.fill();
}

// ───────────────────────── Làn ─────────────────────────

function laneLabel(ctx: CanvasRenderingContext2D, d: DrawInput, r: Rect, text: string) {
  const l = d.layout;
  ctx.fillStyle = PANEL;
  ctx.fillRect(0, r.y, l.keys.w, r.h);
  ctx.fillStyle = MUTED;
  ctx.font = FONT_SMALL;
  ctx.textAlign = 'right';
  ctx.fillText(text, l.keys.w - 6, r.y + Math.min(10, r.h / 2), l.keys.w - 8);
  ctx.textAlign = 'left';
  ctx.font = FONT;
}

function drawVelocityLane(ctx: CanvasRenderingContext2D, d: DrawInput, r: Rect, t0: number, t1: number) {
  const { layout: l, view: v, part } = d;
  laneLabel(ctx, d, r, t('Cường độ'));
  ctx.save();
  clip(ctx, r);
  ctx.fillStyle = '#18191d';
  ctx.fillRect(r.x, r.y, r.w, r.h);
  drawVerticalLines(ctx, d, r, t0, t1, false);
  const top = r.y + 4;
  const hh = r.h - 6;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.fillRect(r.x, Math.round(top + hh * (1 - 64 / 127)), r.w, 1);
  if (part) {
    const color = partColor(d.comp, part.id);
    const [i0, i1] = visibleRange(part.notes, t0, t1);
    const anySel = d.selection.size > 0;
    const bw = Math.max(2, Math.min(6, v.pxPerTick * d.comp.ppq * 0.08));
    // chưa chọn vẽ trước, đang chọn vẽ sau (nằm trên)
    for (const pass of [false, true]) {
      for (let i = i0; i < i1; i++) {
        const n = part.notes[i];
        if (n.tick < t0 - 10) continue;
        const sel = d.selection.has(n.id);
        if (sel !== pass) continue;
        const x = tickToX(v, l, n.tick);
        const bh = Math.max(1, (hh * n.vel) / 127);
        ctx.globalAlpha = sel ? 1 : anySel ? 0.35 : 0.8;
        ctx.fillStyle = sel ? '#ffffff' : noteColor(part, n, color);
        ctx.fillRect(x, top + hh - bh, bw, bh);
        ctx.fillRect(x - 1, top + hh - bh, bw + 2, 2);
      }
    }
    ctx.globalAlpha = 1;
  }
  if (d.velHint) {
    ctx.fillStyle = FG;
    ctx.font = FONT_SMALL;
    ctx.fillText(String(d.velHint.vel), d.velHint.x + 8, r.y + 10);
    ctx.font = FONT;
  }
  ctx.restore();
}

function drawPedalLane(ctx: CanvasRenderingContext2D, d: DrawInput, r: Rect, t0: number, t1: number) {
  const { layout: l, view: v, part } = d;
  laneLabel(ctx, d, r, t('Pedal'));
  ctx.save();
  clip(ctx, r);
  ctx.fillStyle = '#18191d';
  ctx.fillRect(r.x, r.y, r.w, r.h);
  drawVerticalLines(ctx, d, r, t0, t1, false);
  const spans = pedalSpans(part?.pedal);
  const y = r.y + 5;
  const h = r.h - 10;
  const draw = (s: PedalSpan, preview: boolean) => {
    if (s.end < t0 || s.start > t1) return;
    const x0 = tickToX(v, l, s.start);
    const x1 = Number.isFinite(s.end) ? tickToX(v, l, s.end) : r.x + r.w + 10;
    ctx.globalAlpha = preview ? 0.5 : 0.85;
    ctx.fillStyle = handL();
    ctx.fillRect(x0, y, Math.max(2, x1 - x0 - 1), h);
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(8, 9, 12, 0.6)';
    ctx.fillRect(x0, y, 2, h);
    ctx.fillRect(Math.max(x0, x1 - 3), y, 2, h);
  };
  for (const s of spans) draw(s, false);
  if (d.pedalPreview) draw(d.pedalPreview, true);
  ctx.restore();
}
