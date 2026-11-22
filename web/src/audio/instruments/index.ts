// Chọn động cơ cho một nhạc cụ + lấy lại bộ mẫu Salamander PianoSampler đã nạp.

import type { InstrumentId } from '../../compose/types';
import { INSTRUMENTS } from './catalog';
import { DrumEngine } from './drums';
import type { InstrumentEngine } from './engine';
import { bankFromBuffers, SampledEngine, type Bank } from './sampled';
import { SynthEngine } from './synth';

export { INSTRUMENTS, SAMPLE_CREDITS, FLUID_BASE_URL } from './catalog';
export { GM_DRUM_NAMES } from './drums';
export { loadBank, bankFromBuffers, type Bank, type Zone } from './sampled';
export type { InstrumentEngine, EngineVoice } from './engine';

/** Động cơ cho nhạc cụ: có bộ mẫu → phát mẫu; không → tổng hợp (trống luôn tổng hợp). */
export function createEngine(ctx: BaseAudioContext, instrument: InstrumentId, bank: Bank | null): InstrumentEngine {
  const def = INSTRUMENTS[instrument] ?? INSTRUMENTS.piano;
  if (instrument === 'drums' || (!def.synth && !def.sampled)) return new DrumEngine(ctx);
  if (bank && def.sampled) return new SampledEngine(ctx, bank, def.sampled);
  return new SynthEngine(ctx, def.synth ?? INSTRUMENTS.piano.synth!);
}

interface ToneBuffersLike {
  has(name: string | number): boolean;
  get(name: string | number): { get(): AudioBuffer | undefined };
}

/**
 * Bộ mẫu Salamander lấy thẳng từ một PianoSampler đã nạp (không tải / giải mã lại, không tốn thêm bộ nhớ).
 * PianoSampler giữ ToneAudioBuffers ở trường riêng `buffers` (khoá = midi) — đọc theo cấu trúc; nếu sau này
 * PianoSampler đổi cấu trúc thì trả null và người gọi tự tải lại từ /samples/salamander/.
 */
export function salamanderBankFrom(sampler: unknown): Bank | null {
  const s = sampler as { loaded?: boolean; buffers?: ToneBuffersLike } | null;
  if (!s?.loaded || !s.buffers || typeof s.buffers.get !== 'function') return null;
  const out = new Map<number, AudioBuffer>();
  for (const m of Object.keys(INSTRUMENTS.piano.sampled!.files).map(Number)) {
    try {
      if (!s.buffers.has(m)) continue;
      const b = s.buffers.get(m).get();
      if (b && typeof b.getChannelData === 'function') out.set(m, b);
    } catch {
      // không có mẫu này
    }
  }
  return bankFromBuffers(out);
}
