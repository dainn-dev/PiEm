// Ký hiệu hợp âm (C, Am, G7, F/C, Bbmaj7…) → nốt gốc, loại, nốt trầm, các quãng.

const STEP_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const KIND_TONES: Record<string, number[]> = {
  '': [0, 4, 7],
  m: [0, 3, 7],
  '7': [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  dim: [0, 3, 6],
  aug: [0, 4, 8],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  '6': [0, 4, 7, 9],
};
const CHORD_RE = /^([A-G])(#|b)?(maj7|m7|m|7|dim|aug|sus2|sus4|6)?(?:\/([A-G])(#|b)?)?$/;

export interface ParsedChord {
  root: { step: string; alter: number; pc: number };
  kind: string;
  bass: { step: string; alter: number; pc: number } | null;
  /** Nửa cung tính từ gốc. */
  tones: number[];
}

export function parseChord(symbol: string): ParsedChord {
  const m = CHORD_RE.exec(symbol);
  if (!m) throw new Error(`Hợp âm không hiểu được "${symbol}"`);
  const note = (step: string, acc?: string) => {
    const alter = acc === '#' ? 1 : acc === 'b' ? -1 : 0;
    return { step, alter, pc: (STEP_PC[step] + alter + 12) % 12 };
  };
  const kind = m[3] ?? '';
  return { root: note(m[1], m[2]), kind, bass: m[4] ? note(m[4], m[5]) : null, tones: KIND_TONES[kind] };
}
