// Dựng cả bài (piano của bài + các bè đệm) ra tệp WAV PCM 16-bit stereo bằng OfflineAudioContext.
//
// Piano dùng đúng logic của Player: prepareNotes tính pedal (giữ tiếng tới lúc nhả pedal) và đánh lại cùng cao độ.
// Bè đệm dùng cùng động cơ với InstrumentRack (mẫu FluidR3 / tổng hợp / trống), cùng âm lượng + pan từng bè.
//
// Dùng lại mẫu đã nạp (không tải / giải mã lại): AudioBuffer không gắn với ctx nào, OfflineAudioContext phát được
// buffer khác sampleRate (tự đổi tần số lấy mẫu). Vì vậy:
// - opts.piano = PianoSampler đang dùng → lấy bộ mẫu Salamander của nó (salamanderBankFrom). Không có → tự tải
//   /samples/salamander/ (chậm hơn, tốn thêm bộ nhớ trong lúc dựng).
// - opts.rack = InstrumentRack đang dùng → lấy bộ mẫu đã nạp + mix từng bè. Không có → tải theo catalog (bộ đệm module
//   loadBank dùng chung nên nhạc cụ đã nạp qua rack cũng không tải lại).

import type { AccompanimentPart } from '../compose/types';
import type { Song } from '../core/song';
import type { InstrumentRack } from './InstrumentRack';
import { INSTRUMENTS } from './instruments/catalog';
import type { InstrumentEngine } from './instruments/engine';
import { createEngine, salamanderBankFrom } from './instruments/index';
import { loadBank, type Bank } from './instruments/sampled';
import { prepareNotes, sortAccompanimentNotes } from './Player';
import type { PartMix } from './types';

export interface RenderWavOptions {
  /** Mặc định 44100. */
  sampleRate?: number;
  /** Giây thêm sau nốt cuối cho tiếng ngân tắt (mặc định 2). */
  tailSeconds?: number;
  /** PianoSampler đang dùng (để lấy lại bộ mẫu Salamander đã nạp). */
  piano?: unknown;
  /** Hoặc đưa thẳng bộ mẫu piano. */
  pianoBank?: Bank | null;
  /** InstrumentRack đang dùng: bộ mẫu đã nạp + mix từng bè (nếu không có `mix`). */
  rack?: InstrumentRack | null;
  /** Mix từng bè đệm theo partId (ghi đè rack). */
  mix?: Record<string, Partial<PartMix>>;
  /** Âm lượng piano của bài (0..1, mặc định 1). */
  pianoVolume?: number;
  /** Pan của piano, −1 (trái) .. 1 (phải); mặc định 0. */
  pianoPan?: number;
  pianoMuted?: boolean;
  /** Ghi đè URL gốc mẫu FluidR3 (như InstrumentRackOptions.sampleBaseUrl). */
  sampleBaseUrl?: string;
  /** Không chuẩn hoá đỉnh (mặc định: hạ âm lượng nếu đỉnh vượt −0,3 dBFS, không bao giờ tăng). */
  noNormalize?: boolean;
}

const DEFAULT_MIX: PartMix = { volume: 0.8, pan: 0, muted: false };

/** Độ dài (giây) bản dựng sẽ có, trước đuôi ngân. */
export function renderLength(song: Song | null, accompaniment: readonly AccompanimentPart[]): number {
  let end = song?.notes.length ? song.duration : 0;
  for (const p of accompaniment) for (const n of p.notes) if (n.end > end) end = n.end;
  return end;
}

/**
 * Dựng bài ra WAV (Blob 'audio/wav', PCM 16-bit, 2 kênh). Bè đệm muted bị bỏ. Lỗi nạp mẫu → dùng tiếng tổng hợp.
 * Bài rỗng → WAV dài bằng đuôi ngân (im lặng).
 */
export async function renderToWav(
  song: Song | null,
  accompaniment: readonly AccompanimentPart[],
  opts: RenderWavOptions = {},
): Promise<Blob> {
  const sampleRate = opts.sampleRate ?? 44100;
  const tail = Math.max(0, opts.tailSeconds ?? 2);
  const seconds = renderLength(song, accompaniment) + tail;
  const length = Math.max(1, Math.ceil(seconds * sampleRate));
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length, sampleRate });
  const master = ctx.createGain();
  master.gain.value = 1;
  master.connect(ctx.destination);

  // Piano của bài.
  if (song && song.notes.length && !opts.pianoMuted) {
    const def = INSTRUMENTS.piano;
    let bank = opts.pianoBank ?? salamanderBankFrom(opts.piano);
    if (!bank) bank = await loadBank(def.sampled!, ctx).catch(() => null);
    const engine = createEngine(ctx, 'piano', bank);
    const out = ctx.createGain();
    out.gain.value = Math.max(0, opts.pianoVolume ?? 1);
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-1, Math.min(1, opts.pianoPan ?? 0));
    out.connect(pan);
    pan.connect(master);
    const prep = prepareNotes(song.notes, song.pedal, song.duration);
    for (let i = 0; i < song.notes.length; i++) {
      if (prep.skip[i]) continue;
      const n = song.notes[i];
      schedule(engine, out, n.midi, n.velocity, n.start, prep.releaseAt[i]);
    }
  }

  // Bè đệm.
  for (const part of accompaniment) {
    const mix: PartMix = { ...DEFAULT_MIX, ...(opts.rack?.getPartMix(part.partId) ?? {}), ...(opts.mix?.[part.partId] ?? {}) };
    if (mix.muted || !part.notes.length) continue;
    const def = INSTRUMENTS[part.instrument] ?? INSTRUMENTS.piano;
    let bank: Bank | null = opts.rack?.bank(part.instrument) ?? null;
    if (!bank && part.instrument === 'piano') bank = opts.pianoBank ?? salamanderBankFrom(opts.piano);
    if (!bank && def.sampled) {
      const base = part.instrument === 'piano' ? def.sampled.baseUrl : (opts.sampleBaseUrl ?? def.sampled.baseUrl);
      bank = await loadBank(def.sampled, ctx, base).catch(() => null);
    }
    const engine = createEngine(ctx, part.instrument, bank);
    const gain = ctx.createGain();
    gain.gain.value = Math.max(0, Math.min(1.5, mix.volume));
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-1, Math.min(1, mix.pan || 0));
    gain.connect(pan);
    pan.connect(master);
    const notes = sortAccompanimentNotes(part.notes);
    const prep = prepareNotes(notes, [], Infinity);
    for (let i = 0; i < notes.length; i++) {
      if (prep.skip[i]) continue;
      const n = notes[i];
      schedule(engine, gain, n.midi, n.velocity, n.start, prep.releaseAt[i]);
    }
  }

  const rendered = await ctx.startRendering();
  if (!opts.noNormalize) normalizeDown(rendered, 10 ** (-0.3 / 20));
  return encodeWav(rendered);
}

function schedule(engine: InstrumentEngine, dest: AudioNode, midi: number, velocity: number, start: number, end: number): void {
  if (!(start >= 0) || !(end > start)) return;
  const v = engine.start(dest, midi, velocity, start);
  if (v) engine.release(v, end, false);
}

/** Hạ âm lượng cả bản nếu đỉnh vượt `ceiling` (không bao giờ tăng). */
function normalizeDown(buf: AudioBuffer, ceiling: number): void {
  let peak = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) {
      const a = Math.abs(d[i]);
      if (a > peak) peak = a;
    }
  }
  if (peak <= ceiling) return;
  const k = ceiling / peak;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) d[i] *= k;
  }
}

/** AudioBuffer → WAV PCM 16-bit (giữ số kênh; mono được nhân đôi thành stereo). */
export function encodeWav(buf: AudioBuffer): Blob {
  const channels = 2;
  const frames = buf.length;
  const sr = buf.sampleRate;
  const dataBytes = frames * channels * 2;
  const out = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(out);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + dataBytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true); // kích thước khối fmt
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, channels, true);
  v.setUint32(24, sr, true);
  v.setUint32(28, sr * channels * 2, true); // byte/giây
  v.setUint16(32, channels * 2, true); // byte/khung
  v.setUint16(34, 16, true); // bit/mẫu
  str(36, 'data');
  v.setUint32(40, dataBytes, true);
  const l = buf.getChannelData(0);
  const r = buf.numberOfChannels > 1 ? buf.getChannelData(1) : l;
  const pcm = new Int16Array(out, 44, frames * channels);
  for (let i = 0; i < frames; i++) {
    const a = Math.max(-1, Math.min(1, l[i]));
    const b = Math.max(-1, Math.min(1, r[i]));
    pcm[2 * i] = a < 0 ? a * 0x8000 : a * 0x7fff;
    pcm[2 * i + 1] = b < 0 ? b * 0x8000 : b * 0x7fff;
  }
  return new Blob([out], { type: 'audio/wav' });
}
