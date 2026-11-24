// Phiên đăng nhập: trạng thái + các thao tác đăng nhập / đăng xuất (giao diện ở chỗ khác, chỉ dùng các hàm ở đây).
//
//   await initSession();                       // một lần khi mở app (đọc phiên đã lưu, xử lý ?login= của link email)
//   const s = useSession();                    // React: { status, user, via, linkResult }
//   onSessionChange((s) => …)                  // ngoài React (vd lớp đồng bộ: đăng nhập → kéo bài)
//   await requestCode(email) → signInWithCode(email, code) / signInWithGoogle(idToken) / signOut() / deleteAccount()
//
// Cách lưu phiên và hạn chế: xem store.ts. Link trong email đăng nhập TRÌNH DUYỆT mở link (cookie), không phải app
// Tauri — trong app người dùng nhập mã 6 số.

import { useSyncExternalStore } from 'react';
import * as api from './api';
import { ApiError } from './api';
import { track } from '../analytics';
import {
  clearSession,
  getCookieFlag,
  getState,
  loadStored,
  saveSession,
  setCookieFlag,
  setState,
  subscribe,
  updateUser,
  type SessionState,
} from './store';
import type { EmailCodeResult, LoginResult, User } from './types';

export type { SessionState, SessionStatus } from './store';
export { getToken } from './store';

export function getSession(): SessionState {
  return getState();
}

/** Theo dõi thay đổi trạng thái đăng nhập; trả hàm huỷ theo dõi. */
export function onSessionChange(fn: (s: SessionState) => void): () => void {
  return subscribe(fn);
}

/** Hook React cho trạng thái đăng nhập. */
export function useSession(): SessionState {
  return useSyncExternalStore(subscribe, getState, getState);
}

export function isSignedIn(): boolean {
  return getState().status === 'signedIn';
}

let initPromise: Promise<SessionState> | null = null;

/**
 * Khởi tạo một lần (gọi lại trả cùng Promise):
 * - Có phiên token đã lưu → đã đăng nhập ngay (offline-first), rồi hỏi /api/me ở nền để cập nhật / phát hiện phiên hết hạn.
 * - Bản web mở từ link email (`?login=ok|expired`) → bỏ tham số khỏi URL, `linkResult` báo kết quả; ok → phiên cookie.
 * - Bản web từng đăng nhập bằng cookie → hỏi /api/me để biết cookie còn hạn không (status 'unknown' trong lúc chờ).
 */
export function initSession(): Promise<SessionState> {
  initPromise ??= doInit();
  return initPromise;
}

async function doInit(): Promise<SessionState> {
  const linkResult = readLoginParam();
  const stored = loadStored(api.serverBase());
  if (linkResult === 'ok') setCookieFlag(true);

  if (stored?.token && linkResult !== 'ok') {
    setState({ status: 'signedIn', user: stored.user, via: 'token', linkResult });
    void refreshUser().catch(() => {});
    return getState();
  }
  if (linkResult === 'ok' || getCookieFlag() || stored) {
    setState({ status: 'unknown', user: stored?.user ?? null, via: null, linkResult });
    try {
      // status 'unknown' → getToken() null → request chỉ mang cookie phiên.
      const user = await api.getMe();
      saveSession(api.serverBase(), null, user, Date.now() + 180 * 86_400_000);
    } catch (err) {
      if (err instanceof ApiError && err.offline && stored) {
        // Mất mạng: giữ phiên cookie đã biết để app chạy offline.
        setState({ status: 'signedIn', user: stored.user, via: 'cookie' });
      } else {
        clearSession();
        if (linkResult === 'ok') setState({ linkResult: 'expired' });
      }
    }
    return getState();
  }
  setState({ status: 'signedOut', user: null, via: null, linkResult });
  return getState();
}

/** Đọc rồi xoá `?login=` khỏi URL (link email chuyển về `/?login=ok` hoặc `/?login=expired`). */
function readLoginParam(): 'ok' | 'expired' | null {
  if (typeof window === 'undefined') return null;
  const url = new URL(window.location.href);
  const v = url.searchParams.get('login');
  if (v !== 'ok' && v !== 'expired') return null;
  url.searchParams.delete('login');
  try {
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  } catch {
    // bỏ qua
  }
  return v;
}

/** Giao diện đã báo kết quả link email → xoá cờ. */
export function clearLinkResult(): void {
  if (getState().linkResult !== null) setState({ linkResult: null });
}

/** Hỏi lại /api/me (cập nhật tên / email). 401 → tự đăng xuất ở máy này (trả null); mất mạng → ném ApiError. */
export async function refreshUser(): Promise<User | null> {
  if (getState().status !== 'signedIn') return null;
  try {
    const user = await api.getMe();
    updateUser(user);
    return user;
  } catch (err) {
    if (err instanceof ApiError && err.unauthorized) return null;
    throw err;
  }
}

/** Xin mã đăng nhập gửi qua email. `devCode` chỉ có khi máy chủ chạy chế độ dev. */
export function requestCode(email: string, captcha?: string): Promise<EmailCodeResult> {
  return api.requestEmailCode(email.trim(), captcha);
}

function finishLogin(r: LoginResult): User {
  saveSession(api.serverBase(), r.token, r.user, r.expires);
  return r.user;
}

/** Nhập mã 6 số. Sai mã → ApiError 400 (`err.body.attemptsLeft`); hết hạn / sai quá 5 lần → ApiError 400, xin mã mới. */
export async function signInWithCode(email: string, code: string, force = false): Promise<User> {
  const user = await finishLogin(await api.verifyEmailCode(email.trim(), code.trim(), force));
  track('login', { method: 'email_code' });
  return user;
}

/** Đăng ký email + mật khẩu → máy chủ gửi mã xác nhận. */
export function signUp(email: string, password: string, name?: string, captcha?: string): Promise<EmailCodeResult> {
  return api.signUp(email.trim(), password, name?.trim(), captcha);
}

/** Nhập mã xác nhận đăng ký → tài khoản được tạo (hoặc đặt mật khẩu cho tài khoản cũ) và đăng nhập. */
export async function confirmSignUp(email: string, code: string, force = false): Promise<User> {
  const user = await finishLogin(await api.verifyEmailCode(email.trim(), code.trim(), force, { purpose: 'signup' }));
  track('signup', { method: 'password' });
  return user;
}

export async function signInWithPassword(email: string, password: string, force = false, captcha?: string): Promise<User> {
  return finishLogin(await api.loginWithPassword(email.trim(), password, force, captcha));
}

export function forgotPassword(email: string, captcha?: string): Promise<EmailCodeResult> {
  return api.forgotPassword(email.trim(), captcha);
}

export async function resetPassword(body: { email: string; code?: string; token?: string; password: string; force?: boolean }): Promise<User> {
  return finishLogin(await api.resetPassword({ ...body, email: body.email.trim() }));
}

/** Đặt / đổi mật khẩu; cập nhật `user.hasPassword` trong phiên. */
export async function changePassword(newPassword: string, currentPassword?: string): Promise<User> {
  const user = await api.changePassword(newPassword, currentPassword);
  updateUser(user);
  return user;
}

/** Đăng nhập bằng ID token (credential) của Google Identity Services. */
export async function signInWithGoogle(idToken: string, force = false): Promise<User> {
  const user = await finishLogin(await api.loginWithGoogle(idToken, force));
  track('login', { method: 'google' });
  return user;
}

/** Đăng xuất: thu hồi phiên trên máy chủ (bỏ qua nếu mất mạng) và luôn bỏ phiên ở máy này. */
export async function signOut(): Promise<void> {
  if (getState().status === 'signedIn') {
    try {
      await api.logout({ signal: AbortSignal.timeout(5000) });
    } catch {
      // mất mạng / phiên đã hết hạn: vẫn đăng xuất ở máy này
    }
  }
  clearSession();
}

/** Xoá tài khoản + mọi dữ liệu trên máy chủ. Lỗi (mất mạng…) → ném, phiên giữ nguyên. Dữ liệu trên máy không bị xoá. */
export async function deleteAccount(): Promise<void> {
  await api.deleteMe();
  clearSession();
}
