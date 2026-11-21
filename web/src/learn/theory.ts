// Nhạc lý cho bài tập: nốt có cách viết (bậc chữ cái + dấu hoá) để quãng / hợp âm / gam ghi đúng tên
// (Fa thứ = Fa–La♭–Đô, không phải Fa–Sol♯–Đô; gam Sol trưởng có Fa♯).
import { getLang, t, type MsgKey } from '../i18n';
import type { NamingStyle } from './notes';

/** Bậc tự nhiên của các chữ C D E F G A B (nửa cung tính từ C). */
const NATURAL = [0, 2, 4, 5, 7, 9, 11];
const SOLFEGE_VI = ['Đô', 'Rê', 'Mi', 'Fa', 'Sol', 'La', 'Si'];
const SOLFEGE_EN = ['Do', 'Re', 'Mi', 'Fa', 'Sol', 'La', 'Si'];
const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const ACC: Record<number, string> = { [-2]: '𝄫', [-1]: '♭', 0: '', 1: '♯', 2: '𝄪' };

/** Nốt có cách viết: chữ (0..6 = C..B), dấu hoá (−2..2), quãng tám khoa học (C4 = Đô giữa). */
export interface Spelled {
  letter: number;
  alter: number;
  octave: number;
}

export const midiOf = (s: Spelled): number => 12 * (s.octave + 1) + NATURAL[s.letter] + s.alter;

/** Cách viết mặc định của một phím: phím đen viết thăng (hoặc giáng nếu `flat`). */
export function spell(midi: number, flat = false): Spelled {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const natural = NATURAL.indexOf(pc);
  if (natural >= 0) return { letter: natural, alter: 0, octave };
  if (flat) {
    const letter = NATURAL.indexOf(pc + 1);
    return { letter, alter: -1, octave: pc + 1 === 12 ? octave + 1 : octave };
  }
  return { letter: NATURAL.indexOf(pc - 1), alter: 1, octave };
}

/** Tên một nốt đã viết: "Rê♭" / "D♭" / "Rê♭ · D♭", kèm số quãng tám nếu `octave`. */
export function spelledName(s: Spelled, style: NamingStyle, octave = false): string {
  const acc = ACC[s.alter] ?? '';
  const o = octave ? String(s.octave) : '';
  const solfege = (getLang() === 'en' ? SOLFEGE_EN : SOLFEGE_VI)[s.letter] + acc + o;
  const letter = LETTERS[s.letter] + acc + o;
  return style === 'solfege' ? solfege : style === 'letter' ? letter : `${solfege} · ${letter}`;
}

/** Ký hiệu chữ cái (không quãng tám) — dùng trong ký hiệu hợp âm "Am", "F♯°". */
export const letterName = (s: Spelled): string => LETTERS[s.letter] + (ACC[s.alter] ?? '');

// ---------------------------------------------------------------- quãng

export interface Interval {
  /** Số quãng (2 = quãng 2 … 8 = quãng 8). */
  number: number;
  semitones: number;
  /** Tên tiếng Việt = khoá dịch. */
  name: MsgKey;
}

export const INTERVALS: Interval[] = [
  { number: 2, semitones: 1, name: 'quãng 2 thứ' },
  { number: 2, semitones: 2, name: 'quãng 2 trưởng' },
  { number: 3, semitones: 3, name: 'quãng 3 thứ' },
  { number: 3, semitones: 4, name: 'quãng 3 trưởng' },
  { number: 4, semitones: 5, name: 'quãng 4 đúng' },
  { number: 4, semitones: 6, name: 'quãng 4 tăng' },
  { number: 5, semitones: 7, name: 'quãng 5 đúng' },
  { number: 6, semitones: 8, name: 'quãng 6 thứ' },
  { number: 6, semitones: 9, name: 'quãng 6 trưởng' },
  { number: 7, semitones: 10, name: 'quãng 7 thứ' },
  { number: 7, semitones: 11, name: 'quãng 7 trưởng' },
  { number: 8, semitones: 12, name: 'quãng 8 đúng' },
];

/** Nốt cách `from` một quãng (lên nếu dir = 1, xuống nếu −1), viết đúng bậc. */
export function transpose(from: Spelled, iv: { number: number; semitones: number }, dir: 1 | -1 = 1): Spelled {
  const steps = (iv.number - 1) * dir;
  const idx = from.letter + steps;
  const letter = ((idx % 7) + 7) % 7;
  const octave = from.octave + Math.floor(idx / 7);
  const target = midiOf(from) + iv.semitones * dir;
  const natural = 12 * (octave + 1) + NATURAL[letter];
  return { letter, alter: target - natural, octave };
}

// ---------------------------------------------------------------- hợp âm

export interface ChordQuality {
  id: 'maj' | 'min' | 'dim' | 'aug' | 'dom7' | 'maj7' | 'min7';
  /** Hậu tố ký hiệu: C, Cm, C°, C+, C7, Cmaj7, Cm7. */
  symbol: string;
  /** Tên tiếng Việt sau tên gốc ("Đô trưởng") = khoá dịch. */
  name: MsgKey;
  /** Các quãng tính từ gốc. */
  tones: { number: number; semitones: number }[];
}

const M3 = { number: 3, semitones: 4 };
const m3 = { number: 3, semitones: 3 };
const P5 = { number: 5, semitones: 7 };
const d5 = { number: 5, semitones: 6 };
const A5 = { number: 5, semitones: 8 };
const m7 = { number: 7, semitones: 10 };
const M7 = { number: 7, semitones: 11 };
const ROOT = { number: 1, semitones: 0 };

export const CHORDS: Record<ChordQuality['id'], ChordQuality> = {
  maj: { id: 'maj', symbol: '', name: 'trưởng', tones: [ROOT, M3, P5] },
  min: { id: 'min', symbol: 'm', name: 'thứ', tones: [ROOT, m3, P5] },
  dim: { id: 'dim', symbol: '°', name: 'giảm', tones: [ROOT, m3, d5] },
  aug: { id: 'aug', symbol: '+', name: 'tăng', tones: [ROOT, M3, A5] },
  dom7: { id: 'dom7', symbol: '7', name: 'bảy', tones: [ROOT, M3, P5, m7] },
  maj7: { id: 'maj7', symbol: 'maj7', name: 'bảy trưởng', tones: [ROOT, M3, P5, M7] },
  min7: { id: 'min7', symbol: 'm7', name: 'thứ bảy', tones: [ROOT, m3, P5, m7] },
};

export const chordNotes = (root: Spelled, q: ChordQuality): Spelled[] => q.tones.map((iv) => transpose(root, iv));

/** "Đô trưởng" / "C major"… theo kiểu gọi tên; ký hiệu "Cm" riêng. */
export function chordName(root: Spelled, q: ChordQuality, style: NamingStyle): string {
  return t('{root} {quality}', { root: spelledName(root, style === 'both' ? 'solfege' : style), quality: t(q.name) });
}

export const chordSymbol = (root: Spelled, q: ChordQuality): string => letterName(root) + q.symbol;

// ---------------------------------------------------------------- gam

export interface ScaleType {
  id: 'major' | 'natural-minor' | 'harmonic-minor';
  name: MsgKey;
  /** Khoảng nửa cung giữa các bậc liên tiếp (7 bước, hết một quãng 8). */
  steps: number[];
}

export const SCALES: Record<ScaleType['id'], ScaleType> = {
  major: { id: 'major', name: 'trưởng', steps: [2, 2, 1, 2, 2, 2, 1] },
  'natural-minor': { id: 'natural-minor', name: 'thứ tự nhiên', steps: [2, 1, 2, 2, 1, 2, 2] },
  'harmonic-minor': { id: 'harmonic-minor', name: 'thứ hoà âm', steps: [2, 1, 2, 2, 1, 3, 1] },
};

/** 8 nốt của gam từ gốc lên (viết đúng bậc: mỗi chữ một lần). */
export function scaleNotes(root: Spelled, type: ScaleType): Spelled[] {
  const out = [root];
  let semis = 0;
  for (let i = 0; i < 7; i++) {
    semis += type.steps[i];
    out.push(transpose(root, { number: i + 2, semitones: semis }));
  }
  return out;
}

/** Ghi chú: gốc như "Si♭" viết bằng spell(midi, true); gốc thăng như "Fa♯" bằng spell(midi). */
export const root = (midi: number, flat = false): Spelled => spell(midi, flat);
