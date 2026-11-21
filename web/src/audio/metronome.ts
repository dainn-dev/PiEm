// Máy đếm nhịp (gõ nhịp).
//
// Hai chế độ:
// - "Theo bài": tiếng tíc theo từng phách của bài (số chỉ nhịp + thời điểm từng ô nhịp trong Song.measures).
//   Player lên lịch tíc cùng bộ lập lịch với nốt nhạc (cùng mốc đồng hồ, cùng xử lý tốc độ / lặp A–B / tua),
//   nên tíc luôn khớp tiếng đàn. Lưới phách: beatGrid().
// - "Tự do": nhịp cố định theo BPM (FreeMetronome), chạy độc lập với bài — tự tập với đàn thật.
//
// Tiếng tíc tổng hợp bằng Web Audio (không cần file âm thanh), cùng AudioContext với tiếng đàn (Tone) → cùng độ trễ
// ra loa với tiếng đàn. Phách đầu ô nhịp cao và to hơn; nhịp ghép (6/8, 9/8, 12/8) nhấn nhẹ đầu mỗi nhóm 3.

import * as Tone from 'tone';
import type { SongMeasure } from '../core/song';

/** 0 = phách đầu ô nhịp (mạnh), 1 = phách thường, 2 = phách nhấn phụ (đầu nhóm 3 của nhịp ghép). */
export type BeatKind = 0 | 1 | 2;

export interface BeatGrid {
  /** Thời điểm từng phách (giây trong bài, tăng dần). */
  times: Float64Array;
  /** Độ dài phách (giây trong bài). */
  lens: Float64Array;
  kinds: Uint8Array;
  /** Phách thứ mấy trong ô nhịp (0-based). */
  beat: Uint8Array;
  /** Số phách của ô nhịp chứa phách này (tử số của số chỉ nhịp). */
  bar: Uint8Array;
  /** Mẫu số của số chỉ nhịp (4 trong 3/4, 8 trong 6/8). */
  unit: Uint8Array;
}

export const EMPTY_GRID: BeatGrid = {
  times: new Float64Array(0),
  lens: new Float64Array(0),
  kinds: new Uint8Array(0),
  beat: new Uint8Array(0),
  bar: new Uint8Array(0),
  unit: new Uint8Array(0),
};

/** Loại phách thứ k trong ô nhịp `beats`/`beatType`. */
export function beatKind(k: number, beats: number, beatType: number): BeatKind {
  if (k === 0) return 0;
  const compound = beatType >= 8 && beats > 3 && beats % 3 === 0;
  return compound && k % 3 === 0 ? 2 : 1;
}

/**
 * Lưới phách của bài từ các ô nhịp (thứ tự phát). Mỗi ô chia đều thành `beats` phách (tempo đổi giữa ô là hiếm).
 * Ô đầu ngắn hơn số chỉ nhịp (ô lấy đà) → độ dài phách lấy theo ô kế tiếp, các phách tính lùi từ cuối ô
 * (lấy đà 1 phách của 4/4 là phách 4, không phải phách mạnh).
 */
export function beatGrid(measures: readonly SongMeasure[] | undefined, duration: number): BeatGrid {
  if (!measures?.length) return EMPTY_GRID;
  const times: number[] = [];
  const lens: number[] = [];
  const kinds: number[] = [];
  const beatIdx: number[] = [];
  const bars: number[] = [];
  const units: number[] = [];
  const push = (t: number, len: number, k: number, beats: number, beatType: number) => {
    if (!(t >= -1e-6 && t < duration - 1e-6 && len > 0)) return;
    times.push(Math.max(0, t));
    lens.push(len);
    kinds.push(beatKind(k, beats, beatType));
    beatIdx.push(k);
    bars.push(beats);
    units.push(beatType);
  };
  for (let i = 0; i < measures.length; i++) {
    const m = measures[i];
    const beats = Math.max(1, Math.min(32, Math.round(m.beats) || 4));
    const beatType = m.beatType || 4;
    const dur = m.end - m.start;
    if (!(dur > 0)) continue;
    const next = measures[i + 1];
    if (i === 0 && next && next.end > next.start) {
      const nextBeats = Math.max(1, Math.round(next.beats) || 4);
      const nextLen = (next.end - next.start) / nextBeats;
      if (nextBeats === beats && dur < nextLen * beats * 0.95) {
        const n = Math.max(1, Math.min(beats - 1, Math.round(dur / nextLen)));
        for (let j = 0; j < n; j++) push(m.end - (n - j) * nextLen, nextLen, beats - n + j, beats, beatType);
        continue;
      }
    }
    const len = dur / beats;
    for (let k = 0; k < beats; k++) push(m.start + k * len, len, k, beats, beatType);
  }
  return {
    times: Float64Array.from(times),
    lens: Float64Array.from(lens),
    kinds: Uint8Array.from(kinds),
    beat: Uint8Array.from(beatIdx),
    bar: Uint8Array.from(bars),
    unit: Uint8Array.from(units),
  };
}

/** Phách đang kêu tại vị trí t (giây trong bài): chỉ số trong lưới, hoặc -1. */
export function beatIndexAt(grid: BeatGrid, t: number): number {
  const { times, lens } = grid;
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  const i = lo - 1;
  return i >= 0 && t < times[i] + lens[i] ? i : -1;
}

// ───────────────────────── tiếng tíc ─────────────────────────

/** Nơi Player gửi tiếng tíc; `time` theo đồng hồ của sink đang phát bài (Player tự quy đổi). */
export interface ClickSink {
  play(time: number, kind: BeatKind): void;
  /** Huỷ các tíc đã lên lịch mà chưa kêu (dừng / tua / đổi đầu ra). */
  cancel(): void;
}

export type ClickVolume = 'low' | 'mid' | 'high';
const VOLUME: Record<ClickVolume, number> = { low: 0.25, mid: 0.5, high: 0.9 };
/**
 * Tần số (Hz) và độ lớn tương đối theo loại phách. Tần số nằm đúng giữa hai phím đàn (lệch 50 cent): khi nghe qua micro,
 * tiếng tíc (và các bồi âm lẻ của sóng tam giác — cũng rơi giữa hai phím) không bị nhận nhầm thành nốt.
 */
const VOICE: Record<BeatKind, [number, number]> = { 0: [1811.6, 1], 1: [1281.0, 0.62], 2: [1523.3, 0.8] };

/** Tiếng tíc ngắn (sóng tam giác, tắt nhanh ~60 ms) trên AudioContext của Tone (cùng ngữ cảnh với tiếng đàn). */
export class ClickSound {
  volume: ClickVolume = 'mid';
  private readonly ctx = Tone.getContext();
  private readonly out = this.ctx.createGain();
  private pending: { gain: GainNode; at: number }[] = [];

  constructor() {
    Tone.connect(this.out, Tone.getDestination());
  }

  /** Giờ AudioContext (giây). */
  now(): number {
    return this.ctx.currentTime;
  }

  play(time: number, kind: BeatKind): void {
    const ctx = this.ctx;
    const t = Math.max(time, ctx.currentTime);
    const [freq, level] = VOICE[kind];
    const osc = ctx.createOscillator();
    const gain = ctx.createGain() as unknown as GainNode;
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, level * VOLUME[this.volume]), t + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    osc.connect(gain as never);
    gain.connect(this.out as never);
    osc.start(t);
    osc.stop(t + 0.07);
    const entry = { gain, at: t };
    this.pending.push(entry);
    osc.onended = () => {
      gain.disconnect();
      this.pending = this.pending.filter((p) => p !== entry);
    };
  }

  /** Tắt tiếng mọi tíc chưa kêu. */
  cancel(): void {
    const now = this.ctx.currentTime;
    for (const p of this.pending) if (p.at > now) p.gain.disconnect();
    this.pending = this.pending.filter((p) => p.at <= now);
  }
}

// ───────────────────────── máy đếm nhịp tự do ─────────────────────────

const TICK_MS = 25;
const LOOKAHEAD = 0.15;
export const MIN_BPM = 30;
export const MAX_BPM = 260;

export interface BeatState {
  /** Phách thứ mấy trong ô (0-based). */
  beat: number;
  beats: number;
  kind: BeatKind;
  /** Đang đếm vào (trước khi bài bắt đầu). */
  countIn?: boolean;
}

/** Nhịp cố định theo BPM (một tíc mỗi phách của số chỉ nhịp), lên lịch trước như Player. */
export class FreeMetronome {
  private _bpm = 100;
  private _beats = 4;
  private _beatType = 4;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** Mốc: phách số n0 kêu lúc t0 (giờ AudioContext). */
  private t0 = 0;
  private n0 = 0;
  /** Phách kế tiếp chưa lên lịch. */
  private next = 0;
  /** Phách đầu ô nhịp hiện tại (đổi số chỉ nhịp → ô mới bắt đầu ở phách kế tiếp). */
  private barStart = 0;

  constructor(
    private readonly click: ClickSound,
    private readonly latency: () => number,
  ) {}

  get running(): boolean {
    return this.timer !== null;
  }
  get bpm(): number {
    return this._bpm;
  }

  start(): void {
    if (this.timer) return;
    this.t0 = this.click.now() + 0.08;
    this.n0 = this.next = this.barStart = 0;
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.click.cancel();
  }

  setBpm(bpm: number): void {
    const b = Math.round(Math.min(MAX_BPM, Math.max(MIN_BPM, bpm)));
    if (b === this._bpm) return;
    // Đổi nhịp từ phách chưa lên lịch: các phách đã lên lịch giữ nguyên.
    if (this.timer) {
      this.t0 = this.beatTime(this.next);
      this.n0 = this.next;
    }
    this._bpm = b;
  }

  setMeter(beats: number, beatType: number): void {
    if (beats === this._beats && beatType === this._beatType) return;
    this._beats = beats;
    this._beatType = beatType;
    this.barStart = this.next;
  }

  /** Phách đang được nghe. */
  current(): BeatState | null {
    if (!this.timer) return null;
    const heard = this.click.now() - this.latency();
    if (heard < this.t0) return null;
    const i = this.n0 + Math.floor((heard - this.t0) / this.beatLen());
    const beat = (((i - this.barStart) % this._beats) + this._beats) % this._beats;
    return { beat, beats: this._beats, kind: beatKind(beat, this._beats, this._beatType) };
  }

  private beatLen(): number {
    return 60 / this._bpm;
  }

  private beatTime(i: number): number {
    return this.t0 + (i - this.n0) * this.beatLen();
  }

  private tick(): void {
    const horizon = this.click.now() + LOOKAHEAD;
    // Timer bị trình duyệt làm chậm (tab ẩn): bỏ các phách đã trễ thay vì kêu dồn.
    while (this.beatTime(this.next) < this.click.now() - 0.05) this.next++;
    while (this.beatTime(this.next) < horizon) {
      const k = (((this.next - this.barStart) % this._beats) + this._beats) % this._beats;
      this.click.play(this.beatTime(this.next), beatKind(k, this._beats, this._beatType));
      this.next++;
    }
  }
}

/** Tap tempo: BPM từ khoảng cách giữa các lần gõ gần nhất (bỏ chuỗi cũ nếu ngừng gõ quá 2 s). */
export class TapTempo {
  private taps: number[] = [];

  tap(now = performance.now()): number | null {
    const last = this.taps[this.taps.length - 1];
    if (last !== undefined && now - last > 2000) this.taps = [];
    this.taps.push(now);
    if (this.taps.length > 5) this.taps.shift();
    if (this.taps.length < 2) return null;
    const span = (this.taps[this.taps.length - 1] - this.taps[0]) / (this.taps.length - 1);
    return Math.round(Math.min(MAX_BPM, Math.max(MIN_BPM, 60000 / span)));
  }
}
