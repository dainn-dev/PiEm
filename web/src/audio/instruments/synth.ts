// Tổng hợp dự phòng cho nhạc cụ có giai điệu: vài oscillator lệch nhẹ → lọc thông thấp → đường bao ADSR.
// Dùng khi mẫu âm chưa / không nạp được (mất mạng, CDN lỗi) để bài vẫn phát đủ bè.

import type { SynthRecipe } from './catalog';
import { midiFreq, NodeEngine, type BuiltVoice } from './engine';

export class SynthEngine extends NodeEngine {
  constructor(
    ctx: BaseAudioContext,
    private readonly r: SynthRecipe,
  ) {
    super(ctx);
  }

  protected build(dest: AudioNode, midi: number, velocity: number, start: number): BuiltVoice | null {
    const ctx = this.ctx;
    const r = this.r;
    const freq = midiFreq(midi);
    const peak = velocity * r.gain;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const cutoff = Math.min(r.cutoffMax ?? 8000, freq * r.cutoff);
    filter.Q.value = r.q ?? 0.7;
    if (r.pluck) {
      filter.frequency.setValueAtTime(Math.min(16000, cutoff * 3), start);
      filter.frequency.setTargetAtTime(cutoff, start + 0.005, 0.12);
    } else {
      filter.frequency.value = cutoff;
    }

    const env = ctx.createGain();
    env.gain.value = 0;
    env.gain.setValueAtTime(0, start);
    env.gain.setTargetAtTime(peak, start, Math.max(0.001, r.attack / 3));
    env.gain.setTargetAtTime(peak * r.sustain, start + r.attack, Math.max(0.01, r.decay / 3));

    const sources: AudioScheduledSourceNode[] = [];
    const extra: AudioNode[] = [filter];
    const mix = ctx.createGain();
    mix.gain.value = 1 / Math.sqrt(r.osc.length);
    extra.push(mix);
    const n = r.osc.length;
    for (let i = 0; i < n; i++) {
      const osc = ctx.createOscillator();
      osc.type = r.osc[i];
      osc.frequency.value = freq;
      osc.detune.value = n > 1 ? (r.spread ?? 0) * (i / (n - 1) - 0.5) * 2 : 0;
      osc.connect(mix);
      sources.push(osc);
    }
    if (r.vibrato) {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = r.vibrato.rate;
      const depth = ctx.createGain();
      depth.gain.value = 0;
      depth.gain.setValueAtTime(0, start);
      depth.gain.setTargetAtTime(r.vibrato.cents, start + r.vibrato.delay, 0.3);
      lfo.connect(depth);
      for (const s of sources) depth.connect((s as OscillatorNode).detune);
      sources.push(lfo);
      extra.push(depth);
    }
    mix.connect(filter);
    filter.connect(env);
    env.connect(dest);
    // Tiếng gảy (sustain = 0): tự dừng khi đã tắt hẳn.
    const selfStop = r.sustain <= 0 ? start + r.attack + r.decay * 3 + 0.1 : Infinity;
    for (const s of sources) {
      s.start(start);
      if (Number.isFinite(selfStop)) s.stop(selfStop);
    }
    return { env, sources, releaseTau: r.release, extra };
  }
}
