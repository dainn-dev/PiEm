// Động cơ mẫu âm: mỗi nốt phát mẫu gần nhất (playbackRate dịch cao độ). Nhạc cụ giữ tiếng (dây, kèn, giọng) lặp
// đoạn ổn định của mẫu khi nốt dài hơn mẫu (mẫu MIDI.js chỉ dài ~3 s và có đuôi tắt dần).
//
// Bộ mẫu (Bank) đã giải mã được lưu đệm theo URL ở cấp module: AudioBuffer không gắn với ctx nào nên InstrumentRack
// (AudioContext) và renderToWav (OfflineAudioContext) dùng chung, chỉ tải + giải mã một lần.

import type { SampledSource } from './catalog';
import { NodeEngine, type BuiltVoice } from './engine';

export interface Zone {
  midi: number;
  buffer: AudioBuffer;
  /** Đoạn lặp (giây); loopEnd ≤ loopStart = không lặp được. */
  loopStart: number;
  loopEnd: number;
}

export interface Bank {
  /** Sắp theo midi. */
  zones: Zone[];
}

/** Vùng có midi gần nhất. */
export function nearestZone(bank: Bank, midi: number): Zone | null {
  let best: Zone | null = null;
  for (const z of bank.zones) if (!best || Math.abs(z.midi - midi) < Math.abs(best.midi - midi)) best = z;
  return best;
}

/**
 * Tìm đoạn lặp ổn định: RMS từng 20 ms làm mượt 100 ms; bắt đầu sau đỉnh (qua phần vào tiếng) ít nhất 0,16 s,
 * kết thúc ở lần cuối âm lượng còn ≥ 50 % mức trung vị của phần thân (bỏ đuôi tắt dần nếu có). Đoạn lặp bắt đầu muộn
 * nhất 0,8 s (đoạn dài → nghe ít lặp). Hai đầu bám điểm cắt 0 đi lên của kênh 0 để giảm tiếng tách.
 * Không tìm được → [0, 0].
 */
export function findLoop(buffer: AudioBuffer): [number, number] {
  const sr = buffer.sampleRate;
  const data = buffer.getChannelData(0);
  const win = Math.max(1, Math.round(sr * 0.02));
  const n = Math.floor(data.length / win);
  if (n < 25) return [0, 0];
  const rms = new Float32Array(n);
  for (let w = 0; w < n; w++) {
    let s = 0;
    for (let i = w * win; i < (w + 1) * win; i++) s += data[i] * data[i];
    rms[w] = Math.sqrt(s / win);
  }
  const sm = new Float32Array(n);
  for (let w = 0; w < n; w++) {
    let s = 0;
    let c = 0;
    for (let k = Math.max(0, w - 2); k <= Math.min(n - 1, w + 2); k++) {
      s += rms[k];
      c++;
    }
    sm[w] = s / c;
  }
  let peak = 0;
  for (let w = 0; w < n; w++) if (sm[w] > sm[peak]) peak = w;
  const from = Math.max(peak + 8, 12);
  if (from >= n - 10) return [0, 0];
  const body = Array.from(sm.subarray(from)).sort((x, y) => x - y);
  const median = body[Math.floor(body.length / 2)];
  if (!(median > 1e-4)) return [0, 0];
  let to = n - 1;
  while (to > from && sm[to] < median * 0.5) to--;
  to -= 2;
  if ((to - from) * 0.02 < 0.3) return [0, 0];
  const start = Math.max(from, Math.min(40, to - 30)); // ≤ 0,8 s, chừa ≥ 0,6 s nếu được
  const zc = (i: number) => {
    const lim = Math.min(data.length - 1, i + win * 2);
    for (let k = i; k < lim; k++) if (data[k] <= 0 && data[k + 1] > 0) return k + 1;
    return i;
  };
  const a = zc(start * win);
  const b = zc(to * win);
  return b - a > sr * 0.25 ? [a / sr, b / sr] : [0, 0];
}

function zoneOf(midi: number, buffer: AudioBuffer, loop: boolean): Zone {
  const [loopStart, loopEnd] = loop ? findLoop(buffer) : [0, 0];
  return { midi, buffer, loopStart, loopEnd };
}

const bankCache = new Map<string, Promise<Bank | null>>();

/**
 * Tải + giải mã một bộ mẫu (lưu đệm theo baseUrl + danh sách tệp). Tệp lỗi bị bỏ; không tệp nào được → null.
 * `baseUrl` ghi đè nguồn trong `src` (vd. bản chép offline).
 */
export function loadBank(src: SampledSource, ctx: BaseAudioContext, baseUrl = src.baseUrl): Promise<Bank | null> {
  const key = baseUrl + '|' + Object.values(src.files).join(',');
  let p = bankCache.get(key);
  if (!p) {
    p = (async () => {
      const entries = Object.entries(src.files);
      const results = await Promise.allSettled(
        entries.map(async ([m, file]) => {
          const res = await fetch(baseUrl + file);
          if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
          const buf = await ctx.decodeAudioData(await res.arrayBuffer());
          return zoneOf(Number(m), buf, src.sustain);
        }),
      );
      const zones = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
      zones.sort((a, b) => a.midi - b.midi);
      return zones.length ? { zones } : null;
    })();
    // Lỗi (mất mạng) → lần sau thử lại.
    p.then((b) => {
      if (!b) bankCache.delete(key);
    });
    bankCache.set(key, p);
  }
  return p;
}

/** Bộ mẫu từ các AudioBuffer có sẵn (midi → buffer). */
export function bankFromBuffers(buffers: Map<number, AudioBuffer> | Iterable<[number, AudioBuffer]>, loop = false): Bank | null {
  const zones: Zone[] = [];
  for (const [m, b] of buffers) zones.push(zoneOf(m, b, loop));
  zones.sort((a, b) => a.midi - b.midi);
  return zones.length ? { zones } : null;
}

export class SampledEngine extends NodeEngine {
  constructor(
    ctx: BaseAudioContext,
    readonly bank: Bank,
    private readonly src: SampledSource,
  ) {
    super(ctx);
  }

  protected build(dest: AudioNode, midi: number, velocity: number, start: number): BuiltVoice | null {
    const zone = nearestZone(this.bank, midi);
    if (!zone) return null;
    const ctx = this.ctx;
    const node = ctx.createBufferSource();
    node.buffer = zone.buffer;
    node.playbackRate.value = 2 ** ((midi - zone.midi) / 12);
    if (this.src.sustain && zone.loopEnd > zone.loopStart) {
      node.loop = true;
      node.loopStart = zone.loopStart;
      node.loopEnd = zone.loopEnd;
    }
    const env = ctx.createGain();
    const peak = velocity * this.src.gain;
    env.gain.value = 0;
    if (this.src.attack > 0) {
      env.gain.setValueAtTime(0, start);
      env.gain.setTargetAtTime(peak, start, this.src.attack / 3);
    } else {
      env.gain.setValueAtTime(peak, start);
    }
    node.connect(env);
    env.connect(dest);
    node.start(start);
    return { env, sources: [node], releaseTau: this.src.release };
  }
}
