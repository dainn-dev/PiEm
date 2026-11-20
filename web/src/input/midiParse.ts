// Đọc thông điệp MIDI thô (Web MIDI) thành MidiInputEvent. Cùng quy tắc với bản Rust
// (apps/desktop/src-tauri/src/midi/parse.rs): mọi kênh, note-on velocity 0 = off, CC64 >= 64 = pedal
// xuống; bỏ system (clock, active sensing, sysex), CC khác, pitch bend, aftertouch.

import type { MidiInputEvent } from './types';

export function parseMidiMessage(data: ArrayLike<number>, time: number): MidiInputEvent | null {
  if (data.length < 3) return null;
  const status = data[0];
  const d1 = data[1];
  const d2 = data[2];
  if (status < 0x80 || status >= 0xf0 || d1 >= 0x80 || d2 >= 0x80) return null;
  switch (status & 0xf0) {
    case 0x90:
      return d2 > 0
        ? { type: 'on', midi: d1, velocity: d2 / 127, time }
        : { type: 'off', midi: d1, velocity: 0, time };
    case 0x80:
      return { type: 'off', midi: d1, velocity: d2 / 127, time };
    case 0xb0:
      return d1 === 64 ? { type: 'pedal', down: d2 >= 64, time } : null;
    default:
      return null;
  }
}

/** Pedal nửa (half-pedal) gửi CC64 liên tục; chỉ cho qua khi trạng thái lên/xuống đổi. */
export class PedalFilter {
  private last: boolean | null = null;

  pass(e: MidiInputEvent): boolean {
    if (e.type !== 'pedal') return true;
    if (e.down === this.last) return false;
    this.last = e.down;
    return true;
  }

  reset(): void {
    this.last = null;
  }
}

/** Tắt mọi nốt + nhả pedal trên 16 kênh (gửi trước khi ngắt output để không kẹt nốt trên đàn). */
export function silenceMessages(): number[][] {
  const out: number[][] = [];
  for (let ch = 0; ch < 16; ch++) out.push([0xb0 | ch, 64, 0], [0xb0 | ch, 123, 0]);
  return out;
}
