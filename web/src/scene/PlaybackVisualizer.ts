import type { PlaybackEngine } from '../audio/types';
import type { NoteGroup } from '../core/practice';
import type { Hand, Song, SongNote } from '../core/song';
import { FIRST_KEY, LAST_KEY, type PianoScene } from './PianoScene';
import { HAND_COLOR, onAppearanceChange } from '../appearance';

/** Màu tay (đổi được trong Cài đặt → Giao diện; đối tượng dùng chung, đọc lúc vẽ). */
export { HAND_COLOR };

export const USER_COLOR = 0x4ade80;
/** Phím giáo viên đang bấm khi xem dạy trực tiếp (khác màu tay của bài và màu người chơi). */
export const TEACHER_COLOR = 0xc084fc;
/** Màu phím người chơi theo kết quả chấm: đúng (perfect/good), sớm/muộn, sai. Lỡ note: nháy đỏ. */
export const JUDGE_COLOR = { correct: 0x4ade80, timing: 0xfacc15, wrong: 0xef4444 } as const;

// Gợi ý phím cho tay đang luyện (phím không lún, chỉ sáng màu tay):
const GUIDE_LEAD = 0.6; // giây thật nhìn trước: note sắp tới sáng dần lên
const GUIDE_UPCOMING = 0.55; // độ sáng tối đa của note sắp tới (ngay trước lúc bắt đầu)
const GUIDE_SOUNDING = 0.7; // note đang tới lượt giữ
const PULSE_HZ = 1.6; // wait mode: nhóm đang chờ nhấp nháy
const MISS_FLASH = 0.45; // giây, nháy đỏ khi lỡ note

// Nhả phím sớm một chút trước khi note kết thúc, để 2 note liền nhau cùng cao độ
// vẫn thấy phím nảy lên rồi lún lại (thay vì dính liền thành 1 lần bấm dài).
const RETRIGGER_GAP = 0.04; // giây
const RETRIGGER_GAP_RATIO = 0.25; // tối đa 1/4 độ dài note

const BLACK_PCS = new Set([1, 3, 6, 8, 10]);
const isBlack = (midi: number) => BLACK_PCS.has(midi % 12);

/** Dải phím nên đưa vào khung hình cho một bài: dải note ± 2 phím, nới ra tới phím trắng. */
export function songFrameRange(song: Song, pad = 2): [number, number] {
  let lo = Math.max(FIRST_KEY, song.range[0] - pad);
  let hi = Math.min(LAST_KEY, song.range[1] + pad);
  while (lo > FIRST_KEY && isBlack(lo)) lo--;
  while (hi < LAST_KEY && isBlack(hi)) hi++;
  return [lo, hi];
}

/**
 * Đồng bộ phím 3D với vị trí phát: mỗi frame đọc `player.time`, tìm các note đang kêu
 * (binary search + cửa sổ độ dài note lớn nhất) và chỉ gọi press/release khi có thay đổi.
 *
 * Gộp 2 nguồn bấm: người dùng (chuột/bàn phím/đàn MIDI) và bài nhạc. Phím lún nếu một trong hai
 * đang giữ; màu người dùng được ưu tiên; nhả một nguồn không nhả phím nguồn kia còn giữ.
 *
 * Khi luyện tập (setPractice): note của tay đang luyện không làm phím lún (người chơi tự bấm) mà
 * chỉ sáng màu tay (setGlow): sáng dần trước khi tới lượt, sáng đều khi đang tới lượt; wait mode thì
 * nhóm đang chờ nhấp nháy tới khi bấm đủ. Phím người chơi tô theo kết quả chấm; lỡ note nháy đỏ.
 */
export class PlaybackVisualizer {
  private song: Song | null = null;
  private maxDuration = 0;
  /** midi → tay của note bài đang kêu (frame trước / frame này, đổi vai mỗi frame). */
  private songKeys = new Map<number, Hand>();
  private nextKeys = new Map<number, Hand>();
  /** midi → số nguồn người dùng đang giữ (chuột + bàn phím có thể cùng giữ 1 phím). */
  private userKeys = new Map<number, number>();
  /** midi → màu của lần bấm gần nhất của người dùng (theo kết quả chấm). */
  private userColors = new Map<number, number>();
  /** Phím giáo viên đang giữ (xem dạy trực tiếp). */
  private teacherKeys = new Set<number>();
  /** Tay đang luyện; null = chế độ nghe (mọi note đều do bài bấm). */
  private practiceHands: Record<Hand, boolean> | null = null;
  private waitGroup: NoteGroup | null = null;
  /** midi → thời gian nháy đỏ còn lại (giây). */
  private flashes = new Map<number, number>();
  /** midi → [màu, độ sáng] đang áp (frame trước / frame này). */
  private glows = new Map<number, [number, number]>();
  private nextGlows = new Map<number, [number, number]>();
  private clock = 0;
  private unsubscribe: () => void;

  constructor(
    private piano: PianoScene,
    private player: PlaybackEngine,
  ) {
    const offFrame = piano.addFrameListener((dt) => this.update(dt));
    // Đổi màu tay → tô lại các phím của bài đang lún (vệt sáng gợi ý tự cập nhật ở frame sau).
    const offColor = onAppearanceChange(() => {
      for (const midi of this.songKeys.keys()) this.apply(midi);
    });
    this.unsubscribe = () => {
      offFrame();
      offColor();
    };
  }

  /** Người dùng bấm phím; `color` theo kết quả chấm (mặc định xanh lá như khi chơi tự do). */
  userDown(midi: number, color: number = USER_COLOR): void {
    this.userKeys.set(midi, (this.userKeys.get(midi) ?? 0) + 1);
    this.userColors.set(midi, color);
    this.apply(midi);
  }

  userUp(midi: number): void {
    const n = (this.userKeys.get(midi) ?? 0) - 1;
    if (n > 0) this.userKeys.set(midi, n);
    else {
      this.userKeys.delete(midi);
      this.userColors.delete(midi);
    }
    this.apply(midi);
  }

  /** Giáo viên bấm / nhả phím (dạy trực tiếp). */
  teacherDown(midi: number): void {
    this.teacherKeys.add(midi);
    this.apply(midi);
  }

  teacherUp(midi: number): void {
    if (this.teacherKeys.delete(midi)) this.apply(midi);
  }

  /** Nhả mọi phím của giáo viên (giáo viên dừng / mất kết nối / thoát xem). */
  teacherClear(): void {
    const keys = [...this.teacherKeys];
    this.teacherKeys.clear();
    for (const midi of keys) this.apply(midi);
  }

  /** Bật/tắt hiển thị luyện tập. hands = tay người chơi tự bấm; null = chế độ nghe. */
  setPractice(hands: Record<Hand, boolean> | null): void {
    this.practiceHands = hands && (hands.L || hands.R) ? { ...hands } : null;
    if (!this.practiceHands) this.waitGroup = null;
  }

  /** Wait mode: nhóm đang chờ (nhấp nháy các phím chưa bấm), null = không chờ. */
  setWaitGroup(group: NoteGroup | null): void {
    this.waitGroup = group;
  }

  /** Nháy đỏ phím của note bị lỡ. */
  flashMiss(midi: number): void {
    this.flashes.set(midi, MISS_FLASH);
  }

  /** Các phím bài đang giữ (để test/debug). */
  activeSongKeys(): Map<number, Hand> {
    return new Map(this.songKeys);
  }

  /** Cập nhật theo player.time; PianoScene gọi mỗi frame (addFrameListener). */
  update(dt = 0): void {
    const song = this.player.song;
    if (song !== this.song) this.setSong(song);
    this.clock += dt;
    const t = this.player.time;

    const prev = this.songKeys;
    const next = this.nextKeys;
    next.clear();
    if (this.song) collectSounding(this.song.notes, t, this.maxDuration, next, this.practiceHands);
    this.songKeys = next;
    this.nextKeys = prev;

    // Chỉ chạm vào phím có thay đổi so với frame trước.
    for (const midi of prev.keys()) if (!next.has(midi)) this.apply(midi);
    for (const [midi, hand] of next) if (prev.get(midi) !== hand) this.apply(midi);

    this.updateGlows(dt, t);
  }

  dispose(): void {
    this.unsubscribe();
    const keys = [...this.songKeys.keys()];
    this.songKeys.clear();
    for (const midi of keys) this.apply(midi);
    for (const midi of this.glows.keys()) this.piano.setGlow(midi, 0, 0);
    this.glows.clear();
  }

  // ------------------------------------------------------------------ nội bộ

  private setSong(song: Song | null): void {
    this.song = song;
    let max = 0;
    for (const n of song?.notes ?? []) max = Math.max(max, n.end - n.start);
    this.maxDuration = max;
  }

  /** Tính màu gợi ý (không lún) cho từng phím: nháy lỡ note > nhóm đang chờ > note tay đang luyện. */
  private updateGlows(dt: number, t: number): void {
    const out = this.nextGlows;
    out.clear();
    const song = this.song;
    const hands = this.practiceHands;
    if (song && hands) {
      const lead = GUIDE_LEAD * this.player.rate; // quy ra thời gian bài
      const notes = song.notes;
      const end = upperBound(notes, t + lead);
      for (let i = lowerBound(notes, t - this.maxDuration); i < end; i++) {
        const n = notes[i];
        if (!hands[n.hand]) continue;
        let amount = 0;
        if (n.start > t) amount = GUIDE_UPCOMING * (1 - (n.start - t) / lead);
        else if (t < n.end - retriggerGap(n)) amount = GUIDE_SOUNDING;
        if (amount > (out.get(n.midi)?.[1] ?? 0)) out.set(n.midi, [HAND_COLOR[n.hand], amount]);
      }
      const group = this.waitGroup;
      if (group) {
        const pulse = 0.6 + 0.4 * Math.sin(this.clock * Math.PI * 2 * PULSE_HZ);
        group.noteIndices.forEach((idx, k) => {
          const note = notes[idx];
          const midi = note?.midi ?? group.midis[k];
          if (midi === undefined || group.satisfied.includes(midi)) return;
          out.set(midi, [HAND_COLOR[note?.hand ?? 'R'], pulse]);
        });
      }
    }
    for (const [midi, left] of this.flashes) {
      const remain = left - dt;
      if (remain <= 0) {
        this.flashes.delete(midi);
        continue;
      }
      this.flashes.set(midi, remain);
      out.set(midi, [JUDGE_COLOR.wrong, Math.min(1, (remain / MISS_FLASH) * 1.4)]);
    }

    const prev = this.glows;
    for (const midi of prev.keys()) if (!out.has(midi)) this.piano.setGlow(midi, 0, 0);
    for (const [midi, [color, amount]] of out) {
      const p = prev.get(midi);
      if (!p || p[0] !== color || Math.abs(p[1] - amount) > 1e-3) this.piano.setGlow(midi, color, amount);
    }
    this.glows = out;
    this.nextGlows = prev;
  }

  private apply(midi: number): void {
    const hand = this.songKeys.get(midi);
    if (this.userKeys.has(midi)) this.piano.press(midi, this.userColors.get(midi) ?? USER_COLOR);
    else if (this.teacherKeys.has(midi)) this.piano.press(midi, TEACHER_COLOR);
    else if (hand) this.piano.press(midi, HAND_COLOR[hand]);
    else this.piano.release(midi);
  }
}

/** Chỉ số đầu tiên có start > t (notes sắp theo start). */
function upperBound(notes: SongNote[], t: number): number {
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (notes[mid].start <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Chỉ số đầu tiên có start >= t. */
function lowerBound(notes: SongNote[], t: number): number {
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (notes[mid].start < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function retriggerGap(n: SongNote): number {
  return Math.min(RETRIGGER_GAP, (n.end - n.start) * RETRIGGER_GAP_RATIO);
}

/**
 * Note kêu tại t: start <= t < end (trừ khoảng nảy phím). Chỉ xét note bắt đầu trong [t - maxDur, t].
 * `skipHands`: bỏ qua note của các tay này (tay người chơi đang luyện).
 */
function collectSounding(
  notes: SongNote[],
  t: number,
  maxDur: number,
  out: Map<number, Hand>,
  skipHands: Record<Hand, boolean> | null = null,
): void {
  const end = upperBound(notes, t);
  for (let i = lowerBound(notes, t - maxDur); i < end; i++) {
    const n = notes[i];
    if (skipHands?.[n.hand]) continue;
    if (t < n.end - retriggerGap(n) && !out.has(n.midi)) out.set(n.midi, n.hand);
  }
}
