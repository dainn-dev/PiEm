// Web Push subscription (N4). Chỉ chạy trong browser HTTPS; Tauri dùng local notification / FCM native.
import { getPushConfig, registerWebPush, removeWebPush } from '../account/api';
import { isTauri } from '../platform';

function supported(): boolean {
  return !isTauri && typeof window !== 'undefined' && window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window;
}

function keyBytes(key: string): ArrayBuffer {
  const pad = '='.repeat((4 - (key.length % 4)) % 4);
  const raw = atob(key.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out.buffer as ArrayBuffer;
}

/** Đăng ký subscription sau một thao tác bật thông báo của người dùng. Không tự xin quyền lúc khởi động. */
export async function ensureWebPush(): Promise<boolean> {
  if (!supported() || Notification.permission !== 'granted') return false;
  const config = await getPushConfig();
  if (!config.publicKey) return false;
  const registration = await navigator.serviceWorker.register('/push-sw.js', { scope: '/' });
  let subscription = await registration.pushManager.getSubscription();
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(config.publicKey) });
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) return false;
  await registerWebPush({ endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } });
  return true;
}

/** Huỷ trên server trước rồi huỷ trong browser; lỗi server không giữ subscription cũ trên máy. */
export async function disableWebPush(): Promise<void> {
  if (!supported()) return;
  const registration = await navigator.serviceWorker.getRegistration('/');
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return;
  const endpoint = subscription.endpoint;
  await removeWebPush(endpoint).catch(() => {});
  await subscription.unsubscribe();
}

/** Service worker báo người dùng bấm push → inbox tải ngay thay vì chờ poll 5 phút. */
export function startPushMessages(onMessage: () => void): () => void {
  if (!supported()) return () => {};
  const handler = (event: MessageEvent) => { if (event.data?.type === 'piem-push-click') onMessage(); };
  navigator.serviceWorker.addEventListener('message', handler);
  return () => navigator.serviceWorker.removeEventListener('message', handler);
}
