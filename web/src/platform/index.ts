// Điểm phân nhánh desktop (Tauri) / web. Phase 3 thêm MIDI, Phase 4 thêm OMR vào đây.
export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** App Tauri chạy trên Android (WebView của Android): không có MIDI USB qua midir, OMR, updater desktop. */
export const isAndroid = isTauri && /Android/i.test(navigator.userAgent);

/** App Tauri trên máy tính (Windows/macOS/Linux): có đủ lệnh native. */
export const isDesktop = isTauri && !isAndroid;

export const platformName = isAndroid ? 'Android' : isTauri ? 'Desktop' : 'Web';

export interface NativeInfo {
  version: string;
  os: string;
  keys: number;
}

/** Gọi lệnh Rust native `app_info`; trên web trả về null. */
export async function nativeInfo(): Promise<NativeInfo | null> {
  if (!isTauri) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<NativeInfo>('app_info');
}
