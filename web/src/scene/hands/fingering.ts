// Ngón cho từng note của bàn tay ảo: dùng SongNote.finger nếu có (bản nhạc / assignFingering),
// thiếu thì gán tạm bằng heuristic "ngón gần nhất" đơn giản. Chia note theo (tay, ngón) để mỗi
// ngón tra nhanh note hiện tại/kế tiếp bằng binary search.

import type { Hand, Song, SongNote } from '../../core/song';

export type Finger = 1 | 2 | 3 | 4 | 5;

const WHITE_OF_PC = [0, 0.5, 1, 1.5, 2, 3, 3.5, 4, 4.5, 5, 5.5, 6];
/** Vị trí theo đơn vị phím trắng (phím đen nằm giữa 2 phím trắng). */
export const whiteIndex = (midi: number): number => Math.floor(midi / 12) * 7 + WHITE_OF_PC[midi % 12];

/** Note kèm ngón đã chọn (không sửa Song gốc). */
export interface HandNote {
  note: SongNote;
  midi: number;
  start: number;
  end: number;
  finger: Finger;
  /** Ngón lấy từ bản nhạc (true) hay do heuristic (false). */
  given: boolean;
}

const CHORD_EPS = 0.03; // s: note bắt đầu cách nhau ít hơn → cùng hợp âm

/** Tay dang tối đa (đơn vị phím trắng): quãng 8 (C → C). */
const MAX_SPAN = 7;
/** Tầm tay bình thường: 5 phím trắng liên tiếp. */
const NORMAL_SPAN = 4;

/**
 * Heuristic cho note thiếu ngón, chạy riêng từng tay theo thứ tự thời gian.
 *
 * Bàn tay giữ một "thế tay": cửa sổ [lo, lo + span] (đơn vị phím trắng), 5 ngón rải đều trên cửa
 * sổ (tay phải: ngón cái ở đầu thấp; tay trái: ngón út ở đầu thấp). Note trong cửa sổ → ngón gần
 * nhất. Note ra ngoài → đặt thế tay mới: gom các note sắp tới (≤ 5 cao độ khác nhau, trong một
 * quãng 8) để một thế tay phủ được nhiều note nhất; đi lên/xuống theo bậc thì ngón ở đầu cửa sổ
 * theo hướng đi là ngón cái (luồn ngón) hoặc ngón 3 (vắt ngón) như ngón thật.
 * Hợp âm: ngón trùng thì đẩy sang ngón trống gần nhất.
 */
export function assignFallback(notes: SongNote[], hand: Hand): Finger[] {
  const out: Finger[] = [];
  const R = hand === 'R';
  // Nhóm theo onset.
  const groups: { idx: number[]; ws: number[] }[] = [];
  for (let i = 0; i < notes.length; ) {
    let j = i + 1;
    while (j < notes.length && notes[j].start - notes[i].start < CHORD_EPS) j++;
    const idx = [];
    for (let k = i; k < j; k++) idx.push(k);
    groups.push({ idx, ws: idx.map((k) => whiteIndex(notes[k].midi)) });
    i = j;
  }

  let win: [number, number] | null = null;
  const fingerAt = (w: number): number => {
    const [lo, hi] = win!;
    const pos = Math.round(((w - lo) / Math.max(NORMAL_SPAN, hi - lo)) * 4); // 0..4 trái → phải
    const p = Math.min(4, Math.max(0, pos));
    return R ? p + 1 : 5 - p;
  };

  for (let g = 0; g < groups.length; g++) {
    const ws = groups[g].ws;
    const lo = Math.min(...ws);
    const hi = Math.max(...ws);
    const fits = win !== null && lo >= win[0] - 0.01 && hi <= win[0] + Math.max(NORMAL_SPAN, win[1] - win[0]) + 0.01;
    if (!fits) {
      // Gom note sắp tới vào thế tay mới.
      const pitches = new Set<number>(ws);
      let a = lo;
      let b = hi;
      for (let k = g + 1; k < groups.length; k++) {
        const ws2 = groups[k].ws;
        const a2 = Math.min(a, ...ws2);
        const b2 = Math.max(b, ...ws2);
        const p2 = new Set([...pitches, ...ws2]);
        if (b2 - a2 > MAX_SPAN || p2.size > 5) break;
        a = a2;
        b = b2;
        for (const w of ws2) pitches.add(w);
      }
      const prev: [number, number] | null = win;
      if (b - a >= NORMAL_SPAN) win = [a, b];
      else if (prev && lo > prev[1]) win = R ? [lo, lo + NORMAL_SPAN] : [lo - 2, lo + 2]; // đi lên
      else if (prev && hi < prev[0]) win = R ? [hi - 2, hi + 2] : [hi - NORMAL_SPAN, hi]; // đi xuống
      else {
        const c = (a + b) / 2; // lần đầu / nhảy trong vùng: đặt tay giữa nhóm
        win = [c - NORMAL_SPAN / 2, c + NORMAL_SPAN / 2];
      }
      // Cửa sổ mới phải chứa nhóm hiện tại.
      if (lo < win[0]) win = [lo, lo + Math.max(NORMAL_SPAN, win[1] - win[0])];
      if (hi > win[0] + Math.max(NORMAL_SPAN, win[1] - win[0])) win = [hi - NORMAL_SPAN, hi];
    }
    const order = groups[g].idx.map((k, n) => ({ k, w: ws[n] })).sort((x, y) => x.w - y.w);
    const used = new Set<number>();
    for (const o of order) {
      let f = fingerAt(o.w);
      const step = R ? 1 : -1; // đi lên theo cao độ
      for (let tries = 0; used.has(f) && tries < 5; tries++) {
        f += step;
        if (f > 5) f = 1;
        if (f < 1) f = 5;
      }
      used.add(f);
      out[o.k] = f as Finger;
    }
  }
  return out;
}

/** Dữ liệu ngón của cả bài: notes[tay][ngón 0..4] sắp theo start. */
export interface FingerTimeline {
  byFinger: Record<Hand, HandNote[][]>;
  /** Mọi note của từng tay (sắp theo start) để tính vị trí cổ tay. */
  byHand: Record<Hand, HandNote[]>;
  maxDuration: number;
  /** Số note dùng ngón heuristic. */
  fallbackCount: number;
}

export function buildTimeline(song: Song): FingerTimeline {
  const byFinger: Record<Hand, HandNote[][]> = { L: [[], [], [], [], []], R: [[], [], [], [], []] };
  const byHand: Record<Hand, HandNote[]> = { L: [], R: [] };
  let maxDuration = 0;
  let fallbackCount = 0;
  for (const hand of ['L', 'R'] as const) {
    const notes = song.notes.filter((n) => n.hand === hand);
    const fb = notes.some((n) => !n.finger) ? assignFallback(notes, hand) : [];
    notes.forEach((n, k) => {
      const given = Boolean(n.finger);
      if (!given) fallbackCount++;
      const hn: HandNote = { note: n, midi: n.midi, start: n.start, end: n.end, finger: (n.finger ?? fb[k]) as Finger, given };
      byHand[hand].push(hn);
      byFinger[hand][hn.finger - 1].push(hn);
      maxDuration = Math.max(maxDuration, n.end - n.start);
    });
    releaseUnreachable(byHand[hand], hand);
  }
  return { byFinger, byHand, maxDuration, fallbackCount };
}

/**
 * Tầm [MinPrac, MaxPrac] của cặp ngón (lo, hi), lo < hi, theo "nửa cung vật lý" (phím trắng = 12/7)
 * hướng tay phải — bảng Parncutt như piano-core (crates/piano-core/src/fingering/cost.rs).
 */
const PRAC: Record<string, [number, number]> = {
  '12': [-5, 10], '13': [-4, 12], '14': [-3, 14], '15': [-1, 15],
  '23': [1, 5], '24': [1, 7], '25': [2, 10],
  '34': [1, 4], '35': [1, 7],
  '45': [1, 5],
};

/** Hai phím có thể cùng được giữ bởi 2 ngón của một tay không. */
function canHoldBoth(a: HandNote, b: HandNote, R: boolean): boolean {
  if (a.finger === b.finger || a.midi === b.midi) return false;
  const [lo, hi] = a.finger < b.finger ? [a, b] : [b, a];
  const [minP, maxP] = PRAC[`${lo.finger}${hi.finger}`];
  const x = ((whiteIndex(hi.midi) - whiteIndex(lo.midi)) * 12) / 7 * (R ? 1 : -1);
  const near = x > 0 ? Math.max(x, Math.abs(hi.midi - lo.midi)) : x;
  return near >= minP && x <= maxP;
}

/**
 * Độ dài note trong file thường gồm cả phần ngân nhờ pedal (nhất là hợp âm rải tay trái), nhưng
 * bàn tay thật không giữ được: khi tay phải dời đi bấm note mới mà không thể vẫn giữ note cũ (cùng
 * ngón, ngón bắt chéo, hoặc quá tầm tay) thì nhả note cũ ngay trước đó — âm thanh vẫn ngân như
 * pedal, chỉ bàn tay ảo thôi giữ. Chỉ sửa HandNote.end (bài gốc không đổi).
 */
function releaseUnreachable(list: HandNote[], hand: Hand): void {
  const R = hand === 'R';
  let active: HandNote[] = [];
  for (const b of list) {
    active = active.filter((a) => a.end > b.start);
    for (const a of active) {
      if (b.start - a.start < CHORD_EPS) continue; // cùng hợp âm: đã chia ngón cùng nhau
      if (canHoldBoth(a, b, R)) continue;
      const lead = Math.min(0.1, 0.4 * (b.start - a.start));
      a.end = Math.min(a.end, Math.max(a.start + 0.02, b.start - lead));
    }
    active.push(b);
  }
}

/** Chỉ số đầu tiên có start > t. */
export function upperBound(notes: HandNote[], t: number): number {
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (notes[mid].start <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
