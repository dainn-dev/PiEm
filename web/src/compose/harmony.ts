// Hỗ trợ hoà âm cho chế độ Sáng tác: gam theo hoá biểu, "chỉ nốt trong gam", hợp âm theo bậc (I–vii°), mẫu đệm
// (khối / rải / Alberti / waltz / bass + hợp âm), đoán ký hiệu hợp âm từ nốt, mẫu trống General MIDI.
// Đánh vần dùng lại learn/theory.ts (gam viết đúng bậc → hợp âm xếp chồng quãng 3 đúng tên: Si giáng, Sol thăng…).

import type { MsgKey } from '../i18n';
import { SCALES, letterName, scaleNotes, transpose, type Spelled } from '../learn/theory';
import { noteId } from './ids';
import { PPQ, type CNote, type KeyChange } from './types';

export type ScaleKind = 'major' | 'natural-minor' | 'harmonic-minor';
/** Giọng: hoá biểu + trưởng / thứ (KeyChange không cần tick). */
export type KeySig = Pick<KeyChange, 'fifths' | 'mode'>;

const pcOf = (s: Spelled): number => ((([0, 2, 4, 5, 7, 9, 11][s.letter] + s.alter) % 12) + 12) % 12;
const mod = (a: number, n: number): number => ((a % n) + n) % n;

/** Chủ âm giọng trưởng theo số dấu (−7 = Đô giáng … 0 = Đô … 7 = Đô thăng): [chữ 0..6, dấu hoá]. */
const MAJOR_TONIC: [number, number][] = [
  [0, -1], [4, -1], [1, -1], [5, -1], [2, -1], [6, -1], [3, 0],
  [0, 0],
  [4, 0], [1, 0], [5, 0], [2, 0], [6, 0], [3, 1], [0, 1],
];

/** Chủ âm có cách viết (quãng tám 4). Giọng thứ = thứ tương ứng (dưới quãng 3 thứ). */
export function keyTonic(key: KeySig): Spelled {
  const [letter, alter] = MAJOR_TONIC[Math.max(-7, Math.min(7, Math.round(key.fifths))) + 7];
  const major: Spelled = { letter, alter, octave: 4 };
  return key.mode === 'minor' ? transpose(major, { number: 3, semitones: 3 }, -1) : major;
}

export const tonicPc = (key: KeySig): number => pcOf(keyTonic(key));

export const defaultScale = (key: KeySig): ScaleKind => (key.mode === 'minor' ? 'natural-minor' : 'major');

/** 7 nốt của gam (có cách viết) từ chủ âm. */
export function scaleSpelled(key: KeySig, kind: ScaleKind = defaultScale(key)): Spelled[] {
  return scaleNotes(keyTonic(key), SCALES[kind]).slice(0, 7);
}

/** 7 lớp cao độ (0..11) của gam, theo bậc từ chủ âm. */
export function scalePcs(key: KeySig, kind: ScaleKind = defaultScale(key)): number[] {
  return scaleSpelled(key, kind).map(pcOf);
}

export function inScale(midi: number, key: KeySig, kind?: ScaleKind): boolean {
  return scalePcs(key, kind).includes(mod(midi, 12));
}

/** "Chỉ cho nốt trong gam": bắt về nốt trong gam gần nhất (cách đều hai bên → lên). */
export function snapToScale(midi: number, key: KeySig, kind?: ScaleKind): number {
  const pcs = scalePcs(key, kind);
  for (let d = 0; d <= 6; d++) {
    if (pcs.includes(mod(midi + d, 12)) && midi + d <= 127) return midi + d;
    if (pcs.includes(mod(midi - d, 12)) && midi - d >= 0) return midi - d;
  }
  return midi;
}

/** Dời `steps` bậc trong gam (nốt ngoài gam giữ khoảng cách nửa cung tới bậc dưới nó). Kẹp 0..127. */
export function diatonicShift(midi: number, steps: number, key: KeySig, kind?: ScaleKind): number {
  const tonic = tonicPc(key);
  const offs = scalePcs(key, kind).map((pc) => mod(pc - tonic, 12));
  const rel = midi - tonic;
  const oct = Math.floor(rel / 12);
  const r = mod(rel, 12);
  let i = 0;
  for (let k = 0; k < 7; k++) if (offs[k] <= r) i = k;
  const chrom = r - offs[i];
  const j = i + Math.round(steps);
  const out = tonic + (oct + Math.floor(j / 7)) * 12 + offs[mod(j, 7)] + chrom;
  return Math.max(0, Math.min(127, out));
}

// ───────────────────────── Hợp âm ─────────────────────────

export type ChordQualityId =
  | 'maj' | 'min' | 'dim' | 'aug'
  | 'dom7' | 'maj7' | 'min7' | 'hdim7' | 'dim7' | 'minmaj7' | 'augmaj7'
  | 'sus2' | 'sus4' | '6' | 'm6';

/** Quãng từ gốc (nửa cung) và hậu tố ký hiệu của từng loại hợp âm. */
const QUALITY: Record<ChordQualityId, { iv: number[]; symbol: string }> = {
  maj: { iv: [0, 4, 7], symbol: '' },
  min: { iv: [0, 3, 7], symbol: 'm' },
  dim: { iv: [0, 3, 6], symbol: '°' },
  aug: { iv: [0, 4, 8], symbol: '+' },
  dom7: { iv: [0, 4, 7, 10], symbol: '7' },
  maj7: { iv: [0, 4, 7, 11], symbol: 'maj7' },
  min7: { iv: [0, 3, 7, 10], symbol: 'm7' },
  hdim7: { iv: [0, 3, 6, 10], symbol: 'ø7' },
  dim7: { iv: [0, 3, 6, 9], symbol: '°7' },
  minmaj7: { iv: [0, 3, 7, 11], symbol: 'm(maj7)' },
  augmaj7: { iv: [0, 4, 8, 11], symbol: '+maj7' },
  sus2: { iv: [0, 2, 7], symbol: 'sus2' },
  sus4: { iv: [0, 5, 7], symbol: 'sus4' },
  '6': { iv: [0, 4, 7, 9], symbol: '6' },
  m6: { iv: [0, 3, 7, 9], symbol: 'm6' },
};

export const chordSuffix = (q: ChordQualityId): string => QUALITY[q].symbol;

function qualityOf(iv: number[]): ChordQualityId {
  const key = iv.join(',');
  for (const [id, q] of Object.entries(QUALITY)) if (q.iv.join(',') === key) return id as ChordQualityId;
  return iv[1] === 3 ? 'min' : 'maj';
}

export interface DegreeChord {
  /** 1..7 */
  degree: number;
  /** "I", "ii", "vii°", "V7", "iiø7"… */
  roman: string;
  root: Spelled;
  quality: ChordQualityId;
  /** Ký hiệu hợp âm: "C", "Am", "B°", "G7". */
  symbol: string;
  /** Các nốt từ gốc lên (đã đánh vần). */
  tones: Spelled[];
  /** Lớp cao độ theo thứ tự gốc, 3, 5 (, 7). */
  pcs: number[];
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
const ROMAN_SUFFIX: Partial<Record<ChordQualityId, string>> = {
  dim: '°', aug: '+', dom7: '7', maj7: 'maj7', min7: '7', hdim7: 'ø7', dim7: '°7', minmaj7: 'maj7', augmaj7: 'maj7',
};

/**
 * Hợp âm trên bậc `degree` (1..7) của giọng. Giọng thứ mặc định "thứ thông dụng": gam thứ tự nhiên, riêng bậc V và
 * vii° dùng bậc 7 nâng (thứ hoà âm) → i ii° III iv V VI vii°. `scale` ép dùng một gam cố định.
 */
export function degreeChord(key: KeySig, degree: number, opts: { seventh?: boolean; scale?: ScaleKind } = {}): DegreeChord {
  const d = mod(Math.round(degree) - 1, 7);
  let kind: ScaleKind = opts.scale ?? defaultScale(key);
  if (!opts.scale && key.mode === 'minor' && (d === 4 || d === 6)) kind = 'harmonic-minor';
  const sc = scaleSpelled(key, kind);
  const idx = opts.seventh ? [0, 2, 4, 6] : [0, 2, 4];
  const tones = idx.map((k) => sc[(d + k) % 7]);
  const pcs = tones.map(pcOf);
  const iv = pcs.map((pc) => mod(pc - pcs[0], 12));
  const quality = qualityOf(iv);
  const upper = iv[1] === 4;
  const roman = (upper ? ROMAN[d] : ROMAN[d].toLowerCase()) + (ROMAN_SUFFIX[quality] ?? '');
  return { degree: d + 1, roman, root: tones[0], quality, symbol: letterName(tones[0]) + QUALITY[quality].symbol, tones, pcs };
}

/** 7 hợp âm theo bậc của giọng (bảng hợp âm). */
export function diatonicChords(key: KeySig, opts: { seventh?: boolean; scale?: ScaleKind } = {}): DegreeChord[] {
  return [1, 2, 3, 4, 5, 6, 7].map((d) => degreeChord(key, d, opts));
}

/** Xếp hợp âm thế gốc, vị trí hẹp: gốc là phím thấp nhất ≥ `low`, mỗi nốt sau cao hơn nốt trước. `inversion` đảo lên. */
export function voiceChord(pcs: readonly number[], low = 48, inversion = 0): number[] {
  if (!pcs.length) return [];
  let prev = low + mod(pcs[0] - low, 12);
  const out = [prev];
  for (let i = 1; i < pcs.length; i++) {
    prev = prev + 1 + mod(pcs[i] - prev - 1, 12);
    out.push(prev);
  }
  for (let k = 0; k < mod(inversion, pcs.length); k++) out.push(out.shift()! + 12);
  return out;
}

export type AccompPattern = 'block' | 'arpeggio' | 'alberti' | 'waltz' | 'bassChord';

export const ACCOMP_PATTERNS: { id: AccompPattern; name: MsgKey }[] = [
  { id: 'block', name: 'Hợp âm khối' },
  { id: 'arpeggio', name: 'Rải hợp âm' },
  { id: 'alberti', name: 'Alberti' },
  { id: 'waltz', name: 'Waltz' },
  { id: 'bassChord', name: 'Bass + hợp âm' },
];

export interface PatternOptions {
  /** Tick bắt đầu và độ dài vùng chèn (vd. một ô nhịp). */
  tick: number;
  dur: number;
  /** Nhịp của vùng (để chia phách); mặc định 4/4. */
  beats?: number;
  beatType?: number;
  staff?: 1 | 2;
  /** 1..127, mặc định 72. */
  vel?: number;
  /** Phím thấp nhất của hợp âm (gốc thế gốc); bass của waltz / bass + hợp âm thấp hơn một quãng 8. Mặc định 48 (Đô 3). */
  low?: number;
  inversion?: number;
}

/**
 * Chèn hợp âm theo mẫu → danh sách CNote (id mới) để addNotes:
 * - block: cả hợp âm giữ suốt vùng;
 * - arpeggio: rải móc đơn lên rồi xuống (gốc, 3, 5, 8, 5, 3…);
 * - alberti: móc đơn thấp – cao – giữa – cao;
 * - waltz: bass phách 1, hợp âm phách 2 và 3 (lặp mỗi 3 phách);
 * - bassChord: "oom-pah" — bass ở phách lẻ (1, 3), hợp âm ở phách chẵn (2, 4).
 */
export function chordPattern(chord: { pcs: readonly number[] }, pattern: AccompPattern, o: PatternOptions): CNote[] {
  const vel = o.vel ?? 72;
  const staff = o.staff ?? 2;
  const v = voiceChord(chord.pcs, o.low ?? 48, o.inversion ?? 0);
  if (!v.length || o.dur <= 0) return [];
  const start = Math.round(o.tick);
  const end = start + Math.round(o.dur);
  const beat = (PPQ * 4) / (o.beatType ?? 4);
  const eighth = PPQ / 2;
  const out: CNote[] = [];
  const add = (tick: number, dur: number, midi: number, velocity = vel) => {
    const d = Math.min(dur, end - tick);
    if (d > 0 && midi >= 0 && midi <= 127) out.push({ id: noteId(), tick, dur: d, midi, vel: velocity, staff });
  };
  const bass = v[0] - 12 >= 21 ? v[0] - 12 : v[0];
  switch (pattern) {
    case 'block':
      for (const m of v) add(start, end - start, m);
      break;
    case 'arpeggio': {
      const up = [...v.slice(0, 3), v[0] + 12];
      const seq = [...up, ...up.slice(1, -1).reverse()];
      for (let t = start, i = 0; t < end; t += eighth, i++) add(t, eighth, seq[i % seq.length]);
      break;
    }
    case 'alberti': {
      const seq = [v[0], v[2] ?? v[1], v[1], v[2] ?? v[1]];
      for (let t = start, i = 0; t < end; t += eighth, i++) add(t, eighth, seq[i % 4]);
      break;
    }
    case 'waltz':
      for (let t = start, i = 0; t < end; t += beat, i++) {
        if (i % 3 === 0) add(t, beat, bass, Math.min(127, vel + 8));
        else for (const m of v) add(t, beat, m, Math.max(1, vel - 12));
      }
      break;
    case 'bassChord':
      for (let t = start, i = 0; t < end; t += beat, i++) {
        if (i % 2 === 0) add(t, beat, bass, Math.min(127, vel + 8));
        else for (const m of v) add(t, beat, m, Math.max(1, vel - 12));
      }
      break;
  }
  return out;
}

// ───────────────────────── Đoán hợp âm ─────────────────────────

export interface DetectedChord {
  /** "C", "Am7", "C/E", "G7/B"… */
  symbol: string;
  rootPc: number;
  quality: ChordQualityId;
  bassPc: number;
  /** 0 = thế gốc, 1 = đảo 1 (bass là nốt 3), 2 = đảo 2, 3 = đảo 3. */
  inversion: number;
}

/** Thứ tự ưu tiên khi nhiều cách hiểu khớp (sau ưu tiên gốc = bass). Tứ âm thiếu quãng 5 cũng nhận. */
const DETECT: { q: ChordQualityId; iv: number[] }[] = [
  ...(['maj', 'min', 'dom7', 'maj7', 'min7', 'dim', 'hdim7', 'dim7', 'aug', 'sus4', 'sus2', '6', 'm6', 'minmaj7', 'augmaj7'] as ChordQualityId[]).map(
    (q) => ({ q, iv: QUALITY[q].iv }),
  ),
  { q: 'dom7', iv: [0, 4, 10] },
  { q: 'maj7', iv: [0, 4, 11] },
  { q: 'min7', iv: [0, 3, 10] },
];

const SHARP = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const FLAT = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
const LEAD = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

/** Tên lớp cao độ theo giọng: nốt trong gam viết như gam, ngoài gam theo chiều dấu hoá biểu; không có giọng → kiểu lead sheet. */
export function pcName(pc: number, key?: KeySig): string {
  const p = mod(pc, 12);
  if (!key) return LEAD[p];
  for (const s of scaleSpelled(key, key.mode === 'minor' ? 'harmonic-minor' : 'major')) if (pcOf(s) === p) return letterName(s);
  return (key.fifths < 0 ? FLAT : SHARP)[p];
}

/** Đoán ký hiệu hợp âm từ các phím (≥ 3 lớp cao độ khác nhau; bass = phím thấp nhất). null nếu không nhận ra. */
export function detectChord(midis: readonly number[], key?: KeySig): DetectedChord | null {
  if (!midis.length) return null;
  const pcs = [...new Set(midis.map((m) => mod(m, 12)))];
  if (pcs.length < 3) return null;
  const bassPc = mod(Math.min(...midis), 12);
  let best: { root: number; q: ChordQualityId; iv: number[]; score: number } | null = null;
  for (const root of pcs) {
    const rel = pcs.map((p) => mod(p - root, 12)).sort((a, b) => a - b).join(',');
    DETECT.forEach((t, i) => {
      if (t.iv.join(',') !== rel) return;
      const score = (root === bassPc ? 0 : 100) + i;
      if (!best || score < best.score) best = { root, q: t.q, iv: t.iv, score };
    });
  }
  if (!best) return null;
  const b = best as { root: number; q: ChordQualityId; iv: number[] };
  const inv = b.iv.indexOf(mod(bassPc - b.root, 12));
  const symbol = pcName(b.root, key) + QUALITY[b.q].symbol + (bassPc !== b.root ? '/' + pcName(bassPc, key) : '');
  return { symbol, rootPc: b.root, quality: b.q, bassPc, inversion: Math.max(0, inv) };
}

// ───────────────────────── Trống ─────────────────────────

/** Một số phím trống General MIDI (kênh 10). */
export const GM_DRUMS = {
  kick: 36,
  sideStick: 37,
  snare: 38,
  clap: 39,
  lowTom: 45,
  closedHat: 42,
  pedalHat: 44,
  openHat: 46,
  midTom: 47,
  highTom: 50,
  crash: 49,
  ride: 51,
} as const;

export type DrumStyle = 'pop' | 'ballad' | 'waltz' | 'rock8';

interface DrumHit {
  /** ô móc đơn trong mẫu */
  slot: number;
  midi: number;
  vel: number;
}

export const DRUM_STYLES: Record<DrumStyle, { name: MsgKey; beats: number; beatType: number; slots: number; hits: DrumHit[] }> = {
  pop: {
    name: 'Pop 4/4',
    beats: 4,
    beatType: 4,
    slots: 8,
    hits: [
      ...[0, 1, 2, 3, 4, 5, 6, 7].map((s) => ({ slot: s, midi: GM_DRUMS.closedHat, vel: s % 2 ? 60 : 85 })),
      { slot: 0, midi: GM_DRUMS.kick, vel: 100 },
      { slot: 4, midi: GM_DRUMS.kick, vel: 95 },
      { slot: 2, midi: GM_DRUMS.snare, vel: 100 },
      { slot: 6, midi: GM_DRUMS.snare, vel: 100 },
    ],
  },
  ballad: {
    name: 'Ballad',
    beats: 4,
    beatType: 4,
    slots: 8,
    hits: [
      ...[0, 2, 4, 6].map((s) => ({ slot: s, midi: GM_DRUMS.closedHat, vel: 55 })),
      { slot: 0, midi: GM_DRUMS.kick, vel: 85 },
      { slot: 5, midi: GM_DRUMS.kick, vel: 70 },
      { slot: 2, midi: GM_DRUMS.sideStick, vel: 75 },
      { slot: 6, midi: GM_DRUMS.sideStick, vel: 75 },
    ],
  },
  waltz: {
    name: 'Waltz 3/4',
    beats: 3,
    beatType: 4,
    slots: 6,
    hits: [
      { slot: 0, midi: GM_DRUMS.kick, vel: 90 },
      { slot: 0, midi: GM_DRUMS.closedHat, vel: 70 },
      { slot: 2, midi: GM_DRUMS.closedHat, vel: 60 },
      { slot: 2, midi: GM_DRUMS.snare, vel: 45 },
      { slot: 4, midi: GM_DRUMS.closedHat, vel: 60 },
      { slot: 4, midi: GM_DRUMS.snare, vel: 45 },
    ],
  },
  rock8: {
    name: 'Rock 8',
    beats: 4,
    beatType: 4,
    slots: 8,
    hits: [
      ...[0, 1, 2, 3, 4, 5, 6, 7].map((s) => ({ slot: s, midi: GM_DRUMS.closedHat, vel: s % 2 ? 70 : 95 })),
      { slot: 0, midi: GM_DRUMS.kick, vel: 110 },
      { slot: 4, midi: GM_DRUMS.kick, vel: 105 },
      { slot: 5, midi: GM_DRUMS.kick, vel: 90 },
      { slot: 2, midi: GM_DRUMS.snare, vel: 115 },
      { slot: 6, midi: GM_DRUMS.snare, vel: 115 },
    ],
  },
};

/**
 * Mẫu trống phủ các ô nhịp `measures` (từ measureList, mỗi ô {start, end}) → CNote cho bè trống (staff 1, mỗi đòn
 * dài một móc đơn). Ô dài / ngắn hơn mẫu: lặp / cắt theo ô móc đơn. `crash`: thêm chũm chọe ở phách đầu ô đầu (mặc định
 * với rock8). `velScale`: nhân cường độ (0..2).
 */
export function drumPattern(
  style: DrumStyle,
  measures: readonly { start: number; end: number }[],
  opts: { crash?: boolean; velScale?: number } = {},
): CNote[] {
  const st = DRUM_STYLES[style];
  const eighth = PPQ / 2;
  const scale = opts.velScale ?? 1;
  const out: CNote[] = [];
  measures.forEach((m, mi) => {
    const slots = Math.floor((m.end - m.start) / eighth);
    for (let s = 0; s < slots; s++) {
      const ps = s % st.slots;
      for (const h of st.hits) {
        if (h.slot !== ps) continue;
        out.push({ id: noteId(), tick: m.start + s * eighth, dur: eighth, midi: h.midi, vel: clampVel(h.vel * scale), staff: 1 });
      }
    }
    if (mi === 0 && (opts.crash ?? style === 'rock8'))
      out.push({ id: noteId(), tick: m.start, dur: eighth, midi: GM_DRUMS.crash, vel: clampVel(100 * scale), staff: 1 });
  });
  return out;
}

const clampVel = (v: number): number => Math.max(1, Math.min(127, Math.round(v)));
