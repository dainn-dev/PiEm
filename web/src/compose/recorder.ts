// Thu trực tiếp vào một bè: nhận note-on / note-off với thời điểm theo VỊ TRÍ TRONG BÀI (giây, như player.time —
// Player đã quy đồng hồ AudioContext + tốc độ phát + vòng lặp về vị trí bài), đổi sang tick VIẾT bằng TimeMap của bài
// lúc bắt đầu thu (bài có dấu lặp: thời điểm phát → tick viết, nên thu ở lượt lặp sau ghi vào cùng ô viết). Bù độ trễ đầu vào như PracticeController: lùi (now − eventTime) × player.rate (eventSongTime()).
//
// - Vòng lặp A–B: mỗi lần vị trí quay về đầu vòng là một lớp (take) mới; nốt còn giữ khi quay vòng đóng tại cuối vòng.
// - Dừng: nốt còn giữ đóng tại thời điểm dừng.
// - Kết quả giữ bản thô (tick thực, chưa làm tròn) → lượng tử hoá lại bất cứ lúc nào từ bản thô (requantize()).
// - recordingToCommand(): overdub (thêm vào bè) hoặc thay thế vùng đã thu; piano tách tay theo Đô giữa hoặc ép tay.

import type { MsgKey } from '../i18n';
import { addNotes, deleteNotes, quantizeNotes, sequence, type Command, type QuantizeOptions } from './commands';
import { noteId } from './ids';
import { findPart, linearTimeMap, TempoMap, type TimeMap } from './model';
import type { Composition } from './types';

/** Bù độ trễ tối đa (giây) theo nguồn, như InputRouter: micro ~0,3 s, các nguồn khác 0,1 s. */
export const RECORD_MAX_DELAY = { pointer: 0.1, keyboard: 0.1, midi: 0.1, mic: 0.3 } as const;

/**
 * Vị trí trong bài (giây) của một sự kiện đầu vào: player.time lùi theo độ trễ xử lý (now − eventTimeMs, tối đa
 * `maxDelay` giây) nhân tốc độ phát (rate < 1 → một giây đồng hồ là ít hơn một giây trong bài).
 * `eventTimeMs` = performance.now() lúc sự kiện xảy ra (MidiNoteEvent.time; micro: thời điểm khởi âm ước lượng).
 */
export function eventSongTime(
  playerTime: number,
  playerRate: number,
  eventTimeMs?: number,
  maxDelay = 0.1,
  nowMs: number = typeof performance !== 'undefined' ? performance.now() : Date.now(),
): number {
  if (eventTimeMs === undefined) return playerTime;
  const delay = Math.min(maxDelay, Math.max(0, (nowMs - eventTimeMs) / 1000));
  return Math.max(0, playerTime - delay * playerRate);
}

export interface RawNote {
  midi: number;
  /** 1..127 */
  vel: number;
  /** giây trong bài */
  start: number;
  end: number;
  /** tick thực (chưa làm tròn) theo tempo map lúc thu */
  startTick: number;
  endTick: number;
  /** lớp thu (0 = lần đầu; vòng lặp: mỗi vòng +1) */
  take: number;
}

export interface Recording {
  notes: RawNote[];
  takes: number;
  /** Vùng đã thu (giây trong bài): không loop = [lúc bắt đầu, lúc dừng]; có loop = [a, b] (hoặc tới lúc dừng nếu chưa hết vòng đầu). */
  range: [number, number];
  rangeTicks: [number, number];
  loop: [number, number] | null;
}

/** Nốt ngắn nhất (tick) khi note-off đến ngay sau note-on. */
const MIN_TICKS = 10;
/** Vị trí lùi quá mức này (giây) → coi là quay vòng. */
const WRAP_EPS = 0.05;

export class Recorder {
  readonly time: TimeMap;
  readonly loop: [number, number] | null;
  private readonly held = new Map<number, { start: number; vel: number; take: number }>();
  private readonly notes: RawNote[] = [];
  private take = 0;
  private last: number;
  private readonly startTime: number;
  private stopped = false;

  /**
   * `time` = TimeMap của bài (CompiledComposition — theo thứ tự phát nếu có dấu lặp) hoặc chính bài (phát thẳng theo
   * tempo map); `startTime` = vị trí bài lúc bắt đầu thu (sau đếm vào); `loop` = vòng lặp A–B của Player (giây) nếu có.
   */
  constructor(time: TimeMap | Composition, startTime: number, loop: [number, number] | null = null) {
    this.time = 'tempos' in time ? linearTimeMap(new TempoMap(time.tempos, time.ppq)) : time;
    this.loop = loop && loop[1] > loop[0] ? loop : null;
    this.startTime = Math.max(0, startTime);
    this.last = this.startTime;
  }

  get takes(): number {
    return this.take + 1;
  }
  get currentTake(): number {
    return this.take;
  }
  /** Các phím đang giữ (midi). */
  get activeKeys(): number[] {
    return [...this.held.keys()];
  }
  /** Bản thô đến lúc này (kể cả nốt đang giữ, đóng tạm tại `now`) — để vẽ trực tiếp lên piano roll. */
  preview(now: number): RawNote[] {
    const open = [...this.held].map(([midi, h]) => this.raw(midi, h.vel, h.start, Math.max(now, h.start), h.take));
    return [...this.notes, ...open];
  }

  /** Gọi mỗi frame (hoặc mỗi sự kiện) với player.time để phát hiện quay vòng. */
  tick(songTime: number): void {
    if (this.stopped) return;
    if (this.loop && songTime < this.last - WRAP_EPS) {
      // Quay vòng: đóng nốt đang giữ tại cuối vòng, sang lớp mới.
      for (const [midi, h] of this.held) this.notes.push(this.raw(midi, h.vel, h.start, this.loop[1], h.take));
      this.held.clear();
      this.take++;
    }
    this.last = songTime;
  }

  /** velocity 0..1 */
  noteOn(midi: number, velocity: number, songTime: number): void {
    if (this.stopped) return;
    this.tick(songTime);
    const prev = this.held.get(midi);
    if (prev) this.notes.push(this.raw(midi, prev.vel, prev.start, songTime, prev.take));
    this.held.set(midi, { start: songTime, vel: Math.max(1, Math.min(127, Math.round(velocity * 127))), take: this.take });
  }

  noteOff(midi: number, songTime: number): void {
    if (this.stopped) return;
    this.tick(songTime);
    const h = this.held.get(midi);
    if (!h) return;
    this.held.delete(midi);
    this.notes.push(this.raw(midi, h.vel, h.start, songTime, h.take));
  }

  /** Dừng thu: đóng nốt còn giữ tại `songTime`. */
  stop(songTime: number): Recording {
    if (!this.stopped) {
      this.tick(songTime);
      for (const [midi, h] of this.held) this.notes.push(this.raw(midi, h.vel, h.start, Math.max(songTime, h.start), h.take));
      this.held.clear();
      this.stopped = true;
    }
    const notes = [...this.notes].sort((a, b) => a.start - b.start || a.midi - b.midi);
    const range: [number, number] = this.loop
      ? [Math.min(this.loop[0], this.startTime), this.take > 0 ? this.loop[1] : Math.max(songTime, this.startTime)]
      : [this.startTime, Math.max(songTime, this.startTime)];
    return {
      notes,
      takes: this.take + 1,
      range,
      rangeTicks: this.time.tickSpan(range[0], range[1]),
      loop: this.loop,
    };
  }

  private raw(midi: number, vel: number, start: number, end: number, take: number): RawNote {
    const startTick = this.time.timeToTick(start);
    // Cuối nốt đi tiếp từ ô của đầu nốt (nốt giữ qua chỗ nhảy dấu lặp → dừng ở cuối ô viết).
    const endTick = Math.max(this.time.timeToTickFrom(start, end), startTick + MIN_TICKS);
    return { midi, vel, start, end, startTick, endTick, take };
  }
}

export interface RecordToPartOptions {
  partId: string;
  /** overdub = thêm vào bè; replace = xoá nốt (của bè, và của khuông nếu ép tay) bắt đầu trong vùng thu rồi thêm. */
  mode: 'overdub' | 'replace';
  /** Bè 2 khuông: 'auto' tách theo `splitPoint` (≥ → tay phải / khuông 1), hoặc ép tay. */
  hand?: 'auto' | 1 | 2;
  splitPoint?: number;
  /** Lớp được giữ (mặc định: mọi lớp nếu overdub, lớp cuối nếu replace có vòng lặp). */
  takes?: readonly number[];
  /** Lượng tử hoá ngay (bản thô vẫn giữ trong RecordedCommand.raw để làm lại). */
  quantize?: QuantizeOptions;
}

export interface RecordedCommand {
  command: Command | null;
  /** id nốt đã thêm → bản thô (vị trí tick thực) — đưa vào requantize(). */
  raw: Map<string, { tick: number; end: number }>;
}

/** Bản thu → lệnh đẩy vào History (một bước hoàn tác "Thu"). */
export function recordingToCommand(c: Composition, rec: Recording, o: RecordToPartOptions): RecordedCommand {
  const part = findPart(c, o.partId);
  const raw = new Map<string, { tick: number; end: number }>();
  if (!part) return { command: null, raw };
  const split = o.splitPoint ?? 60;
  const hand = o.hand ?? 'auto';
  const keep = new Set(
    o.takes ?? (o.mode === 'replace' && rec.loop ? [rec.takes - 1] : Array.from({ length: rec.takes }, (_, i) => i)),
  );
  const notes = rec.notes
    .filter((n) => keep.has(n.take))
    .map((n) => {
      const id = noteId();
      const staff: 1 | 2 = part.staves === 2 ? (hand === 'auto' ? (n.midi >= split ? 1 : 2) : hand) : 1;
      raw.set(id, { tick: n.startTick, end: n.endTick });
      return { id, tick: Math.round(n.startTick), dur: Math.max(1, Math.round(n.endTick - n.startTick)), midi: n.midi, vel: n.vel, staff };
    });
  const label: MsgKey = 'Thu';
  const [t0, t1] = rec.rangeTicks;
  const command = sequence(c, label, [
    (cur) => {
      if (o.mode !== 'replace') return null;
      const p = findPart(cur, o.partId)!;
      const ids = p.notes
        .filter((n) => n.tick >= t0 - 0.5 && n.tick < t1 && (hand === 'auto' || p.staves === 1 || n.staff === hand))
        .map((n) => n.id);
      return deleteNotes(cur, o.partId, ids, label);
    },
    (cur) => addNotes(cur, o.partId, notes, label),
    (cur) => (o.quantize ? quantizeNotes(cur, o.partId, raw.keys(), { ...o.quantize, source: raw }) : null),
  ]);
  return { command, raw };
}

/** Lượng tử hoá lại các nốt thu (còn trong bè) từ bản thô với tuỳ chọn mới (không cộng dồn sai số của lần trước). */
export function requantize(
  c: Composition,
  partId: string,
  raw: ReadonlyMap<string, { tick: number; end: number }>,
  q: QuantizeOptions | null,
): Command | null {
  if (q && q.grid > 0) return quantizeNotes(c, partId, raw.keys(), { ...q, source: raw });
  // Bỏ lượng tử hoá: về đúng bản thô (dùng lưới 1 tick, độ mạnh 1).
  return quantizeNotes(c, partId, raw.keys(), { grid: 1, strength: 1, ends: true, source: raw });
}
