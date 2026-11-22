// Giá nhạc cụ cho các bè đệm của chế độ Sáng tác.
//
// - Mỗi bè (partId) có một dải kênh: GainNode (âm lượng, tắt tiếng) → StereoPannerNode → master → destination.
// - Mỗi nhạc cụ (InstrumentId) có một động cơ dùng chung cho mọi bè chơi nhạc cụ đó; sinkFor(partId, instrument)
//   trả về một VoiceSink (cùng giao diện Player dùng cho piano) nối động cơ vào dải kênh của bè.
// - Mẫu âm nạp lười: lần đầu bè cần nhạc cụ (ensure / sinkFor). Trong lúc nạp, sink.loaded = false → Player giữ
//   vị trí chờ như với piano. Nạp lỗi hoặc quá LOAD_TIMEOUT → chuyển sang tổng hợp (loaded = true, usingFallback);
//   nếu mẫu về muộn thì đổi sang mẫu cho các nốt sau.
// - 'piano': dùng lại bộ mẫu Salamander của PianoSampler truyền vào (không tải lại); không có thì tự tải từ
//   /samples/salamander/.
//
// Đồng hồ: giờ của `ctx` (với Tone: giờ AudioContext chung với PianoSampler và tiếng tíc).

import * as Tone from 'tone';
import type { InstrumentId } from '../compose/types';
import { INSTRUMENTS } from './instruments/catalog';
import type { EngineVoice, InstrumentEngine } from './instruments/engine';
import { createEngine, salamanderBankFrom } from './instruments/index';
import { loadBank, type Bank } from './instruments/sampled';
import type { PartMix, Voice, VoiceSink } from './types';

/** Chờ mẫu âm tối đa chừng này rồi tạm phát bằng tiếng tổng hợp (ms). */
const LOAD_TIMEOUT = 15000;
/** Đang tổng hợp dự phòng: thử nạp lại mẫu không dày hơn chừng này (ms). */
const RETRY_MS = 30000;
const DEFAULT_MIX: PartMix = { volume: 0.8, pan: 0, muted: false };

export interface InstrumentRackOptions {
  /** PianoSampler (hoặc VoiceSink bất kỳ có `ready`) đang dùng: bè 'piano' dùng lại bộ mẫu của nó. */
  piano?: unknown;
  /** Ghi đè URL gốc mẫu FluidR3 (vd. bản chép offline '/samples/fluidr3/'), phải có dạng '<gm>-mp3/<Nốt>.mp3'. */
  sampleBaseUrl?: string;
  loadTimeoutMs?: number;
}

type LoadState = 'idle' | 'loading' | 'ready' | 'fallback';

interface Strip {
  gain: GainNode;
  pan: StereoPannerNode;
  mix: PartMix;
}

/** Độ trễ ra loa của một AudioContext (Tone / standardized-audio-context / gốc). */
export function contextOutputLatency(ctx: BaseAudioContext): number {
  const raw = ctx as unknown as { _nativeAudioContext?: AudioContext; outputLatency?: number; baseLatency?: number };
  const native = raw._nativeAudioContext;
  const out = native?.outputLatency ?? raw.outputLatency;
  if (typeof out === 'number' && out > 0 && Number.isFinite(out)) return out;
  const base = native?.baseLatency ?? raw.baseLatency;
  return typeof base === 'number' && Number.isFinite(base) ? base : 0;
}

/** VoiceSink của một bè: phát qua động cơ của nhạc cụ, ra dải kênh của bè. */
class PartSink implements VoiceSink {
  readonly voices = new Set<EngineVoice>();
  /** Động cơ đã phát từng tiếng (động cơ có thể đổi khi mẫu về muộn). */
  private readonly engineOf = new WeakMap<EngineVoice, InstrumentEngine>();

  constructor(
    private readonly rack: InstrumentRack,
    readonly partId: string,
    readonly instrument: InstrumentId,
    private readonly input: AudioNode,
  ) {}

  get loaded(): boolean {
    return this.rack.loaded(this.instrument);
  }
  now(): number {
    return this.rack.ctx.currentTime;
  }
  outputLatency(): number {
    return this.rack.outputLatency();
  }
  unlock(): void {
    this.rack.unlock();
  }
  play(midi: number, velocity: number, time?: number): Voice | null {
    const engine = this.rack.engine(this.instrument);
    if (!engine) return null;
    const v = engine.start(this.input, midi, velocity, time ?? this.now());
    if (!v) return null;
    this.engineOf.set(v, engine);
    this.voices.add(v);
    if (this.voices.size > 96) for (const x of this.voices) if (x.ended) this.voices.delete(x);
    return v;
  }
  release(voice: Voice, time?: number, fast = false): void {
    const v = voice as EngineVoice;
    const engine = this.engineOf.get(v);
    if (!engine) return;
    engine.release(v, time ?? this.now(), fast);
  }
  releaseAll(time?: number, fast = false): void {
    for (const v of this.voices) this.release(v, time, fast);
    this.voices.clear();
  }
}

export class InstrumentRack {
  readonly ctx: BaseAudioContext;
  private readonly master: GainNode;
  private readonly opts: InstrumentRackOptions;
  private readonly strips = new Map<string, Strip>();
  private readonly sinks = new Map<string, PartSink>();
  private readonly engines = new Map<InstrumentId, InstrumentEngine>();
  private readonly banks = new Map<InstrumentId, Bank>();
  private readonly state = new Map<InstrumentId, LoadState>();
  private readonly pending = new Map<InstrumentId, Promise<void>>();
  private readonly lastTry = new Map<InstrumentId, number>();
  private readonly listeners = new Set<() => void>();
  private disposed = false;

  /**
   * `ctx` và `destination` phải cùng một ngữ cảnh. Với Tone (PianoSampler, tiếng tíc) dùng InstrumentRack.forTone().
   */
  constructor(ctx: BaseAudioContext, destination: AudioNode, opts: InstrumentRackOptions = {}) {
    this.ctx = ctx;
    this.opts = opts;
    this.master = ctx.createGain();
    this.master.gain.value = 1;
    this.master.connect(destination);
  }

  /** Giá nhạc cụ trên AudioContext của Tone, ra Tone.getDestination() (cùng đường với PianoSampler). */
  static forTone(opts: InstrumentRackOptions = {}): InstrumentRack {
    const tctx = Tone.getContext();
    const out = tctx.createGain();
    Tone.connect(out, Tone.getDestination());
    return new InstrumentRack(tctx.rawContext as unknown as BaseAudioContext, out as unknown as AudioNode, opts);
  }

  /** Âm lượng tổng của mọi bè đệm (0..1+). */
  setMasterVolume(volume: number): void {
    this.master.gain.setTargetAtTime(Math.max(0, volume), this.ctx.currentTime, 0.02);
  }

  /** Đã sẵn sàng phát (mẫu đã nạp, hoặc đã chuyển sang tổng hợp). Trống luôn sẵn sàng. */
  loaded(instrument: InstrumentId): boolean {
    const s = this.state.get(instrument);
    if (s === 'ready' || s === 'fallback') return true;
    if (!INSTRUMENTS[instrument]?.sampled) return true;
    if (s === undefined || s === 'idle') void this.ensure(instrument);
    return false;
  }

  /** Đang phát bằng tiếng tổng hợp vì không nạp được mẫu. */
  usingFallback(instrument: InstrumentId): boolean {
    return this.state.get(instrument) === 'fallback';
  }

  /** Nạp mẫu của nhạc cụ (một lần). Luôn resolve (lỗi → tổng hợp). */
  ensure(instrument: InstrumentId): Promise<void> {
    const def = INSTRUMENTS[instrument];
    if (!def?.sampled) {
      this.state.set(instrument, 'ready');
      return Promise.resolve();
    }
    const s = this.state.get(instrument);
    if (s === 'ready') return Promise.resolve();
    const p = this.pending.get(instrument);
    if (p) return p;
    // Đang tổng hợp dự phòng: thử nạp lại ở nền (mạng có lại) mà KHÔNG quay về trạng thái chờ.
    const retry = s === 'fallback';
    if (retry && performance.now() - (this.lastTry.get(instrument) ?? 0) < RETRY_MS) return Promise.resolve();
    this.lastTry.set(instrument, performance.now());
    if (!retry) this.state.set(instrument, 'loading');
    const src = def.sampled;
    const job = (async (): Promise<Bank | null> => {
      if (instrument === 'piano') {
        const piano = this.opts.piano as { ready?: Promise<unknown> } | undefined;
        if (piano?.ready) {
          try {
            await piano.ready;
          } catch {
            // PianoSampler nạp lỗi → tự tải bên dưới
          }
          const b = salamanderBankFrom(piano);
          if (b) return b;
        }
        return loadBank(src, this.ctx);
      }
      return loadBank(src, this.ctx, this.opts.sampleBaseUrl ?? src.baseUrl);
    })();

    const timeout = new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), this.opts.loadTimeoutMs ?? LOAD_TIMEOUT));
    const done = Promise.race([job.catch(() => null), timeout]).then((res) => {
      if (this.disposed) return;
      if (res && res !== 'timeout') {
        this.useBank(instrument, res);
      } else {
        if (!retry) {
          this.state.set(instrument, 'fallback');
          this.engines.delete(instrument);
          this.emit();
        }
        // Mẫu về muộn: đổi sang mẫu cho các nốt sau.
        if (res === 'timeout') job.then((b) => b && !this.disposed && this.useBank(instrument, b)).catch(() => {});
      }
    });
    const tracked = done.finally(() => this.pending.delete(instrument));
    this.pending.set(instrument, tracked);
    return tracked;
  }

  /** Bộ mẫu đã nạp của nhạc cụ (để renderToWav dùng lại); null nếu chưa có / đang tổng hợp. */
  bank(instrument: InstrumentId): Bank | null {
    return this.banks.get(instrument) ?? null;
  }

  /** Động cơ hiện tại của nhạc cụ (mẫu nếu đã nạp, không thì tổng hợp). */
  engine(instrument: InstrumentId): InstrumentEngine | null {
    if (this.disposed) return null;
    let e = this.engines.get(instrument);
    if (!e) {
      e = createEngine(this.ctx, instrument, this.banks.get(instrument) ?? null);
      this.engines.set(instrument, e);
    }
    return e;
  }

  /**
   * VoiceSink cho một bè. Gọi lại với nhạc cụ khác → sink mới (tiếng của sink cũ nhả nhanh). Bắt đầu nạp mẫu nếu cần.
   */
  sinkFor(partId: string, instrument: InstrumentId): VoiceSink {
    const old = this.sinks.get(partId);
    if (old && old.instrument === instrument) return old;
    old?.releaseAll(undefined, true);
    const sink = new PartSink(this, partId, instrument, this.strip(partId).gain);
    this.sinks.set(partId, sink);
    void this.ensure(instrument);
    return sink;
  }

  /** Âm lượng (0..1), pan (−1..1), tắt tiếng của một bè (thay đổi êm, không bụp). */
  setPartMix(partId: string, mix: Partial<PartMix>): void {
    const s = this.strip(partId);
    s.mix = { ...s.mix, ...mix };
    const t = this.ctx.currentTime;
    const vol = s.mix.muted ? 0 : Math.max(0, Math.min(1.5, s.mix.volume));
    s.gain.gain.setTargetAtTime(vol, t, 0.015);
    s.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, s.mix.pan || 0)), t, 0.015);
  }

  getPartMix(partId: string): PartMix {
    return { ...(this.strips.get(partId)?.mix ?? DEFAULT_MIX) };
  }

  /** Nhả mọi tiếng của một bè. */
  releasePart(partId: string, time?: number, fast = false): void {
    this.sinks.get(partId)?.releaseAll(time, fast);
  }

  /** Bỏ một bè (bè bị xoá): nhả nhanh, ngắt dải kênh. */
  removePart(partId: string): void {
    this.sinks.get(partId)?.releaseAll(undefined, true);
    this.sinks.delete(partId);
    const s = this.strips.get(partId);
    if (s) {
      const g = s.gain;
      const p = s.pan;
      setTimeout(() => {
        g.disconnect();
        p.disconnect();
      }, 200);
      this.strips.delete(partId);
    }
  }

  releaseAll(time?: number, fast = false): void {
    for (const s of this.sinks.values()) s.releaseAll(time, fast);
  }

  /** Gọi khi trạng thái nạp mẫu đổi (UI hiện "đang nạp…" / "tiếng tổng hợp"). Trả về hàm huỷ. */
  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  outputLatency(): number {
    const p = this.opts.piano as { outputLatency?: () => number } | undefined;
    if (p && typeof p.outputLatency === 'function') return p.outputLatency();
    return contextOutputLatency(this.ctx);
  }

  unlock(): void {
    const p = this.opts.piano as { unlock?: () => void } | undefined;
    if (p && typeof p.unlock === 'function') return p.unlock();
    const c = this.ctx as unknown as { state?: string; resume?: () => Promise<void> };
    if (c.state === 'suspended' && typeof c.resume === 'function') void c.resume().catch(() => {});
  }

  dispose(): void {
    this.releaseAll(undefined, true);
    this.disposed = true;
    this.sinks.clear();
    this.engines.clear();
    setTimeout(() => {
      for (const s of this.strips.values()) {
        s.gain.disconnect();
        s.pan.disconnect();
      }
      this.strips.clear();
      this.master.disconnect();
    }, 200);
    this.listeners.clear();
  }

  // ───────── nội bộ ─────────

  private useBank(instrument: InstrumentId, bank: Bank): void {
    this.banks.set(instrument, bank);
    this.engines.delete(instrument); // tiếng đang kêu vẫn do động cơ cũ nhả (PartSink nhớ động cơ từng tiếng)
    this.state.set(instrument, 'ready');
    this.emit();
  }

  private strip(partId: string): Strip {
    let s = this.strips.get(partId);
    if (!s) {
      const gain = this.ctx.createGain();
      const pan = this.ctx.createStereoPanner();
      gain.gain.value = DEFAULT_MIX.volume;
      gain.connect(pan);
      pan.connect(this.master);
      s = { gain, pan, mix: { ...DEFAULT_MIX } };
      this.strips.set(partId, s);
    }
    return s;
  }

  private emit(): void {
    for (const cb of this.listeners) cb();
  }
}
