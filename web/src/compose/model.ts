// Mô hình bài sáng tác: tạo bài / bè, tempo map (tick ↔ giây), danh sách ô nhịp, bám lưới, chuẩn hoá JSON,
// và dịch Composition → Song (bè piano, đúng hợp đồng core/song.ts) + các bè đệm (AccompanimentPart) để phát.
// Hàm thuần, không phụ thuộc DOM (chạy được trong worker / test).

import type { Hand, PedalEvent, Song, SongMeasure, SongNote, SongTrack } from '../core/song';
import { compositionPlayOrderSync, type PlayOrder } from '../core/compose';
import { t, type MsgKey } from '../i18n';
import { barId, compositionId, markId, noteId, partId as newPartId } from './ids';
import {
  COMPOSITION_VERSION,
  PPQ,
  type AccompanimentNote,
  type AccompanimentPart,
  type BarMarks,
  type CNote,
  type Clef,
  type Composition,
  type InstrumentId,
  type KeyChange,
  type Mark,
  type MeterChange,
  type Part,
  type TempoChange,
} from './types';

// ───────────────────────── Nhạc cụ ─────────────────────────

export interface InstrumentInfo {
  /** Tên mặc định của bè (khoá dịch). */
  name: MsgKey;
  /** General MIDI program mặc định (trống: 0, phát trên kênh 10). */
  program: number;
  staves: 1 | 2;
  clef: Clef;
  /** Nhạc cụ dịch giọng (khuông ghi cao hơn tiếng thật bao nhiêu nửa cung). */
  transpose?: number;
  /** Tầm âm thường dùng (midi thấp, cao) — để piano roll cuộn tới và cảnh báo nốt ngoài tầm. */
  range: [number, number];
}

export const INSTRUMENTS: Record<InstrumentId, InstrumentInfo> = {
  piano: { name: 'Piano', program: 0, staves: 2, clef: 'treble', range: [21, 108] },
  voice: { name: 'Giọng hát', program: 53, staves: 1, clef: 'treble', range: [48, 81] },
  choir: { name: 'Hợp xướng', program: 52, staves: 1, clef: 'treble', range: [40, 81] },
  strings: { name: 'Dàn dây', program: 48, staves: 1, clef: 'treble', range: [28, 100] },
  violin: { name: 'Violin', program: 40, staves: 1, clef: 'treble', range: [55, 103] },
  cello: { name: 'Cello', program: 42, staves: 1, clef: 'bass', range: [36, 76] },
  flute: { name: 'Sáo', program: 73, staves: 1, clef: 'treble', range: [60, 96] },
  clarinet: { name: 'Clarinet', program: 71, staves: 1, clef: 'treble', transpose: 2, range: [50, 94] },
  trumpet: { name: 'Kèn trumpet', program: 56, staves: 1, clef: 'treble', transpose: 2, range: [52, 84] },
  guitar: { name: 'Guitar', program: 24, staves: 1, clef: 'treble8vb', transpose: 12, range: [40, 88] },
  bass: { name: 'Bass', program: 33, staves: 1, clef: 'bass', range: [28, 67] },
  drums: { name: 'Trống', program: 0, staves: 1, clef: 'percussion', range: [35, 81] },
};

/** Bè mới với mặc định theo nhạc cụ (tên đã dịch theo ngôn ngữ hiện tại). `over` ghi đè từng trường. */
export function newPart(instrument: InstrumentId, over: Partial<Part> = {}): Part {
  const info = INSTRUMENTS[instrument];
  const part: Part = {
    id: newPartId(),
    name: t(info.name),
    instrument,
    program: info.program,
    staves: info.staves,
    clef: info.clef,
    volume: 0.8,
    pan: 0,
    muted: false,
    solo: false,
    notes: [],
    ...over,
  };
  if (info.transpose && over.transpose === undefined) part.transpose = info.transpose;
  if (instrument === 'piano' && !part.pedal) part.pedal = [];
  return part;
}

/** Số ô nhịp tối thiểu của bài mới / danh sách ô nhịp. */
export const MIN_MEASURES = 8;

/** Bài mới: một bè piano 2 khuông, 4/4, 120 bpm, Đô trưởng (8 ô trống — ô nhịp sinh từ `meters`, không lưu riêng). */
export function newComposition(title: string, now = Date.now()): Composition {
  return {
    version: COMPOSITION_VERSION,
    id: compositionId(),
    title,
    created: now,
    modified: now,
    ppq: PPQ,
    meters: [{ tick: 0, beats: 4, beatType: 4 }],
    tempos: [{ tick: 0, bpm: 120 }],
    keys: [{ tick: 0, fifths: 0, mode: 'major' }],
    parts: [newPart('piano')],
    marks: [],
  };
}

// ───────────────────────── Tra cứu ─────────────────────────

/** Phần tử có hiệu lực tại `tick` trong danh sách đã sắp theo tick (phần tử cuối có tick ≤ tick; trước phần tử đầu → phần tử đầu). */
export function changeAt<T extends { tick: number }>(list: readonly T[], tick: number): T {
  let lo = 0;
  let hi = list.length - 1;
  let found = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].tick <= tick) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return list[found];
}

export const meterAt = (c: Composition, tick: number): MeterChange => changeAt(c.meters, tick);
export const tempoAt = (c: Composition, tick: number): TempoChange => changeAt(c.tempos, tick);
export const keyAt = (c: Composition, tick: number): KeyChange => changeAt(c.keys, tick);

export const findPart = (c: Composition, id: string): Part | undefined => c.parts.find((p) => p.id === id);
export const partIndex = (c: Composition, id: string): number => c.parts.findIndex((p) => p.id === id);

/** Bè piano dùng cho phím 3D / luyện tập: bè đầu tiên có instrument 'piano'. */
export const pianoPart = (c: Composition): Part | undefined => c.parts.find((p) => p.instrument === 'piano');

/**
 * Áp âm lượng bè piano vào cường độ từng nốt: bè piano của bài phát bằng sampler piano chung (không có dải kênh
 * riêng như các bè khác) nên âm lượng chỉ vào được bằng cường độ. 0.8 = giữ nguyên, tối đa 1.25.
 * Dùng cả lúc phát (ComposeController) và lúc dựng WAV (export) để hai bản nghe giống nhau.
 */
export function withPianoVolume(song: Song, volume: number): Song {
  const k = Math.min(1.25, Math.max(0, volume / 0.8));
  if (Math.abs(k - 1) <= 1e-3) return song;
  return { ...song, notes: song.notes.map((n) => ({ ...n, velocity: Math.min(1, n.velocity * k) })) };
}

/** Độ dài một phách (theo mẫu số nhịp) và một ô nhịp, tính bằng tick. */
export const beatTicks = (beatType: number, ppq = PPQ): number => (ppq * 4) / beatType;
export const measureTicks = (beats: number, beatType: number, ppq = PPQ): number => beats * beatTicks(beatType, ppq);

/** So sánh nốt: tick → midi → id (thứ tự ổn định cho Part.notes). */
export function compareNotes(a: CNote, b: CNote): number {
  return a.tick - b.tick || a.midi - b.midi || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export const sortNotes = (notes: CNote[]): CNote[] => notes.sort(compareNotes);

/** Tick cuối cùng có nội dung (hết nốt cuối của mọi bè, mốc, pedal, cường độ). */
export function contentEndTick(c: Composition): number {
  let end = 0;
  for (const p of c.parts) {
    for (const n of p.notes) if (n.tick + n.dur > end) end = n.tick + n.dur;
    for (const e of p.pedal ?? []) if (e.tick > end) end = e.tick;
    for (const d of p.dynamics ?? []) if (d.tick > end) end = d.tick;
  }
  for (const m of c.marks) if (m.tick > end) end = m.tick;
  // Dấu lặp: ô mang dấu phải nằm trong danh sách ô (tick đầu ô + 1).
  for (const b of c.bars ?? []) if (b.tick + 1 > end) end = b.tick + 1;
  return end;
}

// ───────────────────────── Tempo map ─────────────────────────

interface TempoSeg {
  tick: number;
  sec: number;
  bpm: number;
  /** giây / tick */
  spt: number;
}

/** Đổi tick ↔ giây theo các lần đổi tempo (tuyến tính trong mỗi đoạn; tick âm dùng tempo đầu). */
export class TempoMap {
  readonly ppq: number;
  private readonly segs: TempoSeg[];

  constructor(tempos: readonly TempoChange[], ppq = PPQ) {
    this.ppq = ppq;
    const sorted = [...tempos].filter((x) => x.bpm > 0 && Number.isFinite(x.bpm)).sort((a, b) => a.tick - b.tick);
    const segs: TempoSeg[] = [];
    for (const tc of sorted) {
      const tick = Math.max(0, tc.tick);
      const spt = 60 / (tc.bpm * ppq);
      const prev = segs[segs.length - 1];
      if (prev && prev.tick === tick) {
        prev.bpm = tc.bpm;
        prev.spt = spt;
        continue;
      }
      const sec = prev ? prev.sec + (tick - prev.tick) * prev.spt : 0;
      segs.push({ tick, sec, bpm: tc.bpm, spt });
    }
    if (!segs.length) segs.push({ tick: 0, sec: 0, bpm: 120, spt: 60 / (120 * ppq) });
    if (segs[0].tick > 0) segs.unshift({ tick: 0, sec: 0, bpm: segs[0].bpm, spt: segs[0].spt });
    // Tính lại giây sau khi có thể chèn đoạn đầu.
    for (let i = 1; i < segs.length; i++) segs[i].sec = segs[i - 1].sec + (segs[i].tick - segs[i - 1].tick) * segs[i - 1].spt;
    this.segs = segs;
  }

  private segByTick(tick: number): TempoSeg {
    const s = this.segs;
    let lo = 0;
    let hi = s.length - 1;
    let f = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (s[mid].tick <= tick) {
        f = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return s[f];
  }

  private segBySec(sec: number): TempoSeg {
    const s = this.segs;
    let lo = 0;
    let hi = s.length - 1;
    let f = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (s[mid].sec <= sec) {
        f = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return s[f];
  }

  tickToTime(tick: number): number {
    const g = this.segByTick(tick);
    return g.sec + (tick - g.tick) * g.spt;
  }

  /** Giây → tick (số thực, chưa làm tròn). */
  timeToTick(sec: number): number {
    const g = this.segBySec(sec);
    return g.tick + (sec - g.sec) / g.spt;
  }

  bpmAt(tick: number): number {
    return this.segByTick(tick).bpm;
  }
}

// ───────────────────────── Ô nhịp ─────────────────────────

export interface MeasureInfo {
  /** 0.. */
  index: number;
  /** tick đầu ô */
  start: number;
  /** tick cuối ô (= start của ô sau) */
  end: number;
  beats: number;
  beatType: number;
}

/**
 * Danh sách ô nhịp sinh từ `meters`, kéo tới hết nội dung (hoặc `endTick` nếu lớn hơn) và ít nhất `minMeasures` ô.
 * Đổi nhịp lệch vạch nhịp (dữ liệu hỏng) → ô trước bị cắt ngắn tại đó.
 */
export function measureList(
  c: Composition,
  opts: { minMeasures?: number; endTick?: number } = {},
): MeasureInfo[] {
  const minMeasures = opts.minMeasures ?? MIN_MEASURES;
  const endTick = Math.max(opts.endTick ?? 0, contentEndTick(c));
  const meters = c.meters.length ? c.meters : [{ tick: 0, beats: 4, beatType: 4 }];
  const out: MeasureInfo[] = [];
  let tick = 0;
  let mi = 0;
  // Giới hạn an toàn: tối đa 100 000 ô.
  while ((tick < endTick || out.length < minMeasures) && out.length < 100_000) {
    while (mi + 1 < meters.length && meters[mi + 1].tick <= tick) mi++;
    const m = meters[mi];
    const len = Math.max(1, Math.round(measureTicks(m.beats, m.beatType, c.ppq)));
    const next = mi + 1 < meters.length ? meters[mi + 1].tick : Infinity;
    const end = Math.min(tick + len, next > tick ? next : Infinity);
    out.push({ index: out.length, start: tick, end, beats: m.beats, beatType: m.beatType });
    tick = end;
  }
  return out;
}

/** Chỉ số ô chứa `tick` (tick ≥ ô cuối → ô cuối; tick < 0 → 0). */
export function measureIndexAt(measures: readonly MeasureInfo[], tick: number): number {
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

// ───────────────────────── Lưới ─────────────────────────

/**
 * Độ dài một ô lưới (tick) theo hình nốt: 1 = tròn, 2 = trắng, 4 = đen … 32 = móc ba; liên ba = ×2/3, chấm dôi = ×1,5.
 * Trả 0 nếu `division` ≤ 0 (tắt lưới).
 */
export function gridTicks(division: number, triplet = false, dotted = false, ppq = PPQ): number {
  if (!(division > 0)) return 0;
  let g = (ppq * 4) / division;
  if (triplet) g = (g * 2) / 3;
  if (dotted) g *= 1.5;
  return g;
}

export type SnapMode = 'round' | 'floor' | 'ceil';

/**
 * Bám `tick` vào lưới `grid` (tick). Có `measures` thì lưới tính từ đầu ô chứa tick (đúng với nhịp lẻ / đổi nhịp)
 * và không vượt quá cuối ô. `grid` ≤ 0 → chỉ làm tròn tick.
 */
export function snapTick(
  tick: number,
  grid: number,
  opts: { measures?: readonly MeasureInfo[]; mode?: SnapMode } = {},
): number {
  const q = opts.mode === 'floor' ? Math.floor : opts.mode === 'ceil' ? Math.ceil : Math.round;
  if (!(grid > 0)) return Math.round(tick);
  const ms = opts.measures;
  if (ms?.length && tick >= 0) {
    const m = ms[measureIndexAt(ms, tick)];
    const s = m.start + q((tick - m.start) / grid) * grid;
    return Math.round(tick < m.end ? Math.min(s, m.end) : s);
  }
  return Math.round(q(tick / grid) * grid);
}

// ───────────────────────── Dấu lặp (BarMarks) ─────────────────────────

/** Các dấu của một ô (BarMarks trừ id / tick). Trong lệnh sửa: trường = undefined / false → bỏ dấu đó. */
export type BarPatch = Partial<Omit<BarMarks, 'id' | 'tick'>>;

export const BAR_FIELDS = ['repeatStart', 'repeatEnd', 'ending', 'endingStop', 'segno', 'coda', 'jump', 'toCoda', 'fine'] as const;

/** Số lượt tối đa của một dấu lặp / số khung volta — PHẢI bằng compose::MAX_REPEAT_TIMES bên Rust (validate). */
export const MAX_REPEAT_TIMES = 10;

/**
 * Chuẩn hoá các trường dấu của một ô từ dữ liệu bất kỳ: bỏ giá trị sai / tắt (false, repeatEnd < 2, khung rỗng),
 * khung volta = số nguyên 1..10 (= MAX_REPEAT_TIMES, giống Rust) không trùng, tăng dần. Trả object chỉ gồm các dấu đang bật.
 */
export function cleanBarPatch(x: Record<string, unknown>): BarPatch {
  const out: BarPatch = {};
  if (x.repeatStart === true) out.repeatStart = true;
  if (typeof x.repeatEnd === 'number' && Number.isFinite(x.repeatEnd) && x.repeatEnd >= 2)
    out.repeatEnd = Math.min(MAX_REPEAT_TIMES, Math.round(x.repeatEnd));
  if (Array.isArray(x.ending)) {
    const nums = [...new Set(x.ending.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)).map((v) => Math.round(v)))]
      .filter((v) => v >= 1 && v <= MAX_REPEAT_TIMES)
      .sort((a, b) => a - b);
    if (nums.length) out.ending = nums;
  }
  if (x.endingStop === true) out.endingStop = true;
  if (x.segno === true) out.segno = true;
  if (x.coda === true) out.coda = true;
  if (x.jump === 'dc' || x.jump === 'ds') out.jump = x.jump;
  if (x.toCoda === true) out.toCoda = true;
  if (x.fine === true) out.fine = true;
  return out;
}

/** Ô không mang dấu nào. */
export function isEmptyBar(b: BarPatch): boolean {
  return BAR_FIELDS.every((k) => b[k] === undefined);
}

/** Bài có ít nhất một dấu lặp / chỉ dẫn nhảy (phát theo thứ tự trải ra thay vì thứ tự viết). */
export const hasBarMarks = (c: Composition): boolean => !!c.bars?.some((b) => !isEmptyBar(b));

/** Dấu của ô bắt đầu đúng ở `tick` (undefined nếu không có). */
export const barAt = (c: Composition, tick: number): BarMarks | undefined => c.bars?.find((b) => b.tick === tick);

/** Ô nhịp (chỉ theo nhịp, không duyệt nốt) phủ tới ít nhất `endTick`. */
function meterMeasures(c: Composition, endTick: number): MeasureInfo[] {
  return measureList({ ...c, parts: [], marks: [], bars: undefined }, { endTick: endTick + 1, minMeasures: 1 });
}

/**
 * Chuẩn hoá danh sách dấu lặp theo lưới ô nhịp của `c.meters`: tick bám về vạch nhịp GẦN NHẤT (như phía Rust), gộp các
 * phần tử rơi vào cùng ô (phần tử sau ghi đè trường trùng, giữ id phần tử đầu), bỏ ô rỗng, cấp id thiếu / trùng, sắp
 * theo tick. Trả undefined nếu không còn dấu nào (bài không có dấu lặp).
 */
export function snapBars(c: Composition, raw: readonly unknown[] | undefined): BarMarks[] | undefined {
  const items = (raw ?? []).filter(isObj);
  if (!items.length) return undefined;
  const ticks = items.map((b) => Math.max(0, int(b.tick, 0)));
  const ms = meterMeasures(c, Math.max(...ticks));
  const byTick = new Map<number, BarMarks>();
  const ids = new Set<string>();
  items.forEach((b, i) => {
    const m = ms[measureIndexAt(ms, ticks[i])];
    const tick = ticks[i] - m.start <= m.end - ticks[i] ? m.start : m.end;
    const patch = cleanBarPatch(b);
    const prev = byTick.get(tick);
    if (prev) {
      Object.assign(prev, patch);
      return;
    }
    let id = str(b.id, '');
    if (!id || ids.has(id)) id = barId();
    ids.add(id);
    byTick.set(tick, { id, tick, ...patch });
  });
  const out = [...byTick.values()].filter((b) => !isEmptyBar(b)).sort((a, b) => a.tick - b.tick);
  return out.length ? out : undefined;
}

export interface BarLayout {
  /** Vùng lặp [start, end) (tick) — từ `|:` (hoặc đầu bài / sau `:|` trước) tới hết ô `:|`; `times` = tổng số lượt. */
  repeats: { start: number; end: number; times: number }[];
  /** Khung volta [start, end) (tick); `closed` = có móc phải (kết ở `:|` hoặc "Kết khung ở đây"). */
  endings: { start: number; end: number; numbers: number[]; closed: boolean }[];
}

/**
 * Vùng lặp + khung volta để VẼ (piano roll / thước). Phạm vi khung giống repeats.rs: khung kết thúc ở ô có
 * "Kết khung", ở ô `:|`, trước khung kế tiếp, hoặc ở ô cuối có nội dung. Không dùng để phát (phát lấy thứ tự từ Rust).
 */
export function barLayout(c: Composition, measures: readonly MeasureInfo[]): BarLayout {
  const out: BarLayout = { repeats: [], endings: [] };
  const bars = c.bars;
  if (!bars?.length || !measures.length) return out;
  const last = Math.min(measures.length - 1, measureIndexAt(measures, Math.max(0, contentEndTick(c) - 1)));
  const marks = new Map<number, BarMarks>();
  for (const b of bars) {
    const i = measureIndexAt(measures, b.tick);
    if (measures[i].start === b.tick) marks.set(i, b);
  }
  let regionStart = 0;
  for (let i = 0; i <= last; i++) {
    const b = marks.get(i);
    if (!b) continue;
    if (b.repeatStart) regionStart = i;
    if (b.repeatEnd) {
      out.repeats.push({ start: measures[Math.min(regionStart, i)].start, end: measures[i].end, times: b.repeatEnd });
      regionStart = i + 1;
    }
    if (b.ending) {
      let end = i;
      for (;;) {
        const e = marks.get(end);
        if (e?.endingStop || e?.repeatEnd || end + 1 > last || marks.get(end + 1)?.ending) break;
        end++;
      }
      const e = marks.get(end);
      out.endings.push({ start: measures[i].start, end: measures[end].end, numbers: b.ending, closed: !!(e?.endingStop || e?.repeatEnd) });
    }
  }
  return out;
}

// ───────────────────────── Chuẩn hoá JSON (.piem, đồng bộ) ─────────────────────────

export class CompositionFormatError extends Error {
  /** 'newer' = tệp do bản app mới hơn tạo. */
  readonly code: 'invalid' | 'newer';
  constructor(code: 'invalid' | 'newer', message: string) {
    super(message);
    this.code = code;
    this.name = 'CompositionFormatError';
  }
}

const INSTRUMENT_IDS = Object.keys(INSTRUMENTS) as InstrumentId[];
const CLEFS: Clef[] = ['treble', 'bass', 'treble8vb', 'percussion'];
const DYN = ['pp', 'p', 'mp', 'mf', 'f', 'ff', 'cresc', 'dim'];

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const num = (x: unknown, d: number): number => (typeof x === 'number' && Number.isFinite(x) ? x : d);
const int = (x: unknown, d: number): number => Math.round(num(x, d));
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const str = (x: unknown, d: string): string => (typeof x === 'string' ? x : d);
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);

function bad(detail: string): never {
  throw new CompositionFormatError('invalid', t('Tệp không phải bài sáng tác hợp lệ ({e})', { e: detail }));
}

/**
 * Kiểm tra + chuẩn hoá một Composition đọc từ JSON (tệp .piem, IndexedDB, máy chủ): điền trường thiếu, kẹp giá trị,
 * bỏ nốt hỏng, cấp lại ID trùng, sắp lại. Ném CompositionFormatError nếu không phải bài hoặc `version` mới hơn app.
 */
export function normalizeComposition(x: unknown): Composition {
  if (!isObj(x)) bad('JSON');
  const version = num(x.version, NaN);
  if (!Number.isInteger(version) || version < 1) bad('version');
  if (version > COMPOSITION_VERSION)
    throw new CompositionFormatError('newer', t('Bài được tạo bằng bản app mới hơn (định dạng {v}) — hãy cập nhật app', { v: version }));
  if (!Array.isArray(x.parts)) bad('parts');
  const now = Date.now();

  const meters = arr(x.meters)
    .filter(isObj)
    // Mẫu tối đa 32 cho khớp `valid_beat_type` / MusicXML / MIDI phía Rust (xem crates/piano-core/src/compose/model.rs).
    .map((m) => ({ tick: Math.max(0, int(m.tick, 0)), beats: clamp(int(m.beats, 4), 1, 64), beatType: clamp(int(m.beatType, 4), 1, 32) }))
    .filter((m) => [1, 2, 4, 8, 16, 32].includes(m.beatType))
    .sort((a, b) => a.tick - b.tick);
  if (!meters.length || meters[0].tick !== 0) meters.unshift({ tick: 0, beats: meters[0]?.beats ?? 4, beatType: meters[0]?.beatType ?? 4 });

  const tempos = arr(x.tempos)
    .filter(isObj)
    .map((m) => ({ tick: Math.max(0, int(m.tick, 0)), bpm: clamp(num(m.bpm, 120), 10, 400) }))
    .sort((a, b) => a.tick - b.tick);
  if (!tempos.length || tempos[0].tick !== 0) tempos.unshift({ tick: 0, bpm: tempos[0]?.bpm ?? 120 });

  const keys = arr(x.keys)
    .filter(isObj)
    .map((m): KeyChange => ({ tick: Math.max(0, int(m.tick, 0)), fifths: clamp(int(m.fifths, 0), -7, 7), mode: m.mode === 'minor' ? 'minor' : 'major' }))
    .sort((a, b) => a.tick - b.tick);
  if (!keys.length || keys[0].tick !== 0) keys.unshift({ tick: 0, fifths: keys[0]?.fifths ?? 0, mode: keys[0]?.mode ?? 'major' });

  const partIds = new Set<string>();
  const parts: Part[] = x.parts.map((raw, pi) => {
    if (!isObj(raw)) bad(`parts[${pi}]`);
    const instrument = INSTRUMENT_IDS.includes(raw.instrument as InstrumentId) ? (raw.instrument as InstrumentId) : 'piano';
    const info = INSTRUMENTS[instrument];
    let id = str(raw.id, '');
    if (!id || partIds.has(id)) id = newPartId();
    partIds.add(id);
    const staves: 1 | 2 = raw.staves === 2 ? 2 : raw.staves === 1 ? 1 : info.staves;
    const ids = new Set<string>();
    const notes: CNote[] = [];
    for (const rn of arr(raw.notes)) {
      if (!isObj(rn)) continue;
      const dur = int(rn.dur, 0);
      const midi = int(rn.midi, -1);
      if (dur <= 0 || midi < 0 || midi > 127) continue;
      let nid = str(rn.id, '');
      if (!nid || ids.has(nid)) nid = noteId();
      ids.add(nid);
      const n: CNote = {
        id: nid,
        tick: Math.max(0, int(rn.tick, 0)),
        dur,
        midi,
        vel: clamp(int(rn.vel, 80), 1, 127),
        staff: staves === 2 && rn.staff === 2 ? 2 : 1,
      };
      if ([1, 2, 3, 4].includes(rn.voice as number)) n.voice = rn.voice as CNote['voice'];
      if ([1, 2, 3, 4, 5].includes(rn.finger as number)) n.finger = rn.finger as CNote['finger'];
      if ([-2, -1, 0, 1, 2].includes(rn.spell as number)) n.spell = rn.spell as CNote['spell'];
      if (Array.isArray(rn.lyrics)) {
        n.lyrics = rn.lyrics.map((l) =>
          isObj(l) && typeof l.text === 'string'
            ? {
                text: l.text,
                syllabic: (['single', 'begin', 'middle', 'end'].includes(l.syllabic as string) ? l.syllabic : 'single') as 'single',
                ...(l.extend === true ? { extend: true } : {}),
              }
            : null,
        );
      }
      notes.push(n);
    }
    sortNotes(notes);
    const part: Part = {
      id,
      name: str(raw.name, t(info.name)),
      instrument,
      staves,
      volume: clamp(num(raw.volume, 0.8), 0, 1),
      pan: clamp(num(raw.pan, 0), -1, 1),
      muted: raw.muted === true,
      solo: raw.solo === true,
      notes,
    };
    if (raw.program !== undefined) part.program = clamp(int(raw.program, info.program), 0, 127);
    if (CLEFS.includes(raw.clef as Clef)) part.clef = raw.clef as Clef;
    if (raw.transpose !== undefined) part.transpose = clamp(int(raw.transpose, 0), -48, 48);
    if (Array.isArray(raw.pedal))
      part.pedal = raw.pedal
        .filter(isObj)
        .map((e) => ({ tick: Math.max(0, int(e.tick, 0)), down: e.down === true }))
        .sort((a, b) => a.tick - b.tick);
    if (Array.isArray(raw.dynamics))
      part.dynamics = raw.dynamics
        .filter((d): d is Obj => isObj(d) && DYN.includes(d.mark as string))
        .map((d) => ({ tick: Math.max(0, int(d.tick, 0)), mark: d.mark as 'p', staff: d.staff === 2 ? (2 as const) : (1 as const) }))
        .sort((a, b) => a.tick - b.tick);
    return part;
  });

  const markIds = new Set<string>();
  const marks: Mark[] = arr(x.marks)
    .filter(isObj)
    .map((m) => {
      let id = str(m.id, '');
      if (!id || markIds.has(id)) id = markId();
      markIds.add(id);
      const kind = m.kind === 'chord' || m.kind === 'text' ? m.kind : 'section';
      return { id, tick: Math.max(0, int(m.tick, 0)), text: str(m.text, ''), kind } as Mark;
    })
    .sort((a, b) => a.tick - b.tick);

  const c: Composition = {
    version: COMPOSITION_VERSION,
    id: str(x.id, '') || compositionId(),
    title: str(x.title, ''),
    created: num(x.created, now),
    modified: num(x.modified, now),
    ppq: PPQ,
    meters,
    tempos,
    keys,
    parts,
    marks,
  };
  if (typeof x.composer === 'string') c.composer = x.composer;
  if (Array.isArray(x.bars)) {
    const bars = x.bars.filter(isObj).map((b) => ({ ...b }));
    if (bars.length) c.bars = bars as unknown as BarMarks[];
  }
  // Bài lưu với ppq khác (chưa có, để dành): đổi tỉ lệ mọi tick về PPQ.
  const ppq = num(x.ppq, PPQ);
  if (ppq !== PPQ && ppq > 0) rescaleTicks(c, PPQ / ppq);
  // Dấu lặp: bám vạch nhịp (sau khi đã đổi tỉ lệ tick), gộp trùng, sắp theo tick.
  const bars = snapBars(c, c.bars);
  if (bars) c.bars = bars;
  else delete c.bars;
  return c;
}

function rescaleTicks(c: Composition, f: number): void {
  const r = (v: number) => Math.round(v * f);
  for (const l of [c.meters, c.tempos, c.keys, c.marks, c.bars ?? []] as { tick: number }[][])
    for (const e of l) if (typeof e.tick === 'number') e.tick = r(e.tick);
  for (const p of c.parts) {
    for (const n of p.notes) {
      n.tick = r(n.tick);
      n.dur = Math.max(1, r(n.dur));
    }
    for (const e of p.pedal ?? []) e.tick = r(e.tick);
    for (const e of p.dynamics ?? []) e.tick = r(e.tick);
  }
}

// ───────────────────────── Thứ tự phát (dấu lặp) ─────────────────────────

/** Một ô trong thứ tự PHÁT: ô viết `measure` ([startTick, endTick)) phát trong [startSec, endSec). */
export interface PlaySegment {
  /** Chỉ số ô VIẾT (MeasureInfo.index). */
  measure: number;
  startTick: number;
  endTick: number;
  startSec: number;
  endSec: number;
}

/** Vấn đề của cấu trúc dấu lặp (thông báo tiếng Việt từ Rust; `measure` = chỉ số ô viết, 0-based). */
export interface PlayProblem {
  message: string;
  measure?: number;
}

/** Vị trí phát: tick viết, đoạn (chỉ số trong playTimeline) và đây là lần phát thứ mấy của ô viết đó (0 = lần đầu). */
export interface PlayLocation {
  tick: number;
  segment: number;
  occurrence: number;
}

/** Đổi giây phát ↔ tick viết (Recorder dùng; CompiledComposition và linearTimeMap đều thoả). */
export interface TimeMap {
  /** Giây phát → tick viết (số thực). */
  timeToTick(sec: number): number;
  /** Như timeToTick nhưng đi tiếp từ ô đang phát tại `fromSec` qua các ô viết liền nhau; gặp chỗ nhảy → dừng ở cuối ô (cuối nốt thu). */
  timeToTickFrom(fromSec: number, sec: number): number;
  /** [tick viết nhỏ nhất, lớn nhất] được phát trong [sec0, sec1]. */
  tickSpan(sec0: number, sec1: number): [number, number];
}

/** TimeMap của bài phát thẳng (không dấu lặp) từ tempo map. */
export function linearTimeMap(tempo: TempoMap): TimeMap {
  return {
    timeToTick: (sec) => tempo.timeToTick(sec),
    timeToTickFrom: (_from, sec) => tempo.timeToTick(sec),
    tickSpan: (a, b) => [tempo.timeToTick(a), tempo.timeToTick(b)],
  };
}

let orderCache: { bars: unknown; meters: unknown; lastStart: number; value: PlayOrder } | null = null;

/**
 * Thứ tự phát từ Rust (`composition_play_order`, cùng thuật toán repeats.rs với bài MusicXML thường). Chỉ gửi phần
 * quyết định thứ tự: nhịp + dấu lặp + một mốc chữ ở đầu ô cuối của lưới TS (`lastStart`) để lưới ô phía Rust trùng lưới
 * TS (kể cả đuôi ô trống — Rust tự quyết phát đuôi đó hay dừng ở Fine / hết Coda). Rẻ, và nhớ theo tham chiếu
 * `bars` / `meters` + `lastStart`. null = module WASM chưa nạp.
 */
function wasmPlayOrder(c: Composition, lastStart: number): PlayOrder | null {
  if (orderCache && orderCache.bars === c.bars && orderCache.meters === c.meters && orderCache.lastStart === lastStart)
    return orderCache.value;
  const last = Math.max(lastStart, ...(c.bars ?? []).map((b) => b.tick));
  const slim: Composition = {
    ...c,
    tempos: c.tempos.slice(0, 1),
    keys: c.keys.slice(0, 1),
    parts: [],
    marks: [{ id: 'm_end', tick: last, text: '', kind: 'text' }],
  };
  const value = compositionPlayOrderSync(slim);
  if (value) orderCache = { bars: c.bars, meters: c.meters, lastStart, value };
  return value;
}

/**
 * Thứ tự phát (chỉ số ô viết). Bài không có dấu lặp → mọi ô theo thứ tự viết (không cần WASM). Lưới ô gửi sang Rust
 * trùng lưới `measures` nên Rust tự quyết đuôi ô trống (phát tiếp, trừ khi dừng ở Fine / hết Coda). `extend` (đang
 * thu): bài dừng sớm thì vẫn nối các ô viết sau ô lớn nhất đã phát để thu tiếp được.
 */
function measureOrder(
  c: Composition,
  measures: readonly MeasureInfo[],
  given: PlayOrder | null | undefined,
  extend: boolean,
): { order: number[]; problems: PlayProblem[]; pending: boolean } {
  const all = measures.map((m) => m.index);
  if (!hasBarMarks(c)) return { order: all, problems: [], pending: false };
  let po: PlayOrder | null;
  try {
    po = given === undefined ? wasmPlayOrder(c, measures[measures.length - 1].start) : given;
  } catch (e) {
    return { order: all, problems: [{ message: e instanceof Error ? e.message : String(e) }], pending: false };
  }
  if (!po) return { order: all, problems: [], pending: true };
  const order: number[] = [];
  for (const o of po.order) {
    const m = measures[o.measure];
    // Ô ngoài lưới TS (Rust kéo lưới tới đổi nhịp phía sau nội dung): ô trống, bỏ qua.
    if (!m && o.measure >= measures.length) continue;
    if (!m || m.start !== o.startTick) {
      console.warn('Thứ tự phát không khớp lưới ô nhịp — phát theo thứ tự viết', o);
      return { order: all, problems: po.problems, pending: false };
    }
    order.push(o.measure);
  }
  if (!order.length) return { order: all, problems: po.problems, pending: false };
  const max = Math.max(...order);
  // `given` (vd. xuất WAV) có thể tính trên lưới ngắn hơn: bài kết thúc tự nhiên ở ô lớn nhất → nối đuôi như cũ.
  if (extend || (given !== undefined && order[order.length - 1] === max)) for (let i = max + 1; i < measures.length; i++) order.push(i);
  return { order, problems: po.problems, pending: false };
}

// ───────────────────────── Dịch sang Song + bè đệm ─────────────────────────

export interface CompiledComposition {
  /** Bè piano (bè đầu tiên có instrument 'piano') theo hợp đồng Song, theo THỨ TỰ PHÁT; null nếu bài không có bè piano. */
  song: Song | null;
  /** song.notes[i] ↔ id CNote tương ứng (nốt trong đoạn lặp xuất hiện nhiều lần, cùng id). */
  songNoteIds: string[];
  pianoPartId: string | null;
  /** Bè piano bị tắt (muted) hoặc có bè khác solo mà nó không solo → controller tắt tiếng song (vẫn hiện phím). */
  pianoMuted: boolean;
  /** Các bè còn lại đang nghe được (bỏ bè muted / không solo khi có solo), theo thứ tự phát. */
  accompaniment: AccompanimentPart[];
  tempoMap: TempoMap;
  /**
   * Tick VIẾT → giây phát. `occurrence` = lần phát thứ mấy của tick đó (0 = lần đầu, mặc định; lớn hơn số lần có →
   * lần cuối). Ô không bao giờ được phát (sau Fine…) → lúc bắt đầu ô viết kế tiếp có phát (hết thì cuối bài).
   */
  tickToTime(tick: number, occurrence?: number): number;
  /** Giây phát → tick VIẾT (số thực) — vạch phát trên piano roll nhảy về khi lặp. */
  timeToTick(sec: number): number;
  /** Mọi thời điểm phát (giây, tăng dần) của tick viết; [] nếu ô không được phát. */
  occurrences(tick: number): number[];
  /** Vị trí phát tại `sec`: tick viết + lần phát thứ mấy (giữ đúng lượt lặp khi biên dịch lại). */
  locate(sec: number): PlayLocation;
  /** Lúc phát tới HẾT tick viết `tick` (cuối vùng, vd. cuối vòng A–B) lần đầu tiên kể từ `fromSec`. */
  endTimeOf(tick: number, fromSec?: number): number;
  timeToTickFrom(fromSec: number, sec: number): number;
  tickSpan(sec0: number, sec1: number): [number, number];
  /** Các ô theo thứ tự phát (liền nhau theo giây). */
  playTimeline: PlaySegment[];
  /** Vấn đề của cấu trúc dấu lặp (để cảnh báo trong trình sửa dấu). */
  playProblems: PlayProblem[];
  /** Bài có dấu lặp nhưng WASM chưa nạp → tạm phát theo thứ tự viết; biên dịch lại sau loadCore(). */
  playOrderPending: boolean;
  /** Bài có dấu lặp / chỉ dẫn nhảy. */
  hasRepeats: boolean;
  /** Ô nhịp theo thứ tự VIẾT. */
  measures: MeasureInfo[];
  /** Song.measures (thứ tự phát) — dùng cả cho Song rỗng khi bài không có bè piano. */
  songMeasures: SongMeasure[];
  /** Tick cuối của ô viết cuối. */
  endTick: number;
  /** Thời lượng phát (giây, = song.duration). */
  duration: number;
}

interface Clean {
  n: CNote;
  end: number;
}

/** Sắp nốt theo tick → midi; nốt cùng cao độ chồng lên nhau trong một bè → cắt nốt trước (dài 0 thì bỏ). */
function cleanNotes(notes: readonly CNote[]): Clean[] {
  const sorted = [...notes].sort(compareNotes);
  const out: (Clean | null)[] = [];
  const lastByMidi = new Map<number, number>();
  for (const n of sorted) {
    const prevIdx = lastByMidi.get(n.midi);
    if (prevIdx !== undefined) {
      const prev = out[prevIdx]!;
      if (prev.end > n.tick) {
        prev.end = n.tick;
        if (prev.end <= prev.n.tick) out[prevIdx] = null;
      }
    }
    lastByMidi.set(n.midi, out.length);
    out.push({ n, end: n.tick + n.dur });
  }
  return out.filter((x): x is Clean => x !== null);
}

/** Bè có đang nghe được không (muted / solo). */
export function isAudible(c: Composition, p: Part): boolean {
  if (p.muted) return false;
  return !c.parts.some((q) => q.solo) || p.solo;
}

/** Chỉ số phần tử đầu tiên có khoá ≥ `tick` (mảng đã sắp theo khoá). */
function lowerBound<T>(list: readonly T[], tick: number, key: (x: T) => number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (key(list[mid]) < tick) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Dòng thời gian phát: đoạn + độ lệch giây (giây phát = tempoMap.tickToTime(tick) + shift của đoạn). */
class Timeline implements TimeMap {
  readonly segs: PlaySegment[] = [];
  private readonly shift: number[] = [];
  private readonly occ: number[] = [];
  private readonly byMeasure: number[][];
  readonly duration: number;
  private readonly tempo: TempoMap;
  private readonly measures: readonly MeasureInfo[];

  constructor(tempo: TempoMap, measures: readonly MeasureInfo[], order: readonly number[]) {
    this.tempo = tempo;
    this.measures = measures;
    this.byMeasure = measures.map(() => []);
    for (const mi of order) {
      const m = measures[mi];
      const k = this.segs.length;
      const prev = this.segs[k - 1];
      // Ô viết liền sau ô trước → cùng độ lệch (bài không dấu lặp: shift = 0, giây đúng như tempo map).
      const shift = !prev
        ? -tempo.tickToTime(m.start)
        : prev.endTick === m.start
          ? this.shift[k - 1]
          : prev.endSec - tempo.tickToTime(m.start);
      this.shift.push(shift);
      this.occ.push(this.byMeasure[mi].length);
      this.byMeasure[mi].push(k);
      this.segs.push({
        measure: mi,
        startTick: m.start,
        endTick: m.end,
        startSec: tempo.tickToTime(m.start) + shift,
        endSec: tempo.tickToTime(m.end) + shift,
      });
    }
    this.duration = this.segs.length ? this.segs[this.segs.length - 1].endSec : 0;
  }

  /** Giây phát của tick trong đoạn k. */
  private timeIn(k: number, tick: number): number {
    return this.tempo.tickToTime(tick) + this.shift[k];
  }

  /** Đoạn k có phải ô viết liền sau đoạn k − 1 không. */
  private contiguous(k: number): boolean {
    return k > 0 && this.segs[k - 1].endTick === this.segs[k].startTick;
  }

  /** Đoạn đang phát tại `sec` (đoạn cuối có startSec ≤ sec; trước đầu → 0). */
  private segAt(sec: number): number {
    const s = this.segs;
    let lo = 0;
    let hi = s.length - 1;
    let f = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (s[mid].startSec <= sec) {
        f = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return f;
  }

  timeToTick(sec: number): number {
    if (!this.segs.length) return this.tempo.timeToTick(sec);
    return this.tempo.timeToTick(sec - this.shift[this.segAt(sec)]);
  }

  locate(sec: number): PlayLocation {
    if (!this.segs.length) return { tick: this.tempo.timeToTick(sec), segment: 0, occurrence: 0 };
    const k = this.segAt(sec);
    return { tick: this.tempo.timeToTick(sec - this.shift[k]), segment: k, occurrence: this.occ[k] };
  }

  occurrences(tick: number): number[] {
    const ms = this.measures;
    if (!this.segs.length || !ms.length) return [this.tempo.tickToTime(tick)];
    const lastEnd = ms[ms.length - 1].end;
    if (tick >= lastEnd) {
      // Sau ô cuối: ngoại suy từ cuối bài nếu bài kết thúc ở ô viết cuối.
      const k = this.segs.length - 1;
      return [this.segs[k].endTick === lastEnd ? this.timeIn(k, tick) : this.duration];
    }
    if (tick < 0) return [this.timeIn(0, tick)];
    return this.byMeasure[measureIndexAt(ms, tick)].map((k) => this.timeIn(k, tick));
  }

  tickToTime(tick: number, occurrence = 0): number {
    const occ = this.occurrences(tick);
    if (occ.length) return occ[Math.max(0, Math.min(occ.length - 1, Math.floor(occurrence)))];
    // Ô không được phát: lúc phát ô viết kế tiếp có phát.
    let best = Infinity;
    for (const s of this.segs) if (s.startTick > tick && s.startSec < best) best = s.startSec;
    return Number.isFinite(best) ? best : this.duration;
  }

  endTimeOf(tick: number, fromSec = 0): number {
    const s = this.segs;
    if (!s.length) return this.tempo.tickToTime(tick);
    for (let k = this.segAt(fromSec); k < s.length; k++) {
      if (s[k].endSec <= fromSec) continue;
      if (s[k].startTick < tick && tick <= s[k].endTick) return this.timeIn(k, tick);
    }
    return this.duration;
  }

  timeToTickFrom(fromSec: number, sec: number): number {
    const s = this.segs;
    if (!s.length) return this.tempo.timeToTick(sec);
    let j = this.segAt(fromSec);
    while (j + 1 < s.length && this.contiguous(j + 1) && s[j + 1].startSec <= sec) j++;
    if (j < s.length - 1 && sec > s[j].endSec) return s[j].endTick;
    return this.tempo.timeToTick(sec - this.shift[j]);
  }

  tickSpan(sec0: number, sec1: number): [number, number] {
    const s = this.segs;
    if (!s.length) return [this.tempo.timeToTick(sec0), this.tempo.timeToTick(sec1)];
    const a = Math.min(sec0, sec1);
    const b = Math.max(sec0, sec1);
    const k0 = this.segAt(a);
    const k1 = this.segAt(b);
    let lo = Infinity;
    let hi = -Infinity;
    for (let k = k0; k <= k1; k++) {
      const t0 = k === k0 ? this.tempo.timeToTick(a - this.shift[k]) : s[k].startTick;
      const t1 = k === k1 ? this.tempo.timeToTick(b - this.shift[k]) : s[k].endTick;
      lo = Math.min(lo, t0);
      hi = Math.max(hi, t1);
    }
    return [lo, hi];
  }

  /**
   * Đặt nốt (đã sắp theo tick) lên dòng thời gian phát: mỗi lần ô viết được phát, nốt bắt đầu trong ô đó phát một
   * lần. Nốt vắt qua cuối ô kéo tiếp sang các ô phát liền sau nếu đó là ô viết liền sau; gặp chỗ nhảy thì cắt ở cuối ô.
   */
  place(notes: readonly Clean[], emit: (c: Clean, start: number, end: number, segment: number) => void): void {
    const s = this.segs;
    for (let k = 0; k < s.length; k++) {
      const seg = s[k];
      for (let i = lowerBound(notes, seg.startTick, (x) => x.n.tick); i < notes.length && notes[i].n.tick < seg.endTick; i++) {
        const cn = notes[i];
        let j = k;
        while (cn.end > s[j].endTick && j + 1 < s.length && this.contiguous(j + 1)) j++;
        emit(cn, this.timeIn(k, cn.n.tick), this.timeIn(j, Math.min(cn.end, s[j].endTick)), k);
      }
    }
  }

  /** Pedal theo thứ tự phát; sau mỗi chỗ nhảy đặt lại trạng thái pedal đúng như ở đầu ô đích. */
  pedal(events: readonly { tick: number; down: boolean }[]): PedalEvent[] {
    const sorted = [...events].sort((a, b) => a.tick - b.tick);
    const s = this.segs;
    const out: PedalEvent[] = [];
    let down = false;
    const lastEnd = this.measures.length ? this.measures[this.measures.length - 1].end : 0;
    for (let k = 0; k < s.length; k++) {
      const seg = s[k];
      if (!this.contiguous(k)) {
        const i = lowerBound(sorted, seg.startTick, (e) => e.tick);
        const state = i > 0 ? sorted[i - 1].down : false;
        if (state !== down) out.push({ time: seg.startSec, down: state });
        down = state;
      }
      // Ô cuối của bài: lấy cả sự kiện nằm đúng vạch kết.
      const inclusiveEnd = k === s.length - 1 && seg.endTick === lastEnd;
      for (let i = lowerBound(sorted, seg.startTick, (e) => e.tick); i < sorted.length; i++) {
        const e = sorted[i];
        if (e.tick > seg.endTick || (e.tick === seg.endTick && !inclusiveEnd)) break;
        out.push({ time: this.timeIn(k, e.tick), down: e.down });
        down = e.down;
      }
    }
    return out;
  }
}

/**
 * Composition → { song (bè piano), bè đệm, tempo map, ô nhịp, dòng thời gian phát }. `minMeasures`: số ô tối thiểu
 * (đuôi trống để thu thêm); `endTick`: kéo danh sách ô / thời lượng tới ít nhất tick này. `playOrder`: thứ tự phát đã
 * có (bỏ qua = hỏi WASM đồng bộ — compositionPlayOrderSync; null = coi như WASM chưa nạp).
 * song.duration = cuối ô nhịp phát cuối (ô kéo tới hết nốt cuối của mọi bè), không phải cuối nốt cuối — để phát / gõ
 * nhịp hết ô và thu được vào bài trống. Bài có dấu lặp: nốt / pedal / ô nhịp theo THỨ TỰ PHÁT (Song.measures:
 * index = thứ tự phát, scoreIndex = ô viết → con trỏ bản nhạc chạy đúng như bài MusicXML có dấu lặp).
 */
export function compileComposition(
  c: Composition,
  opts: { minMeasures?: number; endTick?: number; playOrder?: PlayOrder | null } = {},
): CompiledComposition {
  const tempoMap = new TempoMap(c.tempos, c.ppq);
  const measures = measureList(c, opts);
  const endTick = measures[measures.length - 1].end;
  const { order, problems, pending } = measureOrder(c, measures, opts.playOrder, opts.endTick !== undefined);
  const tl = new Timeline(tempoMap, measures, order);
  const duration = tl.duration;
  const anySolo = c.parts.some((p) => p.solo);

  const songMeasures: SongMeasure[] = tl.segs.map((sg, k) => {
    const m = measures[sg.measure];
    return { index: k, scoreIndex: m.index, number: String(m.index + 1), start: sg.startSec, end: sg.endSec, beats: m.beats, beatType: m.beatType };
  });

  const piano = pianoPart(c);
  let song: Song | null = null;
  const songNoteIds: string[] = [];
  let pianoMuted = false;

  if (piano) {
    const track = c.parts.indexOf(piano);
    pianoMuted = piano.muted || (anySolo && !piano.solo);
    const notes: SongNote[] = [];
    let lo = 127;
    let hi = 0;
    let r = 0;
    let l = 0;
    tl.place(cleanNotes(piano.notes), ({ n }, start, end, segment) => {
      const hand: Hand = piano.staves === 2 && n.staff === 2 ? 'L' : 'R';
      if (hand === 'R') r++;
      else l++;
      const sn: SongNote = { midi: n.midi, start, end, velocity: n.vel / 127, hand, track, measure: segment };
      if (n.finger) sn.finger = n.finger;
      notes.push(sn);
      songNoteIds.push(n.id);
      if (n.midi < lo) lo = n.midi;
      if (n.midi > hi) hi = n.midi;
    });
    // place() đi theo đoạn (giây tăng dần), trong đoạn theo tick → midi ⇒ notes sắp theo start → midi.
    const pedal = tl.pedal(piano.pedal ?? []);
    const tracks: SongTrack[] = notes.length
      ? [{ index: track, name: piano.name, noteCount: notes.length, hand: l === 0 ? 'R' : r === 0 ? 'L' : 'both' }]
      : [];
    song = {
      name: c.title,
      duration,
      notes,
      pedal,
      tracks,
      range: notes.length ? [lo, hi] : [48, 72],
      source: 'musicxml',
      measures: songMeasures,
    };
  }

  const accompaniment: AccompanimentPart[] = [];
  let nextChannel = piano ? 1 : 0; // kênh 0 dành cho bè piano (MidiOutSink mặc định kênh 0)
  for (const p of c.parts) {
    if (p === piano) continue;
    const drums = p.instrument === 'drums';
    let channel = 9;
    if (!drums) {
      if (nextChannel === 9) nextChannel++;
      if (nextChannel > 15) nextChannel = piano ? 1 : 0;
      channel = nextChannel++;
    }
    if (p.muted || (anySolo && !p.solo)) continue;
    const notes: AccompanimentNote[] = [];
    tl.place(cleanNotes(p.notes), ({ n }, start, end) => notes.push({ midi: n.midi, start, end, velocity: n.vel / 127 }));
    accompaniment.push({
      partId: p.id,
      instrument: p.instrument,
      channel,
      program: drums ? 0 : (p.program ?? INSTRUMENTS[p.instrument].program),
      notes,
    });
  }

  return {
    song,
    songNoteIds,
    pianoPartId: piano?.id ?? null,
    pianoMuted,
    accompaniment,
    tempoMap,
    tickToTime: (tick, occurrence) => tl.tickToTime(tick, occurrence),
    timeToTick: (sec) => tl.timeToTick(sec),
    occurrences: (tick) => tl.occurrences(tick),
    locate: (sec) => tl.locate(sec),
    endTimeOf: (tick, fromSec) => tl.endTimeOf(tick, fromSec),
    timeToTickFrom: (fromSec, sec) => tl.timeToTickFrom(fromSec, sec),
    tickSpan: (a, b) => tl.tickSpan(a, b),
    playTimeline: tl.segs,
    playProblems: problems,
    playOrderPending: pending,
    hasRepeats: hasBarMarks(c),
    measures,
    songMeasures,
    endTick,
    duration,
  };
}
