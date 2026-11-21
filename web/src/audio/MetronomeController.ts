// Trạng thái gõ nhịp cho UI: cài đặt (lưu localStorage), áp vào Player (theo bài + đếm vào) và FreeMetronome (tự do).

import { ClickSound, FreeMetronome, TapTempo, type BeatState, type ClickVolume, MIN_BPM, MAX_BPM } from './metronome';
import type { Player } from './Player';
import type { VoiceSink } from './types';

export type MetronomeMode = 'song' | 'free';

export interface MetronomeSettings {
  enabled: boolean;
  /** Người dùng chọn; bài không có ô nhịp → thực tế chạy "tự do" (xem effectiveMode). */
  mode: MetronomeMode;
  bpm: number;
  beats: number;
  beatType: number;
  volume: ClickVolume;
  /** Đếm vào một ô nhịp khi bấm Phát. */
  countIn: boolean;
}

/** Số chỉ nhịp cho chế độ tự do. */
export const METERS: readonly [number, number][] = [
  [2, 4],
  [3, 4],
  [4, 4],
  [6, 8],
];

const KEY = 'piem.metronome';
const DEFAULTS: MetronomeSettings = { enabled: false, mode: 'song', bpm: 100, beats: 4, beatType: 4, volume: 'mid', countIn: false };

function load(): MetronomeSettings {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<MetronomeSettings> | null;
    if (!v) return { ...DEFAULTS };
    const s = { ...DEFAULTS, ...v, enabled: false }; // không tự kêu khi mở app
    s.bpm = Math.round(Math.min(MAX_BPM, Math.max(MIN_BPM, Number(s.bpm) || DEFAULTS.bpm)));
    if (!METERS.some(([b, t]) => b === s.beats && t === s.beatType)) [s.beats, s.beatType] = [4, 4];
    if (!['low', 'mid', 'high'].includes(s.volume)) s.volume = 'mid';
    if (s.mode !== 'song' && s.mode !== 'free') s.mode = 'song';
    return s;
  } catch {
    return { ...DEFAULTS };
  }
}

export class MetronomeController {
  private s: MetronomeSettings = load();
  private readonly songClick = new ClickSound();
  private readonly freeClick = new ClickSound();
  private readonly free: FreeMetronome;
  private readonly tapper = new TapTempo();
  private readonly listeners = new Set<() => void>();
  private readonly offPlayer: () => void;

  constructor(
    private readonly player: Player,
    /** Tiếng đàn trên máy (AudioContext): độ trễ ra loa + mở khoá âm thanh. */
    private readonly audio: VoiceSink,
  ) {
    this.free = new FreeMetronome(this.freeClick, () => Math.max(0, audio.outputLatency() + player.latencyOffset));
    // Player lên lịch theo đồng hồ của đầu ra đang dùng (sampler, hoặc MIDI ra đàn) → quy đổi sang giờ AudioContext.
    player.setClickSink({
      play: (t, kind) => this.songClick.play(t - player.output.now() + this.songClick.now(), kind),
      cancel: () => this.songClick.cancel(),
    });
    // Đổi bài (có / không có ô nhịp) → chế độ thực tế có thể đổi.
    let song = player.song;
    this.offPlayer = player.onChange(() => {
      if (player.song === song) return;
      song = player.song;
      this.apply();
      this.emit();
    });
    this.apply();
  }

  get settings(): Readonly<MetronomeSettings> {
    return this.s;
  }

  /** Bài đang mở có lưới phách (có thể gõ theo bài). */
  get songAvailable(): boolean {
    return this.player.beats.times.length > 0;
  }

  /** Chế độ đang chạy thật: "theo bài" chỉ khi bài có ô nhịp. */
  get effectiveMode(): MetronomeMode {
    return this.s.mode === 'song' && this.songAvailable ? 'song' : 'free';
  }

  set(patch: Partial<MetronomeSettings>): void {
    const next = { ...this.s, ...patch };
    next.bpm = Math.round(Math.min(MAX_BPM, Math.max(MIN_BPM, next.bpm)));
    if (next.enabled && !this.s.enabled) this.audio.unlock(); // bật trong sự kiện bấm của người dùng
    this.s = next;
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // không lưu được thì thôi
    }
    this.apply();
    this.emit();
  }

  /** Gõ tay để đặt BPM (chế độ tự do). Trả về BPM mới, hoặc null nếu mới gõ một lần. */
  tap(): number | null {
    const bpm = this.tapper.tap();
    if (bpm !== null) this.set({ bpm });
    return bpm;
  }

  /** Phách đang được nghe (đếm vào / theo bài / tự do), cho đèn nhịp. Gọi mỗi frame được. */
  current(): BeatState | null {
    const fromPlayer = this.player.currentBeat();
    if (fromPlayer?.countIn) return fromPlayer;
    if (!this.s.enabled) return null;
    return this.effectiveMode === 'song' ? fromPlayer : this.free.current();
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  dispose(): void {
    this.offPlayer();
    this.free.stop();
    this.player.setClickSink(null);
    this.listeners.clear();
  }

  private apply(): void {
    const { enabled, volume, bpm, beats, beatType, countIn } = this.s;
    this.songClick.volume = this.freeClick.volume = volume;
    const songMode = this.effectiveMode === 'song';
    this.player.metronome = enabled && songMode;
    this.player.countIn = countIn;
    this.free.setBpm(bpm);
    this.free.setMeter(beats, beatType);
    if (enabled && !songMode) this.free.start();
    else this.free.stop();
  }

  private emit(): void {
    for (const cb of this.listeners) cb();
  }
}
