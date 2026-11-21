// MidiService trên Web MIDI API (bản web). Xin quyền (requestMIDIAccess, không sysex) lần đầu khi cần.

import {
  Listeners,
  busyMessage,
  notFoundMessage,
  rememberDevice,
  type ScheduledMidiService,
} from './midiCommon';
import { PedalFilter, parseMidiMessage, silenceMessages } from './midiParse';
import type { MidiDevice, MidiInputEvent } from './types';
import { t } from '../i18n';

/** Gộp các statechange liên tiếp (mỗi cổng, mỗi lần mở/đóng đều bắn một sự kiện). */
const STATECHANGE_DEBOUNCE_MS = 50;

function deviceOf(port: MIDIPort): MidiDevice {
  return { id: port.id, name: port.name?.trim() || port.manufacturer?.trim() || t('Thiết bị MIDI') };
}

export class WebMidiService implements ScheduledMidiService {
  readonly backend = 'Web MIDI';
  readonly supported: boolean;
  input: MidiDevice | null = null;
  output: MidiDevice | null = null;

  private access: Promise<MIDIAccess> | null = null;
  private inPort: MIDIInput | null = null;
  private outPort: MIDIOutput | null = null;
  private readonly events = new Listeners<[MidiInputEvent]>();
  private readonly devices = new Listeners<[]>();
  private readonly pedal = new PedalFilter();
  private changeTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  private readonly nav: Navigator | undefined;

  /** `nav` chỉ để test thay navigator giả. */
  constructor(nav: Navigator | undefined = typeof navigator === 'undefined' ? undefined : navigator) {
    this.nav = nav;
    this.supported = !!nav && typeof nav.requestMIDIAccess === 'function';
  }

  async listInputs(): Promise<MidiDevice[]> {
    const access = await this.getAccess();
    return [...access.inputs.values()].filter((p) => p.state === 'connected').map(deviceOf);
  }

  async listOutputs(): Promise<MidiDevice[]> {
    const access = await this.getAccess();
    return [...access.outputs.values()].filter((p) => p.state === 'connected').map(deviceOf);
  }

  async connectInput(id: string | null): Promise<void> {
    this.closeInput();
    if (id === null) {
      rememberDevice('input', null);
      this.devices.emit();
      return;
    }
    const access = await this.getAccess();
    const port = access.inputs.get(id);
    if (!port || port.state !== 'connected') throw new Error(notFoundMessage(id));
    try {
      await port.open();
    } catch {
      throw new Error(busyMessage(deviceOf(port).name));
    }
    this.closeInput(); // phòng khi connectInput khác chạy xen giữa lúc chờ open()
    this.inPort = port;
    this.input = deviceOf(port);
    this.pedal.reset();
    port.onmidimessage = (e) => this.handleMessage(e);
    rememberDevice('input', id);
    this.devices.emit();
  }

  async connectOutput(id: string | null): Promise<void> {
    this.closeOutput();
    if (id === null) {
      rememberDevice('output', null);
      this.devices.emit();
      return;
    }
    const access = await this.getAccess();
    const port = access.outputs.get(id);
    if (!port || port.state !== 'connected') throw new Error(notFoundMessage(id));
    try {
      await port.open();
    } catch {
      throw new Error(busyMessage(deviceOf(port).name));
    }
    this.closeOutput();
    this.outPort = port;
    this.output = deviceOf(port);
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
    this.trySend(bytes);
  }

  /** `time`: performance.now() (ms); trình duyệt tự gửi đúng giờ. */
  sendAt(bytes: number[], time: number): void {
    this.trySend(bytes, time);
  }

  dispose(): void {
    this.disposed = true;
    this.closeInput();
    this.closeOutput();
    if (this.changeTimer !== null) clearTimeout(this.changeTimer);
    void this.access?.then((a) => (a.onstatechange = null)).catch(() => {});
    this.events.clear();
    this.devices.clear();
  }

  // ───────── nội bộ ─────────

  private getAccess(): Promise<MIDIAccess> {
    if (!this.supported || !this.nav) {
      return Promise.reject(new Error(t('Trình duyệt này không hỗ trợ Web MIDI (hãy dùng Chrome hoặc Edge, hoặc bản desktop).')));
    }
    if (!this.access) {
      this.access = this.nav.requestMIDIAccess({ sysex: false }).then(
        (access) => {
          access.onstatechange = (e) => this.handleStateChange(e as MIDIConnectionEvent);
          return access;
        },
        (err: unknown) => {
          this.access = null; // cho phép thử lại (vd. người dùng đổi quyền)
          const denied = err instanceof DOMException && (err.name === 'SecurityError' || err.name === 'NotAllowedError');
          throw new Error(
            denied
              ? t('Trình duyệt chưa cho phép truy cập MIDI. Hãy cho phép quyền "Điều khiển thiết bị MIDI" rồi thử lại.')
              : t('Không truy cập được MIDI: {e}', { e: err instanceof Error ? err.message : String(err) }),
          );
        },
      );
    }
    return this.access;
  }

  private handleMessage(e: MIDIMessageEvent): void {
    if (!e.data) return;
    // timeStamp của sự kiện cùng đồng hồ với performance.now(); phòng giá trị lạ thì lấy giờ hiện tại.
    const now = performance.now();
    const time = e.timeStamp > 0 && e.timeStamp <= now + 1 ? e.timeStamp : now;
    const ev = parseMidiMessage(e.data, time);
    if (ev && this.pedal.pass(ev)) this.events.emit(ev);
  }

  private handleStateChange(e: MIDIConnectionEvent): void {
    if (this.disposed) return;
    const port = e.port;
    // Thiết bị đang dùng bị rút ra → bỏ kết nối (vẫn nhớ id để tự nối lại khi cắm lại).
    if (port && port.state === 'disconnected') {
      if (port === this.inPort || port.id === this.inPort?.id) this.closeInput();
      if (port === this.outPort || port.id === this.outPort?.id) this.closeOutput(false);
    }
    if (this.changeTimer !== null) clearTimeout(this.changeTimer);
    this.changeTimer = setTimeout(() => {
      this.changeTimer = null;
      if (!this.disposed) this.devices.emit();
    }, STATECHANGE_DEBOUNCE_MS);
  }

  private trySend(bytes: number[], time?: number): void {
    if (!this.outPort) return;
    try {
      this.outPort.send(bytes, time);
    } catch (err) {
      console.warn('MIDI out:', err);
    }
  }

  private closeInput(): void {
    const port = this.inPort;
    this.inPort = null;
    this.input = null;
    if (!port) return;
    port.onmidimessage = null;
    void port.close().catch(() => {});
  }

  private closeOutput(silence = true): void {
    const port = this.outPort;
    this.outPort = null;
    this.output = null;
    if (!port) return;
    if (silence) {
      try {
        for (const m of silenceMessages()) port.send(m);
      } catch {
        // cổng đã mất
      }
    }
    void port.close().catch(() => {});
  }
}
