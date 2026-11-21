// Phần dùng chung cho hai bản MidiService (midir qua Tauri, Web MIDI).

import type { MidiDevice, MidiService } from './types';
import { t } from '../i18n';

/**
 * MidiService gửi được theo giờ hẹn. `time` là performance.now() (ms) lúc thông điệp cần ra đàn.
 * Web MIDI: MIDIOutput.send(data, timestamp). Desktop: bộ lên lịch phía Rust.
 */
export interface ScheduledMidiService extends MidiService {
  sendAt(bytes: number[], time: number): void;
}

export function canSchedule(service: MidiService): service is ScheduledMidiService {
  return typeof (service as Partial<ScheduledMidiService>).sendAt === 'function';
}

// ───────── nhớ thiết bị dùng lần trước ─────────

const STORAGE_KEY = { input: 'piem.midi.input', output: 'piem.midi.output' } as const;
export type MidiPortKind = keyof typeof STORAGE_KEY;

/** Id thiết bị dùng lần trước (null nếu chưa có hoặc người dùng đã chủ động ngắt). */
export function rememberedDevice(kind: MidiPortKind): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY[kind]);
  } catch {
    return null;
  }
}

/** Gọi khi người dùng kết nối (id) hoặc chủ động ngắt (null). Thiết bị bị rút ra thì KHÔNG quên. */
export function rememberDevice(kind: MidiPortKind, id: string | null): void {
  try {
    if (id === null) localStorage.removeItem(STORAGE_KEY[kind]);
    else localStorage.setItem(STORAGE_KEY[kind], id);
  } catch {
    // localStorage bị chặn (chế độ riêng tư…): bỏ qua.
  }
}

// ───────── thông báo lỗi ─────────

export function notFoundMessage(id: string): string {
  return t('Không tìm thấy thiết bị MIDI "{name}". Kiểm tra cáp USB và bật đàn rồi thử lại.', { name: id.replace(/#\d+$/, '') });
}

export function busyMessage(name: string): string {
  return t(
    'Không mở được thiết bị MIDI "{name}": có thể thiết bị đang được ứng dụng khác sử dụng (trên Windows mỗi cổng MIDI chỉ một ứng dụng mở được). Hãy đóng phần mềm đang dùng đàn rồi thử lại.',
    { name },
  );
}

// ───────── tiện ích ─────────

export class Listeners<T extends unknown[]> {
  private readonly set = new Set<(...args: T) => void>();

  add(cb: (...args: T) => void): () => void {
    this.set.add(cb);
    return () => this.set.delete(cb);
  }

  emit(...args: T): void {
    for (const cb of this.set) {
      try {
        cb(...args);
      } catch (err) {
        console.error(err);
      }
    }
  }

  clear(): void {
    this.set.clear();
  }
}

export function sameDevice(a: MidiDevice | null, b: MidiDevice | null): boolean {
  return a?.id === b?.id && a?.name === b?.name;
}
