// Phần chung của các "động cơ" phát tiếng (mẫu âm, tổng hợp, trống). Một động cơ không giữ đầu ra riêng:
// mỗi tiếng được nối vào `dest` do người gọi đưa (dải kênh của một bè trong InstrumentRack, hoặc master khi dựng WAV),
// nên cùng một động cơ phục vụ nhiều bè và chạy được cả trên AudioContext (Tone / gốc) lẫn OfflineAudioContext.
//
// Ngữ nghĩa nhả giống PianoSampler: lịch nhả sớm hơn thay lịch cũ, muộn hơn bị bỏ qua (trừ khi chuyển sang nhả
// nhanh); nhả trước lúc bắt đầu = huỷ (không kêu). Đường bao âm lượng chỉ dùng setValueAtTime / setTargetAtTime
// nên cancelScheduledValues(t) + setTargetAtTime(0, t) luôn liền mạch (không "bụp").

import type { Voice } from '../types';

/** Nhả nhanh khi tua/tạm dừng/tắt bè: đủ ngắn để im ngay mà không gây tiếng bụp. */
export const FAST_RELEASE_TAU = 0.015;

export interface EngineVoice extends Voice {
  ended: boolean;
}

export interface InstrumentEngine {
  /** Phát một tiếng vào `dest` lúc `time` (giờ của ctx). null = không phát được. */
  start(dest: AudioNode, midi: number, velocity: number, time: number): EngineVoice | null;
  release(voice: EngineVoice, time: number, fast: boolean): void;
  /** Nhả mọi tiếng đang kêu của động cơ. */
  releaseAll(time: number, fast: boolean): void;
}

/** Các nút của một tiếng do `build` dựng. */
export interface BuiltVoice {
  /** Gain đường bao (đầu ra của tiếng, đã nối vào dest). */
  env: GainNode;
  /** Mọi nguồn phải stop khi nhả; sources[0] báo hết tiếng (onended). */
  sources: AudioScheduledSourceNode[];
  /** Hằng số thời gian nhả bình thường (giây). */
  releaseTau: number;
  /** Tiếng gõ tự tắt (trống, không sustain): nhả thường bị bỏ qua, chỉ nhả nhanh / huỷ có tác dụng. */
  oneShot?: boolean;
  /** Các nút phụ cần ngắt khi hết tiếng. */
  extra?: AudioNode[];
}

interface NodeVoice extends EngineVoice {
  midi: number;
  start: number;
  built: BuiltVoice;
  releaseAt: number;
  fastRelease: boolean;
}

export abstract class NodeEngine implements InstrumentEngine {
  protected readonly voices = new Set<NodeVoice>();

  constructor(protected readonly ctx: BaseAudioContext) {}

  /** Dựng các nút của một tiếng bắt đầu lúc `start` (đã lên lịch start cho nguồn) và nối vào dest. */
  protected abstract build(dest: AudioNode, midi: number, velocity: number, start: number): BuiltVoice | null;

  start(dest: AudioNode, midi: number, velocity: number, time: number): EngineVoice | null {
    const now = this.ctx.currentTime;
    const start = Math.max(Number.isFinite(time) ? time : now, now);
    const vel = Math.max(0, Math.min(1, Number.isFinite(velocity) ? velocity : 0.75));
    let built: BuiltVoice | null;
    try {
      built = this.build(dest, midi, vel, start);
    } catch {
      return null;
    }
    if (!built || !built.sources.length) return null;
    const voice: NodeVoice = { midi, start, ended: false, built, releaseAt: Infinity, fastRelease: false };
    built.sources[0].onended = () => {
      voice.ended = true;
      built.env.disconnect();
      for (const n of built.extra ?? []) n.disconnect();
      this.voices.delete(voice);
    };
    this.voices.add(voice);
    return voice;
  }

  release(voice: EngineVoice, time: number, fast: boolean): void {
    const v = voice as NodeVoice;
    if (v.ended || !this.voices.has(v)) return;
    const now = this.ctx.currentTime;
    const t = Math.max(Number.isFinite(time) ? time : now, now);
    if (t >= v.releaseAt && (!fast || v.fastRelease)) return;
    // Tiếng gõ: nhả thường sau lúc bắt đầu không làm gì (để tiếng tự tắt); trước lúc bắt đầu thì vẫn huỷ.
    if (v.built.oneShot && !fast && t > v.start) return;
    const tau = fast ? FAST_RELEASE_TAU : v.built.releaseTau;
    v.releaseAt = t;
    v.fastRelease = fast;
    const gain = v.built.env.gain;
    gain.cancelScheduledValues(t);
    gain.setTargetAtTime(0, t, tau);
    const stopAt = Math.max(t, v.start) + tau * 8;
    for (const s of v.built.sources) {
      try {
        s.stop(stopAt);
      } catch {
        // đã dừng
      }
    }
  }

  releaseAll(time: number, fast: boolean): void {
    for (const v of [...this.voices]) this.release(v, time, fast);
  }
}

/** Tần số (Hz) của nốt midi. */
export function midiFreq(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();

/** 1 giây tiếng ồn trắng (mono), dùng chung theo ctx. */
export function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  let buf = noiseCache.get(ctx);
  if (!buf) {
    buf = ctx.createBuffer(1, Math.round(ctx.sampleRate), ctx.sampleRate);
    const d = buf.getChannelData(0);
    let seed = 22222;
    for (let i = 0; i < d.length; i++) {
      // LCG cố định: tiếng ồn giống nhau mỗi lần (WAV dựng lại ra y hệt).
      seed = (seed * 1664525 + 1013904223) >>> 0;
      d[i] = seed / 2147483648 - 1;
    }
    noiseCache.set(ctx, buf);
  }
  return buf;
}
