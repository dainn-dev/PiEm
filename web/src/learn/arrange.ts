// Sinh phần đệm tay trái từ ký hiệu hợp âm của bài (songs.ts `chords`): một nguồn dữ liệu (giai điệu + hợp âm) nuôi cả
// khoá Đệm hát lẫn các tầng của Tutor (giai điệu → nốt trầm → hợp âm khối → điệu đệm → hoàn chỉnh).
//
// Thế bấm: nốt trầm trong khoảng La2–Sol♯3 (thế 5 ngón quanh Đô3); hợp âm khối xếp gần nhau nhất có thể so với hợp âm
// trước (dẫn giọng — người học tự nhiên dùng thế đảo thay vì nhảy cả bàn tay).
import type { MsgKey } from '../i18n';
import { l, type L } from './text';
import { beatDivisions, chordBars, isCompound, measureDivisions, type SongDef } from './songDsl';
import { parseChord, type ParsedChord } from './chords';

export { parseChord, type ParsedChord } from './chords';

import type { CatSong, PatternId } from '../content/schema';

export type { PatternId } from '../content/schema';

export interface PatternInfo {
  name: MsgKey;
  /** Cách chơi, ngắn gọn. */
  how: L;
  /** Hợp với nhịp nào. */
  meters: ('4/4' | '3/4' | 'compound')[];
}

export const PATTERNS: Record<PatternId, PatternInfo> = {
  root: {
    name: 'Nốt trầm',
    how: l('Chỉ bấm nốt gốc của hợp âm, giữ hết độ dài hợp âm. Tai bạn bắt đầu nghe "nền" của bài.', 'Play only the chord root and hold it for the whole chord. Your ear starts to hear the "floor" of the song.'),
    meters: ['4/4', '3/4', 'compound'],
  },
  block: {
    name: 'Hợp âm khối',
    how: l('Bấm cả ba nốt cùng lúc, giữ hết độ dài. Chọn thế đảo gần nhất để bàn tay ít di chuyển.', 'Press all three notes together and hold. Pick the nearest inversion so your hand barely moves.'),
    meters: ['4/4', '3/4', 'compound'],
  },
  'bass-chord': {
    name: 'Trầm – hợp âm',
    how: l('Phách 1: nốt trầm · phách 2: hợp âm · phách 3: nốt quãng 5 · phách 4: hợp âm. Điệu "bùm – chát" của nhạc vui.', 'Beat 1: bass · beat 2: chord · beat 3: the fifth · beat 4: chord. The bouncy "oom-pah" of cheerful songs.'),
    meters: ['4/4'],
  },
  waltz: {
    name: 'Valse',
    how: l('Phách 1 nốt trầm, phách 2 và 3 bấm hợp âm: "bùm – chát – chát".', 'Bass on beat 1, chord on beats 2 and 3: "oom-pah-pah".'),
    meters: ['3/4'],
  },
  'waltz-arp': {
    name: 'Valse rải',
    how: l('Nốt trầm trên phách 1 rồi rải các nốt hợp âm bằng móc đơn đi lên và quay xuống.', 'Bass on beat 1, then arpeggiate the chord in eighth notes up and back down.'),
    meters: ['3/4'],
  },
  broken: {
    name: 'Rải 1 – 5 – 8',
    how: l('Mỗi phách một nốt: gốc – quãng 5 – quãng 8 – quãng 5. Bàn tay mở rộng một quãng tám, cổ tay mềm.', 'One note per beat: root – fifth – octave – fifth. The hand opens to an octave; keep the wrist loose.'),
    meters: ['4/4'],
  },
  arp: {
    name: 'Ballad rải',
    how: l('Móc đơn: gốc – 5 – 8 – 10 (nốt quãng 3 cao hơn một quãng tám). Âm thanh mềm, dùng cho bài chậm.', 'Eighth notes: root – 5 – 8 – 10 (the third an octave up). Soft and flowing, for slow songs.'),
    meters: ['4/4'],
  },
  alberti: {
    name: 'Alberti',
    how: l('Móc đơn theo thứ tự thấp – cao – giữa – cao của hợp âm khối. Kiểu đệm cổ điển của Mozart, Haydn.', 'Eighths in the order low – high – middle – high of the block chord. The classical accompaniment of Mozart and Haydn.'),
    meters: ['4/4', '3/4'],
  },
  pop: {
    name: 'Pop',
    how: l('Nốt trầm dài một phách rưỡi, hợp âm chen vào nửa phách sau — tạo cảm giác nhịp nhún của nhạc pop.', 'Bass held for a beat and a half, chord slipped in on the off-beat — the bounce of pop music.'),
    meters: ['4/4'],
  },
  slowrock: {
    name: 'Slow rock',
    how: l('Nhịp 12/8: mỗi phách ba móc đơn gốc – 5 – 8. Đếm "1-2-3, 2-2-3, 3-2-3, 4-2-3".', '12/8 time: three eighths per beat, root – 5 – 8. Count "1-2-3, 2-2-3, 3-2-3, 4-2-3".'),
    meters: ['compound'],
  },
};

// ---------------------------------------------------------------- thế bấm

/** Nốt trầm: cao độ `pc` trong khoảng La2 (45) – Sol♯3 (56). */
const bassOf = (pc: number): number => 45 + ((pc - 45 + 1200) % 12);
const VOICE_LO = 47;
const VOICE_HI = 65;

/** Các thế bấm (3 nốt) của hợp âm trong khoảng tay trái, theo mọi thế đảo và quãng tám. */
function voicings(c: ParsedChord): number[][] {
  // Hợp âm 4 nốt: bỏ quãng 5 cho tay trái (gốc – 3 – 7 vẫn đủ màu).
  const tones = c.tones.length > 3 ? c.tones.filter((x) => x !== 7) : c.tones;
  const pcs = tones.map((x) => (c.root.pc + x) % 12);
  const out: number[][] = [];
  for (let inv = 0; inv < pcs.length; inv++) {
    const order = [...pcs.slice(inv), ...pcs.slice(0, inv)];
    for (let base = 36; base <= 60; base++) {
      if (base % 12 !== order[0]) continue;
      const v = [base];
      for (const pc of order.slice(1)) {
        let n = v[v.length - 1] + 1;
        while (n % 12 !== pc) n++;
        v.push(n);
      }
      if (v[0] >= VOICE_LO && v[v.length - 1] <= VOICE_HI) out.push(v);
    }
  }
  return out;
}

/** Thế bấm gần thế trước nhất (tâm hợp âm di chuyển ít nhất); hợp âm đầu: quanh Đô3 – Sol3. */
function nearestVoicing(c: ParsedChord, prev: number[] | null): number[] {
  const all = voicings(c);
  const target = prev ?? [48, 52, 55];
  const cost = (v: number[]) => {
    const a = v.reduce((s, x) => s + x, 0) / v.length;
    const b = target.reduce((s, x) => s + x, 0) / target.length;
    return Math.abs(a - b) + (prev ? 0 : Math.abs(v[0] - 48) * 0.1);
  };
  return all.sort((x, y) => cost(x) - cost(y))[0] ?? [48, 52, 55];
}

/** Ngón tay trái cho thế bấm 3 nốt (thấp → cao): khoảng dưới là quãng 4 (thế đảo 2) → 5-2-1, còn lại 5-3-1. */
function fingersFor(v: number[]): string {
  if (v.length !== 3) return '';
  return v[1] - v[0] >= 5 ? '521' : '531';
}

// ---------------------------------------------------------------- viết token

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const pitchName = (midi: number, flats: boolean) => `${(flats ? FLAT_NAMES : SHARP_NAMES)[midi % 12]}${Math.floor(midi / 12) - 1}`;

const DUR_TOKENS: [number, string][] = [
  [24, 'w.'],
  [16, 'w'],
  [12, 'h.'],
  [8, 'h'],
  [6, 'q.'],
  [4, 'q'],
  [3, 'e.'],
  [2, 'e'],
  [1, 's'],
];

/** Tách một độ dài (divisions) thành các trường độ viết được. */
function splitDur(d: number): string[] {
  const out: string[] = [];
  let left = d;
  while (left > 0) {
    const [n, tok] = DUR_TOKENS.find(([n]) => n <= left)!;
    out.push(tok);
    left -= n;
  }
  return out;
}

interface Hit {
  midis: number[];
  dur: number;
  fingers?: string;
}

function hitTokens(h: Hit, flats: boolean): string[] {
  const durs = splitDur(h.dur);
  if (h.midis.length === 0) return durs.map((d) => `r${d}`);
  const pitches = [...h.midis].sort((a, b) => a - b).map((m) => pitchName(m, flats)).join('+');
  return durs.map((d, i) => `${pitches}${d}${i === 0 && h.fingers ? `@${h.fingers}` : ''}`);
}

// ---------------------------------------------------------------- các kiểu đệm

interface Span {
  dur: number;
  bass: number;
  chord: number[];
  fingers: string;
  parsed: ParsedChord;
}

/** Lặp một chuỗi (cao độ, độ dài) cho tới khi đủ `span.dur`; cắt nốt cuối nếu thừa. */
function cycle(span: Span, seq: { midis: number[]; dur: number }[]): Hit[] {
  const out: Hit[] = [];
  let pos = 0;
  for (let i = 0; pos < span.dur; i++) {
    const s = seq[i % seq.length];
    const dur = Math.min(s.dur, span.dur - pos);
    out.push({ midis: s.midis, dur });
    pos += dur;
  }
  return out;
}

function fifthAbove(span: Span): number {
  const fifth = span.parsed.tones.includes(7) ? 7 : span.parsed.tones[2] ?? 7;
  return span.bass + fifth;
}

/** Nốt quãng 3 cao hơn nốt trầm một quãng tám (nốt "10" của kiểu ballad). */
function tenth(span: Span): number {
  return span.bass + 12 + span.parsed.tones[1];
}

function pattern(id: PatternId, span: Span, beat: number): Hit[] {
  const { bass, chord } = span;
  const five = fifthAbove(span);
  const eighth = beat === 6 ? 2 : beat / 2;
  switch (id) {
    case 'root':
      return [{ midis: [bass], dur: span.dur }];
    case 'block':
      return [{ midis: chord, dur: span.dur, fingers: span.fingers }];
    case 'bass-chord': {
      const seq = [{ midis: [bass], dur: beat }, { midis: chord, dur: beat }, { midis: [five - 12 >= 40 ? five - 12 : five], dur: beat }, { midis: chord, dur: beat }];
      return cycle(span, seq);
    }
    case 'waltz':
      return cycle(span, [{ midis: [bass], dur: beat }, { midis: chord, dur: beat }, { midis: chord, dur: beat }]);
    case 'waltz-arp':
      return cycle(span, [
        { midis: [bass], dur: beat },
        { midis: [five], dur: eighth },
        { midis: [bass + 12], dur: eighth },
        { midis: [tenth(span)], dur: eighth },
        { midis: [bass + 12], dur: eighth },
      ]);
    case 'broken':
      return cycle(span, [{ midis: [bass], dur: beat }, { midis: [five], dur: beat }, { midis: [bass + 12], dur: beat }, { midis: [five], dur: beat }]);
    case 'arp':
      return cycle(span, [
        { midis: [bass], dur: eighth },
        { midis: [five], dur: eighth },
        { midis: [bass + 12], dur: eighth },
        { midis: [tenth(span)], dur: eighth },
      ]);
    case 'alberti': {
      const [lo, mid, hi] = [chord[0], chord[1], chord[chord.length - 1]];
      return cycle(span, [{ midis: [lo], dur: eighth }, { midis: [hi], dur: eighth }, { midis: [mid], dur: eighth }, { midis: [hi], dur: eighth }]);
    }
    case 'pop':
      return cycle(span, [{ midis: [bass], dur: beat + eighth }, { midis: chord, dur: eighth }]);
    case 'slowrock':
      return cycle(span, [{ midis: [bass], dur: eighth }, { midis: [five], dur: eighth }, { midis: [bass + 12], dur: eighth }]);
  }
}

/** Kiểu đệm mặc định theo nhịp của bài. */
export function defaultPattern(def: Pick<SongDef, 'meter'>): PatternId {
  if (isCompound(def.meter)) return 'slowrock';
  if (def.meter[0] === 3) return 'waltz';
  return 'bass-chord';
}

/** Kiểu đệm "hoàn chỉnh" (tầng 5 của Tutor). */
export function advancedPattern(def: Pick<SongDef, 'meter' | 'pattern'>): PatternId {
  if (isCompound(def.meter)) return 'slowrock';
  if (def.meter[0] === 3) return def.pattern === 'waltz-arp' ? 'alberti' : 'waltz-arp';
  return def.pattern === 'arp' ? 'alberti' : 'arp';
}

/** Tay trái (DSL) sinh từ hợp âm của bài theo một kiểu đệm. */
export function arrangeLeftHand(def: SongDef, id: PatternId): string {
  if (!def.chords) throw new Error(`Bài ${def.id} không có hợp âm`);
  const meter = def.meter;
  const total = measureDivisions(meter);
  const beat = beatDivisions(meter);
  const flats = (def.fifths ?? 0) < 0;
  let prev: number[] | null = null;
  return chordBars(def.chords, meter)
    .map((bar) => {
      const tokens: string[] = [];
      let pos = 0;
      for (const c of bar) {
        if (c.pos > pos) tokens.push(...hitTokens({ midis: [], dur: c.pos - pos }, flats));
        const parsed = parseChord(c.symbol);
        const voicing = nearestVoicing(parsed, prev);
        prev = voicing;
        const bass = bassOf(parsed.bass?.pc ?? parsed.root.pc);
        const span: Span = { dur: c.dur, bass, chord: voicing, fingers: fingersFor(voicing), parsed };
        const useFlats = flats || parsed.root.alter < 0;
        for (const h of pattern(id, span, beat)) tokens.push(...hitTokens(h, useFlats));
        pos = c.pos + c.dur;
      }
      if (pos < total) tokens.push(...hitTokens({ midis: [], dur: total - pos }, flats));
      return tokens.join(' ');
    })
    .join(' | ');
}

// ---------------------------------------------------------------- Tutor

export type TierKind = 'melody' | 'bass' | 'block' | 'pattern' | 'full' | 'left' | 'both';

export interface TutorTier {
  n: number;
  kind: TierKind;
  pattern?: PatternId;
  def: SongDef;
}

const TIER_NAMES: Record<TierKind, MsgKey> = {
  melody: 'Giai điệu tay phải',
  bass: 'Thêm nốt trầm',
  block: 'Hợp âm khối',
  pattern: 'Điệu đệm',
  full: 'Bản hoàn chỉnh',
  left: 'Tay trái',
  both: 'Hai tay',
};

export const tierName = (k: TierKind): MsgKey => TIER_NAMES[k];

/**
 * Các tầng học một bài với Tutor:
 *  - bài có hợp âm, chưa có tay trái: giai điệu → nốt trầm → hợp âm khối → điệu đệm → hoàn chỉnh (5 tầng);
 *  - bài đã viết sẵn tay trái: tay phải → tay trái → hai tay (3 tầng);
 *  - còn lại: chỉ giai điệu.
 */
export function tutorTiers(base: SongDef): TutorTier[] {
  const mk = (n: number, kind: TierKind, patch: Partial<SongDef>, pattern?: PatternId): TutorTier => ({
    n,
    kind,
    pattern,
    def: { ...base, id: `${base.id}#${n}`, subtitle: TIER_NAMES[kind], ...patch },
  });
  if (base.lh) {
    return [
      mk(1, 'melody', { lh: undefined, plan: 'solo', tempo: Math.round(base.tempo * 0.9) }),
      mk(2, 'left', { plan: 'accomp', tempo: Math.round(base.tempo * 0.9) }),
      mk(3, 'both', { plan: 'tutor' }),
    ];
  }
  if (!base.chords) return [mk(1, 'melody', { plan: 'solo' })];
  const main = base.pattern ?? defaultPattern(base);
  const adv = advancedPattern(base);
  const slow = Math.round(base.tempo * 0.85);
  return [
    mk(1, 'melody', { lh: undefined, plan: 'solo', tempo: Math.round(base.tempo * 0.9) }),
    mk(2, 'bass', { lh: arrangeLeftHand(base, 'root'), plan: 'tutor', looseLeft: true, tempo: slow }, 'root'),
    mk(3, 'block', { lh: arrangeLeftHand(base, 'block'), plan: 'tutor', looseLeft: true, tempo: slow }, 'block'),
    mk(4, 'pattern', { lh: arrangeLeftHand(base, main), plan: 'tutor', looseLeft: true, tempo: Math.round(base.tempo * 0.92) }, main),
    mk(5, 'full', { lh: arrangeLeftHand(base, adv), plan: 'tutor', looseLeft: true }, adv),
  ];
}

export interface TierOutline {
  n: number;
  kind: TierKind;
  pattern?: PatternId;
  /** id bước bài hát của tầng ("song:x#n"). */
  step: string;
  tempo: number;
  /** Cách học của tầng (các bước của SongLesson) và tầng có tay trái không. */
  plan: 'solo' | 'accomp' | 'tutor';
  twoHands: boolean;
}

/** Các tầng Tutor tính từ mục lục (không cần nốt nhạc) — để liệt kê và tính tiến độ cả khi chưa tải gói. */
export function tierOutline(meta: CatSong): TierOutline[] {
  const plans: Record<TierKind, 'solo' | 'accomp' | 'tutor'> = { melody: 'solo', left: 'accomp', both: 'tutor', bass: 'tutor', block: 'tutor', pattern: 'tutor', full: 'tutor' };
  const mk = (n: number, kind: TierKind, tempo: number, pattern?: PatternId): TierOutline => ({
    n,
    kind,
    pattern,
    step: `song:${meta.id}#${n}`,
    tempo,
    plan: plans[kind],
    twoHands: kind !== 'melody',
  });
  const t = meta.tempo;
  if (meta.hasLh) return [mk(1, 'melody', Math.round(t * 0.9)), mk(2, 'left', Math.round(t * 0.9)), mk(3, 'both', t)];
  if (!meta.chordSymbols.length) return [mk(1, 'melody', t)];
  const slow = Math.round(t * 0.85);
  return [
    mk(1, 'melody', Math.round(t * 0.9)),
    mk(2, 'bass', slow, 'root'),
    mk(3, 'block', slow, 'block'),
    mk(4, 'pattern', Math.round(t * 0.92), meta.pattern ?? defaultPattern(meta)),
    mk(5, 'full', t, advancedPattern(meta)),
  ];
}
