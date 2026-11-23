// Cài đặt nhắc: lịch luyện tập + nhắc giữ chuỗi (đồng bộ theo tài khoản qua /api/me/notification-prefs) và cờ "nhắc trên
// thiết bị này" (chỉ ở máy: mặc định bật trên Android, tắt trên máy tính / trình duyệt — tránh mỗi máy nhắc một lần).
//
// Lưu ở localStorage để dùng được khi chưa đăng nhập / mất mạng. Đồng bộ: đăng nhập → so `updated` hai bên, bên mới hơn
// thắng (máy mới hơn thì đẩy lên); sửa trên máy → lưu ngay rồi đẩy lên (lỗi mạng thì lần đăng nhập / mở app sau đẩy lại).
import { useSyncExternalStore } from 'react';
import { getNotificationPrefs, putNotificationPrefs, type NotificationPrefs } from '../account/api';
import { getSession, onSessionChange } from '../account/session';
import { isAndroid } from '../platform';

const PREFS_KEY = 'piem.notify.prefs';
const DEVICE_KEY = 'piem.notify.device';

export const DEFAULT_PREFS: NotificationPrefs = { practice: null, streak: { on: true, time: '20:00' }, emailClasses: true };

interface Local {
  prefs: NotificationPrefs;
  /** Lần sửa gần nhất (ms; 0 = mặc định, chưa sửa). */
  updated: number;
  /** Bản này đã lên máy chủ chưa. */
  synced: boolean;
}

export interface ReminderSettings {
  prefs: NotificationPrefs;
  /** Nhắc trên thiết bị này. */
  device: boolean;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Đọc lỏng (dữ liệu hỏng → mặc định từng phần). */
function clean(p: unknown): NotificationPrefs {
  const o = (p && typeof p === 'object' ? p : {}) as Partial<NotificationPrefs>;
  const pr = o.practice;
  const days = Array.isArray(pr?.days) ? [...new Set(pr.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : [];
  const practice = pr && days.length && TIME_RE.test(pr.time) ? { days, time: pr.time } : null;
  const st = o.streak;
  const streak = st && typeof st.on === 'boolean' && TIME_RE.test(st.time) ? { on: st.on, time: st.time } : DEFAULT_PREFS.streak;
  return { practice, streak, emailClasses: typeof o.emailClasses === 'boolean' ? o.emailClasses : true };
}

function readLocal(): Local {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null') as Partial<Local> | null;
    if (raw && typeof raw === 'object') return { prefs: clean(raw.prefs), updated: Number(raw.updated) || 0, synced: !!raw.synced };
  } catch {
    // hỏng → mặc định
  }
  return { prefs: DEFAULT_PREFS, updated: 0, synced: true };
}

function readDevice(): boolean {
  try {
    const v = localStorage.getItem(DEVICE_KEY);
    if (v === 'on' || v === 'off') return v === 'on';
  } catch {
    // bỏ qua
  }
  return isAndroid;
}

let local = readLocal();
let state: ReminderSettings = { prefs: local.prefs, device: readDevice() };
const listeners = new Set<() => void>();

function emit(): void {
  state = { prefs: local.prefs, device: state.device };
  for (const l of listeners) l();
}

function saveLocal(next: Local): void {
  local = next;
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  } catch {
    // không lưu được thì giữ trong RAM
  }
  emit();
}

export function getReminderSettings(): ReminderSettings {
  return state;
}

export function onReminderSettings(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useReminderSettings(): ReminderSettings {
  return useSyncExternalStore(onReminderSettings, getReminderSettings, getReminderSettings);
}

const signedIn = () => getSession().status === 'signedIn';

async function push(): Promise<void> {
  if (!signedIn() || local.synced) return;
  const sent = local;
  try {
    const res = await putNotificationPrefs(sent.prefs);
    // Trong lúc gửi mà người dùng sửa tiếp thì giữ bản mới (lần sửa đó tự đẩy lên).
    if (local === sent) saveLocal({ prefs: clean(res.prefs), updated: res.updated, synced: true });
  } catch {
    // mất mạng: để lần sau
  }
}

/** Đổi lịch luyện tập / nhắc chuỗi (lưu ngay, đẩy lên tài khoản nếu đã đăng nhập). */
export function setReminderPrefs(patch: Partial<NotificationPrefs>): void {
  saveLocal({ prefs: clean({ ...local.prefs, ...patch }), updated: Date.now(), synced: false });
  void push();
}

export function setDeviceReminders(on: boolean): void {
  try {
    localStorage.setItem(DEVICE_KEY, on ? 'on' : 'off');
  } catch {
    // bỏ qua
  }
  state = { ...state, device: on };
  for (const l of listeners) l();
}

/** Đăng nhập: lấy bản của tài khoản; bản ở máy sửa sau (khi chưa đăng nhập / mất mạng) thì đẩy lên. */
async function pull(): Promise<void> {
  try {
    const remote = await getNotificationPrefs();
    if (!local.synced && local.updated > remote.updated) await push();
    else if (remote.updated > 0) saveLocal({ prefs: clean(remote.prefs), updated: remote.updated, synced: true });
    else if (local.updated > 0) {
      saveLocal({ ...local, synced: false });
      await push();
    }
  } catch {
    // mất mạng: dùng bản ở máy
  }
}

let started = false;

export function startReminderSync(): void {
  if (started) return;
  started = true;
  let was = signedIn();
  onSessionChange(() => {
    const now = signedIn();
    if (now && !was) void pull();
    was = now;
  });
  if (was) void pull();
}
