import * as Tone from 'tone';
import type { Voice, VoiceSink } from './types';

export type { Voice } from './types';

// Salamander Grand Piano (CC-BY 3.0, Alexander Holm) — 30 mẫu mp3 chép về assets/samples/salamander
// bằng `node scripts/fetch-samples.mjs` (Vite phục vụ assets/ như public/ → chạy offline).
const BASE_URL = '/samples/salamander/';

/** Thời gian nhả phím bình thường (hằng số thời gian của đường cong tắt dần, giây). */
const RELEASE_TAU = 0.25;
/** Nhả nhanh khi seek/pause/tắt tay: đủ ngắn để im ngay nhưng không gây tiếng "bụp". */
const FAST_RELEASE_TAU = 0.015;

const NOTE_NAMES = ['C', 'Ds', 'Fs', 'A'];
const NOTE_PCS = [0, 3, 6, 9];

/** midi → tên file mẫu: A0, C1..A7 theo bước C / D# / F# / A, C8. */
function salamanderUrls(): Record<number, string> {
  const urls: Record<number, string> = { 21: 'A0.mp3', 108: 'C8.mp3' };
  for (let octave = 1; octave <= 7; octave++) {
    NOTE_NAMES.forEach((name, i) => {
      urls[12 * (octave + 1) + NOTE_PCS[i]] = `${name}${octave}.mp3`;
    });
  }
  return urls;
}

interface VoiceImpl extends Voice {
  ended: boolean;
  src: AudioBufferSourceNode;
  gain: GainNode;
  /** Thời điểm bắt đầu nhả đã lên lịch (Infinity = chưa nhả). */
  releaseAt: number;
  fastRelease: boolean;
}

/**
 * Sampler piano tự quản lý từng tiếng (không dùng Tone.Sampler): Tone.Sampler.triggerRelease dừng
 * mọi tiếng cùng cao độ, kể cả tiếng đã lên lịch cho tương lai, nên không lên lịch chính xác được
 * khi một nốt được đánh lại nhiều lần. Ở đây mỗi tiếng có handle riêng; tiếng của người chơi
 * (noteOn/noteOff) được theo dõi theo cao độ, tách khỏi tiếng của bài nhạc (play/release).
 */
export class PianoSampler implements VoiceSink {
  readonly ready: Promise<void>;
  private buffers!: Tone.ToneAudioBuffers;
  private isLoaded = false;
  private readonly ctx = Tone.getContext();
  private readonly output: GainNode;
  /** Trái / phải của cả sampler. Mặc định giữa (0); chỉ chế độ Sáng tác đặt theo pan của bè piano chính. */
  private readonly panner: StereoPannerNode;
  /** midi → midi của mẫu gần nhất. */
  private readonly nearest = new Map<number, number>();
  private readonly voices = new Set<VoiceImpl>();
  private readonly live = new Map<number, VoiceImpl[]>();

  constructor() {
    const urls = salamanderUrls();
    const sampleMidis = Object.keys(urls).map(Number);
    for (let midi = 0; midi <= 127; midi++) {
      let best = sampleMidis[0];
      for (const m of sampleMidis) if (Math.abs(m - midi) < Math.abs(best - midi)) best = m;
      this.nearest.set(midi, best);
    }

    this.output = this.ctx.createGain();
    this.panner = this.ctx.createStereoPanner();
    this.output.connect(this.panner);
    Tone.connect(this.panner, Tone.getDestination());

    this.ready = new Promise((resolve, reject) => {
      this.buffers = new Tone.ToneAudioBuffers({
        urls,
        baseUrl: BASE_URL,
        onload: () => {
          this.isLoaded = true;
          resolve();
        },
        onerror: (err) => reject(err),
      });
    });
  }

  get loaded(): boolean {
    return this.isLoaded;
  }

  /** Giờ AudioContext hiện tại (giây). Mọi tham số `time` đều theo đồng hồ này. */
  now(): number {
    return this.ctx.currentTime;
  }

  /**
   * Độ trễ từ lúc lên lịch đến lúc tiếng ra loa (giây): outputLatency nếu trình duyệt có, không thì
   * baseLatency. standardized-audio-context (Tone dùng) không chuyển tiếp outputLatency nên đọc từ
   * AudioContext gốc.
   */
  outputLatency(): number {
    const raw = this.ctx.rawContext as unknown as {
      _nativeAudioContext?: AudioContext;
      outputLatency?: number;
      baseLatency?: number;
    };
    const native = raw._nativeAudioContext;
    const out = native?.outputLatency ?? raw.outputLatency;
    if (typeof out === 'number' && out > 0 && Number.isFinite(out)) return out;
    const base = native?.baseLatency ?? raw.baseLatency;
    return typeof base === 'number' && Number.isFinite(base) ? base : 0;
  }

  /** Pan của cả sampler, −1 (trái) .. 1 (phải). Đổi mượt ~20 ms để không nghe tiếng tách khi kéo thanh trượt. */
  setPan(pan: number): void {
    const v = Number.isFinite(pan) ? Math.max(-1, Math.min(1, pan)) : 0;
    this.panner.pan.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  /** Trình duyệt chỉ cho bật âm thanh trong một sự kiện của người dùng (click, phím). */
  unlock(): void {
    if (this.ctx.state !== 'running') void Tone.start();
  }

  /** Người chơi bấm phím. `time` (giờ AudioContext) mặc định là ngay lúc này. */
  noteOn(midi: number, velocity = 0.75, time?: number): void {
    const voice = this.startVoice(midi, velocity, time);
    if (!voice) return;
    const list = this.live.get(midi);
    if (list) list.push(voice);
    else this.live.set(midi, [voice]);
  }

  /** Người chơi nhả phím: nhả mọi tiếng của người chơi ở cao độ này (không đụng tiếng của bài). */
  noteOff(midi: number, time?: number): void {
    const list = this.live.get(midi);
    if (!list) return;
    this.live.delete(midi);
    for (const voice of list) this.release(voice, time);
  }

  /** Phát một tiếng của bài nhạc tại `time` (giờ AudioContext). Trả về null nếu mẫu chưa nạp xong. */
  play(midi: number, velocity: number, time?: number): Voice | null {
    return this.startVoice(midi, velocity, time);
  }

  /**
   * Nhả một tiếng tại `time`. Lên lịch nhả sớm hơn lịch cũ thì lịch mới thay thế; muộn hơn thì bỏ qua
   * (trừ khi chuyển sang nhả nhanh). Nhả trước lúc tiếng bắt đầu = huỷ, tiếng sẽ không kêu.
   */
  release(voice: Voice, time?: number, fast = false): void {
    const v = voice as VoiceImpl;
    if (v.ended || !this.voices.has(v)) return;
    const now = this.ctx.currentTime;
    const t = Math.max(time ?? now, now);
    if (t >= v.releaseAt && (!fast || v.fastRelease)) return;
    const tau = fast ? FAST_RELEASE_TAU : RELEASE_TAU;
    v.releaseAt = t;
    v.fastRelease = fast;
    const gain = v.gain.gain;
    // Huỷ mọi lịch từ t trở đi. Nếu t < start thì sự kiện bật tiếng cũng bị huỷ → gain giữ 0, im lặng.
    gain.cancelScheduledValues(t);
    gain.setTargetAtTime(0, t, tau);
    try {
      v.src.stop(Math.max(t, v.start) + tau * 8);
    } catch {
      // stop() đã gọi trên nguồn đã dừng: bỏ qua.
    }
  }

  /** Nhả mọi tiếng (người chơi + bài nhạc). */
  releaseAll(time?: number, fast = false): void {
    for (const voice of this.voices) this.release(voice, time, fast);
    this.live.clear();
  }

  dispose(): void {
    for (const v of this.voices) {
      v.src.onended = null;
      try {
        v.src.stop();
      } catch {
        // đã dừng
      }
      v.gain.disconnect();
    }
    this.voices.clear();
    this.live.clear();
    this.output.disconnect();
    this.panner.disconnect();
    this.buffers.dispose();
  }

  private startVoice(midi: number, velocity: number, time?: number): VoiceImpl | null {
    if (!this.isLoaded) return null;
    const sampleMidi = this.nearest.get(Math.round(midi));
    if (sampleMidi === undefined) return null;
    const buffer = this.buffers.get(sampleMidi).get();
    if (!buffer) return null;

    const now = this.ctx.currentTime;
    const start = Math.max(time ?? now, now);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = 2 ** ((midi - sampleMidi) / 12);
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setValueAtTime(Math.max(0, Math.min(1, velocity)), start);
    src.connect(gain);
    gain.connect(this.output);

    const voice: VoiceImpl = { midi, start, ended: false, src, gain, releaseAt: Infinity, fastRelease: false };
    src.onended = () => {
      voice.ended = true;
      gain.disconnect();
      this.voices.delete(voice);
      const list = this.live.get(midi);
      if (list) {
        const i = list.indexOf(voice);
        if (i !== -1) list.splice(i, 1);
        if (!list.length) this.live.delete(midi);
      }
    };
    src.start(start);
    this.voices.add(voice);
    return voice;
  }
}
