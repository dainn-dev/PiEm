// Client có kiểu cho API tài khoản / bài / chia sẻ / tiến độ học của piem-server (apps/server/src/account).
//
// Gốc máy chủ (serverBase):
// - Bản web: cùng origin (`/api/...`, như platform/omrWeb.ts); khi dev Vite proxy /api → 127.0.0.1:8787.
// - App Tauri: máy chủ công khai DEFAULT_SERVER (dev: cùng origin qua proxy của Vite).
// - Ghi đè: setServerBase(url) (lưu localStorage `piem.server`) hoặc biến build VITE_PIEM_SERVER.
//
// Lỗi: mọi hàm ném ApiError (status 0 = mất mạng / không gọi được máy chủ). 401 trên request có phiên → bỏ phiên ở máy
// này (store.clearSession) rồi ném. 429 → tự thử lại một lần nếu máy chủ bảo chờ ≤ 5 s, quá thì ném (retryAfter giây).
// 409 của PUT bài / tiến độ KHÔNG ném: trả `{ ok: false, conflict }` để lớp đồng bộ gộp 3 chiều rồi PUT lại.

import type { Composition } from '../compose/types';
import { getLang, t } from '../i18n';
import { isTauri } from '../platform';
import { clearReferral, pendingReferral } from './referral';
import { clearSession, getState, getToken } from './store';
import type {
  AuthConfig,
  CollaboratorList,
  Collaborator,
  EmailCodeResult,
  HistoryDoc,
  HistoryEntry,
  LoginResult,
  PieceDoc,
  PieceMeta,
  ProgressDoc,
  PutResult,
  ShareInfo,
  ShareMode,
  SharedPiece,
  User,
} from './types';

export type * from './types';

/** Máy chủ PiEm công khai (PLAN.md) — app Tauri gọi tới đây khi không ghi đè. */
export const DEFAULT_SERVER = 'https://piano.dainn.online';
const SERVER_KEY = 'piem.server';
const DEVICE_ID_KEY = 'piem.device_id';
/** Tự thử lại 429 khi phải chờ không quá chừng này giây. */
const AUTO_RETRY_MAX_S = 5;

/** Mã định danh thiết bị client (lưu trong localStorage để máy chủ nhận diện cùng thiết bị). */
export function getDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
      id = 'dev_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return 'dev_ephemeral';
  }
}

function normBase(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/** Gốc máy chủ, không có `/` cuối; '' = cùng origin với trang. */
export function serverBase(): string {
  try {
    const saved = localStorage.getItem(SERVER_KEY);
    if (saved) return normBase(saved);
  } catch {
    // bỏ qua
  }
  const env = import.meta.env.VITE_PIEM_SERVER as string | undefined;
  if (env) return normBase(env);
  return isTauri && !import.meta.env.DEV ? DEFAULT_SERVER : '';
}

/** Đổi máy chủ (vd máy chủ tự dựng); null = về mặc định. Phiên của máy chủ cũ bị bỏ. */
export function setServerBase(url: string | null): void {
  try {
    if (url && normBase(url)) localStorage.setItem(SERVER_KEY, normBase(url));
    else localStorage.removeItem(SERVER_KEY);
  } catch {
    // bỏ qua
  }
  clearSession();
}

/** URL tuyệt đối (hoặc tương đối khi cùng origin) của một đường dẫn API, vd apiUrl('/api/me'). */
export function apiUrl(path: string): string {
  return serverBase() + path;
}

export class ApiError extends Error {
  /** Mã HTTP; 0 = không gọi được máy chủ (mất mạng, máy chủ tắt, CORS…). */
  readonly status: number;
  /** Thân JSON lỗi của máy chủ (`{ error, … }`), nếu có. */
  readonly body: Record<string, unknown> | null;
  /** 429: số giây nên chờ. */
  readonly retryAfter?: number;

  constructor(status: number, message: string, body: Record<string, unknown> | null = null, retryAfter?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
    this.retryAfter = retryAfter;
  }

  /** Lỗi mạng / máy chủ không chạy (502/503/504 qua nginx) — nên thử lại sau, dữ liệu trên máy vẫn giữ. */
  get offline(): boolean {
    return this.status === 0 || this.status === 502 || this.status === 503 || this.status === 504;
  }
  get unauthorized(): boolean {
    return this.status === 401;
  }
  get rateLimited(): boolean {
    return this.status === 429;
  }
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError;
}

function abortError(): DOMException {
  return new DOMException('Aborted', 'AbortError');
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

export interface RequestOptions {
  signal?: AbortSignal;
}

interface CallOptions extends RequestOptions {
  body?: unknown;
  /** false: không gửi phiên, 401 không bỏ phiên (đăng nhập, link chia sẻ công khai). */
  auth?: boolean;
  /** Trả 409 thay vì ném (PUT có rev). */
  allowConflict?: boolean;
}

interface RawResult {
  status: number;
  json: unknown;
}

async function readJson(res: Response): Promise<unknown> {
  if (res.status === 204) return null;
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

async function call(method: string, path: string, opts: CallOptions = {}, retried = false): Promise<RawResult> {
  const base = serverBase();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Device-Id': getDeviceId(),
  };
  const auth = opts.auth !== false;
  const token = auth ? getToken() : null;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  // Cùng origin: trình duyệt tự gửi cookie phiên; app Tauri chỉ dùng token; web gọi máy chủ khác origin: gửi cookie.
  const credentials: RequestCredentials = base === '' ? 'same-origin' : isTauri ? 'omit' : 'include';

  let res: Response;
  try {
    res = await fetch(base + path, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      credentials,
      cache: 'no-store',
      signal: opts.signal,
    });
  } catch {
    if (opts.signal?.aborted) throw abortError();
    throw new ApiError(0, t('Không kết nối được máy chủ PiEm.'));
  }
  const json = await readJson(res);
  if (res.ok || (opts.allowConflict && res.status === 409)) return { status: res.status, json };

  const body = json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
  const serverMsg = typeof body?.error === 'string' ? body.error : null;

  if (res.status === 401) {
    // Phiên hết hạn / bị thu hồi (đăng xuất ở máy khác, xoá tài khoản): bỏ phiên ở máy này. Chỉ khi chính request này
    // mang phiên (token, hoặc cookie khi phiên là cookie): request gửi lúc phiên chưa nạp xong (vd trang mở thẳng lúc khởi
    // động) mà về sau khi đã đăng nhập thì không được đăng xuất người dùng.
    const sentSession = token !== null || (credentials !== 'omit' && getState().via === 'cookie');
    if (auth && sentSession && getState().status === 'signedIn') clearSession();
    throw new ApiError(401, auth ? t('Phiên đăng nhập đã hết hạn, hãy đăng nhập lại.') : (serverMsg ?? t('Chưa đăng nhập')), body);
  }
  if (res.status === 429) {
    const header = Number(res.headers.get('Retry-After'));
    const wait = Number.isFinite(header) && header > 0 ? header : typeof body?.retryAfter === 'number' ? body.retryAfter : 30;
    if (!retried && wait <= AUTO_RETRY_MAX_S) {
      await sleep(wait * 1000, opts.signal);
      return call(method, path, opts, true);
    }
    throw new ApiError(429, t('Thao tác quá nhanh, hãy thử lại sau {s} giây.', { s: Math.ceil(wait) }), body, wait);
  }
  if (serverMsg) throw new ApiError(res.status, serverMsg, body);
  throw new ApiError(
    res.status,
    res.status >= 500 ? t('Máy chủ PiEm đang tạm ngừng, hãy thử lại sau.') : t('Máy chủ PiEm trả lỗi {status}', { status: res.status }),
    body,
  );
}

async function json<T>(method: string, path: string, opts?: CallOptions): Promise<T> {
  return (await call(method, path, opts)).json as T;
}

const enc = encodeURIComponent;

// --- Đăng nhập / tài khoản ---------------------------------------------------------------------------------------------

/** Cấu hình đăng nhập của máy chủ (Google bật không, có SMTP không). Không cần phiên. */
export function getAuthConfig(opts?: RequestOptions): Promise<AuthConfig> {
  return json('GET', '/api/auth/config', { ...opts, auth: false });
}

/** Xin mã 6 số + link đăng nhập gửi tới `email` (hết hạn 15 phút). */
export function requestEmailCode(email: string, captcha?: string, opts?: RequestOptions): Promise<EmailCodeResult> {
  return json('POST', '/api/auth/email', { ...opts, auth: false, body: { email, captcha, ref: pendingReferral() } });
}

/** Đăng nhập xong: mã giới thiệu đã được máy chủ xét (chỉ tính cho tài khoản vừa tạo) → bỏ. */
async function consumingReferral<T>(p: Promise<T>): Promise<T> {
  const r = await p;
  clearReferral();
  return r;
}

/** Đổi mã lấy phiên. Sai mã → ApiError 400, `body.attemptsLeft` = số lần thử còn lại. Không tự lưu phiên (xem session.ts). */
export function verifyEmailCode(
  email: string,
  code: string,
  force = false,
  opts?: RequestOptions & { purpose?: 'login' | 'signup' },
): Promise<LoginResult> {
  const purpose = opts?.purpose ?? 'login';
  return consumingReferral(
    json('POST', '/api/auth/email/verify', { ...opts, auth: false, body: { email, code, force, purpose, ref: pendingReferral() } }),
  );
}

/** Đăng ký bằng email + mật khẩu: máy chủ gửi mã xác nhận (xác nhận bằng `verifyEmailCode(..., { purpose: 'signup' })`).
 *  Email đã có mật khẩu → ApiError 409 `body.code = 'account_exists'`. */
export function signUp(email: string, password: string, name?: string, captcha?: string, opts?: RequestOptions): Promise<EmailCodeResult> {
  return json('POST', '/api/auth/signup', {
    ...opts,
    auth: false,
    body: { email, password, name: name || undefined, captcha, ref: pendingReferral() },
  });
}

/** Đăng nhập bằng mật khẩu. Sai → ApiError 400 `body.code = 'bad_credentials'`; tài khoản chưa có mật khẩu →
 *  `'no_password'`. */
export function loginWithPassword(email: string, password: string, force = false, captcha?: string, opts?: RequestOptions): Promise<LoginResult> {
  return json('POST', '/api/auth/password', { ...opts, auth: false, body: { email, password, force, captcha } });
}

/** Gửi mã + link đặt lại mật khẩu (luôn ok, kể cả email chưa có tài khoản). */
export function forgotPassword(email: string, captcha?: string, opts?: RequestOptions): Promise<EmailCodeResult> {
  return json('POST', '/api/auth/password/forgot', { ...opts, auth: false, body: { email, captcha } });
}

/** Mã (hoặc token của link trong thư) + mật khẩu mới → đăng nhập. Mọi thiết bị khác bị đăng xuất. */
export function resetPassword(
  body: { email: string; code?: string; token?: string; password: string; force?: boolean },
  opts?: RequestOptions,
): Promise<LoginResult> {
  return json('POST', '/api/auth/password/reset', { ...opts, auth: false, body });
}

/** Đặt (lần đầu) / đổi mật khẩu khi đã đăng nhập. Các thiết bị khác bị đăng xuất. */
export function changePassword(newPassword: string, currentPassword?: string, opts?: RequestOptions): Promise<User> {
  return json('PUT', '/api/me/password', { ...opts, body: { newPassword, currentPassword } });
}

/** Đổi ID token của Google Sign-In (credential của GIS) lấy phiên. Không tự lưu phiên (xem session.ts). */
export function loginWithGoogle(idToken: string, force = false, opts?: RequestOptions): Promise<LoginResult> {
  return consumingReferral(json('POST', '/api/auth/google', { ...opts, auth: false, body: { idToken, force, ref: pendingReferral() } }));
}

export function getMe(opts?: RequestOptions): Promise<User> {
  return json('GET', '/api/me', opts);
}

/** Thu hồi phiên hiện tại trên máy chủ (và xoá cookie). */
export async function logout(opts?: RequestOptions): Promise<void> {
  await call('POST', '/api/auth/logout', opts);
}

/** Xoá tài khoản + mọi dữ liệu trên máy chủ (bài, lịch sử, link chia sẻ, lời mời, tiến độ). */
export async function deleteMe(opts?: RequestOptions): Promise<void> {
  await call('DELETE', '/api/me', opts);
}

// --- Bài sáng tác ------------------------------------------------------------------------------------------------------

/** Bài của mình + bài được mời sửa, kể cả bài trong thùng rác. `since` (ms): chỉ bài có `modified >= since`. */
export async function listPieces(since?: number, opts?: RequestOptions): Promise<PieceMeta[]> {
  const q = since === undefined ? '' : `?since=${Math.floor(since)}`;
  return (await json<{ pieces: PieceMeta[] }>('GET', `/api/pieces${q}`, opts)).pieces;
}

export function getPiece(id: string, opts?: RequestOptions): Promise<PieceDoc> {
  return json('GET', `/api/pieces/${enc(id)}`, opts);
}

/**
 * Ghi bài. `baseRev` = rev của bản chung gần nhất (bài mới: 0); `data.id` phải bằng `id`.
 * Lệch rev → `{ ok: false, conflict: { rev, data, deleted } }`: gộp 3 chiều rồi gọi lại với `baseRev = conflict.rev`.
 * Bài ≤ 5 MB (413), tối đa 500 bài / người (403).
 */
export async function putPiece(id: string, baseRev: number, data: Composition, opts?: RequestOptions): Promise<PutResult<Composition>> {
  const r = await call('PUT', `/api/pieces/${enc(id)}`, { ...opts, body: { baseRev, data }, allowConflict: true });
  return conflictOr(r);
}

/** Xoá mềm (chỉ chủ bài): vào thùng rác 30 ngày; putPiece với baseRev = rev hiện tại khôi phục lại. */
export async function deletePiece(id: string, opts?: RequestOptions): Promise<void> {
  await call('DELETE', `/api/pieces/${enc(id)}`, opts);
}

/** Lịch sử phiên bản (30 ngày), mới nhất trước. */
export async function getPieceHistory(id: string, opts?: RequestOptions): Promise<HistoryEntry[]> {
  return (await json<{ history: HistoryEntry[] }>('GET', `/api/pieces/${enc(id)}/history`, opts)).history;
}

export function getPieceVersion(id: string, rev: number, opts?: RequestOptions): Promise<HistoryDoc> {
  return json('GET', `/api/pieces/${enc(id)}/history/${Math.floor(rev)}`, opts);
}

// --- Chia sẻ bằng link -------------------------------------------------------------------------------------------------

/** Tạo link chỉ xem (chỉ chủ bài). snapshot = bản chụp lúc này; live = luôn bản mới nhất. */
export function createShare(id: string, mode: ShareMode, allowDownload: boolean, opts?: RequestOptions): Promise<ShareInfo> {
  return json('POST', `/api/pieces/${enc(id)}/shares`, { ...opts, body: { mode, allowDownload } });
}

export async function listShares(id: string, opts?: RequestOptions): Promise<ShareInfo[]> {
  return (await json<{ shares: ShareInfo[] }>('GET', `/api/pieces/${enc(id)}/shares`, opts)).shares;
}

/** Tắt link: sau đó getShared(code) → 404. */
export async function deleteShare(code: string, opts?: RequestOptions): Promise<void> {
  await call('DELETE', `/api/shares/${enc(code)}`, opts);
}

/** Mở link chia sẻ (công khai, không gửi phiên). Link tắt / bài đã xoá → ApiError 404. */
export function getShared(code: string, opts?: RequestOptions): Promise<SharedPiece> {
  return json('GET', `/api/s/${enc(code)}`, { ...opts, auth: false });
}

/** Mã chia sẻ trong đường dẫn trang hiện tại (`/s/<mã>`), null nếu không phải trang chia sẻ. */
export function shareCodeFromLocation(loc: { pathname: string } = window.location): string | null {
  const m = /^\/s\/([A-Za-z0-9_-]{8,64})\/?$/.exec(loc.pathname);
  return m ? m[1] : null;
}

// --- Mời sửa -----------------------------------------------------------------------------------------------------------

/** Mời `email` sửa bài (chỉ chủ bài). Người được mời thấy bài trong listPieces khi đăng nhập bằng email đó. */
export function addCollaborator(id: string, email: string, opts?: RequestOptions): Promise<Collaborator> {
  return json('POST', `/api/pieces/${enc(id)}/collaborators`, { ...opts, body: { email } });
}

export function listCollaborators(id: string, opts?: RequestOptions): Promise<CollaboratorList> {
  return json('GET', `/api/pieces/${enc(id)}/collaborators`, opts);
}

/** Chủ bài bỏ lời mời của bất kỳ ai; người được mời truyền email của chính mình để rời bài. */
export async function removeCollaborator(id: string, email: string, opts?: RequestOptions): Promise<void> {
  await call('DELETE', `/api/pieces/${enc(id)}/collaborators/${enc(email)}`, opts);
}

// --- Tiến độ học -------------------------------------------------------------------------------------------------------

/** Tài liệu tiến độ học của tài khoản (JSON tuỳ ý); rev 0 + data null = chưa có. */
export function getProgress<T = unknown>(opts?: RequestOptions): Promise<ProgressDoc<T>> {
  return json('GET', '/api/progress', opts);
}

/** Ghi tiến độ (≤ 1 MB) theo rev, cùng cơ chế 409 như putPiece. */
export async function putProgress<T>(baseRev: number, data: T, opts?: RequestOptions): Promise<PutResult<T>> {
  return conflictOr(await call('PUT', '/api/progress', { ...opts, body: { baseRev, data }, allowConflict: true }));
}

function conflictOr<T>(r: RawResult): PutResult<T> {
  const b = (r.json ?? {}) as { rev?: number; modified?: number; data?: T | null; deleted?: boolean };
  if (r.status === 409) {
    return { ok: false, conflict: { rev: b.rev ?? 0, data: b.data ?? null, ...(b.deleted !== undefined ? { deleted: b.deleted } : {}) } };
  }
  return { ok: true, rev: b.rev ?? 0, modified: b.modified ?? Date.now() };
}

// --- Nội dung học (khoá học, bài hát) -------------------------------------------------------------------------------

/** Mục lục nội dung đã phát hành (công khai). Kiểu chi tiết: content/schema.ts `Catalog`. */
export function getContentCatalog<T = import('../content/schema').Catalog>(opts?: RequestOptions): Promise<T> {
  return json<T>('GET', '/api/content/catalog', { ...opts, auth: false });
}

/** Một gói thân bài. Gói Pro cần phiên + quyền Pro (401 chưa đăng nhập, 403 không có quyền). */
export function getContentPack<T = import('../content/schema').Pack>(id: string, opts?: RequestOptions): Promise<T> {
  return json<T>('GET', `/api/content/packs/${enc(id)}`, opts);
}

// --- Hồ sơ & Thiết bị (L1) -----------------------------------------------------------------------------------------

/** Cập nhật tên hiển thị người dùng. */
export function updateProfile(name: string | null, opts?: RequestOptions): Promise<User> {
  return json<User>('PATCH', '/api/me', { ...opts, body: { name } });
}

/** Danh sách các phiên / thiết bị đang đăng nhập. */
export function getSessions(opts?: RequestOptions): Promise<import('./types').SessionInfo[]> {
  return json<import('./types').SessionInfo[]>('GET', '/api/me/sessions', opts);
}

/** Đăng xuất / thu hồi phiên của một thiết bị cụ thể. */
export async function revokeSession(sessionId: string, opts?: RequestOptions): Promise<void> {
  await call('DELETE', `/api/me/sessions/${enc(sessionId)}`, opts);
}

/** Đăng xuất khỏi mọi thiết bị khác (trừ thiết bị hiện tại). */
export async function revokeOtherSessions(opts?: RequestOptions): Promise<void> {
  await call('DELETE', '/api/me/sessions', opts);
}

/** Tải toàn bộ dữ liệu tài khoản (bài sáng tác, tiến độ, bản quyền). */
export function exportUserData(opts?: RequestOptions): Promise<import('./types').ExportData> {
  return json<import('./types').ExportData>('GET', '/api/me/export', opts);
}

// --- Giấy phép (gói Free / dùng thử / Pro) (L2) ----------------------------------------------------------------------

export interface LicenseInfo {
  plan: 'free' | 'trial' | 'pro';
  /** ms epoch; null = không hết hạn. */
  expires: number | null;
  trialUsed: boolean;
  /** Máy chủ có khoá nội dung Pro không (false = bản xem trước, mọi gói đều phát). */
  enforced: boolean;
  trialDays: number;
  features?: string[];
  token?: string;
  /** OMR trên máy chủ: số trang đã dùng / hạn mức tháng này (null = không giới hạn, khoá Pro đang tắt). */
  omrPagesUsed?: number;
  omrPagesLimit?: number | null;
  /** ms epoch lúc hạn mức OMR làm mới (ngày 1, giờ Việt Nam). */
  omrPagesResets?: number;
}

export function getLicense(opts?: RequestOptions): Promise<LicenseInfo> {
  return json<LicenseInfo>('GET', '/api/license', opts);
}

/** Lấy khoá công khai Ed25519 dùng để xác thực token bản quyền offline. */
/** Một nốt / dấu lặng AI đề xuất cho ô nhịp (xem apps/server/src/ai.rs → `Note`). */
export interface AiNote {
  staff: number;
  voice: number;
  rest: boolean;
  chord: boolean;
  step: string;
  alter: number;
  octave: number;
  duration: number;
  type: string;
  dots: number;
  tupletActual: number;
  tupletNormal: number;
  tieStart: boolean;
  tieStop: boolean;
}

export interface AiReview {
  verdict: 'ok' | 'fix' | 'unsure';
  explanation: string;
  notes: AiNote[];
}

export interface AiMeasureRequest {
  image: string;
  mediaType: string;
  measureXml: string;
  context: string;
  divisions: number;
  expectedDuration: number;
  staves: number;
  measure: string;
  warnings: string[];
}

/** Máy chủ có bật AI soát bản nhạc không (có khoá API). */
export function aiHealth(opts?: RequestOptions): Promise<{ ok: boolean; model?: string }> {
  return json<{ ok: boolean; model?: string }>('GET', '/api/ai/health', { ...opts, auth: false });
}

/** AI soát một ô nhịp (Pro; lỗi có `code`: sign_in_required, pro_required, ai_quota, ai_unavailable, ai_busy, ai_failed). */
export function aiReviewMeasure(body: AiMeasureRequest, opts?: RequestOptions): Promise<{ review: AiReview; cached: boolean }> {
  return json<{ review: AiReview; cached: boolean }>('POST', '/api/ai/omr-measure', { ...opts, body });
}

export function getLicensePublicKey(opts?: RequestOptions): Promise<{ publicKey: string }> {
  return json<{ publicKey: string }>('GET', '/api/license/public-key', { ...opts, auth: false });
}

/** Bắt đầu dùng thử (một lần mỗi tài khoản); 409 nếu đã dùng. */
export function startLicenseTrial(opts?: RequestOptions): Promise<LicenseInfo> {
  return json<LicenseInfo>('POST', '/api/license/trial', opts);
}

// --- Thanh toán & Đơn hàng (L3) -------------------------------------------------------------------------------------

export interface CheckoutResponse {
  orderCode: number;
  checkoutUrl: string;
  qrCode: string | null;
  amount: number;
  /** Giá thường của gói (trước flash sale / mã). Máy chủ cũ không gửi. */
  original?: number;
  /** Số đồng mã giảm giá đã trừ. */
  discount?: number;
  /** Số ngày Pro tặng thêm khi thanh toán (mã `bonus`). */
  bonusDays?: number;
  /** Mã khuyến mãi đã áp vào đơn. */
  promoCode?: string | null;
  description: string;
  /** Hạn thanh toán (ms); quá hạn thì máy chủ huỷ đơn (`status: 'cancelled'`). Máy chủ cũ không gửi. */
  expiresAt?: number;
  /** Tên chủ tài khoản nhận tiền (PayOS trả về). Máy chủ cũ không gửi. */
  accountName?: string | null;
}

export interface OrderSummary {
  orderCode: number;
  plan: string;
  amount: number;
  status: 'pending' | 'paid' | 'cancelled' | 'refunded';
  created: number;
  paidAt: number | null;
  /** Giá thường lúc tạo đơn (đơn cũ: null). */
  originalAmount?: number | null;
  promoCode?: string | null;
  bonusDays?: number;
}

/** Tạo đơn hàng thanh toán PayOS / VietQR, kèm mã giảm giá / tặng ngày (máy chủ tự tính lại giá). */
export async function createCheckout(
  plan: 'pro_month' | 'pro_year' | 'pro_lifetime',
  promo?: string | null,
  opts?: RequestOptions,
): Promise<CheckoutResponse> {
  try {
    return await json<CheckoutResponse>('POST', '/api/billing/checkout', { ...opts, body: promo ? { plan, promo } : { plan } });
  } catch (e) {
    throw localizePromoError(e);
  }
}

/** Flash sale đang áp: nhãn (vd "Black Friday") và lúc kết thúc (ms; null = chưa định). */
export interface SaleInfo {
  label: string | null;
  endsAt: number | null;
}

export type PromoKind = 'days' | 'percent' | 'amount' | 'bonus';

/** Báo giá một gói (`POST /api/billing/quote`). */
export interface PriceQuote {
  plan: 'pro_month' | 'pro_year' | 'pro_lifetime';
  /** Số tiền phải trả. */
  amount: number;
  /** Giá thường. */
  original: number;
  /** Số đồng mã giảm (0 = không). */
  discount: number;
  /** Số ngày tặng thêm (mã `bonus`). */
  bonusDays: number;
  sale: SaleInfo | null;
  /** `applied: false` = mã hợp lệ nhưng giá sale đang tốt hơn (không cộng dồn). */
  code: { code: string; kind: PromoKind; value: number; applied: boolean } | null;
}

/** Giá của gói (kèm mã nếu có — cần đăng nhập). Lỗi mã đã có câu theo ngôn ngữ của app; `body.code` giữ mã lỗi. */
export async function quotePrice(plan: 'pro_month' | 'pro_year' | 'pro_lifetime', code?: string | null, opts?: RequestOptions): Promise<PriceQuote> {
  try {
    return await json<PriceQuote>('POST', '/api/billing/quote', { ...opts, body: code ? { plan, code } : { plan } });
  } catch (e) {
    throw localizePromoError(e);
  }
}

/** Tra cứu trạng thái đơn hàng. */
export function getOrder(orderCode: number, opts?: RequestOptions): Promise<OrderSummary> {
  return json<OrderSummary>('GET', `/api/billing/orders/${orderCode}`, opts);
}

/** Lịch sử đơn hàng của người dùng. */
export function listOrders(opts?: RequestOptions): Promise<OrderSummary[]> {
  return json<OrderSummary[]>('GET', '/api/billing/orders', opts);
}

// --- Giới thiệu bạn bè (apps/server/src/account/referral.rs) ---------------------------------------------------------

export interface ReferralInfo {
  code: string;
  /** https://piano.dainn.online/?ref=MÃ */
  link: string;
  /** Số người đã đăng ký bằng link. */
  invited: number;
  /** Số người trong đó đã mua Pro lần đầu. */
  rewarded: number;
  /** Số ngày Pro mỗi bên được cộng cho một lượt. */
  rewardDays: number;
  /** Tổng số ngày Pro mình đã được cộng. */
  earnedDays: number;
  /** Số lần thưởng tối đa trong 12 tháng. */
  yearlyCap: number;
}

/** Mã + link giới thiệu (máy chủ tạo mã lần đầu hỏi) và số người đã mời / đã mua. */
export function getReferral(opts?: RequestOptions): Promise<ReferralInfo> {
  return json<ReferralInfo>('GET', '/api/me/referral', opts);
}

// --- Mã khuyến mãi, báo cáo vi phạm, chiến dịch ---------------------------------------------------------------------
// Chiến dịch và mã khuyến mãi soạn trong Strapi (CMS), tới máy chủ qua bản phát hành — app chỉ đọc / đổi mã.

/** Đổi mã khuyến mãi / quà tặng (Người dùng). */
/** Đổi mã khuyến mãi. Lỗi đã có câu theo ngôn ngữ của app (`message` của ApiError); `message` khi thành công cũng vậy. */
export async function redeemPromo(code: string, opts?: RequestOptions): Promise<{ success: boolean; message: string }> {
  try {
    const r = await json<{ success: boolean; message: string; days?: number | null }>('POST', '/api/license/redeem', { ...opts, body: { code } });
    // Máy chủ cũ không có `days` → giữ câu máy chủ gửi.
    if (!('days' in r)) return r;
    const message = r.days == null ? t('Đã kích hoạt PiEm Pro trọn đời.') : t('Đã kích hoạt PiEm Pro thêm {n} ngày.', { n: r.days });
    return { ...r, message };
  } catch (e) {
    throw localizePromoError(e);
  }
}

function localizePromoError(e: unknown): unknown {
  if (!(e instanceof ApiError) || typeof e.body?.code !== 'string') return e;
  const at = typeof e.body.expiredAt === 'number' ? e.body.expiredAt : null;
  const startsAt = typeof e.body.startsAt === 'number' ? e.body.startsAt : null;
  const dateLocale = getLang() === 'en' ? 'en-GB' : 'vi-VN';
  const planNames: Record<string, string> = { pro_month: t('Gói 1 tháng'), pro_year: t('Gói 1 năm'), pro_lifetime: t('Trọn đời') };
  const plans = Array.isArray(e.body.plans) ? e.body.plans.map((p) => planNames[String(p)] ?? String(p)).join(', ') : '';
  let text: string | null;
  switch (e.body.code) {
    case 'promo_not_found':
      text = t('Mã khuyến mãi không đúng. Hãy kiểm tra lại từng ký tự (không phân biệt chữ hoa / thường).');
      break;
    case 'promo_expired':
      text = at !== null ? t('Mã khuyến mãi này đã hết hạn từ ngày {date}.', { date: new Date(at).toLocaleDateString(dateLocale) }) : t('Mã khuyến mãi này đã hết hạn.');
      break;
    case 'promo_not_started':
      text =
        startsAt !== null
          ? t('Mã khuyến mãi này bắt đầu áp dụng từ {date}.', {
              date: new Date(startsAt).toLocaleString(dateLocale, { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
            })
          : t('Mã khuyến mãi này chưa tới thời gian áp dụng.');
      break;
    case 'promo_used_up':
      text = t('Mã khuyến mãi này đã hết lượt sử dụng.');
      break;
    case 'promo_already_used':
      text = t('Tài khoản của bạn đã dùng mã này rồi — mỗi tài khoản chỉ dùng được một lần.');
      break;
    case 'promo_wrong_plan':
      text = plans ? t('Mã khuyến mãi này chỉ áp dụng cho: {plans}.', { plans }) : t('Mã khuyến mãi này không áp dụng cho gói đã chọn.');
      break;
    case 'promo_first_purchase_only':
      text = t('Mã khuyến mãi này chỉ dành cho lần mua đầu tiên.');
      break;
    case 'promo_redeem_only':
      text = t('Đây là mã tặng ngày Pro — đổi ở ô mã ưu đãi, không cần thanh toán.');
      break;
    case 'promo_checkout_only':
      text = t('Mã này được áp dụng khi thanh toán — hãy chọn gói rồi thanh toán kèm mã.');
      break;
    default:
      text = null;
  }
  return text ? new ApiError(e.status, text, e.body, e.retryAfter) : e;
}

/** Báo cáo nội dung chia sẻ vi phạm. */
export function submitReport(shareCode: string, reason: string, details?: string, opts?: RequestOptions): Promise<{ success: boolean; message: string }> {
  return json<{ success: boolean; message: string }>('POST', `/api/s/${enc(shareCode)}/report`, {
    ...opts,
    auth: false,
    body: { reason, details },
  });
}

export type CampaignActionType = 'upgrade' | 'link' | 'info';
/** `trial` = đang dùng thử Pro · `lapsed` = từng có Pro / dùng thử, nay đã hết (win-back). */
export type CampaignTargetPlan = 'all' | 'free_only' | 'trial' | 'lapsed';

/** Chiến dịch / popup khuyến mãi (soạn trong Strapi) — như CampaignRow của apps/server/src/account/campaign.rs. */
export interface Campaign {
  id: string;
  title: string;
  badge: string | null;
  content: string;
  imageUrl: string | null;
  actionType: CampaignActionType;
  actionLabel: string;
  actionUrl: string | null;
  promoCode: string | null;
  targetPlan: CampaignTargetPlan;
  priority: number;
  startAt: number;
  endAt: number;
  active: boolean;
  createdAt: number;
  createdBy: string;
}

export interface ActiveCampaignResponse {
  campaign: Campaign | null;
}

/** Chiến dịch đang chạy hợp với người xem (null = không có). */
export function getActiveCampaign(opts?: RequestOptions): Promise<ActiveCampaignResponse> {
  return json<ActiveCampaignResponse>('GET', '/api/campaigns/active', opts);
}

// --- Lớp học (giáo viên giao bài, xem tóm tắt tiến độ; học sinh vào lớp bằng mã) — xem apps/server/src/account/classes.rs

export interface ClassInfo {
  id: string;
  name: string;
  /** Mã vào lớp (6 ký tự). */
  code: string;
  created: number;
  archived: boolean;
  /** Số học sinh. */
  members: number;
}

export interface JoinedClass {
  id: string;
  name: string;
  teacher: { name: string };
  joined: number;
  /** Lớp đã lưu trữ: không giao bài mới, học sinh vẫn thấy / rời được. */
  archived: boolean;
  /** Đang trong giờ học theo lịch (tính cả 10 phút vào sớm): giờ kết thúc buổi (ms). Nhập mã lúc này → vào thẳng lớp. */
  sessionEnds?: number;
}

export interface Assignment {
  id: string;
  /** Mã bài học (vd "solo.rhythm-quarter") hoặc bước ("song:twinkle", mã mức bài tập). */
  target: string;
  title: string | null;
  note: string | null;
  /** Hạn (ms epoch) hoặc null. */
  due: number | null;
  created: number;
}

export interface MyAssignment extends Assignment {
  classId: string;
  className: string;
}

export interface ClassMember {
  userId: string;
  name: string;
  joined: number;
  /** Ngày tập gần nhất (YYYY-MM-DD) hoặc null. */
  lastActive: string | null;
  minutes7d: number;
  streak: number;
  lessonsDone: number;
  assignments: Record<string, { done: boolean; best: number | null }>;
}

export function listClasses(opts?: RequestOptions): Promise<{ teaching: ClassInfo[]; joined: JoinedClass[] }> {
  return json('GET', '/api/classes', opts);
}
export function createClass(name: string, opts?: RequestOptions): Promise<ClassInfo> {
  return json('POST', '/api/classes', { ...opts, body: { name } });
}
export function updateClass(id: string, patch: { name?: string; archived?: boolean }, opts?: RequestOptions): Promise<ClassInfo> {
  return json('PATCH', `/api/classes/${enc(id)}`, { ...opts, body: patch });
}
export async function deleteClass(id: string, opts?: RequestOptions): Promise<void> {
  await call('DELETE', `/api/classes/${enc(id)}`, opts);
}
export function regenerateClassCode(id: string, opts?: RequestOptions): Promise<ClassInfo> {
  return json('POST', `/api/classes/${enc(id)}/code`, opts);
}
export function joinClass(code: string, opts?: RequestOptions): Promise<JoinedClass> {
  return json('POST', '/api/classes/join', { ...opts, body: { code } });
}
export async function leaveClass(id: string, opts?: RequestOptions): Promise<void> {
  await call('DELETE', `/api/classes/${enc(id)}/membership`, opts);
}
export async function classMembers(id: string, opts?: RequestOptions): Promise<ClassMember[]> {
  return (await json<{ members: ClassMember[] }>('GET', `/api/classes/${enc(id)}/members`, opts)).members;
}
export async function removeClassMember(id: string, userId: string, opts?: RequestOptions): Promise<void> {
  await call('DELETE', `/api/classes/${enc(id)}/members/${enc(userId)}`, opts);
}
export async function classAssignments(id: string, opts?: RequestOptions): Promise<Assignment[]> {
  return (await json<{ assignments: Assignment[] }>('GET', `/api/classes/${enc(id)}/assignments`, opts)).assignments;
}
export function addAssignment(
  id: string,
  a: { target: string; title?: string; note?: string; due?: number | null },
  opts?: RequestOptions,
): Promise<Assignment> {
  return json('POST', `/api/classes/${enc(id)}/assignments`, { ...opts, body: a });
}
export async function deleteAssignment(id: string, aid: string, opts?: RequestOptions): Promise<void> {
  await call('DELETE', `/api/classes/${enc(id)}/assignments/${enc(aid)}`, opts);
}
export async function myAssignments(opts?: RequestOptions): Promise<MyAssignment[]> {
  return (await json<{ assignments: MyAssignment[] }>('GET', '/api/me/assignments', opts)).assignments;
}

// --- Thông báo (hộp thư trong app) — xem apps/server/src/account/notify.rs ---------------------------------------------

/** Bấm vào tin thì làm gì (máy chủ đã kiểm tra: link luôn là https://, mã chỉ gồm chữ / số / `._:-`). */
export type NotificationAction =
  | { kind: 'url'; url: string }
  | { kind: 'upgrade'; promoCode?: string }
  | { kind: 'course' | 'lesson' | 'song' | 'class'; id: string }
  | { kind: 'classes' }
  | { kind: 'settings' };

export interface InboxItem {
  /** `n_…` tin cá nhân, `b_…` tin quản trị gửi từ CMS. */
  id: string;
  /** Tin quản trị: news · update · maintenance · promo; tin cá nhân: loại sự kiện (vd class_assignment). */
  kind: string;
  /** Đã chọn theo ngôn ngữ của app (thiếu bản tiếng Anh thì là tiếng Việt). */
  title: string;
  body: string;
  action?: NotificationAction;
  imageUrl?: string;
  created: number;
  read: boolean;
}

export interface InboxPage {
  items: InboxItem[];
  /** Tổng số tin chưa đọc (cả những tin ngoài trang này). */
  unread: number;
  /** Còn tin cũ hơn: gọi lại với `before` = `created` của tin cuối. */
  more: boolean;
}

export function listNotifications(before?: number, opts?: RequestOptions): Promise<InboxPage> {
  const q = new URLSearchParams({ lang: getLang(), limit: '30' });
  if (before !== undefined) q.set('before', String(before));
  return json('GET', `/api/notifications?${q}`, opts);
}

/** Đánh dấu đã đọc (`ids`, hoặc `all`) → số tin chưa đọc còn lại. */
export async function markNotificationsRead(target: { ids: string[] } | { all: true }, opts?: RequestOptions): Promise<number> {
  return (await json<{ unread: number }>('POST', '/api/notifications/read', { ...opts, body: target })).unread;
}

/** Xoá mọi thông báo trong hộp thư của tài khoản (tin quản trị chỉ ẩn riêng mình). */
export async function deleteAllNotifications(opts?: RequestOptions): Promise<void> {
  await call('DELETE', '/api/notifications', opts);
}

export async function deleteNotification(id: string, opts?: RequestOptions): Promise<void> {
  await call('DELETE', `/api/notifications/${enc(id)}`, opts);
}

/** Cài đặt nhắc của tài khoản (đồng bộ giữa các máy) — như `notify::Prefs` của máy chủ. */
export interface NotificationPrefs {
  /** Lịch luyện tập: thứ trong tuần (0 = Chủ nhật … 6 = Thứ bảy, như Date.getDay()) + giờ "HH:MM"; null = không đặt. */
  practice: { days: number[]; time: string } | null;
  /** Nhắc giữ chuỗi ngày khi tới giờ mà hôm nay chưa đạt mục tiêu. */
  streak: { on: boolean; time: string };
  /** Email khi có bài giao mới / lịch học đổi (email tài khoản, bảo mật luôn gửi). */
  emailClasses: boolean;
}

export interface StoredPrefs {
  prefs: NotificationPrefs;
  /** ms; 0 = chưa lưu lần nào trên máy chủ. */
  updated: number;
}

export function getNotificationPrefs(opts?: RequestOptions): Promise<StoredPrefs> {
  return json('GET', '/api/me/notification-prefs', opts);
}

export function putNotificationPrefs(prefs: NotificationPrefs, opts?: RequestOptions): Promise<StoredPrefs> {
  return json('PUT', '/api/me/notification-prefs', { ...opts, body: prefs });
}

// --- Push khi app / tab đã đóng (N4) -------------------------------------------------------------------------------

export interface PushConfig { publicKey: string | null; }

export function getPushConfig(opts?: RequestOptions): Promise<PushConfig> {
  return json('GET', '/api/push/vapid-public-key', { ...opts, auth: false });
}

export function registerWebPush(body: { endpoint: string; keys: { p256dh: string; auth: string } }, opts?: RequestOptions): Promise<{ ok: boolean }> {
  return json('PUT', '/api/push/web', { ...opts, body });
}

export async function removeWebPush(endpoint: string, opts?: RequestOptions): Promise<void> {
  await call('DELETE', '/api/push/web', { ...opts, body: { endpoint } });
}

export function registerFcmPush(token: string, opts?: RequestOptions): Promise<{ ok: boolean }> {
  return json('PUT', '/api/push/fcm', { ...opts, body: { token } });
}

export async function removeFcmPush(token: string, opts?: RequestOptions): Promise<void> {
  await call('DELETE', '/api/push/fcm', { ...opts, body: { token } });
}

// --- Dạy trực tiếp — xem apps/server/src/account/live.rs ----------------------------------------------------------------

export interface LiveStatus {
  live: boolean;
  viewers: number;
  since: number | null;
}

/** Lớp có đang được dạy trực tiếp không (giáo viên hoặc học trò của lớp). */
export function liveStatus(classId: string, opts?: RequestOptions): Promise<LiveStatus> {
  return json('GET', `/api/classes/${enc(classId)}/live`, opts);
}

/** Vé mở WebSocket (dùng một lần, ~60 s); vai trò theo quyền trong lớp. */
export function liveTicket(classId: string, opts?: RequestOptions): Promise<{ ticket: string; role: 'teacher' | 'student' }> {
  return json('POST', `/api/classes/${enc(classId)}/live/ticket`, opts);
}

/** Request với body / kết quả là byte thô (bài gửi cho phòng trực tiếp). Lỗi → ApiError như `call`. */
async function bytesCall(method: string, path: string, body?: Uint8Array): Promise<Uint8Array> {
  const base = serverBase();
  const headers: Record<string, string> = { 'X-Device-Id': getDeviceId() };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/octet-stream';
  let res: Response;
  try {
    res = await fetch(base + path, {
      method,
      headers,
      body: body as BodyInit | undefined,
      credentials: base === '' ? 'same-origin' : isTauri ? 'omit' : 'include',
      cache: 'no-store',
    });
  } catch {
    throw new ApiError(0, t('Không kết nối được máy chủ PiEm.'));
  }
  if (!res.ok) {
    const j = await readJson(res);
    const msg = j && typeof j === 'object' && typeof (j as Record<string, unknown>).error === 'string' ? ((j as Record<string, unknown>).error as string) : null;
    throw new ApiError(res.status, msg ?? t('Máy chủ PiEm trả lỗi {status}', { status: res.status }));
  }
  return new Uint8Array(await res.arrayBuffer());
}

/** Giáo viên gửi bài đang mở cho phòng trực tiếp (khối byte do app tạo) → số phiên bản. */
export async function putLiveSong(classId: string, data: Uint8Array, name: string): Promise<number> {
  const r = await bytesCall('PUT', `/api/classes/${enc(classId)}/live/song?name=${enc(name)}`, data);
  return (JSON.parse(new TextDecoder().decode(r)) as { v: number }).v;
}

/** Bài giáo viên đã gửi cho phòng trực tiếp. */
export function getLiveSong(classId: string): Promise<Uint8Array> {
  return bytesCall('GET', `/api/classes/${enc(classId)}/live/song`);
}

/** URL WebSocket của phòng trực tiếp (ws/wss theo máy chủ; cùng origin khi serverBase rỗng). */
export function liveSocketUrl(ticket: string): string {
  const path = `/api/live/ws?ticket=${enc(ticket)}`;
  const base = serverBase() || window.location.origin;
  return base.replace(/^http/, 'ws') + path;
}

// --- Lịch học của lớp — xem apps/server/src/account/schedule.rs ---------------------------------------------------------

export interface ClassSession {
  id: string;
  /** Giờ bắt đầu buổi đầu (ms). */
  startsAt: number;
  durationMin: number;
  title: string | null;
  note: string | null;
  /** Lặp hằng tuần (tới `until` nếu có). */
  weekly: boolean;
  until: number | null;
  /** Giờ bắt đầu các buổi được nghỉ. */
  skipped: number[];
}

export interface ClassSessionInput {
  startsAt: number;
  durationMin: number;
  title?: string;
  note?: string;
  weekly?: boolean;
  until?: number | null;
}

export interface ScheduleOccurrence {
  classId: string;
  className: string;
  sessionId: string;
  startsAt: number;
  durationMin: number;
  title: string | null;
  note: string | null;
  role: 'teacher' | 'student';
}

export async function classSessions(id: string, opts?: RequestOptions): Promise<ClassSession[]> {
  return (await json<{ sessions: ClassSession[] }>('GET', `/api/classes/${enc(id)}/sessions`, opts)).sessions;
}
export function createClassSession(id: string, s: ClassSessionInput, opts?: RequestOptions): Promise<ClassSession> {
  return json('POST', `/api/classes/${enc(id)}/sessions`, { ...opts, body: s });
}
export function updateClassSession(id: string, sid: string, s: ClassSessionInput, opts?: RequestOptions): Promise<ClassSession> {
  return json('PUT', `/api/classes/${enc(id)}/sessions/${enc(sid)}`, { ...opts, body: s });
}
/** `at`: nghỉ một buổi (giờ bắt đầu của buổi đó); không có: bỏ cả lịch. */
export async function deleteClassSession(id: string, sid: string, at?: number, opts?: RequestOptions): Promise<void> {
  await call('DELETE', `/api/classes/${enc(id)}/sessions/${enc(sid)}${at !== undefined ? `?at=${at}` : ''}`, opts);
}
/** Các buổi học trong [from, to) của mọi lớp đang mở mình dạy / học (mặc định 14 ngày tới, tối đa 62 ngày). */
export async function mySchedule(from?: number, to?: number, opts?: RequestOptions): Promise<ScheduleOccurrence[]> {
  const q = new URLSearchParams();
  if (from !== undefined) q.set('from', String(from));
  if (to !== undefined) q.set('to', String(to));
  const qs = q.toString();
  return (await json<{ occurrences: ScheduleOccurrence[] }>('GET', `/api/me/schedule${qs ? `?${qs}` : ''}`, opts)).occurrences;
}
