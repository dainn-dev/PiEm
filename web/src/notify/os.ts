// Thông báo của hệ điều hành, một giao diện cho 3 nơi chạy:
// - App Tauri (máy tính + Android): lệnh của tauri-plugin-notification (`plugin:notification|…`, gọi thẳng qua invoke —
//   không cần gói JS riêng). Android hẹn giờ được (AlarmManager, còn sau khi khởi động lại máy); máy tính bỏ qua
//   `schedule` và hiện ngay → máy tính chỉ dùng `show()` khi tới giờ (local.ts tự đếm giờ lúc app mở).
// - Trình duyệt: Notification API (chỉ khi tab đang mở; nhắc khi đóng tab cần Web Push — bước N4).
import { t } from '../i18n';
import { isAndroid, isTauri } from '../platform';

export type Permission = 'granted' | 'denied' | 'prompt' | 'unsupported';

/** Kênh Android của nhắc luyện tập / giữ chuỗi (người dùng tắt riêng được trong cài đặt máy). */
const CHANNEL = 'practice';

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const core = await import('@tauri-apps/api/core');
  return core.invoke<T>(`plugin:notification|${cmd}`, args);
}

export function osNotifySupported(): boolean {
  return isTauri || (typeof window !== 'undefined' && 'Notification' in window);
}

/** Hẹn giờ được khi app đã tắt (chỉ Android). */
export const canSchedule = isAndroid;

export async function permission(): Promise<Permission> {
  if (isTauri) {
    try {
      const granted = await invoke<boolean | null>('is_permission_granted');
      return granted === true ? 'granted' : granted === false ? 'denied' : 'prompt';
    } catch {
      return 'unsupported';
    }
  }
  if (!osNotifySupported()) return 'unsupported';
  return Notification.permission === 'default' ? 'prompt' : Notification.permission;
}

/** Xin quyền hiện thông báo (Android 13+ / macOS / trình duyệt hỏi người dùng). */
export async function requestPermission(): Promise<Permission> {
  if (isTauri) {
    try {
      const st = await invoke<string>('request_permission');
      return st === 'granted' ? 'granted' : st === 'denied' ? 'denied' : 'prompt';
    } catch {
      return 'unsupported';
    }
  }
  if (!osNotifySupported()) return 'unsupported';
  const st = await Notification.requestPermission();
  return st === 'default' ? 'prompt' : st;
}

let channelReady: Promise<void> | null = null;

function ensureChannel(): Promise<void> {
  if (!isAndroid) return Promise.resolve();
  channelReady ??= invoke<void>('create_channel', {
    id: CHANNEL,
    name: t('Nhắc luyện tập'),
    description: t('Nhắc theo lịch luyện tập và nhắc giữ chuỗi ngày'),
    importance: 3,
    vibration: true,
    lights: false,
  }).catch((err) => {
    channelReady = null;
    throw err;
  });
  return channelReady;
}

export interface OsNotification {
  /** Số nguyên 32 bit; cùng id thì thay thế / huỷ được. */
  id: number;
  title: string;
  body: string;
}

/** Hiện ngay. */
export async function show(n: OsNotification): Promise<void> {
  if (isTauri) {
    await ensureChannel();
    await invoke('notify', { options: { id: n.id, title: n.title, body: n.body, channelId: isAndroid ? CHANNEL : undefined, autoCancel: true } });
    return;
  }
  if (osNotifySupported() && Notification.permission === 'granted') {
    new Notification(n.title, { body: n.body, icon: '/icons/icon-256.png', tag: String(n.id) });
  }
}

/** Android: hẹn hiện lúc `at` (cả khi app đã tắt). Nơi khác không hẹn được → bỏ qua. */
export async function schedule(n: OsNotification, at: Date): Promise<void> {
  if (!canSchedule) return;
  await ensureChannel();
  await invoke('notify', {
    options: {
      id: n.id,
      title: n.title,
      body: n.body,
      channelId: CHANNEL,
      autoCancel: true,
      schedule: { at: { date: at.toISOString(), repeating: false, allowWhileIdle: true } },
    },
  });
}

/** Android: huỷ các thông báo đã hẹn. */
export async function cancelScheduled(ids: number[]): Promise<void> {
  if (!canSchedule || ids.length === 0) return;
  await invoke('cancel', { notifications: ids });
}
