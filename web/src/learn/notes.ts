// Tên nốt cho người học: Đô Rê Mi (cách gọi quen ở Việt Nam) và C D E kèm số quãng tám (C4 = Đô giữa, midi 60).
// Dùng cho nhãn trên phím 3D (scene/KeyLabels), bộ bài học (learn/Trainer) và Cài đặt → Tên nốt.

import { getLang } from '../i18n';

export type NamingStyle = 'solfege' | 'letter' | 'both';
/** Nhãn trên phím 3D: tắt / chỉ các phím Đô / mọi phím trắng / mọi phím. */
export type LabelScope = 'off' | 'c' | 'white' | 'all';

export interface NoteNameSettings {
  style: NamingStyle;
  labels: LabelScope;
}

const SOLFEGE_VI = ['Đô', 'Rê', 'Mi', 'Fa', 'Sol', 'La', 'Si'];
// Tiếng Anh: fixed-do (Do Re Mi… Si), cùng hệ với cách gọi ở Việt Nam.
const SOLFEGE_EN = ['Do', 'Re', 'Mi', 'Fa', 'Sol', 'La', 'Si'];
const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
/** Bậc (0..6, C..B) của 12 nốt trong quãng tám; phím đen gọi theo dấu thăng của bậc dưới. */
const STEP_OF_PC = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const BLACK_PC = new Set([1, 3, 6, 8, 10]);

export const MIDDLE_C = 60;
export const FIRST_MIDI = 21;
export const LAST_MIDI = 108;

export const pitchClass = (midi: number): number => ((midi % 12) + 12) % 12;
export const isBlack = (midi: number): boolean => BLACK_PC.has(pitchClass(midi));
/** Số quãng tám khoa học: C4 = 60 (Đô giữa). */
export const octaveOf = (midi: number): number => Math.floor(midi / 12) - 1;

export interface NoteParts {
  /** "Đô", "Rê♯"… */
  solfege: string;
  /** "C", "D♯"… (không kèm quãng tám) */
  letter: string;
  octave: number;
  black: boolean;
}

/** Tên các phần của một nốt; phím đen dùng dấu thăng (♯) — `flat` = gọi theo dấu giáng (♭) của bậc trên. */
export function noteParts(midi: number, flat = false): NoteParts {
  const pc = pitchClass(midi);
  const black = BLACK_PC.has(pc);
  let step = STEP_OF_PC[pc];
  let acc = black ? '♯' : '';
  if (black && flat) {
    step = (step + 1) % 7;
    acc = '♭';
  }
  return { solfege: (getLang() === 'en' ? SOLFEGE_EN : SOLFEGE_VI)[step] + acc, letter: LETTERS[step] + acc, octave: octaveOf(midi), black };
}

/**
 * Tên hiển thị theo kiểu đã chọn. `octave`: kèm số quãng tám (Đô giữa = Đô4 / C4).
 *   solfege → "Rê" / "Rê4" · letter → "D" / "D4" · both → "Rê · D" / "Rê · D4"
 */
export function noteLabel(midi: number, style: NamingStyle, octave = false, flat = false): string {
  const p = noteParts(midi, flat);
  const o = octave ? String(p.octave) : '';
  if (style === 'solfege') return p.solfege + o;
  if (style === 'letter') return p.letter + o;
  return `${p.solfege} · ${p.letter}${o}`;
}

/** Phím có hiện nhãn theo phạm vi đã chọn không. */
export function labelVisible(midi: number, scope: LabelScope): boolean {
  if (scope === 'off') return false;
  if (scope === 'c') return pitchClass(midi) === 0;
  if (scope === 'white') return !isBlack(midi);
  return true;
}

// ---------------------------------------------------------------- cài đặt (lưu cục bộ)

const KEY = 'piem.noteNames';
// Mặc định: tiếng Việt gọi Đô Rê Mi, tiếng Anh gọi C D E.
const defaults = (): NoteNameSettings => ({ style: getLang() === 'en' ? 'letter' : 'solfege', labels: 'off' });

export function loadNoteNameSettings(): NoteNameSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...defaults(), ...(JSON.parse(raw) as Partial<NoteNameSettings>) };
  } catch {
    // không đọc được → mặc định
  }
  return defaults();
}

export function saveNoteNameSettings(s: NoteNameSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // không lưu được thì thôi
  }
}
