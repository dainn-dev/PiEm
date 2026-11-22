// Trạng thái đăng nhập + nơi lưu phiên (không gọi mạng — api.ts và session.ts dùng chung module này).
//
// Lưu token ở localStorage (khoá `piem.session`) trên cả web lẫn app Tauri. HẠN CHẾ:
// - Mọi mã JS chạy trên cùng origin đọc được token → một lỗi XSS là lộ phiên. Giảm rủi ro: không nạp script bên thứ ba
//   ngoài Google Sign-In, CSP chặt; token chỉ dùng cho API PiEm, người dùng đăng xuất / xoá tài khoản là thu hồi ngay.
// - Trên web máy chủ còn đặt cookie HttpOnly `piem_session` (Path=/api) — đăng nhập bằng link trong email chỉ có cookie
//   (không có token trong localStorage), khi đó `via = 'cookie'` và trình duyệt tự gửi cookie.
// - App Tauri: nên chuyển sang kho bí mật của hệ điều hành (keyring qua lệnh Rust) — chưa làm; localStorage của WebView
//   nằm trong thư mục dữ liệu app của người dùng.
// - Trình duyệt chặn localStorage (chế độ riêng tư…): phiên chỉ giữ trong RAM tới khi đóng trang.

import type { User } from './types';

export type SessionStatus =
  /** Chưa biết (đang hỏi máy chủ phiên cookie lúc mở trang). */
  | 'unknown'
  | 'signedOut'
  | 'signedIn';

export interface SessionState {
  status: SessionStatus;
  user: User | null;
  /** Cách gửi phiên: token (header Bearer) hay cookie HttpOnly (chỉ web, đăng nhập bằng link email). */
  via: 'token' | 'cookie' | null;
  /** Kết quả bấm link đăng nhập trong email (đọc từ `?login=` khi mở trang), để giao diện báo; null nếu không có. */
  linkResult: 'ok' | 'expired' | null;
}

interface Stored {
  token: string | null;
  user: User;
  /** ms từ epoch; phiên trượt nên chỉ để tham khảo. */
  expires: number;
  /** Gốc máy chủ cấp phiên (xem serverBase) — đổi máy chủ thì bỏ phiên cũ. */
  server: string;
}

const KEY = 'piem.session';
/** Đã đăng nhập bằng cookie (link email) trên trình duyệt này → lúc mở trang hỏi /api/me. */
const COOKIE_FLAG = 'piem.session.cookie';

let memory: Stored | null = null;
let state: SessionState = { status: 'signedOut', user: null, via: null, linkResult: null };
const listeners = new Set<(s: SessionState) => void>();

function readStored(): Stored | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Stored;
    if (!s || typeof s !== 'object' || !s.user || typeof s.user.id !== 'string') return null;
    return s;
  } catch {
    return memory;
  }
}

function writeStored(s: Stored | null): void {
  memory = s;
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
    else localStorage.removeItem(KEY);
  } catch {
    // localStorage bị chặn → giữ trong RAM
  }
}

export function getCookieFlag(): boolean {
  try {
    return localStorage.getItem(COOKIE_FLAG) === '1';
  } catch {
    return false;
  }
}

export function setCookieFlag(on: boolean): void {
  try {
    if (on) localStorage.setItem(COOKIE_FLAG, '1');
    else localStorage.removeItem(COOKIE_FLAG);
  } catch {
    // bỏ qua
  }
}

function emit(): void {
  for (const fn of [...listeners]) {
    try {
      fn(state);
    } catch (err) {
      console.error(err);
    }
  }
}

export function getState(): SessionState {
  return state;
}

export function setState(patch: Partial<SessionState>): void {
  state = { ...state, ...patch };
  emit();
}

export function subscribe(fn: (s: SessionState) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Token Bearer hiện tại (null khi chưa đăng nhập hoặc phiên cookie). */
export function getToken(): string | null {
  return state.status === 'signedIn' && state.via === 'token' ? (memory?.token ?? null) : null;
}

/** Nạp phiên đã lưu của máy chủ `server` (lúc khởi động). Có token → coi như đã đăng nhập (offline-first). */
export function loadStored(server: string): Stored | null {
  const s = readStored();
  if (!s || s.server !== server) {
    if (s) writeStored(null);
    return null;
  }
  memory = s;
  return s;
}

/** Ghi phiên mới (đăng nhập xong). `token` null = phiên cookie. */
export function saveSession(server: string, token: string | null, user: User, expires: number): void {
  writeStored({ token, user, expires, server });
  setCookieFlag(token === null);
  setState({ status: 'signedIn', user, via: token ? 'token' : 'cookie' });
}

/** Cập nhật thông tin người dùng (sau GET /api/me), giữ token. */
export function updateUser(user: User): void {
  if (memory) writeStored({ ...memory, user });
  if (state.status === 'signedIn') setState({ user });
}

/** Bỏ phiên ở máy này (đăng xuất, 401, xoá tài khoản, đổi máy chủ). */
export function clearSession(): void {
  writeStored(null);
  setCookieFlag(false);
  setState({ status: 'signedOut', user: null, via: null });
}

// Đồng bộ giữa các tab: tab khác đăng nhập / đăng xuất → tab này theo.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    const s = readStored();
    memory = s;
    if (s) setState({ status: 'signedIn', user: s.user, via: s.token ? 'token' : 'cookie' });
    else if (state.status === 'signedIn') setState({ status: 'signedOut', user: null, via: null });
  });
}
