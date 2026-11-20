// Điểm vào lớp MIDI: chọn bản midir (desktop Tauri) hoặc Web MIDI (trình duyệt).
//
//   const midi = createMidiService();
//   const offEvents = midi.onEvent((e) => …);             // note on/off, pedal (time = performance.now())
//   const stopAuto = autoConnect(midi, { onError: showError }); // nối lại thiết bị dùng lần trước
//   await midi.connectInput(id);                           // người dùng chọn → được nhớ cho lần sau
//
// Thiết bị đã chọn được nhớ trong localStorage ('piem.midi.input' / 'piem.midi.output'); ngắt chủ
// động (connect…(null)) thì quên, bị rút cáp thì vẫn nhớ và autoConnect nối lại khi cắm lại.

import { isDesktop } from '../platform';
import { rememberedDevice } from './midiCommon';
import { TauriMidiService } from './midiTauri';
import type { MidiService } from './types';
import { WebMidiService } from './midiWeb';

export { canSchedule, rememberedDevice, type ScheduledMidiService } from './midiCommon';
export type { MidiDevice, MidiInputEvent, MidiService } from './types';

export function createMidiService(): MidiService {
  // Android: không có midir → Web MIDI của WebView (thường không hỗ trợ → báo "Không hỗ trợ MIDI").
  return isDesktop ? new TauriMidiService() : new WebMidiService();
}

export interface AutoConnectOptions {
  /** Có tự nối lại output (MIDI ra đàn) không. Mặc định true. */
  output?: boolean;
  /** Lỗi khi nối lại (vd. đàn đang bị ứng dụng khác dùng). */
  onError?: (message: string) => void;
}

/**
 * Nối lại thiết bị dùng lần trước nếu đang có mặt: thử ngay, rồi thử lại mỗi khi danh sách thiết bị
 * đổi (cắm đàn vào sau khi mở app). Không có thiết bị nào được nhớ thì không làm gì (bản web không
 * hỏi quyền MIDI). Trả về hàm dừng theo dõi.
 */
export function autoConnect(service: MidiService, options: AutoConnectOptions = {}): () => void {
  if (!service.supported) return () => {};
  const wantOutput = options.output ?? true;
  let running = false;
  let again = false;
  let stopped = false;
  /** Id đã thử mà lỗi: không thử lại tới khi danh sách thiết bị thật sự đổi. */
  const failed = new Set<string>();
  let lastLists = '';

  const attempt = async (kind: 'input' | 'output'): Promise<boolean> => {
    const id = rememberedDevice(kind);
    if (!id || service[kind] || failed.has(`${kind}:${id}`)) return false;
    const list = kind === 'input' ? await service.listInputs() : await service.listOutputs();
    if (stopped || service[kind] || !list.some((d) => d.id === id)) return false;
    try {
      if (kind === 'input') await service.connectInput(id);
      else await service.connectOutput(id);
    } catch (err) {
      failed.add(`${kind}:${id}`);
      options.onError?.(err instanceof Error ? err.message : String(err));
    }
    return true;
  };

  const run = async (): Promise<void> => {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      const wantsAny = !!rememberedDevice('input') || (wantOutput && !!rememberedDevice('output'));
      if (wantsAny) {
        // Danh sách thiết bị đổi → cho thử lại các id từng lỗi.
        const lists = JSON.stringify([await service.listInputs(), wantOutput ? await service.listOutputs() : []]);
        if (lists !== lastLists) failed.clear();
        lastLists = lists;
        await attempt('input');
        if (wantOutput) await attempt('output');
      }
    } catch (err) {
      console.warn('MIDI autoConnect:', err);
    } finally {
      running = false;
      if (again && !stopped) {
        again = false;
        void run();
      }
    }
  };

  void run();
  const off = service.onDevicesChanged(() => void run());
  return () => {
    stopped = true;
    off();
  };
}
