// Bộ điều khiển piano roll: giữ khung nhìn, nhận chuột / cảm ứng / phím, dựng lệnh (commands.ts) gửi lên màn hình cha
// và vẽ bằng rAF (rollDraw.ts). Không qua state React: PianoRoll.tsx chỉ tạo một lần rồi gọi setProps mỗi lần render.
//
// Lạc quan: lệnh gửi đi được áp ngay lên bản cục bộ (`comp`) để thao tác kéo liên tục không phải chờ React vẽ lại;
// khi props.composition đổi (cha đã áp lệnh) thì bản cục bộ thay bằng props. Mỗi thao tác kéo dùng một coalesceKey
// riêng ('roll:<loại>:<số>') → cả lần kéo là một bước hoàn tác.

import { PPQ, type CNote, type Composition, type Part } from '../../compose/types';
import {
  addNotes,
  deleteNotes,
  duplicateNotes,
  moveNotes,
  setPedal,
  updateNotes,
  type Command,
  type NewNote,
} from '../../compose/commands';
import { barLayout, contentEndTick, findPart, INSTRUMENTS, measureIndexAt, type BarLayout, type MeasureInfo } from '../../compose/model';
import { noteId } from '../../compose/ids';
import { loadNoteNameSettings, type NamingStyle } from '../../learn/notes';
import { drawPlayhead, drawRoll, type DrawInput } from './rollDraw';
import {
  centerOnRow,
  clampView,
  computeLayout,
  inRect,
  MeasureCache,
  pageFlip,
  pedalSpans,
  QUARTER_PX_DEFAULT,
  ROW_H_COARSE,
  ROW_H_FINE,
  rowModelFor,
  rowOf,
  scaleMask,
  snapTo,
  spansToEvents,
  tickToX,
  visibleRange,
  visibleTicks,
  xToTick,
  zoomAt,
  zoomRowsAt,
  type PedalSpan,
  type RollLayout,
  type RollView,
  type RowModel,
} from './pianoRollMath';

export type RollTool = 'draw' | 'select' | 'erase';

export interface RollProps {
  composition: Composition;
  partId: string;
  showOtherParts: boolean;
  selection: ReadonlySet<string>;
  tool: RollTool;
  snap: number;
  noteLength: number;
  getPlayheadTick: () => number | null;
  followPlayhead: boolean;
  scaleHighlight?: { fifths: number; mode: 'major' | 'minor' } | null;
  lanes: { velocity: boolean; pedal: boolean };
  loopRange?: readonly [number, number] | null;
  onCommand: (cmd: Command, opts?: { coalesceKey?: string }) => void;
  onSelect: (ids: Set<string>) => void;
  onPreview: (midi: number, on: boolean, velocity?: number) => void;
  onSeek: (tick: number) => void;
  onLoopChange?: (range: [number, number] | null) => void;
  /**
   * Mở trình sửa dấu lặp của ô nhịp bắt đầu ở `tick`: chuột phải / nhấn giữ (cảm ứng) trên thước. `at` = toạ độ màn
   * hình (clientX / clientY) để đặt popover. Thiếu (bài chỉ-xem) → không mở.
   */
  onBarMenu?: (tick: number, at: { x: number; y: number }) => void;
  /** Chỉ số ô viết có cảnh báo cấu trúc dấu lặp (vẽ "!" trên thước). */
  barProblems?: ReadonlySet<number> | null;
  /** Chỉ xem (bài từ link chia sẻ): không gửi lệnh sửa nào (vẫn chọn, nghe thử, tua, đặt vòng lặp được). */
  readOnly?: boolean;
}

/** Nhấn giữ bao lâu (ms) thì thành khung chọn / vẽ khi dùng cảm ứng. */
const LONG_PRESS_MS = 400;
/** Ngưỡng (px) phân biệt bấm và kéo. */
const DRAG_PX = 4;
const TOUCH_DRAG_PX = 8;
/** Vận tốc nốt vẽ mới mặc định (1..127). */
const DEFAULT_VEL = 80;
const WHEEL_LINE = 16;

interface Pt {
  x: number;
  y: number;
}

type Orig = Map<string, { tick: number; midi: number; dur: number; row: number }>;

type Gesture =
  | { kind: 'pan'; id: number; start: Pt; view: RollView }
  | { kind: 'touchPending'; id: number; start: Pt; timer: number; alt: boolean }
  | { kind: 'marquee'; id: number; start: Pt; cur: Pt; base: ReadonlySet<string> }
  | {
      kind: 'move';
      id: number;
      key: string;
      start: Pt;
      startTick: number;
      startRow: number;
      anchor: string;
      orig: Orig;
      moved: boolean;
      dupe: boolean;
      /** Thả mà không kéo → chỉ chọn nốt này. */
      selectOnly: string | null;
      previewMidi: number | null;
    }
  | { kind: 'resize'; id: number; key: string; startTick: number; anchor: string; orig: Orig; moved: boolean }
  | { kind: 'draw'; id: number; key: string; start: Pt; noteId: string; tick: number; midi: number; dragging: boolean }
  | { kind: 'erase'; id: number; key: string; last: Pt; erased: Set<string> }
  | { kind: 'keys'; id: number; midi: number; start: Pt; touch: boolean }
  | { kind: 'ruler'; id: number; start: Pt; tick: number; dragging: boolean; end: number; timer: number; client: Pt }
  | { kind: 'vel'; id: number; key: string; anchor: string; anchorVel: number; orig: Map<string, number> }
  | { kind: 'velPaint'; id: number; key: string; last: Pt; only: ReadonlySet<string> | null }
  | { kind: 'pedalDraw'; id: number; key: string; start: number; cur: number }
  | { kind: 'pedalEdge'; id: number; key: string; spans: PedalSpan[]; index: number; edge: 'start' | 'end' }
  | { kind: 'pedalClick'; id: number; start: Pt; spans: PedalSpan[]; index: number }
  | { kind: 'pinch'; ids: [number, number]; start: [Pt, Pt]; view: RollView };

let keySeq = 0;
const nextKey = (kind: string) => `roll:${kind}:${++keySeq}`;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export class RollController {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly off: HTMLCanvasElement;
  private readonly offCtx: CanvasRenderingContext2D;
  private props: RollProps;
  private lastPropComp: Composition | null = null;
  private lastPropSel: ReadonlySet<string> | null = null;
  private lastPartId: string | null = null;
  /** Bản cục bộ (lạc quan) của bài / vùng chọn. */
  private comp: Composition;
  private sel: ReadonlySet<string>;
  private part: Part | undefined;
  private rows: RowModel;
  private rowsFor: Part | undefined | null = null;
  private readonly measureCache = new MeasureCache();
  private measures: MeasureInfo[] = [];
  private scale: boolean[] | null = null;
  private scaleKey = '';
  private naming: NamingStyle = loadNoteNameSettings().style;

  private cssW = 0;
  private cssH = 0;
  private dpr = 0;
  private layout: RollLayout;
  private view: RollView;
  private readonly coarse: boolean;
  private needInitialScroll = true;

  private gesture: Gesture | null = null;
  private readonly pointers = new Map<number, Pt>();
  private hoverRow = -1;
  private pressed = new Set<number>();
  private loopDraft: [number, number] | null = null;
  private pedalPreview: PedalSpan | null = null;
  private barCache: { comp: Composition; measures: MeasureInfo[]; value: BarLayout } | null = null;
  private velHint: { x: number; vel: number } | null = null;
  private lastVel = DEFAULT_VEL;
  private previewTimer = 0;

  private dirty = true;
  private lastPlayhead: number | null = null;
  private raf = 0;
  private readonly observer: ResizeObserver;
  private readonly unbind: () => void;

  constructor(canvas: HTMLCanvasElement, props: RollProps) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.off = document.createElement('canvas');
    this.offCtx = this.off.getContext('2d')!;
    this.props = props;
    this.comp = props.composition;
    this.sel = props.selection;
    this.part = findPart(this.comp, props.partId);
    this.rows = rowModelFor(this.part);
    this.coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    this.view = {
      scrollTick: 0,
      pxPerTick: QUARTER_PX_DEFAULT / PPQ,
      scrollY: 0,
      rowH: this.coarse ? ROW_H_COARSE : ROW_H_FINE,
    };
    this.layout = this.makeLayout();
    this.setProps(props);

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.resize();
    this.unbind = this.bind();
    const frame = () => {
      this.raf = requestAnimationFrame(frame);
      this.frame();
    };
    this.raf = requestAnimationFrame(frame);
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.observer.disconnect();
    this.unbind();
    this.endPreviewAll();
    if (this.gesture?.kind === 'touchPending' || this.gesture?.kind === 'ruler') clearTimeout(this.gesture.timer);
  }

  // ───────────────────────── props ─────────────────────────

  setProps(p: RollProps): void {
    const prev = this.props;
    this.props = p;
    if (p.composition !== this.lastPropComp) {
      this.lastPropComp = p.composition;
      this.comp = p.composition;
    }
    if (p.selection !== this.lastPropSel) {
      this.lastPropSel = p.selection;
      this.sel = p.selection;
    }
    if (p.partId !== this.lastPartId) {
      this.lastPartId = p.partId;
      this.needInitialScroll = true;
      if (this.gesture && this.gesture.kind !== 'pinch' && this.gesture.kind !== 'pan') this.cancelGesture();
    }
    const sk = p.scaleHighlight ? `${p.scaleHighlight.fifths}:${p.scaleHighlight.mode}` : '';
    if (sk !== this.scaleKey) {
      this.scaleKey = sk;
      this.scale = scaleMask(p.scaleHighlight);
    }
    if (prev.lanes.velocity !== p.lanes.velocity || prev.lanes.pedal !== p.lanes.pedal) this.layout = this.makeLayout();
    this.naming = loadNoteNameSettings().style;
    this.sync();
    this.setView(this.view);
  }

  /** Cập nhật dữ liệu suy ra từ bài cục bộ. */
  private sync(): void {
    this.part = findPart(this.comp, this.props.partId);
    if (this.part !== this.rowsFor) {
      const wasDrums = this.rows.drums;
      const oldTop = this.rows.rows[0];
      this.rows = rowModelFor(this.part);
      this.rowsFor = this.part;
      // Dải phím nới thêm phía trên → giữ nguyên chỗ đang nhìn.
      if (!this.needInitialScroll && wasDrums === this.rows.drums && oldTop !== this.rows.rows[0]) {
        this.view = { ...this.view, scrollY: this.view.scrollY + (this.rows.rows[0] - oldTop) * this.view.rowH };
      }
      const lay = this.makeLayout();
      if (lay.keys.w !== this.layout.keys.w || !!lay.ped !== !!this.layout.ped) this.layout = lay;
    }
    const end = this.endTick();
    this.measures = this.measureCache.get(this.comp, end + this.visibleSpan() * 2);
  }

  private endTick(): number {
    const ppq = this.comp.ppq || PPQ;
    return Math.max(contentEndTick(this.comp) + ppq * 4 * 8, ppq * 4 * 16);
  }

  private visibleSpan(): number {
    return visibleTicks(this.view, this.layout) || 0;
  }

  private pedalLane(): boolean {
    return this.props.lanes.pedal && this.part?.instrument === 'piano';
  }

  private makeLayout(): RollLayout {
    return computeLayout(this.cssW, this.cssH, {
      drums: this.rows.drums,
      velocity: this.props.lanes.velocity,
      pedal: this.pedalLane(),
    });
  }

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    if (rect.width === this.cssW && rect.height === this.cssH && dpr === this.dpr) return;
    this.cssW = rect.width;
    this.cssH = rect.height;
    this.dpr = dpr;
    const pw = Math.max(1, Math.round(this.cssW * dpr));
    const ph = Math.max(1, Math.round(this.cssH * dpr));
    this.canvas.width = pw;
    this.canvas.height = ph;
    this.off.width = pw;
    this.off.height = ph;
    this.layout = this.makeLayout();
    this.setView(this.view);
  }

  private setView(v: RollView): void {
    this.view = clampView(v, this.layout, this.rows.rows.length, this.endTick(), this.comp.ppq || PPQ);
    const need = this.view.scrollTick + this.visibleSpan() * 2;
    this.measures = this.measureCache.get(this.comp, need);
    this.dirty = true;
  }

  /** Lần đầu mở / đổi bè: cuộn dọc tới vùng nốt của bè (hoặc quanh Đô giữa / tầm âm nhạc cụ). */
  private initialScroll(): void {
    this.needInitialScroll = false;
    const part = this.part;
    if (!part || this.rows.drums) {
      this.setView({ ...this.view, scrollY: 0 });
      return;
    }
    let target = 60;
    if (part.notes.length) {
      // trung bình cao độ các nốt đầu bài (tối đa 400 nốt) — đủ đại diện, không duyệt cả bài dài
      let sum = 0;
      const k = Math.min(400, part.notes.length);
      for (let i = 0; i < k; i++) sum += part.notes[i].midi;
      target = Math.round(sum / k);
    } else if (part.instrument !== 'piano') {
      const [lo, hi] = INSTRUMENTS[part.instrument]?.range ?? [48, 72];
      target = Math.round((lo + hi) / 2);
    }
    const row = rowOf(this.rows, target);
    this.setView(centerOnRow(this.view, this.layout, row < 0 ? 0 : row));
  }

  // ───────────────────────── vẽ ─────────────────────────

  private frame(): void {
    if (window.devicePixelRatio !== this.dpr) this.resize();
    if (this.cssW <= 0 || this.cssH <= 0) return;
    if (this.needInitialScroll && this.layout.grid.h > 0) this.initialScroll();
    let ph: number | null = null;
    try {
      ph = this.props.getPlayheadTick();
    } catch {
      ph = null;
    }
    const moving = ph !== null && ph !== this.lastPlayhead;
    if (moving && this.props.followPlayhead && !this.gesture) {
      const flip = pageFlip(this.view.scrollTick, this.visibleSpan(), ph!);
      if (flip !== null) this.setView({ ...this.view, scrollTick: flip });
    }
    const phChanged = ph !== this.lastPlayhead;
    this.lastPlayhead = ph;
    if (!this.dirty && !phChanged) return;
    const ctx = this.ctx;
    if (this.dirty) {
      this.dirty = false;
      this.offCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      drawRoll(this.offCtx, this.drawInput());
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.off, 0, 0);
    if (ph !== null) {
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      drawPlayhead(ctx, this.layout, this.view, ph);
    }
  }

  private drawInput(): DrawInput {
    const g = this.gesture;
    let marquee: DrawInput['marquee'] = null;
    if (g?.kind === 'marquee') marquee = { x0: g.start.x, y0: g.start.y, x1: g.cur.x, y1: g.cur.y };
    return {
      layout: this.layout,
      view: this.view,
      comp: this.comp,
      part: this.part,
      rows: this.rows,
      measures: this.measures,
      snap: this.props.snap,
      selection: this.sel,
      showOtherParts: this.props.showOtherParts,
      scale: this.rows.drums ? null : this.scale,
      naming: this.naming,
      pressed: this.pressed,
      hoverRow: this.hoverRow,
      marquee,
      loop: this.loopDraft ?? this.props.loopRange ?? null,
      bars: this.barLayout(),
      barProblems: this.props.barProblems ?? null,
      pedalPreview: this.pedalPreview,
      velHint: this.velHint,
    };
  }

  /** Vùng lặp + khung volta để vẽ (nhớ theo bài / danh sách ô). */
  private barLayout(): BarLayout | null {
    if (!this.comp.bars?.length) return null;
    const cache = this.barCache;
    if (cache && cache.comp === this.comp && cache.measures === this.measures) return cache.value;
    const value = barLayout(this.comp, this.measures);
    this.barCache = { comp: this.comp, measures: this.measures, value };
    return value;
  }

  /** Mở trình sửa dấu lặp của ô chứa toạ độ x (px trong canvas) tại toạ độ màn hình `client`. */
  private openBarMenu(x: number, client: Pt): void {
    const ms = this.measures;
    if (!this.props.onBarMenu || !ms.length) return;
    const m = ms[measureIndexAt(ms, Math.max(0, this.tickAt(x)))];
    this.props.onBarMenu(m.start, client);
  }

  /** Số đo hiệu năng (thử nghiệm): vẽ lại toàn bộ `n` lần, trả ms trung bình. */
  benchmark(n = 60): number {
    const t0 = performance.now();
    for (let i = 0; i < n; i++) {
      this.offCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      drawRoll(this.offCtx, this.drawInput());
    }
    return (performance.now() - t0) / n;
  }

  /** Cuộn tới (thử nghiệm / màn hình cha): tick ở mép trái, hàng trên cùng. */
  scrollTo(tick: number, midi?: number): void {
    const v = { ...this.view, scrollTick: tick };
    if (midi !== undefined) {
      const row = rowOf(this.rows, midi);
      if (row >= 0) Object.assign(v, centerOnRow(v, this.layout, row));
    }
    this.setView(v);
  }

  /** Toạ độ (px CSS, gốc = góc trái trên canvas) của nốt thuộc bè đang sửa; null nếu không có / không có hàng. */
  noteRect(id: string): { x: number; y: number; w: number; h: number } | null {
    const n = this.part?.notes.find((x) => x.id === id);
    if (!n) return null;
    const row = rowOf(this.rows, n.midi);
    if (row < 0) return null;
    return {
      x: tickToX(this.view, this.layout, n.tick),
      y: this.layout.grid.y + row * this.view.rowH - this.view.scrollY,
      w: Math.max(3, n.dur * this.view.pxPerTick - 1),
      h: Math.max(2, this.view.rowH - 1),
    };
  }

  /** Hình học hiện tại (để màn hình cha đặt lớp phủ, vd. ô gõ lời trên nốt). */
  geometry(): { layout: RollLayout; view: RollView; rowOfMidi: (midi: number) => number } {
    return { layout: this.layout, view: this.view, rowOfMidi: (m) => rowOf(this.rows, m) };
  }

  // ───────────────────────── lệnh ─────────────────────────

  private send(cmd: Command | null, key?: string): boolean {
    if (!cmd || this.props.readOnly) return false;
    this.comp = cmd.apply(this.comp);
    this.sync();
    this.dirty = true;
    this.props.onCommand(cmd, key ? { coalesceKey: key } : undefined);
    return true;
  }

  private select(ids: Set<string>): void {
    this.sel = ids;
    this.dirty = true;
    this.props.onSelect(ids);
    if (ids.size === 1 && this.part) {
      const n = this.part.notes.find((x) => ids.has(x.id));
      if (n) this.lastVel = n.vel;
    }
  }

  // ───────────────────────── nghe thử ─────────────────────────

  private previewOn(midi: number, vel = this.lastVel): void {
    if (this.pressed.has(midi)) return;
    this.pressed.add(midi);
    this.dirty = true;
    this.props.onPreview(midi, true, clamp(vel / 127, 0.05, 1));
  }

  private previewOff(midi: number): void {
    if (!this.pressed.delete(midi)) return;
    this.dirty = true;
    this.props.onPreview(midi, false);
  }

  private endPreviewAll(): void {
    clearTimeout(this.previewTimer);
    for (const m of [...this.pressed]) this.previewOff(m);
  }

  /** Nghe thử ngắn (phím mũi tên). */
  private blip(midi: number, vel: number): void {
    this.endPreviewAll();
    this.previewOn(midi, vel);
    this.previewTimer = window.setTimeout(() => this.previewOff(midi), 220);
  }

  // ───────────────────────── hit test ─────────────────────────

  private pt(e: { clientX: number; clientY: number }): Pt {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private rowAt(y: number): number {
    return Math.floor((y - this.layout.grid.y + this.view.scrollY) / this.view.rowH);
  }

  private tickAt(x: number): number {
    return xToTick(this.view, this.layout, x);
  }

  /** Nốt của bè đang sửa dưới điểm p; `edge` = trong vùng mép phải (đổi độ dài). */
  private hitNote(p: Pt, touch: boolean): { note: CNote; edge: boolean } | null {
    const part = this.part;
    if (!part || !inRect(this.layout.grid, p.x, p.y)) return null;
    const row = this.rowAt(p.y);
    const midi = this.rows.rows[row];
    if (midi === undefined) return null;
    const v = this.view;
    const tol = (touch ? 6 : 2) / v.pxPerTick;
    const t = this.tickAt(p.x);
    const [i0, i1] = visibleRange(part.notes, t - tol, t + tol + 1);
    let best: CNote | null = null;
    for (let i = i1 - 1; i >= i0; i--) {
      const n = part.notes[i];
      if (n.midi !== midi) continue;
      const w = Math.max(3, n.dur * v.pxPerTick);
      const x0 = tickToX(v, this.layout, n.tick);
      if (p.x >= x0 - (touch ? 4 : 0) && p.x <= x0 + w + (touch ? 4 : 1)) {
        best = n;
        break;
      }
    }
    if (!best) return null;
    const w = Math.max(3, best.dur * v.pxPerTick);
    const x0 = tickToX(v, this.layout, best.tick);
    const zone = touch ? Math.min(16, w * 0.4) : Math.min(8, Math.max(3, w * 0.3));
    return { note: best, edge: w >= 8 && p.x >= x0 + w - zone };
  }

  private snapshot(ids: Iterable<string>): Orig {
    const set = ids instanceof Set ? ids : new Set(ids);
    const out: Orig = new Map();
    for (const n of this.part?.notes ?? []) {
      if (set.has(n.id)) out.set(n.id, { tick: n.tick, midi: n.midi, dur: n.dur, row: rowOf(this.rows, n.midi) });
    }
    return out;
  }

  private newNoteStaff(midi: number): 1 | 2 {
    return this.part?.staves === 2 && midi < 60 ? 2 : 1;
  }

  // ───────────────────────── sự kiện ─────────────────────────

  private bind(): () => void {
    const c = this.canvas;
    const down = (e: PointerEvent) => this.onDown(e);
    const move = (e: PointerEvent) => this.onMove(e);
    const up = (e: PointerEvent) => this.onUp(e, false);
    const cancel = (e: PointerEvent) => this.onUp(e, true);
    const wheel = (e: WheelEvent) => this.onWheel(e);
    const key = (e: KeyboardEvent) => this.onKey(e);
    const leave = () => {
      if (this.hoverRow !== -1) {
        this.hoverRow = -1;
        this.dirty = true;
      }
    };
    const menu = (e: Event) => e.preventDefault();
    const dbl = (e: MouseEvent) => {
      const p = this.pt(e);
      if (inRect(this.layout.ruler, p.x, p.y) && this.props.onLoopChange) this.props.onLoopChange(null);
    };
    c.addEventListener('pointerdown', down);
    c.addEventListener('pointermove', move);
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', cancel);
    c.addEventListener('pointerleave', leave);
    c.addEventListener('wheel', wheel, { passive: false });
    c.addEventListener('keydown', key);
    c.addEventListener('contextmenu', menu);
    c.addEventListener('dblclick', dbl);
    return () => {
      c.removeEventListener('pointerdown', down);
      c.removeEventListener('pointermove', move);
      c.removeEventListener('pointerup', up);
      c.removeEventListener('pointercancel', cancel);
      c.removeEventListener('pointerleave', leave);
      c.removeEventListener('wheel', wheel);
      c.removeEventListener('keydown', key);
      c.removeEventListener('contextmenu', menu);
      c.removeEventListener('dblclick', dbl);
    };
  }

  private onDown(e: PointerEvent): void {
    const p = this.pt(e);
    this.pointers.set(e.pointerId, p);
    const touch = e.pointerType === 'touch';
    if (!touch || this.pointers.size === 1) this.canvas.focus({ preventScroll: true });
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // con trỏ giả lập (thử nghiệm) có thể không bắt được
    }

    // Ngón thứ hai → chụm / kéo hai ngón (bỏ thao tác một ngón đang chờ).
    if (touch && this.pointers.size === 2) {
      const g = this.gesture;
      if (g && g.kind !== 'pinch') {
        if (g.kind === 'touchPending' || g.kind === 'pan' || g.kind === 'marquee' || g.kind === 'keys') this.cancelGesture();
        else this.finishGesture(g, false);
      }
      const ids = [...this.pointers.keys()] as [number, number];
      this.gesture = { kind: 'pinch', ids, start: [this.pointers.get(ids[0])!, this.pointers.get(ids[1])!], view: this.view };
      return;
    }
    if (this.gesture) return;
    e.preventDefault();

    const l = this.layout;
    const id = e.pointerId;

    // Nút giữa: kéo để cuộn.
    if (e.button === 1) {
      this.gesture = { kind: 'pan', id, start: p, view: this.view };
      return;
    }

    if (inRect(l.ruler, p.x, p.y)) {
      // Chuột phải trên thước → sửa dấu lặp của ô.
      if (e.button === 2) {
        this.openBarMenu(p.x, { x: e.clientX, y: e.clientY });
        return;
      }
      if (e.button !== 0) return;
      const client = { x: e.clientX, y: e.clientY };
      // Cảm ứng: nhấn giữ (không kéo) → sửa dấu lặp.
      const timer =
        touch && this.props.onBarMenu
          ? window.setTimeout(() => {
              const g = this.gesture;
              if (g?.kind !== 'ruler' || g.id !== id || g.dragging) return;
              this.gesture = null;
              this.loopDraft = null;
              try {
                navigator.vibrate?.(15);
              } catch {
                // không rung được thì thôi
              }
              this.openBarMenu(g.start.x, g.client);
            }, LONG_PRESS_MS)
          : 0;
      this.gesture = { kind: 'ruler', id, start: p, tick: this.tickAt(p.x), dragging: false, end: this.tickAt(p.x), timer, client };
      return;
    }

    if (inRect(l.keys, p.x, p.y)) {
      if (e.button !== 0) return;
      const midi = this.rows.rows[this.rowAt(p.y)];
      if (midi === undefined) return;
      this.previewOn(midi, 96);
      this.gesture = { kind: 'keys', id, midi, start: p, touch };
      return;
    }

    if (l.vel && inRect({ x: 0, y: l.vel.y, w: l.w, h: l.vel.h }, p.x, p.y)) {
      if (p.x >= l.vel.x) this.downVelocity(id, p, touch);
      return;
    }

    if (l.ped && inRect({ x: 0, y: l.ped.y, w: l.w, h: l.ped.h }, p.x, p.y)) {
      if (p.x >= l.ped.x) this.downPedal(id, p, touch, e.button === 2 || this.props.tool === 'erase');
      return;
    }

    if (!inRect(l.grid, p.x, p.y) || !this.part) return;

    // Chuột phải: xoá (mọi công cụ).
    if (e.button === 2 || (this.props.tool === 'erase' && (!touch || this.hitNote(p, touch)))) {
      if (e.button !== 0 && e.button !== 2) return;
      this.gesture = { kind: 'erase', id, key: nextKey('erase'), last: p, erased: new Set() };
      this.eraseAlong(p, p);
      return;
    }
    if (e.button !== 0) return;

    const hit = this.hitNote(p, touch);
    if (hit) {
      this.downOnNote(id, p, hit.note, hit.edge, e.shiftKey || e.ctrlKey || e.metaKey, e.altKey);
      return;
    }

    if (touch) {
      const timer = window.setTimeout(() => this.longPress(id), LONG_PRESS_MS);
      this.gesture = { kind: 'touchPending', id, start: p, timer, alt: e.altKey };
      return;
    }

    if (this.props.tool === 'draw') this.beginDraw(id, p);
    else this.beginMarquee(id, p, e.shiftKey || e.ctrlKey || e.metaKey);
  }

  private downOnNote(id: number, p: Pt, n: CNote, edge: boolean, additive: boolean, alt: boolean): void {
    let sel = this.sel;
    let selectOnly: string | null = null;
    if (additive && this.props.tool === 'select') {
      const next = new Set(sel);
      if (next.has(n.id)) next.delete(n.id);
      else next.add(n.id);
      this.select(next);
      if (!next.has(n.id)) return;
      sel = next;
    } else if (!sel.has(n.id)) {
      sel = new Set([n.id]);
      this.select(sel as Set<string>);
    } else {
      selectOnly = sel.size > 1 ? n.id : null;
      this.lastVel = n.vel;
    }
    const ids = sel.has(n.id) ? sel : new Set([n.id]);
    const orig = this.snapshot(ids);
    if (edge) {
      this.gesture = { kind: 'resize', id, key: nextKey('resize'), startTick: this.tickAt(p.x), anchor: n.id, orig, moved: false };
      return;
    }
    this.previewOn(n.midi, n.vel);
    this.gesture = {
      kind: 'move',
      id,
      key: nextKey(alt ? 'dupe' : 'move'),
      start: p,
      startTick: this.tickAt(p.x),
      startRow: this.rowAt(p.y),
      anchor: n.id,
      orig,
      moved: false,
      dupe: alt,
      selectOnly,
      previewMidi: n.midi,
    };
  }

  private beginDraw(id: number, p: Pt): void {
    const part = this.part;
    if (!part) return;
    const midi = this.rows.rows[this.rowAt(p.y)];
    if (midi === undefined) return;
    const tick = Math.max(0, snapTo(this.tickAt(p.x), this.props.snap, this.measures, 'floor'));
    const len = this.props.noteLength > 0 ? this.props.noteLength : PPQ;
    const nid = noteId();
    const key = nextKey('draw');
    const ok = this.send(
      addNotes(this.comp, part.id, [{ id: nid, tick, dur: Math.round(len), midi, vel: this.lastVel, staff: this.newNoteStaff(midi) }]),
      key,
    );
    if (!ok) return;
    this.select(new Set([nid]));
    this.previewOn(midi);
    this.gesture = { kind: 'draw', id, key, start: p, noteId: nid, tick, midi, dragging: false };
  }

  private beginMarquee(id: number, p: Pt, additive: boolean): void {
    this.gesture = { kind: 'marquee', id, start: p, cur: p, base: additive ? new Set(this.sel) : new Set() };
    this.dirty = true;
  }

  private longPress(id: number): void {
    const g = this.gesture;
    if (!g || g.kind !== 'touchPending' || g.id !== id) return;
    this.gesture = null;
    try {
      navigator.vibrate?.(15);
    } catch {
      // không rung được thì thôi
    }
    if (this.props.tool === 'draw') this.beginDraw(id, g.start);
    else if (this.props.tool === 'erase') {
      this.gesture = { kind: 'erase', id, key: nextKey('erase'), last: g.start, erased: new Set() };
      this.eraseAlong(g.start, g.start);
    } else this.beginMarquee(id, g.start, false);
  }

  private downVelocity(id: number, p: Pt, touch: boolean): void {
    const part = this.part;
    if (!part) return;
    const tol = touch ? 10 : 5;
    const t0 = this.tickAt(p.x - tol);
    const t1 = this.tickAt(p.x + tol);
    const [i0, i1] = visibleRange(part.notes, t0, t1);
    const cands: CNote[] = [];
    for (let i = i0; i < i1; i++) {
      const n = part.notes[i];
      if (n.tick >= t0 && n.tick <= t1) cands.push(n);
    }
    const key = nextKey('vel');
    if (cands.length) {
      const selected = cands.filter((n) => this.sel.has(n.id));
      const pool = selected.length ? selected : cands;
      const vAt = this.velAt(p.y);
      let anchor = pool[0];
      for (const n of pool) if (Math.abs(n.vel - vAt) < Math.abs(anchor.vel - vAt)) anchor = n;
      const ids = selected.length ? this.sel : new Set([anchor.id]);
      const orig = new Map<string, number>();
      for (const n of part.notes) if (ids.has(n.id)) orig.set(n.id, n.vel);
      this.gesture = { kind: 'vel', id, key, anchor: anchor.id, anchorVel: anchor.vel, orig };
      this.dragVelocity(p);
      return;
    }
    this.gesture = { kind: 'velPaint', id, key, last: p, only: this.sel.size ? this.sel : null };
    this.paintVelocity(p, p);
  }

  private velAt(y: number): number {
    const r = this.layout.vel!;
    const top = r.y + 4;
    const hh = r.h - 6;
    return clamp(Math.round(((top + hh - y) / hh) * 127), 1, 127);
  }

  private dragVelocity(p: Pt): void {
    const g = this.gesture;
    if (g?.kind !== 'vel' || !this.part) return;
    const target = this.velAt(p.y);
    const d = target - g.anchorVel;
    const cmd = updateNotes(
      this.comp,
      this.part.id,
      g.orig.keys(),
      (n) => ({ ...n, vel: clamp((g.orig.get(n.id) ?? n.vel) + d, 1, 127) }),
      'Đổi cường độ',
    );
    this.send(cmd, g.key);
    this.lastVel = target;
    this.velHint = { x: p.x, vel: target };
    this.dirty = true;
  }

  private paintVelocity(a: Pt, b: Pt): void {
    const g = this.gesture;
    if (g?.kind !== 'velPaint' || !this.part) return;
    const x0 = Math.min(a.x, b.x) - 3;
    const x1 = Math.max(a.x, b.x) + 3;
    const t0 = this.tickAt(x0);
    const t1 = this.tickAt(x1);
    const vel = this.velAt(b.y);
    const ids: string[] = [];
    const [i0, i1] = visibleRange(this.part.notes, t0, t1);
    for (let i = i0; i < i1; i++) {
      const n = this.part.notes[i];
      if (n.tick < t0 || n.tick > t1) continue;
      if (g.only && !g.only.has(n.id)) continue;
      if (n.vel !== vel) ids.push(n.id);
    }
    if (ids.length) this.send(updateNotes(this.comp, this.part.id, ids, (n) => ({ ...n, vel }), 'Đổi cường độ'), g.key);
    this.velHint = { x: b.x, vel };
    this.dirty = true;
  }

  private downPedal(id: number, p: Pt, touch: boolean, erase: boolean): void {
    const part = this.part;
    if (!part) return;
    const spans = pedalSpans(part.pedal);
    const tol = touch ? 12 : 6;
    const v = this.view;
    const l = this.layout;
    const tick = this.tickAt(p.x);
    for (let i = 0; i < spans.length; i++) {
      const s = spans[i];
      const xs = tickToX(v, l, s.start);
      const xe = Number.isFinite(s.end) ? tickToX(v, l, s.end) : Infinity;
      if (!erase && Math.abs(p.x - xs) <= tol) {
        this.gesture = { kind: 'pedalEdge', id, key: nextKey('pedal'), spans, index: i, edge: 'start' };
        return;
      }
      if (!erase && Number.isFinite(xe) && Math.abs(p.x - xe) <= tol) {
        this.gesture = { kind: 'pedalEdge', id, key: nextKey('pedal'), spans, index: i, edge: 'end' };
        return;
      }
      if (p.x > xs && p.x < xe) {
        if (erase) {
          this.send(setPedal(this.comp, part.id, spansToEvents(spans.filter((_, k) => k !== i))));
          return;
        }
        this.gesture = { kind: 'pedalClick', id, start: p, spans, index: i };
        return;
      }
    }
    if (erase) return;
    const start = Math.max(0, snapTo(tick, this.props.snap, this.measures, 'floor'));
    this.gesture = { kind: 'pedalDraw', id, key: nextKey('pedal'), start, cur: start };
    this.pedalPreview = { start, end: start };
    this.dirty = true;
  }

  private onMove(e: PointerEvent): void {
    const p = this.pt(e);
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, p);
    const g = this.gesture;
    if (!g) {
      if (e.pointerType !== 'touch') this.hover(p);
      return;
    }
    if (g.kind === 'pinch') {
      if (!g.ids.includes(e.pointerId)) return;
      this.pinch(g);
      return;
    }
    if (g.id !== e.pointerId) return;
    const touch = e.pointerType === 'touch';
    switch (g.kind) {
      case 'touchPending': {
        if (Math.hypot(p.x - g.start.x, p.y - g.start.y) > TOUCH_DRAG_PX) {
          clearTimeout(g.timer);
          this.gesture = { kind: 'pan', id: g.id, start: g.start, view: this.view };
          this.pan(this.gesture, p);
        }
        return;
      }
      case 'pan':
        this.pan(g, p);
        return;
      case 'marquee':
        g.cur = p;
        this.updateMarquee(g);
        return;
      case 'move':
        this.dragMove(g, p, touch);
        return;
      case 'resize':
        this.dragResize(g, p);
        return;
      case 'draw':
        this.dragDraw(g, p);
        return;
      case 'erase':
        this.eraseAlong(g.last, p);
        g.last = p;
        return;
      case 'keys': {
        if (g.touch && Math.abs(p.y - g.start.y) > TOUCH_DRAG_PX) {
          this.previewOff(g.midi);
          this.gesture = { kind: 'pan', id: g.id, start: g.start, view: this.view };
          this.pan(this.gesture, p);
          return;
        }
        const midi = this.rows.rows[this.rowAt(p.y)];
        if (midi !== undefined && midi !== g.midi) {
          this.previewOff(g.midi);
          this.previewOn(midi, 96);
          g.midi = midi;
        }
        return;
      }
      case 'ruler': {
        if (!g.dragging && Math.abs(p.x - g.start.x) > (touch ? TOUCH_DRAG_PX : DRAG_PX)) {
          g.dragging = true;
          clearTimeout(g.timer);
        }
        if (g.dragging) {
          g.end = this.tickAt(p.x);
          if (this.props.onLoopChange) this.loopDraft = this.loopFrom(g.tick, g.end);
          else this.props.onSeek(Math.max(0, Math.round(g.end)));
          this.dirty = true;
        }
        return;
      }
      case 'vel':
        this.dragVelocity(p);
        return;
      case 'velPaint':
        this.paintVelocity(g.last, p);
        g.last = p;
        return;
      case 'pedalDraw': {
        g.cur = Math.max(0, snapTo(this.tickAt(p.x), this.props.snap, this.measures));
        this.pedalPreview = { start: Math.min(g.start, g.cur), end: Math.max(g.start, g.cur) };
        this.dirty = true;
        return;
      }
      case 'pedalEdge': {
        const part = this.part;
        if (!part) return;
        const t = Math.max(0, snapTo(this.tickAt(p.x), this.props.snap, this.measures));
        const spans = g.spans.map((s) => ({ ...s }));
        const s = spans[g.index];
        const minLen = this.props.snap > 0 ? this.props.snap : 30;
        if (g.edge === 'start') s.start = Math.min(t, s.end - minLen);
        else s.end = Math.max(t, s.start + minLen);
        this.send(setPedal(this.comp, part.id, spansToEvents(spans)), g.key);
        return;
      }
      case 'pedalClick':
        if (Math.abs(p.x - g.start.x) > (touch ? TOUCH_DRAG_PX : DRAG_PX)) this.gesture = null;
        return;
    }
  }

  private onUp(e: PointerEvent, cancelled: boolean): void {
    this.pointers.delete(e.pointerId);
    try {
      if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    } catch {
      // bỏ qua
    }
    const g = this.gesture;
    if (!g) return;
    if (g.kind === 'pinch') {
      if (!g.ids.includes(e.pointerId)) return;
      this.gesture = null;
      // ngón còn lại tiếp tục cuộn
      const rest = [...this.pointers.entries()][0];
      if (rest) this.gesture = { kind: 'pan', id: rest[0], start: rest[1], view: this.view };
      return;
    }
    if (g.id !== e.pointerId) return;
    this.finishGesture(g, cancelled);
  }

  private finishGesture(g: Gesture, cancelled: boolean): void {
    this.gesture = null;
    this.dirty = true;
    switch (g.kind) {
      case 'touchPending': {
        clearTimeout(g.timer);
        if (cancelled) return;
        // chạm nhanh lên nền
        if (this.props.tool === 'draw') {
          this.beginDraw(g.id, g.start);
          const d = this.gesture as Gesture | null;
          this.gesture = null;
          if (d?.kind === 'draw') {
            clearTimeout(this.previewTimer);
            this.previewTimer = window.setTimeout(() => this.previewOff(d.midi), 220);
          }
        } else if (this.props.tool === 'select' && this.sel.size) this.select(new Set());
        return;
      }
      case 'marquee': {
        if (!cancelled && Math.hypot(g.cur.x - g.start.x, g.cur.y - g.start.y) < DRAG_PX && !g.base.size && this.sel.size) {
          this.select(new Set());
        }
        return;
      }
      case 'move':
        if (g.previewMidi !== null) this.previewOff(g.previewMidi);
        if (!g.moved && g.selectOnly && !cancelled) this.select(new Set([g.selectOnly]));
        return;
      case 'draw':
        this.previewOff(g.midi);
        return;
      case 'erase': {
        if (g.erased.size && [...g.erased].some((id) => this.sel.has(id))) {
          this.select(new Set([...this.sel].filter((id) => !g.erased.has(id))));
        }
        return;
      }
      case 'keys':
        this.previewOff(g.midi);
        return;
      case 'ruler': {
        clearTimeout(g.timer);
        if (cancelled) {
          this.loopDraft = null;
          return;
        }
        if (g.dragging && this.props.onLoopChange) {
          const range = this.loopFrom(g.tick, g.end);
          this.loopDraft = null;
          if (range[1] > range[0]) this.props.onLoopChange(range);
        } else if (!g.dragging) {
          const tick = Math.max(0, snapTo(g.tick, this.props.snap, this.measures));
          this.props.onSeek(tick);
        }
        return;
      }
      case 'vel':
      case 'velPaint':
        this.velHint = null;
        return;
      case 'pedalDraw': {
        this.pedalPreview = null;
        const part = this.part;
        if (cancelled || !part) return;
        const a = Math.min(g.start, g.cur);
        const b = Math.max(g.start, g.cur);
        if (b - a < 1) return;
        this.send(setPedal(this.comp, part.id, spansToEvents([...pedalSpans(part.pedal), { start: a, end: b }])), g.key);
        return;
      }
      case 'pedalClick': {
        const part = this.part;
        if (cancelled || !part) return;
        this.send(setPedal(this.comp, part.id, spansToEvents(g.spans.filter((_, k) => k !== g.index))));
        return;
      }
      default:
        return;
    }
  }

  private cancelGesture(): void {
    const g = this.gesture;
    if (!g) return;
    if (g.kind === 'pinch') {
      this.gesture = null;
      return;
    }
    this.finishGesture(g, true);
  }

  private loopFrom(a: number, b: number): [number, number] {
    const snap = this.props.snap > 0 ? this.props.snap : (this.comp.ppq || PPQ);
    const lo = Math.max(0, snapTo(Math.min(a, b), snap, this.measures, 'floor'));
    const hi = Math.max(lo + snap, snapTo(Math.max(a, b), snap, this.measures, 'ceil'));
    return [lo, hi];
  }

  // ───────────────────────── kéo ─────────────────────────

  private pan(g: Extract<Gesture, { kind: 'pan' }>, p: Pt): void {
    const dx = p.x - g.start.x;
    const dy = p.y - g.start.y;
    this.setView({ ...g.view, scrollTick: g.view.scrollTick - dx / g.view.pxPerTick, scrollY: g.view.scrollY - dy });
  }

  private pinch(g: Extract<Gesture, { kind: 'pinch' }>): void {
    const a = this.pointers.get(g.ids[0]);
    const b = this.pointers.get(g.ids[1]);
    if (!a || !b) return;
    const [a0, b0] = g.start;
    const ppq = this.comp.ppq || PPQ;
    const dx0 = Math.abs(b0.x - a0.x);
    const dy0 = Math.abs(b0.y - a0.y);
    const fx = dx0 > 30 ? Math.abs(b.x - a.x) / dx0 : 1;
    const fy = dy0 > 30 ? Math.abs(b.y - a.y) / dy0 : 1;
    const mid0 = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 };
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    let v = zoomAt(g.view, this.layout, mid0.x, clamp(fx, 0.1, 10), ppq);
    v = zoomRowsAt(v, this.layout, mid0.y, clamp(fy, 0.25, 4));
    v = { ...v, scrollTick: v.scrollTick - (mid.x - mid0.x) / v.pxPerTick, scrollY: v.scrollY - (mid.y - mid0.y) };
    this.setView(v);
  }

  private updateMarquee(g: Extract<Gesture, { kind: 'marquee' }>): void {
    const part = this.part;
    this.dirty = true;
    if (!part) return;
    const ta = this.tickAt(Math.min(g.start.x, g.cur.x));
    const tb = this.tickAt(Math.max(g.start.x, g.cur.x));
    const ra = this.rowAt(Math.min(g.start.y, g.cur.y));
    const rb = this.rowAt(Math.max(g.start.y, g.cur.y));
    const next = new Set(g.base);
    const [i0, i1] = visibleRange(part.notes, ta, tb);
    for (let i = i0; i < i1; i++) {
      const n = part.notes[i];
      if (n.tick + n.dur <= ta || n.tick > tb) continue;
      const r = rowOf(this.rows, n.midi);
      if (r >= ra && r <= rb) next.add(n.id);
    }
    if (next.size !== this.sel.size || [...next].some((id) => !this.sel.has(id))) this.select(next);
  }

  private dragMove(g: Extract<Gesture, { kind: 'move' }>, p: Pt, touch: boolean): void {
    const part = this.part;
    if (!part) return;
    if (!g.moved) {
      if (Math.hypot(p.x - g.start.x, p.y - g.start.y) < (touch ? TOUCH_DRAG_PX : DRAG_PX)) return;
      g.moved = true;
      if (g.dupe) {
        // Alt-kéo: tạo bản sao tại chỗ cũ rồi kéo bản sao (cùng bước hoàn tác).
        const remap: Orig = new Map();
        const copies: NewNote[] = [];
        let anchor = g.anchor;
        for (const n of part.notes) {
          const o = g.orig.get(n.id);
          if (!o) continue;
          const nid = noteId();
          const { id: _id, ...rest } = n;
          void _id;
          copies.push({ ...rest, id: nid });
          remap.set(nid, o);
          if (n.id === g.anchor) anchor = nid;
        }
        if (!this.send(addNotes(this.comp, part.id, copies, 'Nhân bản'), g.key)) return;
        g.orig = remap;
        g.anchor = anchor;
        g.selectOnly = null;
        this.select(new Set(remap.keys()));
      }
    }
    const a = g.orig.get(g.anchor);
    if (!a) return;
    const rawDt = this.tickAt(p.x) - g.startTick;
    let dt = snapTo(a.tick + rawDt, this.props.snap, this.measures) - a.tick;
    let minTick = Infinity;
    let minRow = Infinity;
    let maxRow = -Infinity;
    for (const o of g.orig.values()) {
      minTick = Math.min(minTick, o.tick);
      minRow = Math.min(minRow, o.row);
      maxRow = Math.max(maxRow, o.row);
    }
    dt = Math.max(dt, -minTick);
    const dRow = clamp(this.rowAt(p.y) - g.startRow, -minRow, this.rows.rows.length - 1 - maxRow);
    const rows = this.rows.rows;
    const cmd = updateNotes(
      this.comp,
      part.id,
      g.orig.keys(),
      (n) => {
        const o = g.orig.get(n.id)!;
        const midi = o.row >= 0 ? rows[o.row + dRow] : o.midi;
        const out: CNote = { ...n, tick: o.tick + dt, midi };
        if (midi !== n.midi) delete out.spell;
        return out;
      },
      g.dupe ? 'Nhân bản' : 'Dời nốt',
    );
    this.send(cmd, g.key);
    const am = a.row >= 0 ? rows[a.row + dRow] : a.midi;
    if (am !== g.previewMidi) {
      if (g.previewMidi !== null) this.previewOff(g.previewMidi);
      this.previewOn(am);
      g.previewMidi = am;
    }
  }

  private dragResize(g: Extract<Gesture, { kind: 'resize' }>, p: Pt): void {
    const part = this.part;
    const a = g.orig.get(g.anchor);
    if (!part || !a) return;
    const rawD = this.tickAt(p.x) - g.startTick;
    const end = snapTo(a.tick + a.dur + rawD, this.props.snap, this.measures);
    const d = end - (a.tick + a.dur);
    const minDur = this.props.snap > 0 ? this.props.snap : 15;
    g.moved = true;
    const cmd = updateNotes(
      this.comp,
      part.id,
      g.orig.keys(),
      (n) => {
        const o = g.orig.get(n.id)!;
        return { ...n, dur: Math.max(Math.min(minDur, o.dur), o.dur + d) };
      },
      'Đổi độ dài nốt',
    );
    this.send(cmd, g.key);
  }

  private dragDraw(g: Extract<Gesture, { kind: 'draw' }>, p: Pt): void {
    const part = this.part;
    if (!part) return;
    if (!g.dragging) {
      if (Math.abs(p.x - g.start.x) < DRAG_PX) return;
      g.dragging = true;
    }
    const minDur = this.props.snap > 0 ? this.props.snap : 15;
    const end = Math.max(g.tick + minDur, snapTo(this.tickAt(p.x), this.props.snap, this.measures, 'ceil'));
    this.send(updateNotes(this.comp, part.id, [g.noteId], (n) => ({ ...n, dur: end - g.tick }), 'Thêm nốt'), g.key);
  }

  private eraseAlong(a: Pt, b: Pt): void {
    const g = this.gesture;
    if (g?.kind !== 'erase' || !this.part) return;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 3));
    const hits: string[] = [];
    for (let i = 0; i <= steps; i++) {
      const q = { x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps };
      const h = this.hitNote(q, false);
      if (h && !g.erased.has(h.note.id)) {
        g.erased.add(h.note.id);
        hits.push(h.note.id);
      }
    }
    if (hits.length) this.send(deleteNotes(this.comp, this.part.id, hits), g.key);
  }

  private hover(p: Pt): void {
    const l = this.layout;
    let row = -1;
    let cursor = 'default';
    if (inRect(l.grid, p.x, p.y) || inRect(l.keys, p.x, p.y)) {
      const r = this.rowAt(p.y);
      row = r >= 0 && r < this.rows.rows.length ? r : -1;
    }
    if (inRect(l.grid, p.x, p.y)) {
      const hit = this.hitNote(p, false);
      const tool = this.props.tool;
      if (tool === 'erase') cursor = hit ? 'pointer' : 'cell';
      else if (hit) cursor = hit.edge ? 'ew-resize' : 'move';
      else cursor = tool === 'draw' ? 'crosshair' : 'default';
    } else if (inRect(l.keys, p.x, p.y) || inRect(l.ruler, p.x, p.y)) cursor = 'pointer';
    else if (l.vel && inRect(l.vel, p.x, p.y)) cursor = 'ns-resize';
    else if (l.ped && inRect(l.ped, p.x, p.y)) cursor = 'pointer';
    if (this.canvas.style.cursor !== cursor) this.canvas.style.cursor = cursor;
    if (row !== this.hoverRow) {
      this.hoverRow = row;
      this.dirty = true;
    }
  }

  // ───────────────────────── lăn chuột ─────────────────────────

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    const k = e.deltaMode === 1 ? WHEEL_LINE : e.deltaMode === 2 ? this.layout.grid.h : 1;
    const dx = e.deltaX * k;
    const dy = e.deltaY * k;
    const p = this.pt(e);
    const ppq = this.comp.ppq || PPQ;
    if (e.ctrlKey || e.metaKey) {
      // Ctrl+lăn (và chụm trên bàn di chuột) = thu phóng ngang quanh con trỏ
      const f = Math.exp(-dy * 0.0025);
      this.setView(zoomAt(this.view, this.layout, Math.max(p.x, this.layout.grid.x), f, ppq));
      return;
    }
    if (e.altKey) {
      this.setView(zoomRowsAt(this.view, this.layout, p.y, Math.exp(-dy * 0.002)));
      return;
    }
    if (e.shiftKey) {
      const d = dy || dx;
      this.setView({ ...this.view, scrollTick: this.view.scrollTick + d / this.view.pxPerTick });
      return;
    }
    this.setView({
      ...this.view,
      scrollTick: this.view.scrollTick + dx / this.view.pxPerTick,
      scrollY: this.view.scrollY + dy,
    });
  }

  // ───────────────────────── phím ─────────────────────────

  /** Phím do roll xử lý (preventDefault + stopPropagation): Delete/Backspace, Ctrl+A, Ctrl+D, Esc (khi có chọn), mũi tên (khi có chọn). */
  private onKey(e: KeyboardEvent): void {
    const part = this.part;
    if (!part || e.defaultPrevented) return;
    const mod = e.ctrlKey || e.metaKey;
    const ids = [...this.sel].filter((id) => part.notes.some((n) => n.id === id));
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (mod && !e.altKey && (e.key === 'a' || e.key === 'A')) {
      handled();
      this.select(new Set(part.notes.map((n) => n.id)));
      return;
    }
    if (mod && !e.altKey && (e.key === 'd' || e.key === 'D')) {
      handled();
      if (!ids.length) return;
      const cmd = duplicateNotes(this.comp, part.id, ids);
      if (this.send(cmd) && cmd?.created) this.select(new Set(cmd.created));
      return;
    }
    if (mod || e.altKey) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (!ids.length) return;
      handled();
      this.send(deleteNotes(this.comp, part.id, ids));
      this.select(new Set());
      return;
    }
    if (e.key === 'Escape') {
      if (!this.sel.size) return;
      handled();
      this.select(new Set());
      return;
    }
    if (!ids.length) return;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      handled();
      const dir = e.key === 'ArrowUp' ? 1 : -1;
      let cmd: Command | null;
      if (this.rows.drums) {
        // trống: sang hàng trống kề bên (hàng trên = chỉ số nhỏ hơn)
        const orig = this.snapshot(ids);
        let lo = Infinity;
        let hi = -Infinity;
        for (const o of orig.values()) {
          lo = Math.min(lo, o.row);
          hi = Math.max(hi, o.row);
        }
        const dRow = clamp(-dir * (e.shiftKey ? 4 : 1), -lo, this.rows.rows.length - 1 - hi);
        cmd = updateNotes(this.comp, part.id, ids, (n) => {
          const o = orig.get(n.id)!;
          return o.row < 0 ? n : { ...n, midi: this.rows.rows[o.row + dRow] };
        }, 'Dời nốt');
      } else {
        cmd = moveNotes(this.comp, part.id, ids, 0, dir * (e.shiftKey ? 12 : 1));
      }
      if (this.send(cmd)) {
        const first = this.part?.notes.find((n) => n.id === ids[0]);
        if (first) this.blip(first.midi, first.vel);
      }
      return;
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      handled();
      const dir = e.key === 'ArrowRight' ? 1 : -1;
      let step = this.props.snap > 0 ? this.props.snap : (this.comp.ppq || PPQ) / 4;
      if (e.shiftKey) {
        const firstTick = Math.min(...part.notes.filter((n) => ids.includes(n.id)).map((n) => n.tick));
        const m = this.measures.find((x) => x.start <= firstTick && firstTick < x.end) ?? this.measures[0];
        step = m ? m.end - m.start : (this.comp.ppq || PPQ) * 4;
      }
      this.send(moveNotes(this.comp, part.id, ids, dir * step, 0));
      return;
    }
  }
}
