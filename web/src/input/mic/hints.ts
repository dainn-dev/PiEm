// Gợi ý từ bản nhạc cho bộ nghe micro: nốt người chơi sắp phải bấm (ngưỡng thấp hơn) và nốt app đang tự phát qua loa
// (có thể lọt vào micro → bỏ qua).

import type { Hand, Song } from '../../core/song';

export interface HintContext {
  mode: 'listen' | 'practice' | 'wait';
  /** Tay người chơi tự bấm (luyện tập / chờ phím); tay còn lại app phát. */
  hands: Record<Hand, boolean>;
  /** Chờ phím: nhóm đang chờ. */
  group: { midis: number[]; satisfied: number[] } | null;
}

/** Nốt sắp tới trong cửa sổ này (giây theo bài) được coi là "sắp phải bấm". */
const AHEAD = 0.45;
const BEHIND = 0.2;
/** Nốt app phát được coi là còn vang tới sau khi nhả chừng này (tiếng ngân, vang phòng). */
const RING = 0.3;
const LOOKBACK = 6;

function lowerBound(song: Song, t: number): number {
  const notes = song.notes;
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (notes[mid].start < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * `t`: vị trí đang nghe trong bài (giây), `playing`: bài đang phát. Không có bài / bài dừng (không chờ phím) → nghe tự do.
 */
export function micHints(song: Song | null, t: number, playing: boolean, ctx: HintContext): { expected: number[]; suppressed: number[] } {
  const expected = new Set<number>();
  const suppressed = new Set<number>();
  if (!song) return { expected: [], suppressed: [] };
  const practising = ctx.mode !== 'listen';
  if (ctx.group) for (const m of ctx.group.midis) if (!ctx.group.satisfied.includes(m)) expected.add(m);
  if (playing || ctx.group) {
    for (let i = lowerBound(song, t - LOOKBACK); i < song.notes.length; i++) {
      const n = song.notes[i];
      if (n.start > t + AHEAD) break;
      const userNote = practising && ctx.hands[n.hand];
      if (userNote) {
        if (n.start >= t - BEHIND) expected.add(n.midi);
      } else if (playing && t >= n.start - 0.05 && t <= n.end + RING) {
        suppressed.add(n.midi);
      }
    }
  }
  for (const m of expected) suppressed.delete(m);
  return { expected: [...expected], suppressed: [...suppressed] };
}
