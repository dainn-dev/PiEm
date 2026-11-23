// Nghe tiếng đàn qua micro: getUserMedia (tắt khử vọng / lọc ồn / tự chỉnh âm lượng — các xử lý cho tiếng nói làm méo
// tiếng nhạc) → AudioWorklet (capture-worklet.js) → bộ nghe trong piano-core (WASM, xem crates/piano-core/src/listen)
// → sự kiện nốt { on/off, midi, thời điểm theo performance.now() }.
//
// Gợi ý từ bản nhạc (setHints): nốt người chơi sắp phải bấm (ngưỡng thấp hơn) và nốt app đang tự phát qua loa (bị bỏ qua
// nếu lọt vào micro). Cài đặt (bật, micro, độ nhạy) lưu trong localStorage.

import workletSource from './capture-worklet.js?raw';

// Nạp worklet bằng Blob URL (giống nhau ở dev và bản build): Vite nhúng file nhỏ thành data: URL, mà addModule với
// data: URL không chắc chạy trên mọi WebView (WKWebView của macOS).
let workletUrl: string | null = null;
const getWorkletUrl = () => (workletUrl ??= URL.createObjectURL(new Blob([workletSource], { type: 'text/javascript' })));
import { loadCore, type Core } from '../../core';
import { t } from '../../i18n';

export interface MicNoteEvent {
  type: 'on' | 'off';
  midi: number;
  velocity: number;
  /** performance.now() (ms) ước lượng lúc phím được đánh / nhả. */
  time: number;
  /** Nốt nằm trong gợi ý từ bản nhạc. */
  expected: boolean;
}

export type MicSensitivity = 'low' | 'mid' | 'high';
export type MicStatus = 'off' | 'starting' | 'on' | 'error';

export interface MicSettings {
  enabled: boolean;
  deviceId: string | null;
  sensitivity: MicSensitivity;
}

interface RawEvent {
  kind: 'on' | 'off';
  midi: number;
  velocity: number;
  time: number;
  strength: number;
  expected: boolean;
}

type NoteListener = InstanceType<Core['NoteListener']>;

const KEY = 'piem.mic';
const SENSITIVITY: Record<MicSensitivity, number> = { low: 0.7, mid: 1, high: 1.4 };

function load(): MicSettings {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<MicSettings> | null;
    return {
      // Mặc định nghe qua micro (icon tai ở màn đàn); người dùng tắt (chuyển sang đàn MIDI) thì nhớ.
      enabled: v?.enabled !== false,
      deviceId: typeof v?.deviceId === 'string' ? v.deviceId : null,
      sensitivity: v?.sensitivity === 'low' || v?.sensitivity === 'high' ? v.sensitivity : 'mid',
    };
  } catch {
    return { enabled: true, deviceId: null, sensitivity: 'mid' };
  }
}

/** Lỗi getUserMedia → câu tiếng Việt. */
function describe(err: unknown): string {
  const name = (err as { name?: string })?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return t('Chưa được cấp quyền dùng micro — cho phép trong cài đặt quyền của trình duyệt / hệ điều hành');
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return t('Không tìm thấy micro');
  if (name === 'NotReadableError') return t('Micro đang bị ứng dụng khác dùng');
  return t('Không mở được micro: {e}', { e: err instanceof Error ? err.message : String(err) });
}

export class MicListener {
  /** Nền tảng có getUserMedia + AudioWorklet (trang HTTPS / localhost / app). */
  readonly supported =
    typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof AudioWorkletNode !== 'undefined';

  private s: MicSettings = load();
  private _status: MicStatus = 'off';
  private _error: string | null = null;
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private listener: NoteListener | null = null;
  private expected = new Uint8Array(0);
  private suppressed = new Uint8Array(0);
  private readonly noteListeners = new Set<(e: MicNoteEvent) => void>();
  private readonly changeListeners = new Set<() => void>();
  /** Lần bật gần nhất (để bỏ kết quả của lần bật cũ nếu người dùng bật/tắt nhanh). */
  private session = 0;
  private resumeOnGesture: (() => void) | null = null;

  get settings(): Readonly<MicSettings> {
    return this.s;
  }
  get status(): MicStatus {
    return this._status;
  }
  get error(): string | null {
    return this._error;
  }
  /** Mức âm micro (dBFS) của ~10 ms gần nhất. */
  get levelDb(): number {
    return this.listener?.level_db() ?? -120;
  }
  /** Hệ số khuếch đại bộ nghe đang dùng (tự chỉnh mức vào). */
  get gain(): number {
    return this.listener?.gain() ?? 1;
  }
  /** Chuẩn A4 (Hz) đo được từ tiếng đàn. */
  get a4(): number {
    return this.listener?.a4() ?? 440;
  }

  onNote(cb: (e: MicNoteEvent) => void): () => void {
    this.noteListeners.add(cb);
    return () => this.noteListeners.delete(cb);
  }

  onChange(cb: () => void): () => void {
    this.changeListeners.add(cb);
    return () => this.changeListeners.delete(cb);
  }

  /** Đổi cài đặt; bật/tắt hoặc đổi micro thì mở / đóng micro tương ứng. */
  set(patch: Partial<MicSettings>): void {
    const prev = this.s;
    this.s = { ...prev, ...patch };
    try {
      localStorage.setItem(KEY, JSON.stringify(this.s));
    } catch {
      // không lưu được thì thôi
    }
    this.listener?.set_sensitivity(SENSITIVITY[this.s.sensitivity]);
    if (this.s.enabled && (!prev.enabled || prev.deviceId !== this.s.deviceId)) void this.start();
    else if (!this.s.enabled && prev.enabled) this.stop();
    this.emit();
  }

  /** Mở micro nếu đang bật trong cài đặt (gọi khi khởi động app). */
  resume(): void {
    if (this.s.enabled && this._status === 'off') void this.start();
  }

  /** Gợi ý từ bản nhạc. `expected`: nốt sắp phải bấm; `suppressed`: nốt app đang tự phát. */
  setHints(expected: readonly number[], suppressed: readonly number[]): void {
    this.expected = Uint8Array.from(expected);
    this.suppressed = Uint8Array.from(suppressed);
    this.listener?.set_expected(this.expected);
    this.listener?.set_suppressed(this.suppressed);
  }

  /** Đo lại độ lệch chuẩn của đàn từ đầu (A4 = 440 Hz). */
  resetTuning(): void {
    this.listener?.set_a4(440);
    this.emit();
  }

  /** Danh sách micro (tên chỉ có sau khi đã cấp quyền). */
  async listDevices(): Promise<{ id: string; name: string }[]> {
    if (!this.supported) return [];
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'audioinput')
      .map((d, i) => ({ id: d.deviceId, name: d.label || `Micro ${i + 1}` }));
  }

  dispose(): void {
    this.stop();
    this.noteListeners.clear();
    this.changeListeners.clear();
  }

  private async start(): Promise<void> {
    if (!this.supported) {
      this.fail(t('Trình duyệt / thiết bị này không cho dùng micro'));
      return;
    }
    this.stop();
    const session = ++this.session;
    this._status = 'starting';
    this._error = null;
    this.emit();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: this.s.deviceId ? { exact: this.s.deviceId } : undefined,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        },
      });
      if (session !== this.session) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const ctx = new AudioContext({ latencyHint: 'interactive' });
      await ctx.audioWorklet.addModule(getWorkletUrl());
      const core = await loadCore();
      if (session !== this.session) {
        stream.getTracks().forEach((t) => t.stop());
        void ctx.close();
        return;
      }
      const listener = new core.NoteListener(ctx.sampleRate);
      listener.set_sensitivity(SENSITIVITY[this.s.sensitivity]);
      listener.set_expected(this.expected);
      listener.set_suppressed(this.suppressed);
      const source = ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(ctx, 'piem-capture', { numberOfInputs: 1, numberOfOutputs: 0 });
      node.port.onmessage = (e: MessageEvent<{ frame: number; samples: Float32Array }>) => this.handle(e.data);
      source.connect(node);
      this.ctx = ctx;
      this.stream = stream;
      this.node = node;
      this.listener = listener;
      // Trình duyệt chỉ cho chạy AudioContext sau một cú bấm của người dùng.
      if (ctx.state !== 'running') {
        const resume = () => void ctx.resume();
        this.resumeOnGesture = resume;
        window.addEventListener('pointerdown', resume, { once: true, capture: true });
        window.addEventListener('keydown', resume, { once: true, capture: true });
        void ctx.resume();
      }
      stream.getTracks()[0]?.addEventListener('ended', () => {
        if (session === this.session) this.fail(t('Micro đã bị ngắt'));
      });
      this._status = 'on';
      this.emit();
    } catch (err) {
      if (session === this.session) this.fail(describe(err));
    }
  }

  private stop(): void {
    this.session++;
    if (this.resumeOnGesture) {
      window.removeEventListener('pointerdown', this.resumeOnGesture, { capture: true });
      window.removeEventListener('keydown', this.resumeOnGesture, { capture: true });
      this.resumeOnGesture = null;
    }
    this.node?.port.close();
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.ctx?.close();
    this.listener?.free();
    this.node = null;
    this.stream = null;
    this.ctx = null;
    this.listener = null;
    if (this._status !== 'error') this._status = 'off';
  }

  private fail(message: string): void {
    this.stop();
    this._status = 'error';
    this._error = message;
    this.emit();
  }

  private handle(data: { frame: number; samples: Float32Array }): void {
    const { ctx, listener } = this;
    if (!ctx || !listener) return;
    const events = listener.push(data.samples, data.frame / ctx.sampleRate) as RawEvent[];
    if (!events.length) return;
    // Giờ AudioContext → performance.now(): cặp mốc của chính AudioContext (dự phòng: so với currentTime).
    const ts = ctx.getOutputTimestamp?.();
    const toPerf =
      ts && ts.performanceTime && ts.contextTime
        ? (t: number) => ts.performanceTime! + (t - ts.contextTime!) * 1000
        : (t: number) => performance.now() - (ctx.currentTime - t) * 1000;
    for (const e of events) {
      const out: MicNoteEvent = { type: e.kind, midi: e.midi, velocity: e.velocity, time: toPerf(e.time), expected: e.expected };
      for (const cb of this.noteListeners) cb(out);
    }
  }

  private emit(): void {
    for (const cb of this.changeListeners) cb();
  }
}
