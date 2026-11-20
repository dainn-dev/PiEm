// MidiService của bản desktop: gọi lệnh Rust (midir) trong apps/desktop/src-tauri/src/midi/mod.rs.
//
// Lệnh: midi_list_inputs, midi_list_outputs, midi_status, midi_connect_input({id}),
//       midi_connect_output({id}), midi_send({messages: [{bytes, delayMs?}]}).
// Sự kiện: 'midi:input' ({type,midi,velocity} | {type:'pedal',down}), 'midi:devices-changed'
//          ({inputs, outputs, input, output}). `time` được gắn ở đây = performance.now() lúc nhận.
// Id thiết bị: "<tên>#<k>" (k = thứ tự trong các cổng cùng tên), ổn định khi cắm sang cổng USB khác.

import { Listeners, rememberDevice, sameDevice, type ScheduledMidiService } from './midiCommon';
import type { MidiDevice, MidiInputEvent } from './types';

type RawInputEvent =
  | { type: 'on' | 'off'; midi: number; velocity: number }
  | { type: 'pedal'; down: boolean };

interface MidiStatus {
  input: MidiDevice | null;
  output: MidiDevice | null;
}

interface DevicesChanged extends MidiStatus {
  inputs: MidiDevice[];
  outputs: MidiDevice[];
}

interface OutMessage {
  bytes: number[];
  delayMs?: number;
}

type Api = {
  invoke: typeof import('@tauri-apps/api/core').invoke;
  listen: typeof import('@tauri-apps/api/event').listen;
};

let apiPromise: Promise<Api> | null = null;
/** Nạp @tauri-apps/api khi cần (bản web không kéo theo). */
function api(): Promise<Api> {
  apiPromise ??= Promise.all([import('@tauri-apps/api/core'), import('@tauri-apps/api/event')]).then(
    ([core, event]) => ({ invoke: core.invoke, listen: event.listen }),
  );
  return apiPromise;
}

function errorMessage(err: unknown): string {
  return typeof err === 'string' ? err : err instanceof Error ? err.message : String(err);
}

export class TauriMidiService implements ScheduledMidiService {
  readonly supported = true;
  readonly backend = 'midir';
  input: MidiDevice | null = null;
  output: MidiDevice | null = null;

  private readonly events = new Listeners<[MidiInputEvent]>();
  private readonly devices = new Listeners<[]>();
  private readonly unlisteners: Promise<() => void>[] = [];
  /** Thông điệp chờ gửi trong cùng một lượt JS → gộp vào một lần invoke (giữ đúng thứ tự). */
  private batch: { bytes: number[]; time: number | null }[] = [];
  private disposed = false;

  constructor() {
    const ready = api();
    this.unlisteners.push(
      ready.then((a) =>
        a.listen<RawInputEvent>('midi:input', (e) => {
          const time = performance.now();
          this.events.emit({ ...e.payload, time } as MidiInputEvent);
        }),
      ),
      ready.then((a) =>
        a.listen<DevicesChanged>('midi:devices-changed', (e) => {
          this.input = e.payload.input;
          this.output = e.payload.output;
          this.devices.emit();
        }),
      ),
    );
    // Rust giữ kết nối qua các lần tải lại trang (HMR khi dev): đồng bộ trạng thái ban đầu.
    void ready
      .then((a) => a.invoke<MidiStatus>('midi_status'))
      .then((s) => {
        if (this.disposed || (sameDevice(s.input, this.input) && sameDevice(s.output, this.output))) return;
        this.input = s.input;
        this.output = s.output;
        this.devices.emit();
      })
      .catch((err) => console.warn('midi_status:', err));
  }

  async listInputs(): Promise<MidiDevice[]> {
    return this.call<MidiDevice[]>('midi_list_inputs');
  }

  async listOutputs(): Promise<MidiDevice[]> {
    return this.call<MidiDevice[]>('midi_list_outputs');
  }

  async connectInput(id: string | null): Promise<void> {
    try {
      this.input = await this.call<MidiDevice | null>('midi_connect_input', { id });
    } catch (err) {
      this.input = null; // cổng cũ đã bị đóng trước khi mở cổng mới
      this.devices.emit();
      throw err;
    }
    rememberDevice('input', id);
    this.devices.emit();
  }

  async connectOutput(id: string | null): Promise<void> {
    try {
      this.output = await this.call<MidiDevice | null>('midi_connect_output', { id });
    } catch (err) {
      this.output = null;
      this.devices.emit();
      throw err;
    }
    rememberDevice('output', id);
    this.devices.emit();
  }

  onEvent(cb: (e: MidiInputEvent) => void): () => void {
    return this.events.add(cb);
  }

  onDevicesChanged(cb: () => void): () => void {
    return this.devices.add(cb);
  }

  send(bytes: number[]): void {
    this.enqueue(bytes, null);
  }

  /** `time`: performance.now() (ms). Rust giữ lịch và gửi đúng giờ (lệch ~1 ms + độ trễ IPC). */
  sendAt(bytes: number[], time: number): void {
    this.enqueue(bytes, time);
  }

  dispose(): void {
    this.disposed = true;
    for (const p of this.unlisteners) void p.then((un) => un()).catch(() => {});
    this.events.clear();
    this.devices.clear();
    // Không ngắt kết nối phía Rust: trạng thái do Rust giữ, lần tạo service sau đồng bộ lại.
  }

  // ───────── nội bộ ─────────

  private async call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
    const { invoke } = await api();
    try {
      return await invoke<T>(cmd, args);
    } catch (err) {
      throw new Error(errorMessage(err));
    }
  }

  private enqueue(bytes: number[], time: number | null): void {
    if (!this.output || this.disposed) return;
    if (!this.batch.length) queueMicrotask(() => this.flushBatch());
    this.batch.push({ bytes: [...bytes], time });
  }

  private flushBatch(): void {
    const batch = this.batch;
    this.batch = [];
    if (!batch.length) return;
    const now = performance.now();
    const messages: OutMessage[] = batch.map(({ bytes, time }) =>
      time === null ? { bytes } : { bytes, delayMs: Math.max(0, time - now) },
    );
    void this.call('midi_send', { messages }).catch((err) => console.warn('midi_send:', err));
  }
}
