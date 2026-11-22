// Bộ trống tổng hợp theo bảng trống General MIDI (kênh 10). Mỗi tiếng là một "cú gõ" tự tắt (oneShot):
// nhả thường không cắt tiếng, chỉ nhả nhanh (tua / tạm dừng / tắt bè) hoặc huỷ trước lúc gõ có tác dụng.
// Hi-hat đóng (42) / đạp (44) chặn tiếng hi-hat mở (46) đang ngân, như trống thật.

import { midiFreq, NodeEngine, noiseBuffer, type BuiltVoice, type EngineVoice } from './engine';

/** Tên tiếng trống GM (để hiện trong piano roll trống). */
export const GM_DRUM_NAMES: Record<number, string> = {
  35: 'Kick 2',
  36: 'Kick',
  37: 'Side stick',
  38: 'Snare',
  39: 'Clap',
  40: 'Snare 2',
  41: 'Tom thấp 2',
  42: 'Hi-hat đóng',
  43: 'Tom thấp',
  44: 'Hi-hat đạp',
  45: 'Tom giữa 2',
  46: 'Hi-hat mở',
  47: 'Tom giữa',
  48: 'Tom cao 2',
  49: 'Crash',
  50: 'Tom cao',
  51: 'Ride',
  52: 'China',
  53: 'Ride bell',
  54: 'Tambourine',
  55: 'Splash',
  56: 'Cowbell',
  57: 'Crash 2',
  59: 'Ride 2',
};

const TOM_FREQ: Record<number, number> = { 41: 70, 43: 85, 45: 100, 47: 118, 48: 138, 50: 160 };

type Hit = 'kick' | 'snare' | 'stick' | 'clap' | 'hhClosed' | 'hhPedal' | 'hhOpen' | 'tom' | 'crash' | 'ride' | 'bell' | 'tamb' | 'cowbell' | 'click';

function hitOf(midi: number): Hit {
  switch (midi) {
    case 35:
    case 36:
      return 'kick';
    case 37:
      return 'stick';
    case 38:
    case 40:
      return 'snare';
    case 39:
      return 'clap';
    case 42:
      return 'hhClosed';
    case 44:
      return 'hhPedal';
    case 46:
      return 'hhOpen';
    case 41:
    case 43:
    case 45:
    case 47:
    case 48:
    case 50:
      return 'tom';
    case 49:
    case 52:
    case 55:
    case 57:
      return 'crash';
    case 51:
    case 59:
      return 'ride';
    case 53:
      return 'bell';
    case 54:
      return 'tamb';
    case 56:
      return 'cowbell';
    default:
      return 'click';
  }
}

export class DrumEngine extends NodeEngine {
  /** Tiếng hi-hat mở đang ngân (để hi-hat đóng chặn). */
  private openHats = new Set<EngineVoice>();

  start(dest: AudioNode, midi: number, velocity: number, time: number): EngineVoice | null {
    const hit = hitOf(Math.round(midi));
    if (hit === 'hhClosed' || hit === 'hhPedal') {
      for (const v of this.openHats) this.release(v, time, true);
      this.openHats.clear();
    }
    const v = super.start(dest, midi, velocity, time);
    if (v && hit === 'hhOpen') this.openHats.add(v);
    return v;
  }

  protected build(dest: AudioNode, midi: number, velocity: number, start: number): BuiltVoice | null {
    const ctx = this.ctx;
    const m = Math.round(midi);
    const hit = hitOf(m);
    const env = ctx.createGain();
    env.gain.value = 0;
    env.connect(dest);
    const v = velocity;
    const sources: AudioScheduledSourceNode[] = [];
    const extra: AudioNode[] = [];

    /** Đường bao gõ: bật lên `peak` rồi tắt dần với hằng số `tau`; trả về lúc tắt hẳn. */
    const strike = (g: GainNode, peak: number, tau: number, at = start): number => {
      g.gain.setValueAtTime(0, at);
      g.gain.setTargetAtTime(peak, at, 0.0015);
      g.gain.setTargetAtTime(0, at + 0.004, tau);
      return at + 0.004 + tau * 7;
    };
    const noise = (type: BiquadFilterType, freq: number, q: number, peak: number, tau: number, at = start): number => {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer(ctx);
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(f);
      f.connect(g);
      g.connect(env);
      extra.push(f, g);
      const end = strike(g, peak, tau, at);
      src.start(at, Math.random() * 0.5);
      sources.push(src);
      return end;
    };
    const tone = (type: OscillatorType, f0: number, f1: number, sweep: number, peak: number, tau: number): number => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(f0, start);
      if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(f1, start + sweep);
      const g = ctx.createGain();
      g.gain.value = 0;
      osc.connect(g);
      g.connect(env);
      extra.push(g);
      const end = strike(g, peak, tau);
      osc.start(start);
      sources.push(osc);
      return end;
    };

    // Cân với piano (snare ở vel 0.8 đỉnh ~0.4).
    env.gain.setValueAtTime(0.5, start);
    let end = start;
    switch (hit) {
      case 'kick':
        end = Math.max(tone('sine', 160, 48, 0.12, 1.0 * v, 0.16), noise('lowpass', 1200, 0.7, 0.12 * v, 0.006));
        break;
      case 'snare':
        end = Math.max(tone('triangle', 230, 170, 0.05, 0.45 * v, 0.05), noise('highpass', 1400, 0.7, 0.5 * v, 0.06));
        break;
      case 'stick':
        end = Math.max(tone('triangle', 900, 700, 0.02, 0.35 * v, 0.012), noise('bandpass', 2500, 2, 0.3 * v, 0.01));
        break;
      case 'clap':
        for (let k = 0; k < 3; k++) end = Math.max(end, noise('bandpass', 1200, 1.5, 0.45 * v, k < 2 ? 0.006 : 0.06, start + k * 0.011));
        break;
      case 'hhClosed':
        end = noise('highpass', 7500, 0.8, 0.28 * v, 0.018);
        break;
      case 'hhPedal':
        end = noise('highpass', 7000, 0.8, 0.22 * v, 0.03);
        break;
      case 'hhOpen':
        end = noise('highpass', 7000, 0.8, 0.26 * v, 0.16);
        break;
      case 'tom': {
        const f = TOM_FREQ[m] ?? midiFreq(m);
        end = Math.max(tone('sine', f * 1.6, f, 0.08, 0.8 * v, 0.14), noise('lowpass', 2500, 0.7, 0.06 * v, 0.02));
        break;
      }
      case 'crash':
        end = Math.max(noise('highpass', m === 55 ? 6000 : 4500, 0.6, 0.3 * v, m === 55 ? 0.15 : 0.45), noise('bandpass', 3200, 1, 0.12 * v, 0.25));
        break;
      case 'ride':
        end = Math.max(noise('highpass', 6500, 0.6, 0.14 * v, 0.3), tone('sine', 3100, 3100, 0, 0.04 * v, 0.25));
        break;
      case 'bell':
        end = Math.max(tone('sine', 2400, 2400, 0, 0.18 * v, 0.3), tone('square', 3600, 3600, 0, 0.04 * v, 0.2), noise('highpass', 6500, 0.6, 0.06 * v, 0.1));
        break;
      case 'tamb':
        end = Math.max(noise('bandpass', 9000, 1.5, 0.3 * v, 0.07), noise('bandpass', 6000, 2, 0.15 * v, 0.05, start + 0.015));
        break;
      case 'cowbell': {
        const f = ctx.createBiquadFilter();
        f.type = 'bandpass';
        f.frequency.value = 800;
        f.Q.value = 2;
        f.connect(env);
        extra.push(f);
        for (const hz of [540, 800]) {
          const osc = ctx.createOscillator();
          osc.type = 'square';
          osc.frequency.value = hz;
          const g = ctx.createGain();
          g.gain.value = 0;
          osc.connect(g);
          g.connect(f);
          extra.push(g);
          end = Math.max(end, strike(g, 0.18 * v, 0.07));
          osc.start(start);
          sources.push(osc);
        }
        break;
      }
      default:
        end = noise('bandpass', 2000 + (m % 12) * 300, 2, 0.3 * v, 0.03);
    }
    for (const s of sources) s.stop(end);
    return { env, sources, releaseTau: 0.05, oneShot: true, extra };
  }
}
