// Tay ảo theo phím người chơi đang bấm (chơi tự do: đàn MIDI, chuột, bàn phím máy tính, micro).
//
// Không biết trước note sắp tới nên chạy "trực tuyến": mỗi note-on chọn tay rồi chọn ngón ngay,
// cùng ý tưởng với assignFallback (fingering.ts) nhưng không nhìn trước:
// - Tay: mỗi tay giữ một "thế tay" (cửa sổ phím trắng). Note mới → tay có cửa sổ gần hơn, phạt nặng
//   khi tay đó không dang tới (cùng các phím đang giữ) hoặc khi hai tay phải bắt chéo.
// - Ngón: note trong cửa sổ → ngón gần nhất; ra ngoài → đặt thế tay mới (đi lên/xuống theo bậc thì
//   luồn ngón cái / vắt ngón 3 như ngón thật). Phím đang giữ không đổi ngón.
// - Hợp âm: các note tới cách nhau < CHORD_EPS được chia ngón lại cùng nhau (thay đổi trong vài chục
//   ms, mắt không thấy) để không bị "note đầu tiên chiếm ngón giữa".
// Kết quả là một FingerTimeline sống (giờ = đồng hồ thật, note đang giữ có end = ∞) nên
// HandsController dùng lại nguyên đường tính đích ngón / cổ tay của chế độ theo bài.

import type { Hand } from '../../core/song';
import { whiteIndex, type Finger, type FingerTimeline, type HandNote } from './fingering';

const CHORD_EPS = 0.03;
const NORMAL_SPAN = 4;
const MAX_SPAN = 7;
/** Note đã nhả lâu hơn mức này thì bỏ khỏi timeline (ngón đã về tư thế nghỉ từ lâu). */
const KEEP_RELEASED = 2;
/** Tay không bấm gì lâu hơn mức này (giây) thì note tiếp theo coi như bắt đầu đoạn mới. */
const FRESH_AFTER = 0.8;

interface LiveNote {
  hn: HandNote;
  hand: Hand;
  /** Số nguồn đang giữ phím (chuột + đàn MIDI cùng bấm một phím…). */
  count: number;
}

export class LiveFingering {
  readonly timeline: FingerTimeline = {
    byFinger: { L: [[], [], [], [], []], R: [[], [], [], [], []] },
    byHand: { L: [], R: [] },
    maxDuration: Infinity,
    fallbackCount: 0,
  };
  private held = new Map<number, LiveNote>();
  /** Thế tay [lo, hi] (đơn vị phím trắng). Ban đầu khớp vị trí nghỉ: ngón giữa ở G4 / C3. */
  private win: Record<Hand, [number, number]> = {
    R: [whiteIndex(67) - 2, whiteIndex(67) + 2],
    L: [whiteIndex(48) - 2, whiteIndex(48) + 2],
  };

  /** Có note nào đang giữ hoặc vừa nhả (ngón chưa về nghỉ). */
  get busy(): boolean {
    return this.timeline.byHand.L.length + this.timeline.byHand.R.length > 0;
  }

  down(midi: number, t: number): void {
    const cur = this.held.get(midi);
    if (cur) {
      cur.count++;
      return;
    }
    const w = whiteIndex(midi);
    const hand = this.pickHand(w);
    const hn: HandNote = {
      note: { midi, start: t, end: Infinity, velocity: 0.75, hand, track: 0 },
      midi,
      start: t,
      end: Infinity,
      finger: 3,
      given: false,
    };
    this.held.set(midi, { hn, hand, count: 1 });
    this.timeline.byHand[hand].push(hn);
    this.assignFingers(hand, hn, t);
  }

  up(midi: number, t: number): void {
    const cur = this.held.get(midi);
    if (!cur) return;
    if (--cur.count > 0) return;
    this.held.delete(midi);
    cur.hn.end = Math.max(t, cur.hn.start + 0.02);
  }

  /** Nhả hết (vd. đổi bài, tắt chế độ). */
  clear(t: number): void {
    for (const midi of [...this.held.keys()]) {
      const cur = this.held.get(midi)!;
      cur.count = 1;
      this.up(midi, t);
    }
  }

  /** Bỏ note đã nhả từ lâu (gọi mỗi frame). */
  prune(t: number): void {
    const old = (n: HandNote) => n.end < t - KEEP_RELEASED;
    for (const hand of ['L', 'R'] as const) {
      const list = this.timeline.byHand[hand];
      if (list.length && list.some(old)) {
        this.timeline.byHand[hand] = list.filter((n) => !old(n));
        this.timeline.byFinger[hand] = this.timeline.byFinger[hand].map((l) => l.filter((n) => !old(n)));
      }
    }
  }

  private heldWhites(hand: Hand): number[] {
    const out: number[] = [];
    for (const n of this.held.values()) if (n.hand === hand) out.push(whiteIndex(n.hn.midi));
    return out;
  }

  private pickHand(w: number): Hand {
    const heldL = this.heldWhites('L');
    const heldR = this.heldWhites('R');
    const cost = (hand: Hand): number => {
      const [lo, hi] = this.win[hand];
      const span = Math.max(NORMAL_SPAN, hi - lo);
      const center = lo + span / 2;
      let c = Math.abs(w - center);
      const mine = hand === 'L' ? heldL : heldR;
      if (mine.length) {
        const a = Math.min(w, ...mine);
        const b = Math.max(w, ...mine);
        if (b - a > MAX_SPAN) c += 100; // tay này đang giữ phím, không dang tới
        if (mine.length >= 5) c += 100;
      }
      // Bắt chéo tay: note tay trái cao hơn phím tay phải đang giữ (và ngược lại).
      if (hand === 'L' && heldR.length && w > Math.min(...heldR)) c += 50;
      if (hand === 'R' && heldL.length && w < Math.max(...heldL)) c += 50;
      return c;
    };
    return cost('L') < cost('R') ? 'L' : 'R';
  }

  /** Chọn ngón cho `hn` và các note cùng hợp âm vừa bấm của tay, giữ ngón các phím đã giữ trước đó. */
  private assignFingers(hand: Hand, hn: HandNote, t: number): void {
    const R = hand === 'R';
    const mine = [...this.held.values()].filter((n) => n.hand === hand).map((n) => n.hn);
    const group = mine.filter((n) => n === hn || n.start >= t - CHORD_EPS);
    const others = mine.filter((n) => !group.includes(n));
    const ws = group.map((n) => whiteIndex(n.midi));
    const lo = Math.min(...ws);
    const hi = Math.max(...ws);
    const prev = this.win[hand];
    const span0 = Math.max(NORMAL_SPAN, prev[1] - prev[0]);
    const fits = lo >= prev[0] - 0.01 && hi <= prev[0] + span0 + 0.01;
    // Tay đã nghỉ một lúc: đặt thế 5 ngón bắt đầu từ note thấp nhất (tay phải ngón cái, tay trái
    // ngón út) — cách bắt đầu gam / bài phổ biến nhất.
    const lastEnd = Math.max(-Infinity, ...this.timeline.byHand[hand].filter((n) => !group.includes(n)).map((n) => n.end));
    const fresh = others.length === 0 && lastEnd < t - FRESH_AFTER;
    // Hợp âm đang hình thành: tính lại thế tay từ thế tay trước nốt đầu của hợp âm.
    if (!fits || group.length > 1 || fresh) {
      const all = [...ws, ...others.map((n) => whiteIndex(n.midi))];
      const a = Math.min(...all);
      const b = Math.max(...all);
      let win: [number, number];
      if (b - a >= NORMAL_SPAN) win = [a, b];
      else if (fresh) win = [a, a + NORMAL_SPAN];
      else if (fits) win = prev;
      else if (lo > prev[1]) win = R ? [lo, lo + NORMAL_SPAN] : [lo - 2, lo + 2]; // đi lên
      else if (hi < prev[0]) win = R ? [hi - 2, hi + 2] : [hi - NORMAL_SPAN, hi]; // đi xuống
      else {
        const c = (a + b) / 2;
        win = [c - NORMAL_SPAN / 2, c + NORMAL_SPAN / 2];
      }
      const span = Math.max(NORMAL_SPAN, win[1] - win[0]);
      if (a < win[0]) win = [a, a + span];
      if (b > win[0] + span) win = [b - span, b];
      this.win[hand] = win;
    }
    const [wlo, whi] = this.win[hand];
    const fingerAt = (w: number): number => {
      const pos = Math.round(((w - wlo) / Math.max(NORMAL_SPAN, whi - wlo)) * 4);
      const p = Math.min(4, Math.max(0, pos));
      return R ? p + 1 : 5 - p;
    };
    const used = new Set<number>(others.map((n) => n.finger));
    const order = group.map((n, i) => ({ n, w: ws[i] })).sort((x, y) => x.w - y.w);
    for (const { n, w } of order) {
      let f = fingerAt(w);
      // Ngón đã bận → ngón trống gần nhất (ưu tiên phía cao độ đi lên).
      if (used.has(f)) {
        const step = R ? 1 : -1;
        for (let d = 1; d <= 4; d++) {
          const up = f + step * d;
          const down = f - step * d;
          if (up >= 1 && up <= 5 && !used.has(up)) {
            f = up;
            break;
          }
          if (down >= 1 && down <= 5 && !used.has(down)) {
            f = down;
            break;
          }
        }
      }
      used.add(f);
      this.setFinger(hand, n, f as Finger);
    }
  }

  private setFinger(hand: Hand, n: HandNote, f: Finger): void {
    const lists = this.timeline.byFinger[hand];
    const old = lists[n.finger - 1];
    const i = old.indexOf(n);
    if (i >= 0) old.splice(i, 1);
    n.finger = f;
    const list = lists[f - 1];
    // Giữ thứ tự theo start (note mới gần như luôn ở cuối).
    let k = list.length;
    while (k > 0 && list[k - 1].start > n.start) k--;
    list.splice(k, 0, n);
  }
}
