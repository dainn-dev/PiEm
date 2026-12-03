import { isAndroid } from '.';

declare global {
  interface Window {
    PiEmNative?: {
      safeAreaInsets?: () => string;
      setPianoLandscape?: (enabled: boolean) => void;
      downloadUpdate?: (url: string, sha256: string) => boolean;
      installUpdate?: () => string;
      /** Xem platform/saveFile.ts → "downloads" | "shared" | "error". */
      saveFile?: (name: string, mime: string, base64: string) => string;
    };
  }
}

/** Android: chỉ màn đàn nằm ngang; thư viện và các màn khác giữ dọc. */
export function setPianoLandscape(enabled: boolean): void {
  if (!isAndroid) return;
  try {
    window.PiEmNative?.setPianoLandscape?.(enabled);
  } catch {
    // Cầu native chưa sẵn sàng thì giữ hướng mặc định của activity.
  }
}
