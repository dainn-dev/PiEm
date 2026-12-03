// Hộp thư thông báo (chuông 🔔): tin cá nhân + tin quản trị gửi từ CMS, lấy từ /api/notifications (account/api.ts).
//
//   startNotifications()              // một lần khi mở app: theo dõi đăng nhập, tự tải lại
//   const s = useInbox();             // React: { status, items, unread, more, error }
//   refreshInbox() · loadMoreInbox() · markRead(id) · markAllRead() · removeItem(id) · removeAll()
//
// Tự tải lại: khi đăng nhập, khi cửa sổ được focus / hiện lại (cách lần trước ≥ 30 s), mỗi 5 phút khi đang mở, và khi
// đổi ngôn ngữ (máy chủ chọn tiêu đề theo `lang`). Đăng xuất → xoá sạch. Thao tác đọc / ẩn đổi giao diện ngay rồi mới
// gọi máy chủ; lỗi thì tải lại để khớp. Mất mạng: giữ danh sách cũ, `error` báo lý do.
import { useSyncExternalStore } from 'react';
import { deleteAllNotifications, deleteNotification, listNotifications, markNotificationsRead, type InboxItem } from '../account/api';
import { getSession, onSessionChange } from '../account/session';
import { onLangChange } from '../i18n';
import { refreshClassReminders } from './local';

export interface InboxState {
  /** `signedOut`: chưa đăng nhập (không có hộp thư); `idle`: đã tải; `loading`: đang tải lần đầu. */
  status: 'signedOut' | 'loading' | 'idle';
  items: InboxItem[];
  unread: number;
  more: boolean;
  /** Lần tải gần nhất lỗi (danh sách cũ vẫn giữ). */
  error: string | null;
  /** Đang tải thêm tin cũ. */
  loadingMore: boolean;
}

const POLL_MS = 5 * 60_000;
const FOCUS_MIN_MS = 30_000;

const EMPTY: InboxState = { status: 'signedOut', items: [], unread: 0, more: false, error: null, loadingMore: false };
let state: InboxState = EMPTY;
const listeners = new Set<() => void>();
let lastFetch = 0;
/** Tăng mỗi lần tải lại / ẩn tin / đăng xuất: kết quả của lượt cũ về muộn thì bỏ. */
let generation = 0;
/** Tin người dùng đã ẩn trong phiên này + mốc "Xoá hết" (`created` lớn nhất lúc bấm). Lượt tải gửi đi trước khi máy chủ kịp
 *  xử lý lệnh xoá vẫn có thể trả lại các tin đó — lọc bỏ để chúng không hiện lại. Đăng xuất → quên. */
let hiddenIds = new Set<string>();
let clearedThrough = -Infinity;

const isHidden = (i: InboxItem) => hiddenIds.has(i.id) || i.created <= clearedThrough;

/** Bỏ tin đã ẩn khỏi một trang; `unread` của máy chủ trừ đi số tin chưa đọc bị bỏ. */
function visible(page: { items: InboxItem[]; unread: number }): { items: InboxItem[]; unread: number } {
  const items = page.items.filter((i) => !isHidden(i));
  const dropped = page.items.filter((i) => !i.read && isHidden(i)).length;
  return { items, unread: Math.max(0, page.unread - dropped) };
}

function set(patch: Partial<InboxState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getInbox(): InboxState {
  return state;
}

export function useInbox(): InboxState {
  return useSyncExternalStore(subscribe, getInbox, getInbox);
}

const signedIn = () => getSession().status === 'signedIn';
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Tải lại trang đầu. */
export async function refreshInbox(): Promise<void> {
  if (!signedIn()) return;
  const gen = ++generation;
  lastFetch = Date.now();
  if (state.status === 'signedOut') set({ status: 'loading' });
  try {
    const page = await listNotifications();
    if (gen !== generation) return;
    // Tin mới về lịch học → hẹn lại nhắc buổi học trên máy này.
    const known = new Set(state.items.map((i) => i.id));
    const { items, unread } = visible(page);
    if (state.status === 'idle' && items.some((i) => !known.has(i.id) && i.kind.startsWith('class_session'))) refreshClassReminders();
    set({ status: 'idle', items, unread, more: page.more, error: null });
  } catch (err) {
    if (gen !== generation) return;
    set({ status: state.status === 'loading' ? 'idle' : state.status, error: message(err) });
  }
}

/** Tải thêm tin cũ hơn tin cuối đang có. */
export async function loadMoreInbox(): Promise<void> {
  const last = state.items[state.items.length - 1];
  if (!last || !state.more || state.loadingMore) return;
  const gen = generation;
  set({ loadingMore: true });
  try {
    const page = await listNotifications(last.created);
    if (gen !== generation) return;
    const have = new Set(state.items.map((i) => i.id));
    const { items, unread } = visible(page);
    set({ items: [...state.items, ...items.filter((i) => !have.has(i.id))], more: page.more, unread, loadingMore: false, error: null });
  } catch (err) {
    if (gen === generation) set({ loadingMore: false, error: message(err) });
  }
}

/** Đánh dấu một tin đã đọc (vd khi bấm vào tin). */
export async function markRead(id: string): Promise<void> {
  const item = state.items.find((i) => i.id === id);
  if (!item || item.read) return;
  set({ items: state.items.map((i) => (i.id === id ? { ...i, read: true } : i)), unread: Math.max(0, state.unread - 1) });
  try {
    set({ unread: await markNotificationsRead({ ids: [id] }) });
  } catch {
    void refreshInbox();
  }
}

export async function markAllRead(): Promise<void> {
  if (state.unread === 0) return;
  set({ items: state.items.map((i) => (i.read ? i : { ...i, read: true })), unread: 0 });
  try {
    set({ unread: await markNotificationsRead({ all: true }) });
  } catch {
    void refreshInbox();
  }
}

/** Ẩn một tin khỏi hộp thư. */
export async function removeItem(id: string): Promise<void> {
  const item = state.items.find((i) => i.id === id);
  if (!item) return;
  generation++;
  hiddenIds.add(id);
  set({ items: state.items.filter((i) => i.id !== id), unread: Math.max(0, state.unread - (item.read ? 0 : 1)), loadingMore: false });
  try {
    await deleteNotification(id);
  } catch {
    hiddenIds.delete(id);
    void refreshInbox();
  }
}

/** Xoá toàn bộ thông báo trong hộp thư. */
export async function removeAll(): Promise<void> {
  if (state.items.length === 0) return;
  generation++;
  const prevCleared = clearedThrough;
  clearedThrough = Math.max(clearedThrough, ...state.items.map((i) => i.created));
  set({ items: [], unread: 0, more: false, loadingMore: false });
  try {
    await deleteAllNotifications();
  } catch {
    clearedThrough = prevCleared;
    void refreshInbox();
  }
}

let started = false;

/** Gọi một lần khi mở app (gọi lại không sao). */
export function startNotifications(): void {
  if (started) return;
  started = true;
  const apply = () => {
    if (signedIn()) {
      if (state.status === 'signedOut') void refreshInbox();
    } else if (state.status !== 'signedOut') {
      generation++;
      hiddenIds = new Set();
      clearedThrough = -Infinity;
      state = EMPTY;
      for (const l of listeners) l();
    }
  };
  onSessionChange(apply);
  apply();
  onLangChange(() => void refreshInbox());
  const onFocus = () => {
    if (document.visibilityState === 'visible' && Date.now() - lastFetch >= FOCUS_MIN_MS) void refreshInbox();
  };
  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onFocus);
  setInterval(() => {
    if (document.visibilityState === 'visible') void refreshInbox();
  }, POLL_MS);
}
