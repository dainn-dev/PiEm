// OmrService của bản web: gửi file lên server OMR (apps/server, axum + Audiveris), cùng origin.
// Khi dev, Vite proxy /api → http://127.0.0.1:8787 (chạy `npm run server`).
//
//   POST   /api/omr              multipart "file" → { jobId }
//   GET    /api/omr/:id          → OmrProgress + error?, name?, cached?   (poll mỗi ~500 ms)
//   GET    /api/omr/:id/result   → byte .mxl (header x-omr-name, x-omr-cached)
//   DELETE /api/omr/:id          huỷ (khi AbortSignal bị abort)
//   GET    /api/omr/health       → { ok, reason?, engine? }

import { abortError } from './omrTauri';
import type { OmrAvailability, OmrProgress, OmrResult, OmrService } from './omrTypes';
import { getToken } from '../account/session';
import { t } from '../i18n';

const BASE = '/api/omr';
const POLL_MS = 500;
const offline = () => t('Không kết nối được server OMR.');

interface JobStatus extends OmrProgress {
  error?: string;
  name?: string;
  cached?: boolean;
}

/** Đọc `{ error, code? }` từ phản hồi lỗi của server (hoặc lỗi chung khi proxy/server không trả JSON). `code`
 *  (`sign_in_required`, `omr_quota`) gắn vào Error để giao diện mở hộp đăng nhập / bảng nâng cấp. */
async function serverError(res: Response): Promise<Error> {
  try {
    const body = (await res.json()) as { error?: string; code?: string };
    if (body.error) return Object.assign(new Error(body.error), body.code ? { code: body.code } : {});
  } catch {
    // không phải JSON (vd proxy Vite báo server chưa chạy)
  }
  return new Error(res.status >= 500 ? offline() : t('Server OMR trả lỗi {status}', { status: res.status }));
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** fetch nhưng: huỷ → AbortError chuẩn, lỗi mạng → thông báo tiếng Việt. */
async function request(url: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err) {
    if (init.signal?.aborted) throw abortError();
    throw new Error(offline());
  }
}

export class WebOmrService implements OmrService {
  async availability(): Promise<OmrAvailability> {
    try {
      const res = await request(`${BASE}/health`, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return { ok: false, reason: (await serverError(res)).message };
      const body = (await res.json()) as OmrAvailability;
      return { ok: body.ok, reason: body.reason, engine: body.engine };
    } catch {
      return { ok: false, reason: offline() };
    }
  }

  async transcribe(file: File, onProgress: (p: OmrProgress) => void, signal?: AbortSignal): Promise<OmrResult> {
    if (signal?.aborted) throw abortError();
    const form = new FormData();
    form.append('file', file, file.name);
    onProgress({ stage: 'queued', message: t('Đang tải file lên server'), elapsed: 0 });
    // Khi bật khoá Pro, máy chủ cần biết tài khoản để đếm trang (cookie phiên đi kèm sẵn; gửi thêm token cho chắc).
    const token = getToken();
    const created = await request(BASE, { method: 'POST', body: form, signal, headers: token ? { Authorization: `Bearer ${token}` } : undefined });
    if (!created.ok) throw await serverError(created);
    const { jobId } = (await created.json()) as { jobId: string };
    const url = `${BASE}/${encodeURIComponent(jobId)}`;

    // Huỷ → báo server giết Audiveris (keepalive: vẫn gửi được nếu trang đang đóng).
    const onAbort = () => void fetch(url, { method: 'DELETE', keepalive: true }).catch(() => {});
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      for (;;) {
        const res = await request(url, { signal, cache: 'no-store' });
        if (res.status === 404) throw new Error(t('Server OMR không còn giữ việc nhận dạng này (có thể vừa khởi động lại)'));
        if (!res.ok) throw await serverError(res);
        const s = (await res.json()) as JobStatus;
        if (s.error) throw new Error(s.error);
        onProgress({ stage: s.stage, message: s.message, fraction: s.fraction, elapsed: s.elapsed });
        if (s.stage === 'done') {
          const out = await request(`${url}/result`, { signal, cache: 'no-store' });
          if (!out.ok) throw await serverError(out);
          const header = out.headers.get('x-omr-name');
          const name = header ? decodeURIComponent(header) : (s.name ?? 'ban-nhac.mxl');
          const mxl = new Uint8Array(await out.arrayBuffer());
          return { mxl, name, cached: s.cached ?? out.headers.get('x-omr-cached') === 'true', elapsed: s.elapsed };
        }
        await sleep(POLL_MS, signal);
      }
    } catch (err) {
      if (signal?.aborted) throw abortError();
      throw err;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  /** Bản web không mở được MuseScore: tải file .mxl về để người dùng tự mở. */
  async openForEditing(mxl: Uint8Array, name: string): Promise<string | null> {
    const blob = new Blob([new Uint8Array(mxl)], { type: 'application/vnd.recordare.musicxml' });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = name.toLowerCase().endsWith('.mxl') ? name : `${name}.mxl`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
    return null;
  }
}
