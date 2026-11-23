// Yêu cầu mở bảng nâng cấp từ bất kỳ đâu ngoài Thư viện (Sáng tác, chia sẻ, OMR…). App dựng một <UpgradeHost /> duy nhất
// lắng nghe ở đây; Thư viện vẫn giữ bảng riêng của nó (đã có luồng "dùng thử xong chạy tiếp bài").
import { useSyncExternalStore } from 'react';
import { has, type Feature } from './entitlements';

export interface UpgradeRequest {
  /** Lý do bị chặn (hiện trên đầu bảng). */
  reason: string | null;
  /** Chạy sau khi dùng thử / mua thành công (vd. làm tiếp thao tác vừa bị chặn). */
  then?: () => void;
  /** Mã khuyến mãi điền sẵn (từ campaign hoặc link). */
  initialPromoCode?: string | null;
}

let current: UpgradeRequest | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((cb) => cb());

export function requestUpgrade(reason: string | null, then?: () => void, initialPromoCode?: string | null): void {
  current = { reason, then, initialPromoCode };
  emit();
}

export function closeUpgrade(): void {
  current = null;
  emit();
}

export function useUpgradeRequest(): UpgradeRequest | null {
  return useSyncExternalStore(
    (cb) => (listeners.add(cb), () => listeners.delete(cb)),
    () => current,
    () => current,
  );
}

/** Mã lỗi máy chủ nghĩa là "cần gói Pro / hết hạn mức" (trường `code` trong `{ error, code }`, xem apps/server). */
const PRO_CODES = new Set(['pro_required', 'omr_quota', 'ai_quota']);

/** Trường `code` của lỗi máy chủ (ApiError có `body.code`, hoặc Error gắn `code`); null nếu không có. */
export function serverErrorCode(err: unknown): string | null {
  if (!err || typeof err !== 'object') return null;
  const e = err as { code?: unknown; body?: { code?: unknown } | null };
  return typeof e.code === 'string' ? e.code : typeof e.body?.code === 'string' ? e.body.code : null;
}

/** Lỗi "cần Pro / hết hạn mức" → bảng nâng cấp; "cần đăng nhập" → hộp đăng nhập. Trả true nếu đã xử lý. */
export function upgradeFromError(err: unknown, then?: () => void): boolean {
  const code = serverErrorCode(err);
  if (code === 'sign_in_required') {
    requestSignIn();
    return true;
  }
  if (!code || !PRO_CODES.has(code)) return false;
  requestUpgrade(err instanceof Error ? err.message : null, then);
  return true;
}

let signInWanted = false;
const signInListeners = new Set<() => void>();

/** Mở hộp đăng nhập (UpgradeHost). */
export function requestSignIn(): void {
  signInWanted = true;
  signInListeners.forEach((cb) => cb());
}

/** UpgradeHost: có yêu cầu đăng nhập mới không (đọc xong thì xoá). */
export function onSignInRequest(cb: () => void): () => void {
  const fire = () => {
    if (!signInWanted) return;
    signInWanted = false;
    cb();
  };
  signInListeners.add(fire);
  return () => signInListeners.delete(fire);
}

/** Có quyền thì trả true; không thì mở bảng nâng cấp với `reason` (dùng thử xong chạy `then`) và trả false. */
export function gate(feature: Feature, reason: string, then?: () => void): boolean {
  if (has(feature)) return true;
  requestUpgrade(reason, then);
  return false;
}
