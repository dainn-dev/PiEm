// VoiceSink gửi tiếng của bài ra đàn điện qua MIDI (thay cho PianoSampler): player.setOutput(sink).
//
// Đồng hồ: now() = performance.now()/1000 (giây). Player không giả định đồng hồ nào nên không cần quy đổi
// giờ AudioContext; thời điểm gửi = time·1000 đúng bằng mốc performance.now() mà Web MIDI
// (MIDIOutput.send(data, timestamp)) và bản desktop (bộ lên lịch Rust) dùng.
//
// Lên lịch 2 tầng:
// - Player lên lịch trước ~150 ms. Sink giữ các sự kiện trong hàng đợi JS và chỉ chuyển cho MidiService
//   khi còn ≤ SEND_AHEAD (40 ms) là tới giờ, kèm giờ hẹn → nhả/huỷ nốt (seek, pause, tắt tay) vẫn kịp
//   rút lại các nốt chưa chuyển đi, mà thời điểm ra đàn vẫn chính xác (không phụ thuộc độ lệch timer JS).
// - MidiService không hẹn giờ được (không có sendAt) → gửi khi tới giờ bằng timer (lệch ~10 ms).
//
// MIDI chỉ có một nốt mỗi cao độ trên một kênh: note-off không chỉ ra "tiếng nào". Sink coi mỗi cao độ là
// một phím: nốt mới cùng cao độ bắt đầu khi nốt cũ còn kêu → gửi note-off cho nốt cũ ngay trước; note-off
// của nốt cũ đến sau đó bị bỏ (không cắt nốt mới). Sự kiện cùng giờ: note-off trước note-on.
//
// Pedal: Player đã tính pedal của bài vào thời điểm nhả (giữ note-off tới lúc nhả pedal), nên sink KHÔNG
// gửi CC64 — đơn giản và đúng cả khi tua/lặp/tắt một tay (không có trạng thái pedal để đồng bộ).
//
// Chống kẹt nốt: release()/releaseAll() luôn dẫn tới note-off; releaseAll() thêm CC123 (All Notes Off)
// trên kênh; dispose() gửi hết note-off còn treo ngay lập tức.
//
// Nhiều kênh (bè đệm của chế độ Sáng tác): forChannel(kênh, program) trả về sink con dùng chung hàng đợi / timer,
// phát trên kênh riêng, gửi program change (trừ kênh 9 = trống) khi tạo hoặc khi đổi program. "Một nốt mỗi cao độ"
// tính theo từng kênh. releaseAll() của sink chính nhả nốt của mọi kênh và gửi CC123 trên mọi kênh đã dùng.

import { canSchedule } from '../input/midiCommon';
import type { MidiService } from '../input/types';
import type { Voice, VoiceSink } from './types';

/** Chuyển sự kiện cho MidiService khi còn chừng này giây là tới giờ (chỉ khi service hẹn giờ được). */
const SEND_AHEAD = 0.04;
const MAX_SEND_AHEAD = 1.5;
/** Chu kỳ kiểm tra hàng đợi (ms). */
const TICK_MS = 10;

interface MidiVoice extends Voice {
  midi: number;
  /** Kênh MIDI 0..15. */
  channel: number;
  start: number;
  ended: boolean;
  velocity: number; // 1..127
  /** queued: note-on còn trong hàng đợi JS; on: đã chuyển note-on đi; done: đã có note-off / bị huỷ. */
  state: 'queued' | 'on' | 'done';
  /** Giờ nhả đã lên lịch (Infinity = chưa nhả). */
  offAt: number;
}

interface RawEvent {
  time: number;
  bytes: number[];
}

interface Due {
  time: number;
  /** Thứ tự khi cùng giờ: 0 note-off, 1 thông điệp thô (CC123), 2 note-on. */
  order: number;
  voice?: MidiVoice;
  raw?: RawEvent;
}

export interface MidiOutSinkOptions {
  /** Kênh MIDI 0..15 (mặc định 0 = kênh 1). */
  channel?: number;
}

const key = (v: MidiVoice) => (v.channel << 7) | v.midi;

/** Sink con của MidiOutSink trên một kênh khác (bè đệm). Dùng chung hàng đợi, timer, MidiService. */
class MidiChannelSink implements VoiceSink {
  readonly loaded = true;
  constructor(
    private readonly parent: MidiOutSink,
    readonly channel: number,
  ) {}
  now(): number {
    return this.parent.now();
  }
  outputLatency(): number {
    return 0;
  }
  unlock(): void {}
  play(midi: number, velocity: number, time?: number): Voice | null {
    return this.parent.playOn(this.channel, midi, velocity, time);
  }
  release(voice: Voice, time?: number, fast = false): void {
    this.parent.release(voice, time, fast);
  }
  releaseAll(time?: number, fast = false): void {
    this.parent.releaseChannel(this.channel, time, fast);
  }
  control(cc: number, value: number, time?: number): void {
    this.parent.sendRaw([0xb0 | this.channel, cc & 0x7f, Math.max(0, Math.min(127, Math.round(value)))], time);
  }
}

export class MidiOutSink implements VoiceSink {
  readonly ready: Promise<void> = Promise.resolve();
  /** Luôn sẵn sàng (chưa có output thì play() trả null, bài vẫn chạy). */
  readonly loaded = true;
  readonly channel: number;

  private readonly service: MidiService;
  private readonly scheduled: boolean;
  private readonly voices = new Set<MidiVoice>();
  /** (kênh·128 + cao độ) → nốt đang giữ phím đó trên đàn (đã gửi note-on, chưa gửi note-off). */
  private readonly owner = new Map<number, MidiVoice>();
  /** Sink con theo kênh + program đã gửi. */
  private readonly channelSinks = new Map<number, MidiChannelSink>();
  private readonly programs = new Map<number, number>();
  /** Các kênh đã phát (để CC123 khi releaseAll). */
  private readonly usedChannels = new Set<number>();
  private raw: RawEvent[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private flushQueued = false;
  private lastFlushAt = -1;
  private ahead: number;
  private disposed = false;

  constructor(service: MidiService, options: MidiOutSinkOptions = {}) {
    this.service = service;
    this.channel = Math.max(0, Math.min(15, Math.round(options.channel ?? 0)));
    this.scheduled = canSchedule(service);
    this.ahead = this.scheduled ? SEND_AHEAD : 0;
  }

  now(): number {
    return performance.now() / 1000;
  }

  /** Độ trễ của đàn khi nhận MIDI rất nhỏ; người dùng chỉnh thêm qua player.latencyOffset. */
  outputLatency(): number {
    return 0;
  }

  unlock(): void {
    // Không có AudioContext để mở khoá.
  }

  play(midi: number, velocity: number, time?: number): Voice | null {
    return this.playOn(this.channel, midi, velocity, time);
  }

  /**
   * Sink con trên kênh `channel` (bè đệm). Gửi program change khi program khác lần gửi trước (kênh 9 = trống và kênh
   * chính của sink thì không gửi, để không đổi tiếng piano của đàn).
   */
  forChannel(channel: number, program: number): VoiceSink {
    const ch = Math.max(0, Math.min(15, Math.round(channel)));
    if (ch === this.channel) return this;
    let sink = this.channelSinks.get(ch);
    if (!sink) {
      sink = new MidiChannelSink(this, ch);
      this.channelSinks.set(ch, sink);
    }
    const pc = Math.max(0, Math.min(127, Math.round(program) || 0));
    if (ch !== 9 && this.programs.get(ch) !== pc && this.service.output) {
      this.programs.set(ch, pc);
      this.sendRaw([0xc0 | ch, pc]);
    }
    return sink;
  }

  /** Control change trên kênh chính. */
  control(cc: number, value: number, time?: number): void {
    this.sendRaw([0xb0 | this.channel, cc & 0x7f, Math.max(0, Math.min(127, Math.round(value)))], time);
  }

  /** (nội bộ, MidiChannelSink) Gửi thông điệp thô lúc `time` (theo thứ tự sau note-off, trước note-on cùng giờ). */
  sendRaw(bytes: number[], time?: number): void {
    if (this.disposed || !this.service.output) return;
    const now = this.now();
    this.raw.push({ time: Math.max(time ?? now, now), bytes });
    this.wake();
  }

  /** (nội bộ, MidiChannelSink) Phát nốt trên kênh bất kỳ. */
  playOn(channel: number, midi: number, velocity: number, time?: number): Voice | null {
    if (this.disposed || !this.service.output) return null;
    const m = Math.round(midi);
    if (!(m >= 0 && m <= 127)) return null;
    const now = this.now();
    this.usedChannels.add(channel);
    const voice: MidiVoice = {
      midi: m,
      channel,
      start: Math.max(time ?? now, now),
      ended: false,
      velocity: Math.max(1, Math.min(127, Math.round((Number.isFinite(velocity) ? velocity : 0.75) * 127))),
      state: 'queued',
      offAt: Infinity,
    };
    this.voices.add(voice);
    this.wake();
    return voice;
  }

  release(voice: Voice, time?: number, _fast = false): void {
    const v = voice as MidiVoice;
    if (!this.voices.has(v) || v.state === 'done') return;
    const now = this.now();
    const t = Math.max(time ?? now, now);
    if (t >= v.offAt) return; // lịch muộn hơn lịch cũ: bỏ qua (MIDI không có "nhả nhanh")
    v.offAt = t;
    if (v.state === 'queued' && t <= v.start) {
      // Chưa gửi note-on: huỷ hẳn, đàn không nghe thấy gì.
      this.finish(v);
      return;
    }
    this.wake();
  }

  /** Nhả mọi nốt của sink (mọi kênh) rồi gửi CC123 (All Notes Off) trên kênh chính và mọi kênh đã dùng. */
  releaseAll(time?: number, fast = false): void {
    const now = this.now();
    const t = Math.max(time ?? now, now);
    for (const v of [...this.voices]) this.release(v, t, fast);
    if (this.service.output) {
      for (const ch of new Set([this.channel, ...this.usedChannels])) this.raw.push({ time: t, bytes: [0xb0 | ch, 123, 0] });
    }
    this.wake();
  }

  /** (nội bộ, MidiChannelSink) Nhả mọi nốt của một kênh rồi gửi CC123 trên kênh đó. */
  releaseChannel(channel: number, time?: number, fast = false): void {
    const now = this.now();
    const t = Math.max(time ?? now, now);
    for (const v of [...this.voices]) if (v.channel === channel) this.release(v, t, fast);
    if (this.service.output) this.raw.push({ time: t, bytes: [0xb0 | channel, 123, 0] });
    this.wake();
  }

  /** Dừng hẳn: nhả mọi nốt và gửi ngay mọi note-off còn treo. */
  dispose(): void {
    if (this.disposed) return;
    this.releaseAll();
    this.flush(true);
    this.disposed = true;
    this.stopTimer();
  }

  // ───────── nội bộ ─────────

  private finish(v: MidiVoice): void {
    v.state = 'done';
    v.ended = true;
    this.voices.delete(v);
    if (this.owner.get(key(v)) === v) this.owner.delete(key(v));
  }

  /** Có việc mới: gộp mọi lệnh trong lượt JS hiện tại vào một lần flush, và bật timer. */
  private wake(): void {
    if (!this.flushQueued) {
      this.flushQueued = true;
      queueMicrotask(() => {
        this.flushQueued = false;
        this.flush(false);
      });
    }
    if (this.timer === null && !this.disposed) this.timer = setInterval(() => this.flush(false, true), TICK_MS);
  }

  private stopTimer(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * Chuyển các sự kiện tới giờ (trong cửa sổ `ahead`) cho MidiService; `all` = chuyển hết ngay.
   * `fromTimer`: lần gọi từ timer, dùng để đo độ trễ timer.
   */
  private flush(all: boolean, fromTimer = false): void {
    const now = this.now();
    if (fromTimer && this.scheduled) {
      // Timer bị trình duyệt làm chậm (tab ẩn) → nới cửa sổ gửi trước để nốt không bị dồn cục.
      if (this.lastFlushAt >= 0) {
        const gap = now - this.lastFlushAt;
        this.ahead = Math.min(MAX_SEND_AHEAD, Math.max(SEND_AHEAD, gap * 1.5 + 0.02));
      }
      this.lastFlushAt = now;
    }
    const horizon = all ? Infinity : now + this.ahead;

    const due: Due[] = [];
    for (const v of this.voices) {
      if (v.state === 'queued' && v.start <= horizon) due.push({ time: v.start, order: 2, voice: v });
      if (v.offAt <= horizon) due.push({ time: Math.max(v.offAt, v.start), order: 0, voice: v });
    }
    if (this.raw.length) {
      const keep: RawEvent[] = [];
      for (const r of this.raw) {
        if (r.time <= horizon) due.push({ time: r.time, order: 1, raw: r });
        else keep.push(r);
      }
      this.raw = keep;
    }
    due.sort((a, b) => a.time - b.time || a.order - b.order);

    for (const d of due) {
      if (d.raw) {
        this.out(d.raw.bytes, d.time);
        continue;
      }
      const v = d.voice!;
      if (d.order === 2) {
        if (v.state !== 'queued') continue; // đã huỷ trong cùng lượt
        const prev = this.owner.get(key(v));
        if (prev && prev !== v) {
          // Cùng cao độ (cùng kênh) còn đang kêu: nhả nó ngay trước nốt mới.
          this.out([0x80 | prev.channel, prev.midi, 0], d.time);
          this.finish(prev);
        }
        this.out([0x90 | v.channel, v.midi, v.velocity], d.time);
        v.state = 'on';
        this.owner.set(key(v), v);
      } else {
        if (v.state === 'done') continue;
        if (v.state === 'on' && this.owner.get(key(v)) === v) this.out([0x80 | v.channel, v.midi, 0], d.time);
        this.finish(v);
      }
    }

    // Hết việc thì tắt timer (nốt đang giữ chưa có lịch nhả vẫn cần timer để gửi note-off sau này).
    if (!this.voices.size && !this.raw.length) {
      this.stopTimer();
      this.lastFlushAt = -1;
    }
  }

  private out(bytes: number[], time: number): void {
    const service = this.service;
    if (!service.output) return;
    if (canSchedule(service) && time > this.now()) service.sendAt(bytes, time * 1000);
    else service.send(bytes);
  }
}
