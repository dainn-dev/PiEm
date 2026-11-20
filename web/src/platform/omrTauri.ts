// OmrService của bản desktop: chạy Audiveris cục bộ qua lệnh Rust (apps/desktop/src-tauri/src/omr.rs).
//
// Lệnh:
//   omr_availability()                        → { ok, reason?, engine? }
//   omr_transcribe(<byte thô>, headers x-omr-job, x-omr-name) → ArrayBuffer khung:
//       [u32 LE độ dài meta][meta JSON {name, cached, elapsed}][byte .mxl]; lỗi 'cancelled' khi bị huỷ
//   omr_cancel({ jobId })                     → boolean
//   omr_open_for_editing(<byte .mxl>, header x-omr-name) → đường dẫn file đã ghi (mở bằng MuseScore)
// Sự kiện: 'omr:progress' → { jobId, progress: OmrProgress }.
// Byte được gửi thô (InvokeBody::Raw), không mã hoá JSON; tên file qua header (encodeURIComponent).

import type { OmrAvailability, OmrProgress, OmrResult, OmrService } from './omrTypes';

interface ProgressEvent {
  jobId: string;
  progress: OmrProgress;
}

interface ResultMeta {
  name: string;
  cached: boolean;
  elapsed: number;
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

export function abortError(): DOMException {
  return new DOMException('Đã huỷ nhận dạng', 'AbortError');
}

/** Tách khung trả về của `omr_transcribe`. */
export function decodeFramed(buf: ArrayBuffer): OmrResult {
  const metaLen = new DataView(buf).getUint32(0, true);
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, metaLen))) as ResultMeta;
  return { mxl: new Uint8Array(buf.slice(4 + metaLen)), name: meta.name, cached: meta.cached, elapsed: meta.elapsed };
}

export class TauriOmrService implements OmrService {
  async availability(): Promise<OmrAvailability> {
    try {
      const { invoke } = await api();
      return await invoke<OmrAvailability>('omr_availability');
    } catch (err) {
      return { ok: false, reason: errorMessage(err) };
    }
  }

  async transcribe(file: File, onProgress: (p: OmrProgress) => void, signal?: AbortSignal): Promise<OmrResult> {
    if (signal?.aborted) throw abortError();
    const { invoke, listen } = await api();
    const jobId = crypto.randomUUID();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const unlisten = await listen<ProgressEvent>('omr:progress', (e) => {
      if (e.payload.jobId === jobId) onProgress(e.payload.progress);
    });
    const onAbort = () => void invoke('omr_cancel', { jobId }).catch(() => {});
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      if (signal?.aborted) throw abortError();
      const buf = await invoke<ArrayBuffer>('omr_transcribe', bytes, {
        headers: { 'x-omr-job': jobId, 'x-omr-name': encodeURIComponent(file.name) },
      });
      if (signal?.aborted) throw abortError();
      return decodeFramed(buf);
    } catch (err) {
      if (signal?.aborted || err === 'cancelled') throw abortError();
      throw err instanceof DOMException ? err : new Error(errorMessage(err));
    } finally {
      signal?.removeEventListener('abort', onAbort);
      unlisten();
    }
  }

  async openForEditing(mxl: Uint8Array, name: string): Promise<string | null> {
    const { invoke } = await api();
    try {
      return await invoke<string>('omr_open_for_editing', new Uint8Array(mxl), {
        headers: { 'x-omr-name': encodeURIComponent(name) },
      });
    } catch (err) {
      throw new Error(errorMessage(err));
    }
  }
}
