// Thống kê ẩn danh (Umami tự host trên máy chủ PiEm, xem deploy/pi/README.md → Thống kê). Không cookie, không gửi
// email / tên / mã tài khoản: chỉ đường dẫn trang (kèm utm_* để biết người dùng đến từ kênh nào), ngôn ngữ, cỡ màn hình
// và tên sự kiện (tải app, đăng ký, mua gói, học xong bài…). Umami gom phiên theo IP + trình duyệt đã băm, không lưu IP.
//
// Bật khi build có VITE_UMAMI_WEBSITE_ID. Gửi tới `<máy chủ>/stats/api/send` — nginx chuyển sang service `analytics`
// (cùng tên miền nên trình chặn quảng cáo ít chặn hơn; máy chủ chưa chạy Umami thì nginx trả 204, không báo lỗi).
// Người dùng tắt được ở Cài đặt → Thông tin (localStorage `piem.analytics` = 'off'); trình duyệt bật Do Not Track /
// Global Privacy Control thì không gửi gì.
import { isAndroid, isTauri } from './platform';

const WEBSITE_ID = import.meta.env.VITE_UMAMI_WEBSITE_ID as string | undefined;
/** Trong app (Tauri) trang chạy ở tauri://… nên phải gửi về tên miền thật. */
const HOST = (import.meta.env.VITE_UMAMI_HOST as string | undefined) ?? (isTauri ? 'https://piano.dainn.online' : '');
const OPT_KEY = 'piem.analytics';
const UTM_KEY = 'piem.utm';

export type EventData = Record<string, string | number | boolean>;

function dntOn(): boolean {
  const n = navigator as Navigator & { globalPrivacyControl?: boolean };
  return n.doNotTrack === '1' || n.globalPrivacyControl === true;
}

export function analyticsAvailable(): boolean {
  return !!WEBSITE_ID && !import.meta.env.DEV;
}

export function analyticsEnabled(): boolean {
  if (!analyticsAvailable() || dntOn()) return false;
  try {
    return localStorage.getItem(OPT_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setAnalyticsEnabled(on: boolean): void {
  try {
    if (on) localStorage.removeItem(OPT_KEY);
    else localStorage.setItem(OPT_KEY, 'off');
  } catch {
    // localStorage bị chặn → không lưu được lựa chọn; lần sau vẫn mặc định
  }
}

/** utm_* của lần đầu vào trang (giữ 60 ngày) — gắn vào sự kiện chuyển đổi để biết kênh nào ra đơn. */
function firstTouchUtm(): EventData {
  try {
    const q = new URLSearchParams(location.search);
    const now: EventData = {};
    for (const k of ['utm_source', 'utm_medium', 'utm_campaign']) {
      const v = q.get(k);
      if (v) now[k.slice(4)] = v.slice(0, 60);
    }
    const saved = JSON.parse(localStorage.getItem(UTM_KEY) ?? 'null') as { at: number; utm: EventData } | null;
    if (saved && Date.now() - saved.at < 60 * 86_400_000) return saved.utm;
    if (Object.keys(now).length) {
      localStorage.setItem(UTM_KEY, JSON.stringify({ at: Date.now(), utm: now }));
      return now;
    }
  } catch {
    // bỏ qua
  }
  return {};
}

function send(payload: Record<string, unknown>): void {
  if (!analyticsEnabled()) return;
  const body = JSON.stringify({
    type: 'event',
    payload: {
      website: WEBSITE_ID,
      hostname: isTauri ? (isAndroid ? 'app-android' : 'app-desktop') : location.hostname,
      language: navigator.language,
      screen: `${screen.width}x${screen.height}`,
      ...payload,
    },
  });
  // keepalive: sự kiện ngay trước khi rời trang (bấm Tải về) vẫn tới nơi.
  fetch(`${HOST}/stats/api/send`, {
    method: 'POST',
    body,
    headers: { 'Content-Type': 'application/json' },
    keepalive: true,
    credentials: 'omit',
  }).catch(() => {});
}

/** Một lượt xem trang (landing). Đường dẫn kèm query để Umami đọc utm_*; bỏ các tham số riêng tư (mã, token). */
export function trackPageview(): void {
  if (isTauri) return;
  firstTouchUtm();
  const q = new URLSearchParams(location.search);
  for (const k of [...q.keys()]) if (!k.startsWith('utm_') && k !== 'ref' && k !== 'mode') q.delete(k);
  const qs = q.toString();
  send({
    url: location.pathname + (qs ? `?${qs}` : ''),
    title: document.title,
    referrer: document.referrer && !document.referrer.startsWith(location.origin) ? document.referrer : '',
  });
}

/** Sự kiện có tên (vd. `download`, `signup`, `purchase`). Không truyền thông tin cá nhân vào `data`. */
export function track(name: string, data: EventData = {}): void {
  send({
    url: isTauri ? `/app/${name}` : location.pathname,
    title: isTauri ? 'PiEm app' : document.title,
    name,
    data: { ...firstTouchUtm(), app: __APP_VERSION__, ...data },
  });
}
