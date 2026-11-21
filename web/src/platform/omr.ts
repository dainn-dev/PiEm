// Điểm vào OMR (PDF/ảnh bản nhạc → MusicXML .mxl bằng Audiveris): desktop chạy cục bộ qua Tauri,
// web gửi lên server OMR (apps/server). Hợp đồng: ./omrTypes.ts.
//
//   const omr = createOmrService();
//   const { ok, reason, engine } = await omr.availability();
//   const ac = new AbortController();
//   const res = await omr.transcribe(file, (p) => show(p.stage, p.message, p.fraction), ac.signal);
//   // ac.abort() → Audiveris bị dừng, promise ném DOMException 'AbortError'
//   await omr.openForEditing(res.mxl, res.name); // desktop: mở MuseScore; web: tải file về

import { isAndroid, isDesktop } from './index';
import { TauriOmrService } from './omrTauri';
import { WebOmrService } from './omrWeb';
import type { OmrService } from './omrTypes';
import { t } from '../i18n';

export type { OmrAvailability, OmrProgress, OmrResult, OmrService } from './omrTypes';

export function createOmrService(): OmrService {
  if (isAndroid) return androidOmr;
  return isDesktop ? new TauriOmrService() : new WebOmrService();
}

/** Android: Audiveris không chạy được trên điện thoại → mở MusicXML/MIDI, PDF thì nhận dạng trên máy tính. */
const androidOmr: OmrService = {
  async availability() {
    return { ok: false, reason: t('Bản Android chưa nhận dạng được PDF / ảnh bản nhạc.') };
  },
  async transcribe() {
    throw new Error(t('Bản Android chưa nhận dạng được PDF / ảnh bản nhạc.'));
  },
  async openForEditing() {
    return null;
  },
};
