// Hợp đồng lớp MIDI dùng chung: desktop (Tauri + midir) và web (Web MIDI API).

export interface MidiDevice {
  id: string;
  name: string;
}

export interface MidiNoteEvent {
  type: 'on' | 'off';
  midi: number; // 0..127
  velocity: number; // 0..1 (note-on velocity 0 được báo là 'off')
  /** performance.now() (ms) lúc frontend nhận được sự kiện. */
  time: number;
}

export interface MidiPedalEvent {
  type: 'pedal';
  down: boolean; // CC64 >= 64
  time: number;
}

export type MidiInputEvent = MidiNoteEvent | MidiPedalEvent;

export interface MidiService {
  /** false nếu nền tảng không hỗ trợ (vd. Safari không có Web MIDI). */
  readonly supported: boolean;
  /** Tên nền tảng MIDI để hiển thị: 'midir' | 'Web MIDI' | ... */
  readonly backend: string;
  readonly input: MidiDevice | null;
  readonly output: MidiDevice | null;

  listInputs(): Promise<MidiDevice[]>;
  listOutputs(): Promise<MidiDevice[]>;
  /** null = ngắt kết nối. Ném Error (thông báo tiếng Việt) nếu không mở được thiết bị. */
  connectInput(id: string | null): Promise<void>;
  connectOutput(id: string | null): Promise<void>;

  onEvent(cb: (e: MidiInputEvent) => void): () => void;
  /** Thiết bị cắm/rút hoặc kết nối đổi. */
  onDevicesChanged(cb: () => void): () => void;

  /** Gửi byte MIDI thô ra output đang kết nối (bỏ qua nếu chưa có output). */
  send(bytes: number[]): void;
  dispose(): void;
}
