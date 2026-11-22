// Danh mục bài tập: 7 nhóm (tìm phím, luyện ngón, đọc nốt, nhịp, hợp âm & quãng, chuỗi & gam, luyện tai), mỗi nhóm vài mức tăng dần.
// Mỗi mức sinh câu hỏi; Trainer chấm và lo phần luyện / thử thách. Tên & gợi ý là câu tiếng Việt = khoá dịch.
import type { MsgKey } from '../i18n';
import { FIRST_MIDI, isBlack, LAST_MIDI, pitchClass } from './notes';
import {
  CHORDS,
  chordNotes,
  INTERVALS,
  midiOf,
  SCALES,
  scaleNotes,
  spell,
  transpose,
  type ChordQuality,
  type Interval,
  type ScaleType,
  type Spelled,
} from './theory';

export type Category = 'find' | 'finger' | 'read' | 'rhythm' | 'chord' | 'sequence' | 'ear';
export type Hand = 'right' | 'left';

export const CATEGORIES: { id: Category; name: MsgKey; hint: MsgKey }[] = [
  { id: 'find', name: 'Tìm phím', hint: 'App đọc tên nốt — bạn bấm đúng phím đó' },
  { id: 'finger', name: 'Luyện ngón', hint: 'Chơi theo số ngón: 1 = ngón cái … 5 = ngón út' },
  { id: 'read', name: 'Đọc nốt', hint: 'Nhìn nốt trên khuông nhạc — bấm đúng phím' },
  { id: 'rhythm', name: 'Tiết tấu', hint: 'Nhìn tiết tấu, gõ phím bất kỳ đúng lúc theo tiếng tíc' },
  { id: 'chord', name: 'Hợp âm & quãng', hint: 'Bấm đủ các nốt của hợp âm, hoặc nốt cách một quãng' },
  { id: 'sequence', name: 'Chuỗi & gam', hint: 'Chơi lần lượt nhiều nốt, đúng thứ tự' },
  { id: 'ear', name: 'Luyện tai', hint: 'Nghe app phát rồi tìm phím bằng tai' },
];

/** Cách chấm: đúng một phím · đúng chuỗi theo thứ tự · đủ các nốt của hợp âm (theo tên, quãng tám bất kỳ)
 *  · tiết tấu (phím bất kỳ, chấm lúc gõ so với phách). */
export type Match = 'exact' | 'ordered' | 'chord' | 'rhythm';

/** Tiết tấu: trường độ từng nốt tính theo phách (nốt đen = 1, âm = dấu lặng), `beats` phách một ô nhịp (x/4). */
export interface Rhythm {
  durations: number[];
  beats: number;
}

export interface Question {
  /** Kiểu hiển thị. */
  kind: 'name' | 'staff' | 'chord' | 'interval' | 'sequence' | 'ear' | 'finger' | 'rhythm';
  match: Match;
  /** Đáp án (midi); với 'chord' là một thế bấm mẫu, chấm theo tên nốt. */
  answer: number[];
  /** Cách viết các nốt đáp án (tên đúng bậc, vẽ khuông). */
  notes: Spelled[];
  /** Tên nốt kèm số quãng tám. */
  withOctave: boolean;
  /** Khuông nhạc (đọc nốt). */
  clef?: 'treble' | 'bass';
  /** Nốt mốc: quãng tính từ nốt này / gam bắt đầu từ đây (phím sáng xanh). */
  base?: Spelled;
  interval?: { iv: Interval; dir: 1 | -1 };
  chord?: { root: Spelled; quality: ChordQuality };
  scale?: { root: Spelled; type: ScaleType; down: boolean };
  /** Luyện tai: app phát nốt mốc (nếu có) rồi các nốt này; cùng lúc nếu `together`; `step` = giây giữa hai nốt. */
  play?: { ref?: number; midis: number[]; together: boolean; step?: number };
  /** Luyện ngón: số ngón (1 = ngón cái … 5 = ngón út) cho từng nốt của `answer`, và tay chơi. */
  fingers?: number[];
  hand?: Hand;
  /** Chơi theo tiếng tíc (BPM, mỗi nốt một phách): app đếm vào rồi chấm độ đều và tốc độ. */
  tempo?: number;
  /** Đọc tiết tấu (có `tempo`): `answer` một phần tử cho mỗi nốt kêu (phím gợi ý), phím nào cũng được. */
  rhythm?: Rhythm;
}

export interface GenContext {
  /** Câu thứ mấy của lượt (0-based) — mức tăng tốc độ dần dùng. */
  index: number;
  /** Chọn một phím, ưu tiên phím hay sai / chậm (thống kê theo nhóm). */
  pick(cands: number[]): number;
  /** Số ngẫu nhiên nguyên trong [0, n). */
  rnd(n: number): number;
}

export interface Level {
  id: string;
  category: Category;
  title: MsgKey;
  hint: MsgKey;
  /** Dải phím của mức (camera, vùng tập trung). */
  range: [number, number];
  /** Số câu một lượt luyện. */
  questions: number;
  gen(ctx: GenContext, prev: Question | null): Question;
}

const whites = (lo: number, hi: number) => range(lo, hi).filter((m) => !isBlack(m));
function range(lo: number, hi: number): number[] {
  const out: number[] = [];
  for (let m = lo; m <= hi; m++) out.push(m);
  return out;
}
const pickOf = <T,>(ctx: GenContext, arr: readonly T[]): T => arr[ctx.rnd(arr.length)];

/** Nhiều phím cùng tên trong dải → tên phải kèm số quãng tám. */
const needsOctave = (cands: number[]) => new Set(cands.map(pitchClass)).size < cands.length;

/** Một phím (tên), có thể viết thăng hoặc giáng ngẫu nhiên. */
function single(kind: 'name' | 'staff' | 'ear', cands: number[], ctx: GenContext, prev: Question | null, extra: Partial<Question> = {}): Question {
  const pool = cands.length > 1 ? cands.filter((m) => m !== prev?.answer[0]) : cands;
  const m = ctx.pick(pool);
  return { kind, match: 'exact', answer: [m], notes: [spell(m, isBlack(m) && ctx.rnd(2) === 1)], withOctave: needsOctave(cands), ...extra };
}

/** Khoá phù hợp cho một nốt khi trộn hai khoá (dưới Đô giữa → khoá Fa). */
const clefFor = (m: number): 'treble' | 'bass' => (m < 60 ? 'bass' : 'treble');

// ---------------------------------------------------------------- 1. tìm phím

const find = (id: string, title: MsgKey, hint: MsgKey, lo: number, hi: number, black: boolean, questions: number): Level => {
  const cands = black ? range(lo, hi) : whites(lo, hi);
  return { id, category: 'find', title, hint, range: [lo, hi], questions, gen: (ctx, prev) => single('name', cands, ctx, prev) };
};

// ---------------------------------------------------------------- 2. đọc nốt

const read = (id: string, title: MsgKey, hint: MsgKey, cands: number[], questions: number, clef?: 'treble' | 'bass'): Level => ({
  id,
  category: 'read',
  title,
  hint,
  range: [Math.min(...cands), Math.max(...cands)],
  questions,
  gen: (ctx, prev) => {
    const q = single('staff', cands, ctx, prev);
    return { ...q, withOctave: true, clef: clef ?? clefFor(q.answer[0]) };
  },
});

/** Đọc liền 4 nốt (đi bậc / nhảy quãng 3) trên một khuông. */
const readRun = (id: string, title: MsgKey, hint: MsgKey, cands: number[], clef: 'treble' | 'bass'): Level => ({
  id,
  category: 'read',
  title,
  hint,
  range: [Math.min(...cands), Math.max(...cands)],
  questions: 8,
  gen: (ctx) => {
    let i = ctx.rnd(cands.length);
    const seq: number[] = [];
    for (let k = 0; k < 4; k++) {
      seq.push(cands[i]);
      const step = [-2, -1, 1, 2][ctx.rnd(4)];
      i = Math.min(cands.length - 1, Math.max(0, i + step));
    }
    return { kind: 'staff', match: 'ordered', answer: seq, notes: seq.map((m) => spell(m)), withOctave: true, clef };
  },
});

// ---------------------------------------------------------------- 3. hợp âm & quãng

/** Gốc dễ viết (không ra dấu hoá kép), kèm có viết giáng không. */
const ROOTS_EASY: [number, boolean][] = [[60, false], [65, false], [67, false], [62, false], [69, false], [64, false]];
const ROOTS_ALL: [number, boolean][] = [...ROOTS_EASY, [70, true], [63, true], [71, false], [66, false], [68, true], [61, true]];

const intervalLevel = (id: string, title: MsgKey, hint: MsgKey, ivs: Interval[], dirs: (1 | -1)[], bases: number[]): Level => ({
  id,
  category: 'chord',
  title,
  hint,
  range: [Math.min(...bases) - 12, Math.max(...bases) + 12],
  questions: 12,
  gen: (ctx, prev) => {
    for (let tries = 0; ; tries++) {
      const base = spell(pickOf(ctx, bases));
      const iv = pickOf(ctx, ivs);
      const dir = pickOf(ctx, dirs);
      const target = transpose(base, iv, dir);
      const m = midiOf(target);
      if (Math.abs(target.alter) > 1 || m < FIRST_MIDI || m > LAST_MIDI) continue;
      if (tries < 5 && prev?.answer[0] === m) continue;
      return { kind: 'interval', match: 'exact', answer: [m], notes: [target], withOctave: true, base, interval: { iv, dir } };
    }
  },
});

const chordLevel = (id: string, title: MsgKey, hint: MsgKey, qualities: ChordQuality['id'][], roots: [number, boolean][]): Level => ({
  id,
  category: 'chord',
  title,
  hint,
  range: [55, 84],
  questions: 10,
  gen: (ctx, prev) => {
    for (let tries = 0; ; tries++) {
      const [rm, flat] = pickOf(ctx, roots);
      const quality = CHORDS[pickOf(ctx, qualities)];
      const root = spell(rm, flat);
      const notes = chordNotes(root, quality);
      if (notes.some((n) => Math.abs(n.alter) > 1)) continue;
      const answer = notes.map(midiOf);
      if (tries < 5 && prev?.chord && prev.answer.join() === answer.join()) continue;
      return { kind: 'chord', match: 'chord', answer, notes, withOctave: false, chord: { root, quality } };
    }
  },
});

/** Hợp âm theo danh sách cố định (gốc + loại) — các hợp âm của một giọng cho khoá Đệm hát. */
const chordSetLevel = (id: string, title: MsgKey, hint: MsgKey, set: [number, boolean, ChordQuality['id']][], questions = 12): Level => ({
  id,
  category: 'chord',
  title,
  hint,
  range: [48, 72],
  questions,
  gen: (ctx, prev) => {
    for (let tries = 0; ; tries++) {
      const [rm, flat, q] = pickOf(ctx, set);
      const quality = CHORDS[q];
      const root = spell(rm, flat);
      const notes = chordNotes(root, quality);
      const answer = notes.map(midiOf);
      if (tries < 5 && prev?.chord && prev.answer.join() === answer.join()) continue;
      return { kind: 'chord', match: 'chord', answer, notes, withOctave: false, chord: { root, quality } };
    }
  },
});

// ---------------------------------------------------------------- 4. chuỗi & gam

const seqLevel = (id: string, title: MsgKey, hint: MsgKey, cands: number[], len: number, maxJump: number): Level => ({
  id,
  category: 'sequence',
  title,
  hint,
  range: [Math.min(...cands), Math.max(...cands)],
  questions: 8,
  gen: (ctx) => {
    let i = ctx.rnd(cands.length);
    const seq = [cands[i]];
    while (seq.length < len) {
      const j = Math.min(cands.length - 1, Math.max(0, i + ctx.rnd(2 * maxJump + 1) - maxJump));
      if (j === i) continue;
      i = j;
      seq.push(cands[i]);
    }
    return { kind: 'sequence', match: 'ordered', answer: seq, notes: seq.map((m) => spell(m)), withOctave: needsOctave(cands) };
  },
});

const scaleLevel = (id: string, title: MsgKey, hint: MsgKey, types: ScaleType['id'][], roots: [number, boolean][], updown: boolean): Level => ({
  id,
  category: 'sequence',
  title,
  hint,
  range: [55, 84],
  questions: 6,
  gen: (ctx, prev) => {
    for (let tries = 0; ; tries++) {
      const [rm, flat] = pickOf(ctx, roots);
      const type = SCALES[pickOf(ctx, types)];
      const r = spell(rm, flat);
      let notes = scaleNotes(r, type);
      if (notes.some((n) => Math.abs(n.alter) > 1)) continue;
      if (updown) notes = [...notes, ...notes.slice(0, -1).reverse()];
      const answer = notes.map(midiOf);
      if (tries < 5 && prev?.answer[0] === answer[0] && prev.scale?.type.id === type.id) continue;
      return { kind: 'sequence', match: 'ordered', answer, notes, withOctave: false, base: r, scale: { root: r, type, down: updown } };
    }
  },
});

// ---------------------------------------------------------------- 5. luyện tai

const earNote = (id: string, title: MsgKey, hint: MsgKey, cands: number[], ref: number | undefined): Level => ({
  id,
  category: 'ear',
  title,
  hint,
  range: [Math.min(...cands), Math.max(...cands)],
  questions: 10,
  gen: (ctx, prev) => {
    const q = single('ear', cands, ctx, prev);
    return { ...q, withOctave: true, base: ref !== undefined ? spell(ref) : undefined, play: { ref, midis: q.answer, together: false } };
  },
});

const earInterval: Level = {
  id: 'ear-interval',
  category: 'ear',
  title: 'Nghe quãng',
  hint: 'App phát nốt mốc (sáng xanh) rồi một nốt cao hơn — tìm nốt đó',
  range: [55, 79],
  questions: 10,
  gen: (ctx) => {
    const base = spell(pickOf(ctx, whites(60, 67)));
    const iv = pickOf(ctx, INTERVALS.filter((i) => i.semitones <= 12 && i.semitones !== 6));
    const target = transpose(base, iv, 1);
    const m = midiOf(target);
    return { kind: 'ear', match: 'exact', answer: [m], notes: [target], withOctave: true, base, interval: { iv, dir: 1 }, play: { ref: midiOf(base), midis: [m], together: false } };
  },
};

const earChord: Level = {
  id: 'ear-chord',
  category: 'ear',
  title: 'Nghe hợp âm',
  hint: 'App phát một hợp âm trưởng / thứ — bấm lại đủ các nốt',
  range: [55, 79],
  questions: 8,
  gen: (ctx) => {
    const [rm, flat] = pickOf(ctx, ROOTS_EASY);
    const quality = CHORDS[pickOf(ctx, ['maj', 'min'] as const)];
    const r = spell(rm, flat);
    const notes = chordNotes(r, quality);
    const answer = notes.map(midiOf);
    return { kind: 'ear', match: 'chord', answer, notes, withOctave: false, chord: { root: r, quality }, play: { midis: answer, together: true } };
  },
};

// ---------------------------------------------------------------- 6. luyện ngón

/** Câu luyện ngón: chuỗi nốt đúng thứ tự, kèm số ngón từng nốt. */
function fingerQ(notes: Spelled[], fingers: number[], hand: Hand, extra: Partial<Question> = {}): Question {
  return { kind: 'finger', match: 'ordered', answer: notes.map(midiOf), notes, fingers, hand, withOctave: false, ...extra };
}

/** Thế 5 ngón trưởng (gốc theo tay phải); tay trái thấp hơn một quãng tám, ngón 5 đặt ở gốc. */
function fivePosition(rootMidi: number, hand: Hand) {
  const root = spell(hand === 'left' ? rootMidi - 12 : rootMidi);
  const notes = scaleNotes(root, SCALES.major).slice(0, 5);
  return { root, byFinger: (f: number) => notes[hand === 'right' ? f - 1 : 5 - f] };
}

function fiveQ(pattern: number[], rootMidi: number, hand: Hand): Question {
  const pos = fivePosition(rootMidi, hand);
  return fingerQ(pattern.map(pos.byFinger), pattern, hand, { base: pos.root });
}

const FIVE_BASIC = [
  [1, 2, 3, 4, 5],
  [5, 4, 3, 2, 1],
  [1, 2, 3, 4, 5, 4, 3, 2, 1],
  [1, 3, 5, 3, 1],
  [1, 2, 1, 3, 1, 4, 1, 5],
  [3, 2, 1, 2, 3, 4, 5],
];
const FIVE_INDEPENDENT = [
  [1, 3, 2, 4, 3, 5, 4, 2],
  [1, 4, 2, 5, 3],
  [2, 4, 3, 5, 4, 2, 3, 1],
  [4, 5, 4, 5, 4, 3, 4, 3],
  [1, 5, 2, 4, 3],
  [3, 4, 3, 4, 5, 4, 5, 4],
  [2, 1, 3, 2, 4, 3, 5, 4],
];

const fiveLevel = (id: string, title: MsgKey, hint: MsgKey, patterns: number[][], roots: number[], hands: Hand[], range: [number, number]): Level => ({
  id,
  category: 'finger',
  title,
  hint,
  range,
  questions: 8,
  gen: (ctx, prev) => {
    for (let tries = 0; ; tries++) {
      const q = fiveQ(pickOf(ctx, patterns), pickOf(ctx, roots), pickOf(ctx, hands));
      if (tries < 5 && prev?.answer.join() === q.answer.join()) continue;
      return q;
    }
  },
});

/** Hanon số 1: 1-2-3-4-5-4-3-2 (tay trái 5-4-3-2-1-2-3-4), mỗi nhóm dời lên một phím trắng. */
function hanonQ(hand: Hand, start: number, groups: number): Question {
  const keys = hand === 'right' ? whites(60, 84) : whites(48, 72);
  const steps = [0, 2, 3, 4, 5, 4, 3, 2];
  const fingers = hand === 'right' ? [1, 2, 3, 4, 5, 4, 3, 2] : [5, 4, 3, 2, 1, 2, 3, 4];
  const answer: number[] = [];
  const fs: number[] = [];
  for (let g = 0; g < groups; g++) {
    steps.forEach((st, i) => {
      answer.push(keys[start + g + st]);
      fs.push(fingers[i]);
    });
  }
  return fingerQ(answer.map((m) => spell(m)), fs, hand);
}

/** Ngón gam trưởng chuẩn (một quãng tám đi lên): Đô Sol Rê La Mi giống nhau; Fa trưởng tay phải 1-2-3-4-1-2-3-4. */
function scaleFingers(rootMidi: number, hand: Hand): number[] {
  if (hand === 'left') return [5, 4, 3, 2, 1, 3, 2, 1];
  return rootMidi % 12 === 5 ? [1, 2, 3, 4, 1, 2, 3, 4] : [1, 2, 3, 1, 2, 3, 4, 5];
}

function scaleFingerQ(rootMidi: number, hand: Hand, updown: boolean): Question {
  const root = spell(hand === 'left' ? rootMidi - 12 : rootMidi);
  let notes = scaleNotes(root, SCALES.major);
  let fingers = scaleFingers(rootMidi, hand);
  if (updown) {
    notes = [...notes, ...notes.slice(0, -1).reverse()];
    fingers = [...fingers, ...fingers.slice(0, -1).reverse()];
  }
  return fingerQ(notes, fingers, hand, { base: root, scale: { root, type: SCALES.major, down: updown } });
}

const HANDS: Hand[] = ['right', 'left'];

const hanonLevel: Level = {
  id: 'finger-hanon',
  category: 'finger',
  title: 'Hanon số 1',
  hint: 'Mẫu 1-2-3-4-5-4-3-2 dời lên từng bậc',
  range: [48, 79],
  questions: 6,
  gen: (ctx) => hanonQ(pickOf(ctx, HANDS), ctx.rnd(4), 2),
};

const scaleFingerLevel = (id: string, title: MsgKey, hint: MsgKey, roots: number[]): Level => ({
  id,
  category: 'finger',
  title,
  hint,
  range: [48, 81],
  questions: 6,
  gen: (ctx, prev) => {
    for (let tries = 0; ; tries++) {
      const q = scaleFingerQ(pickOf(ctx, roots), pickOf(ctx, HANDS), true);
      if (tries < 5 && prev?.answer.join() === q.answer.join()) continue;
      return q;
    }
  },
});

const ARPEGGIOS: [number, ChordQuality['id']][] = [[60, 'maj'], [67, 'maj'], [65, 'maj'], [62, 'min'], [69, 'min'], [64, 'min']];

const arpeggioLevel: Level = {
  id: 'finger-arpeggio',
  category: 'finger',
  title: 'Hợp âm rải',
  hint: 'Rải hợp âm ba lên xuống: tay phải 1-2-3-5, tay trái 5-4-2-1',
  range: [48, 81],
  questions: 8,
  gen: (ctx, prev) => {
    for (let tries = 0; ; tries++) {
      const [rm, qid] = pickOf(ctx, ARPEGGIOS);
      const hand = pickOf(ctx, HANDS);
      const root = spell(hand === 'left' ? rm - 12 : rm);
      const quality = CHORDS[qid];
      const [r, third, fifth] = chordNotes(root, quality);
      const top = { ...r, octave: r.octave + 1 };
      const fingers = hand === 'right' ? [1, 2, 3, 5, 3, 2, 1] : [5, 4, 2, 1, 2, 4, 5];
      const q = fingerQ([r, third, fifth, top, fifth, third, r], fingers, hand, { chord: { root, quality } });
      if (tries < 5 && prev?.answer.join() === q.answer.join()) continue;
      return q;
    }
  },
};

/** Nhịp đều: tay phải / trái xen kẽ, tốc độ tăng mỗi câu. */
const evenLevel = (id: string, title: MsgKey, hint: MsgKey, make: (ctx: GenContext, hand: Hand) => Question, bpm0: number, bpmStep: number): Level => ({
  id,
  category: 'finger',
  title,
  hint,
  range: [48, 79],
  questions: 6,
  gen: (ctx) => ({ ...make(ctx, ctx.index % 2 === 0 ? 'right' : 'left'), tempo: bpm0 + bpmStep * ctx.index }),
});

// ---------------------------------------------------------------- 7. nhịp (đọc tiết tấu)

/** Một ô tiết tấu: trường độ (phách, âm = lặng) và vị trí được phép bắt đầu (phách thứ `pos` của ô nhịp `beats` phách). */
interface Cell {
  d: number[];
  at?: (pos: number, beats: number) => boolean;
}

const CELL = {
  quarter: { d: [1] },
  half: { d: [2] },
  whole: { d: [4], at: (p, b) => p === 0 && b === 4 },
  quarterRest: { d: [-1] },
  halfRest: { d: [-2], at: (p, b) => b === 4 && p % 2 === 0 },
  eighths: { d: [0.5, 0.5] },
  dottedHalf: { d: [3], at: (p) => p <= 1 },
  dottedQuarter: { d: [1.5, 0.5], at: (p, b) => b === 3 || p % 2 === 0 },
  eighthRest: { d: [0.5, -0.5] },
  restEighth: { d: [-0.5, 0.5] },
  syncopa: { d: [0.5, 1, 0.5], at: (p, b) => (b === 3 ? p === 0 : p % 2 === 0) },
} satisfies Record<string, Cell>;

/** Phím gợi ý cho bài nhịp (Đô giữa) — phím nào cũng tính. */
const RHYTHM_KEY = 60;

interface RhythmSpec {
  cells: Cell[];
  /** Mỗi câu có ít nhất một ô trong nhóm này (hình nốt mới của mức). */
  focus: Cell[];
  beats: 3 | 4;
  bars: number;
  bpm: number;
  bpmStep?: number;
  bpmMax?: number;
}

/** Sinh một tiết tấu: lấp từng ô nhịp bằng các ô tiết tấu ngẫu nhiên vừa chỗ; không hai dấu lặng liền nhau. */
function makeRhythm(ctx: GenContext, spec: RhythmSpec): { durations: number[]; used: Set<Cell> } | null {
  const durations: number[] = [];
  const used = new Set<Cell>();
  for (let bar = 0; bar < spec.bars; bar++) {
    let pos = 0;
    while (pos < spec.beats) {
      const fits = spec.cells.filter((c) => {
        const len = c.d.reduce((a, x) => a + Math.abs(x), 0);
        return pos + len <= spec.beats && (c.at?.(pos, spec.beats) ?? true) && !(c.d[0] < 0 && (durations.at(-1) ?? 1) < 0);
      });
      if (fits.length === 0) return null;
      // Hình nốt mới của mức ra nhiều hơn.
      const pool = [...fits, ...fits.filter((c) => spec.focus.includes(c))];
      const cell = pool[ctx.rnd(pool.length)];
      used.add(cell);
      durations.push(...cell.d);
      pos += cell.d.reduce((a, x) => a + Math.abs(x), 0);
    }
  }
  return { durations, used };
}

const rhythmLevel = (id: string, title: MsgKey, hint: MsgKey, spec: RhythmSpec, questions = 8): Level => ({
  id,
  category: 'rhythm',
  title,
  hint,
  range: [RHYTHM_KEY - 5, RHYTHM_KEY + 7],
  questions,
  gen: (ctx, prev) => {
    let pick: number[] | null = null;
    for (let tries = 0; tries < 80; tries++) {
      const r = makeRhythm(ctx, spec);
      if (!r) continue;
      const sounding = r.durations.filter((d) => d > 0).length;
      if (sounding < 2) continue;
      if (spec.focus.length && !spec.focus.some((c) => r.used.has(c))) continue;
      pick ??= r.durations;
      if (prev?.rhythm && prev.rhythm.durations.join() === r.durations.join()) continue;
      pick = r.durations;
      break;
    }
    const durations = pick ?? Array.from({ length: spec.beats * spec.bars }, () => 1);
    const n = durations.filter((d) => d > 0).length;
    const tempo = Math.min(spec.bpmMax ?? spec.bpm, spec.bpm + (spec.bpmStep ?? 0) * ctx.index);
    return {
      kind: 'rhythm',
      match: 'rhythm',
      answer: Array.from({ length: n }, () => RHYTHM_KEY),
      notes: Array.from({ length: n }, () => spell(RHYTHM_KEY)),
      withOctave: false,
      tempo,
      rhythm: { durations, beats: spec.beats },
    };
  },
});

const C = CELL;

// ---------------------------------------------------------------- danh mục

const ALL_88 = range(FIRST_MIDI, LAST_MIDI);

export const LEVELS: Level[] = [
  find('c-position', 'Thế Đô giữa', 'Đô → Sol quanh Đô giữa (tay phải)', 60, 67, false, 12),
  find('octave', 'Một quãng tám', 'Đô → Si quanh Đô giữa', 60, 71, false, 15),
  find('octave-black', 'Thêm phím đen', 'Cả 12 phím từ Đô giữa', 60, 71, true, 15),
  find('two-octaves', 'Hai quãng tám', 'Đô3 → Si4: cả vùng tay trái', 48, 71, false, 20),
  find('keyboard-white', 'Toàn bàn phím', 'Mọi phím trắng, kèm số quãng tám', FIRST_MIDI, LAST_MIDI, false, 20),
  find('keyboard-all', 'Toàn bàn phím + phím đen', 'Cả 88 phím', FIRST_MIDI, LAST_MIDI, true, 20),

  fiveLevel('finger-five-right', '5 ngón tay phải', 'Thế Đô: các mẫu 1-2-3-4-5 cơ bản', FIVE_BASIC, [60], ['right'], [60, 67]),
  fiveLevel('finger-five-left', '5 ngón tay trái', 'Thế Đô dưới: ngón 5 ở Đô3, ngón 1 ở Sol3', FIVE_BASIC, [60], ['left'], [48, 55]),
  fiveLevel('finger-independent', 'Ngón độc lập', 'Mẫu nhảy ngón, các thế Đô, Sol, Rê, Fa, La, cả hai tay', FIVE_INDEPENDENT, [60, 67, 62, 65, 69], HANDS, [48, 81]),
  hanonLevel,
  scaleFingerLevel('finger-scale-c', 'Gam Đô có ngón', 'Luồn ngón cái sau ngón 3, vắt ngón 3 khi đi xuống', [60]),
  scaleFingerLevel('finger-scales', 'Gam trưởng có ngón', 'Đô, Sol, Rê, La, Mi, Fa trưởng — hai tay, lên và xuống', [60, 67, 62, 69, 64, 65]),
  arpeggioLevel,
  evenLevel('finger-even-five', 'Nhịp đều: 5 ngón', 'Theo tiếng tíc, tốc độ tăng dần từ 60 BPM', (ctx, hand) => fiveQ(pickOf(ctx, [[1, 2, 3, 4, 5, 4, 3, 2, 1], [1, 2, 3, 4, 5, 4, 3, 2]]), 60, hand), 60, 10),
  evenLevel('finger-even-scale', 'Nhịp đều: gam', 'Gam Đô / Sol theo tiếng tíc, tăng dần từ 60 BPM', (ctx, hand) => scaleFingerQ(pickOf(ctx, [60, 67]), hand, true), 60, 8),

  read('read-treble-c', 'Khoá Sol: Đô → Sol', 'Năm nốt đầu từ Đô giữa (dòng kẻ phụ dưới khuông)', whites(60, 67), 12, 'treble'),
  read('read-treble', 'Khoá Sol: trong khuông', 'Mi4 → Fa5: các dòng và khe', whites(64, 77), 15, 'treble'),
  read('read-treble-ledger', 'Khoá Sol: dòng kẻ phụ', 'La3 → Đô6, cả dòng kẻ phụ trên và dưới', whites(57, 84), 15, 'treble'),
  read('read-bass', 'Khoá Fa: trong khuông', 'Sol2 → La3: các dòng và khe', whites(43, 57), 15, 'bass'),
  read('read-bass-ledger', 'Khoá Fa: dòng kẻ phụ', 'Đô2 → Mi4, cả dòng kẻ phụ', whites(36, 64), 15, 'bass'),
  read('read-grand', 'Hai khoá + dấu hoá', 'Đô3 → Đô6, khoá Sol và khoá Fa, có thăng / giáng', range(48, 84), 20),
  readRun('read-run-treble', 'Đọc liền 4 nốt (khoá Sol)', 'Chơi 4 nốt theo thứ tự trên khuông', whites(62, 79), 'treble'),
  readRun('read-run-bass', 'Đọc liền 4 nốt (khoá Fa)', 'Chơi 4 nốt theo thứ tự trên khuông', whites(41, 57), 'bass'),

  rhythmLevel('rhythm-quarter', 'Nốt đen, nốt trắng', 'Nốt đen một phách, nốt trắng giữ hai phách — nhịp 4/4', { cells: [C.quarter, C.half], focus: [], beats: 4, bars: 1, bpm: 60 }),
  rhythmLevel('rhythm-whole', 'Nốt tròn, hai ô nhịp', 'Nốt tròn giữ đủ bốn phách; đọc liền hai ô', { cells: [C.quarter, C.half, C.whole], focus: [C.whole], beats: 4, bars: 2, bpm: 60 }),
  rhythmLevel('rhythm-rest', 'Dấu lặng', 'Lặng đen, lặng trắng: không gõ nhưng vẫn đếm phách', { cells: [C.quarter, C.half, C.quarterRest, C.halfRest], focus: [C.quarterRest, C.halfRest], beats: 4, bars: 1, bpm: 66 }),
  rhythmLevel('rhythm-eighth', 'Móc đơn', 'Hai móc đơn chia đôi một phách: đếm "1 và 2 và"', { cells: [C.quarter, C.half, C.quarterRest, C.eighths], focus: [C.eighths], beats: 4, bars: 1, bpm: 60, bpmStep: 2, bpmMax: 72 }),
  rhythmLevel('rhythm-waltz', 'Nhịp 3/4', 'Ba phách một ô nhịp, có nốt trắng chấm dôi', { cells: [C.quarter, C.half, C.dottedHalf, C.quarterRest, C.eighths], focus: [C.dottedHalf, C.half], beats: 3, bars: 2, bpm: 72, bpmStep: 2, bpmMax: 84 }),
  rhythmLevel('rhythm-dotted', 'Nốt chấm dôi', 'Đen chấm dôi + móc đơn, trắng chấm dôi', { cells: [C.quarter, C.half, C.eighths, C.dottedHalf, C.dottedQuarter, C.quarterRest], focus: [C.dottedQuarter], beats: 4, bars: 1, bpm: 66, bpmStep: 2, bpmMax: 80 }),
  rhythmLevel('rhythm-sync', 'Đảo phách, hai ô nhịp', 'Lặng móc đơn, nốt rơi vào nửa phách — tám phách liền', { cells: [C.quarter, C.half, C.eighths, C.dottedQuarter, C.quarterRest, C.eighthRest, C.restEighth, C.syncopa], focus: [C.eighthRest, C.restEighth, C.syncopa], beats: 4, bars: 2, bpm: 60, bpmStep: 2, bpmMax: 76 }),

  intervalLevel('interval-basic', 'Quãng cơ bản', 'Quãng 2, 3, 5, 8 đi lên từ nốt sáng xanh', INTERVALS.filter((i) => [2, 4, 7, 12].includes(i.semitones)), [1], whites(60, 67)),
  intervalLevel('interval-all', 'Mọi quãng, lên và xuống', 'Quãng 2 thứ → quãng 8, đi lên hoặc đi xuống', INTERVALS, [1, -1], whites(55, 72)),
  chordLevel('chord-major', 'Hợp âm trưởng', 'Bấm đủ 3 nốt (bất kỳ thứ tự, quãng tám nào)', ['maj'], ROOTS_EASY),
  chordLevel('chord-major-minor', 'Trưởng và thứ', 'Hợp âm trưởng và thứ trên các gốc thường gặp', ['maj', 'min'], ROOTS_ALL),
  chordLevel('chord-triads', 'Thêm giảm và tăng', 'Đủ 4 loại hợp âm ba', ['maj', 'min', 'dim', 'aug'], ROOTS_ALL),
  chordLevel('chord-sevenths', 'Hợp âm bảy', 'Bảy, bảy trưởng, thứ bảy — 4 nốt', ['dom7', 'maj7', 'min7'], ROOTS_ALL),
  chordSetLevel('acc-primary', 'Ba hợp âm chính giọng Đô', 'Đô – Fa – Sol trưởng (C – F – G): bấm đủ 3 nốt, thế đảo nào cũng được', [[60, false, 'maj'], [65, false, 'maj'], [67, false, 'maj']]),
  chordSetLevel('acc-primary-g', 'Ba hợp âm chính giọng Sol và Fa', 'G – C – D và F – B♭ – C', [[67, false, 'maj'], [60, false, 'maj'], [62, false, 'maj'], [65, false, 'maj'], [70, true, 'maj']]),
  chordSetLevel('acc-diatonic', 'Sáu hợp âm của giọng Đô', 'C – Dm – Em – F – G – Am', [[60, false, 'maj'], [62, false, 'min'], [64, false, 'min'], [65, false, 'maj'], [67, false, 'maj'], [69, false, 'min']]),
  chordSetLevel('acc-dominant', 'Hợp âm bảy át', 'G7, C7, D7, A7, E7 — 4 nốt', [[67, false, 'dom7'], [60, false, 'dom7'], [62, false, 'dom7'], [69, false, 'dom7'], [64, false, 'dom7']], 10),

  seqLevel('seq-3', 'Chuỗi 3 nốt', 'Trong thế Đô giữa', whites(60, 67), 3, 2),
  seqLevel('seq-5', 'Chuỗi 5 nốt', 'Trong một quãng tám, có nhảy quãng', whites(60, 72), 5, 4),
  seqLevel('seq-8', 'Chuỗi 8 nốt', 'Hai quãng tám, cả phím đen', range(55, 79), 8, 7),
  scaleLevel('scale-easy', 'Gam Đô, Sol, Fa trưởng', 'Chơi gam đi lên từ nốt sáng xanh', ['major'], [[60, false], [67, false], [65, false]], false),
  scaleLevel('scale-major', 'Gam trưởng lên và xuống', 'Gam trưởng có thăng / giáng, đi lên rồi xuống', ['major'], ROOTS_ALL, true),
  scaleLevel('scale-minor', 'Gam thứ', 'Thứ tự nhiên và thứ hoà âm, đi lên', ['natural-minor', 'harmonic-minor'], [[69, false], [64, false], [62, false], [71, false], [67, false], [65, false]], false),

  earNote('ear-c-position', 'Nghe trong thế Đô', 'App phát Đô (sáng xanh) rồi một nốt Đô → Sol', whites(60, 67), 60),
  earNote('ear-octave', 'Nghe một quãng tám', 'App phát Đô rồi một phím trắng Đô → Si', whites(60, 71), 60),
  earNote('ear-chromatic', 'Nghe cả phím đen', 'App phát Đô rồi một trong 12 phím', range(60, 71), 60),
  earInterval,
  earChord,
];

export const levelById = (id: string): Level => LEVELS.find((l) => l.id === id) ?? LEVELS[0];
export const levelsOf = (c: Category): Level[] => LEVELS.filter((l) => l.category === c);
export { ALL_88 };
