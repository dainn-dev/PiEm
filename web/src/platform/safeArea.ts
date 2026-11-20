/**
 * Vùng an toàn (thanh trạng thái, thanh điều hướng, tai thỏ/camera).
 *
 * CSS dùng `--safe-*` = max(env(safe-area-inset-*), --native-safe-*) (styles.css). Trình duyệt / WebView mới báo
 * env() khi trang có `viewport-fit=cover`; WebView Android có thể báo 0 dù đang vẽ tràn dưới các thanh, nên
 * MainActivity (Tauri Android) báo thêm insets thật qua:
 *  - `window.PiEmNative.safeAreaInsets()` → JSON `{top,right,bottom,left}` theo px CSS (JavascriptInterface), và
 *  - `window.__piemInsets` + sự kiện `piem-insets` mỗi khi insets đổi (xoay máy, hiện/ẩn thanh hệ thống).
 */
interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface NativeBridge {
  safeAreaInsets?: () => string;
}

declare global {
  interface Window {
    PiEmNative?: NativeBridge;
    __piemInsets?: Partial<Insets>;
  }
}

const SIDES = ['top', 'right', 'bottom', 'left'] as const;

function readNative(): Partial<Insets> | null {
  try {
    const raw = window.PiEmNative?.safeAreaInsets?.();
    if (raw) return JSON.parse(raw) as Partial<Insets>;
  } catch {
    // cầu nối lỗi → dùng giá trị đẩy sang gần nhất (nếu có)
  }
  return window.__piemInsets ?? null;
}

/** Gắn insets do app native báo vào biến CSS `--native-safe-*` (không làm gì trên web / desktop). */
export function installNativeSafeArea(): void {
  if (typeof window === 'undefined') return;
  const apply = () => {
    const v = readNative();
    if (!v) return;
    const style = document.documentElement.style;
    for (const side of SIDES) {
      const px = Math.max(0, Math.round(Number(v[side]) || 0));
      style.setProperty(`--native-safe-${side}`, `${px}px`);
    }
  };
  apply();
  window.addEventListener('piem-insets', apply);
  window.addEventListener('resize', apply);
  window.addEventListener('orientationchange', apply);
}
