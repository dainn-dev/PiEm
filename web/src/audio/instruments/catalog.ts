// Danh mục nhạc cụ của InstrumentRack: mỗi InstrumentId lấy tiếng từ đâu, dải mẫu, đường bao.
//
// Nguồn mẫu âm (đều cho phép dùng thương mại và phân phối lại):
// - Piano: Salamander Grand Piano — Alexander Holm, CC-BY 3.0 (đang có sẵn ở /samples/salamander/, PianoSampler nạp).
// - Các nhạc cụ khác: FluidR3_GM (Frank Wen) bản mp3 từng nốt của MIDI.js Soundfonts (Benjamin Gleitzman),
//   README ghi "Released under Creative Commons Attribution 3.0", repo MIT:
//   https://github.com/gleitz/midi-js-soundfonts. Bản sf2 gốc của Frank Wen phát hành theo MIT. Nạp qua jsDelivr, GHIM theo commit (bất biến, CORS *, cache 1 năm).
//   Mỗi nhạc cụ chỉ lấy một mẫu mỗi 6 nửa cung (dịch cao độ bằng playbackRate ±3 nửa cung), mỗi mẫu ~15–25 KB.
// - Trống: không tìm được bộ trống kit CC0 / CC-BY gọn nhẹ trên CDN → tổng hợp bằng Web Audio (drums.ts).
// Mẫu tải lỗi / quá lâu → tổng hợp bằng oscillator theo công thức `synth` bên dưới (synth.ts).

import type { InstrumentId } from '../../compose/types';

/** Commit gh-pages của gleitz/midi-js-soundfonts đã kiểm tra (2026-11). */
export const FLUID_COMMIT = '044fab8e1456bfafc5776e86dfd6bb8697149aef';
export const FLUID_BASE_URL = `https://cdn.jsdelivr.net/gh/gleitz/midi-js-soundfonts@${FLUID_COMMIT}/FluidR3_GM/`;
export const SALAMANDER_BASE_URL = '/samples/salamander/';

/** Công thức tổng hợp dự phòng (và cho nhạc cụ không có mẫu). */
export interface SynthRecipe {
  osc: OscillatorType[];
  /** Độ lệch giữa các oscillator (cent), tạo độ dày. */
  spread?: number;
  /** Tần số cắt lọc thông thấp = min(cutoff × tần số nốt, cutoffMax). */
  cutoff: number;
  cutoffMax?: number;
  q?: number;
  /** Giây. */
  attack: number;
  /** Hằng số thời gian (giây) từ đỉnh xuống mức sustain. */
  decay: number;
  /** 0..1 so với đỉnh. 0 = tiếng gảy/gõ, tự tắt. */
  sustain: number;
  /** Hằng số thời gian khi nhả (giây). */
  release: number;
  vibrato?: { rate: number; cents: number; delay: number };
  /** Lọc mở rộng lúc bấm rồi đóng lại (tiếng gảy, kèn đồng). */
  pluck?: boolean;
  gain: number;
}

export interface SampledSource {
  /** URL gốc + tên tệp theo midi. */
  baseUrl: string;
  files: Record<number, string>;
  /** Tiếng giữ được (dây, kèn, giọng): lặp đoạn ổn định của mẫu khi nốt dài hơn mẫu. */
  sustain: boolean;
  /** Thời gian vào tiếng (giây, 0 = ngay). */
  attack: number;
  /** Hằng số thời gian khi nhả (giây). */
  release: number;
  /** Hệ số âm lượng để cân với piano. */
  gain: number;
}

export interface InstrumentDef {
  id: InstrumentId;
  /** null = luôn tổng hợp. */
  sampled: SampledSource | null;
  /** Dự phòng khi không có / không nạp được mẫu. null = trống (drums.ts). */
  synth: SynthRecipe | null;
  /** General MIDI program mặc định (0-based). */
  program: number;
}

const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

/** midi → tên nốt kiểu MIDI.js (giáng): 60 → "C4", 61 → "Db4". */
export function fluidNoteName(midi: number): string {
  return `${FLAT_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

/** Mẫu từ `lo` tới `hi`, mỗi `step` nửa cung. */
function fluidFiles(gm: string, lo: number, hi: number, step = 6): Record<number, string> {
  const out: Record<number, string> = {};
  for (let m = lo; m <= hi; m += step) out[m] = `${gm}-mp3/${fluidNoteName(m)}.mp3`;
  return out;
}

/** Salamander: A0, C1..A7 theo bước C / D# / F# / A, C8 (cùng danh sách với PianoSampler / fetch-samples.mjs). */
export function salamanderFiles(): Record<number, string> {
  const names = ['C', 'Ds', 'Fs', 'A'];
  const pcs = [0, 3, 6, 9];
  const out: Record<number, string> = { 21: 'A0.mp3', 108: 'C8.mp3' };
  for (let octave = 1; octave <= 7; octave++) names.forEach((n, i) => (out[12 * (octave + 1) + pcs[i]] = `${n}${octave}.mp3`));
  return out;
}

function fluid(gm: string, lo: number, hi: number, o: Omit<SampledSource, 'baseUrl' | 'files'>): SampledSource {
  return { baseUrl: FLUID_BASE_URL, files: fluidFiles(gm, lo, hi), ...o };
}

const BOWED: SynthRecipe = {
  osc: ['sawtooth', 'sawtooth'],
  spread: 8,
  cutoff: 4,
  cutoffMax: 4000,
  attack: 0.12,
  decay: 0.3,
  sustain: 0.85,
  release: 0.25,
  vibrato: { rate: 5.5, cents: 12, delay: 0.25 },
  gain: 0.12,
};

export const INSTRUMENTS: Record<InstrumentId, InstrumentDef> = {
  piano: {
    id: 'piano',
    sampled: { baseUrl: SALAMANDER_BASE_URL, files: salamanderFiles(), sustain: false, attack: 0, release: 0.25, gain: 1 },
    synth: { osc: ['triangle', 'sine'], cutoff: 6, cutoffMax: 5000, attack: 0.005, decay: 1.2, sustain: 0.15, release: 0.3, pluck: true, gain: 0.11 },
    program: 0,
  },
  voice: {
    id: 'voice',
    sampled: fluid('voice_oohs', 48, 84, { sustain: true, attack: 0.04, release: 0.25, gain: 1.4 }),
    synth: {
      osc: ['sawtooth', 'triangle'],
      spread: 5,
      cutoff: 3,
      cutoffMax: 1800,
      q: 2,
      attack: 0.1,
      decay: 0.3,
      sustain: 0.9,
      release: 0.25,
      vibrato: { rate: 5.2, cents: 18, delay: 0.3 },
      gain: 0.1,
    },
    program: 53,
  },
  choir: {
    id: 'choir',
    sampled: fluid('choir_aahs', 42, 84, { sustain: true, attack: 0.06, release: 0.35, gain: 1.6 }),
    synth: {
      osc: ['sawtooth', 'sawtooth', 'sawtooth'],
      spread: 14,
      cutoff: 3,
      cutoffMax: 2000,
      q: 1.5,
      attack: 0.18,
      decay: 0.4,
      sustain: 0.9,
      release: 0.4,
      vibrato: { rate: 4.8, cents: 10, delay: 0.3 },
      gain: 0.12,
    },
    program: 52,
  },
  strings: {
    id: 'strings',
    sampled: fluid('string_ensemble_1', 30, 96, { sustain: true, attack: 0.05, release: 0.35, gain: 1.45 }),
    synth: { ...BOWED, osc: ['sawtooth', 'sawtooth', 'sawtooth'], spread: 12, attack: 0.2, release: 0.4, gain: 0.12 },
    program: 48,
  },
  violin: {
    id: 'violin',
    sampled: fluid('violin', 54, 102, { sustain: true, attack: 0.03, release: 0.25, gain: 1.7 }),
    synth: BOWED,
    program: 40,
  },
  cello: {
    id: 'cello',
    sampled: fluid('cello', 36, 78, { sustain: true, attack: 0.03, release: 0.25, gain: 1.5 }),
    synth: { ...BOWED, cutoff: 5, cutoffMax: 2500 },
    program: 42,
  },
  flute: {
    id: 'flute',
    sampled: fluid('flute', 60, 96, { sustain: true, attack: 0.03, release: 0.2, gain: 1.15 }),
    synth: {
      osc: ['sine', 'triangle'],
      cutoff: 3,
      cutoffMax: 5000,
      attack: 0.06,
      decay: 0.2,
      sustain: 0.85,
      release: 0.15,
      vibrato: { rate: 5, cents: 8, delay: 0.3 },
      gain: 0.06,
    },
    program: 73,
  },
  clarinet: {
    id: 'clarinet',
    sampled: fluid('clarinet', 48, 96, { sustain: true, attack: 0.02, release: 0.2, gain: 1.2 }),
    synth: { osc: ['square'], cutoff: 3, cutoffMax: 2500, attack: 0.04, decay: 0.2, sustain: 0.85, release: 0.15, gain: 0.065 },
    program: 71,
  },
  trumpet: {
    id: 'trumpet',
    sampled: fluid('trumpet', 54, 84, { sustain: true, attack: 0.01, release: 0.2, gain: 2.4 }),
    synth: {
      osc: ['sawtooth'],
      cutoff: 5,
      cutoffMax: 4500,
      q: 1.5,
      attack: 0.03,
      decay: 0.2,
      sustain: 0.8,
      release: 0.12,
      pluck: true,
      vibrato: { rate: 5.5, cents: 6, delay: 0.4 },
      gain: 0.12,
    },
    program: 56,
  },
  guitar: {
    id: 'guitar',
    sampled: fluid('acoustic_guitar_nylon', 42, 84, { sustain: false, attack: 0, release: 0.2, gain: 1.4 }),
    synth: { osc: ['triangle', 'sawtooth'], spread: 4, cutoff: 4, cutoffMax: 3500, attack: 0.003, decay: 0.9, sustain: 0, release: 0.15, pluck: true, gain: 0.18 },
    program: 24,
  },
  bass: {
    id: 'bass',
    sampled: fluid('electric_bass_finger', 30, 66, { sustain: false, attack: 0, release: 0.12, gain: 1.7 }),
    synth: { osc: ['triangle', 'square'], cutoff: 3, cutoffMax: 900, attack: 0.005, decay: 0.6, sustain: 0.5, release: 0.1, pluck: true, gain: 0.095 },
    program: 33,
  },
  drums: { id: 'drums', sampled: null, synth: null, program: 0 },
};

/** Ghi nguồn để hiện trong Giới thiệu (khoá i18n ở AboutSettings). */
export const SAMPLE_CREDITS = {
  fluid: 'https://github.com/gleitz/midi-js-soundfonts',
  salamander: 'https://sfzinstruments.github.io/pianos/salamander',
};
