// Quyền dùng (Free / dùng thử / Pro) phía app — một chỗ duy nhất quyết định hiện khoá / mở.
//
// Nguồn quyền là MÁY CHỦ (GET /api/license theo tài khoản đăng nhập); máy chủ cũng là nơi chặn thật: gói nội dung Pro
// chỉ được phát cho tài khoản có quyền (content/store.ts). Ở app, trạng thái này chỉ để hiện ổ khoá / bảng nâng cấp
// trước khi thử tải.
//   - Dùng thử 14 ngày: POST /api/license/trial — một lần mỗi tài khoản (cần đăng nhập).
//   - Pro: máy chủ cấp (lệnh admin `piem-server grant`, sau này thanh toán L3 / L4).
//   - `enforced`: máy chủ có khoá nội dung Pro không (PIEM_CONTENT_OPEN=1 → bản xem trước, mọi gói đều phát).
// Lưu bản gần nhất ở máy (`piem.license`) để mở app khi mất mạng vẫn biết gói; quá hạn thì tự về Free.
import { useSyncExternalStore } from 'react';
import { getLicense, isApiError, startLicenseTrial, type LicenseInfo } from '../account/api';
import { getSession, onSessionChange } from '../account/session';
import { t } from '../i18n';
import { saveLicenseToken, getSavedLicenseToken, verifyLicenseToken, validateClaims, clearSavedLicenseToken } from './token';

export type Plan = 'free' | 'trial' | 'pro';

/** Nhóm quyền. 'learn.pro' = nội dung học Pro; 'compose' = cả chế độ Sáng tác (Free không dùng; xem link chia sẻ chỉ-xem
 *  vẫn mở); 'omr' = mở bản nhạc PDF / ảnh (nhận dạng OMR — Free không dùng; máy chủ
 *  cũng chặn và đếm hạn mức trang của Pro); 'sync' = đồng bộ bài sáng tác (máy chủ chặn). */
export type Feature = 'learn.pro' | 'compose' | 'compose.multiPart' | 'omr' | 'sync' | 'themes';

export interface LicenseState {
  plan: Plan;
  /** Gói hết hạn lúc (ms epoch); null = không hết hạn / gói Free. */
  expires: number | null;
  trialUsed: boolean;
  /** Đang khoá thật (false = bản xem trước, mọi thứ mở). */
  enforced: boolean;
  signedIn: boolean;
  trialDays: number;
  /** Hạn mức OMR tháng này (theo máy chủ); null = không giới hạn / chưa biết. */
  omr: { used: number; limit: number; resets: number | null } | null;
}

const DAY_MS = 86_400_000;
const KEY = 'piem.license';
const BUILD_ENFORCED = import.meta.env.VITE_LICENSE_ENFORCE !== '0';

interface Stored {
  server?: LicenseInfo & { user: string };
  /** Ghi đè cho thử nghiệm (dev hook). */
  override?: Plan;
  enforce?: boolean;
}

function read(): Stored {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Stored;
  } catch {
    return {};
  }
}

function write(s: Stored): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // không lưu được thì thôi
  }
}

let stored = read();
let state = compute();
/** Đã hỏi máy chủ về quyền ít nhất một lần từ lúc mở app (hoặc biết chắc là chưa đăng nhập) — trước đó `plan` chỉ là
 *  bản lưu ở máy, chưa nên dùng để quyết định hiện popup nâng cấp. */
let settled = false;
const listeners = new Set<() => void>();

function compute(now = Date.now()): LicenseState {
  const session = getSession();
  const user = session.status === 'signedIn' ? (session.user?.id ?? null) : null;
  const srv = stored.server && user && stored.server.user === user ? stored.server : null;
  let plan: Plan = srv?.plan ?? 'free';
  const expires = srv?.expires ?? null;
  if (plan !== 'free' && expires !== null && now >= expires) plan = 'free';
  if (stored.override) plan = stored.override;
  return {
    plan,
    expires: plan === 'free' ? null : expires,
    trialUsed: srv?.trialUsed ?? false,
    enforced: stored.enforce ?? srv?.enforced ?? stored.server?.enforced ?? BUILD_ENFORCED,
    signedIn: !!user,
    trialDays: srv?.trialDays ?? 14,
    omr: srv && typeof srv.omrPagesLimit === 'number' ? { used: srv.omrPagesUsed ?? 0, limit: srv.omrPagesLimit, resets: srv.omrPagesResets ?? null } : null,
  };
}

function update(): void {
  const next = compute();
  if (JSON.stringify(next) === JSON.stringify(state)) return;
  state = next;
  for (const cb of listeners) cb();
}

export const getLicenseState = (): LicenseState => state;

export const isLicenseSettled = (): boolean => settled;

export function onLicenseChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useLicense(): LicenseState {
  return useSyncExternalStore(onLicenseChange, getLicenseState, getLicenseState);
}

/** Có quyền dùng tính năng / nội dung Pro không. */
export function has(_feature: Feature): boolean {
  return !state.enforced || state.plan !== 'free';
}

/** Hỏi máy chủ quyền của tài khoản đang đăng nhập (không ném; lỗi mạng thì giữ bản đã lưu). */
export async function refreshLicense(): Promise<void> {
  const session = getSession();
  if (session.status === 'unknown') return; // chưa biết đăng nhập hay chưa
  if (session.status !== 'signedIn' || !session.user) {
    clearSavedLicenseToken();
    update();
    markSettled();
    return;
  }
  try {
    const info = await getLicense();
    if (info.token) {
      saveLicenseToken(info.token);
    }
    stored = { ...stored, server: { ...info, user: session.user.id } };
    write(stored);
  } catch (err) {
    if (isApiError(err) && err.status === 401) {
      clearSavedLicenseToken();
      stored = { ...stored, server: undefined };
      write(stored);
    } else {
      // Khi mất mạng: thử kiểm tra token đã lưu offline
      const token = getSavedLicenseToken();
      if (token) {
        verifyLicenseToken(token).then((claims) => {
          if (claims) {
            const v = validateClaims(claims);
            if (stored.server) {
              stored.server.plan = v.plan;
              stored.server.expires = v.expires;
              update();
            }
          }
        });
      }
    }
  }
  // Tính lại gói TRƯỚC khi báo "đã chốt": người nghe (popup nâng cấp lúc mở app) đọc gói ngay khi được báo — báo trước thì
  // họ đọc phải trạng thái cũ (`free`, tính lúc phiên đăng nhập chưa khôi phục) và hiện popup cho cả người đã Pro.
  update();
  markSettled();
}

function markSettled(): void {
  if (settled) return;
  settled = true;
  for (const cb of listeners) cb();
}

/** Bắt đầu dùng thử (một lần mỗi tài khoản). Ném Error có thông báo tiếng Việt nếu không được. */
export async function startTrial(): Promise<void> {
  const session = getSession();
  if (session.status !== 'signedIn' || !session.user) throw new Error(t('Đăng nhập để dùng thử Pro.'));
  const info = await startLicenseTrial();
  if (info.token) {
    saveLicenseToken(info.token);
  }
  stored = { ...stored, server: { ...info, user: session.user.id } };
  write(stored);
  update();
}

/** Số ngày còn lại của gói có hạn (làm tròn lên), 0 nếu không có hạn. */
export function daysLeft(s: LicenseState = state, now = Date.now()): number {
  if (s.plan === 'free' || !s.expires) return 0;
  return Math.max(0, Math.ceil((s.expires - now) / DAY_MS));
}

/** Thử nghiệm: ép gói / bật khoá (dev hook `__piem.license`). */
export const devLicense = {
  set(plan: Plan | null) {
    stored = { ...stored, override: plan ?? undefined };
    write(stored);
    update();
  },
  enforce(on: boolean | null) {
    stored = { ...stored, enforce: on ?? undefined };
    write(stored);
    update();
  },
  refresh: refreshLicense,
  get state() {
    return state;
  },
};

// Đăng nhập / đăng xuất → hỏi lại máy chủ; gói có hạn → kiểm lại mỗi phút.
onSessionChange(() => {
  update(); // phiên vừa khôi phục → dùng ngay gói đã lưu của tài khoản này trong lúc chờ máy chủ
  void refreshLicense();
});
if (typeof window !== 'undefined') window.setInterval(update, 60_000);
