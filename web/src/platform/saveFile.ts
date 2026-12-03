import { t } from '../i18n';

// Lưu một tệp do app tạo ra (dữ liệu tài khoản, tiến độ, bản nhạc xuất ra…) về máy.
// - Web / desktop (WebView2): link `<a download>` trỏ tới blob — trình duyệt hỏi nơi lưu hoặc lưu vào Tải xuống.
// - Android: WebView bỏ qua link tải `blob:` (bấm không có gì xảy ra) → nhờ MainActivity qua `PiEmNative.saveFile`:
//   Android 10+ ghi vào thư mục Tải xuống, Android 7–9 mở bảng chia sẻ.

/** `downloads`: đã ghi vào Tải xuống (Android) · `shared`: đã mở bảng chia sẻ · `browser`: đã giao cho trình duyệt. */
export type SaveResult = 'downloads' | 'shared' | 'browser';

function viaBrowser(blob: Blob, fileName: string): void {
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Thu hồi ngay sau click() có thể huỷ lượt tải trước khi nó kịp đọc blob.
  setTimeout(() => URL.revokeObjectURL(href), 30_000);
}

async function toBase64(blob: Blob): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error ?? new Error('FileReader'));
    r.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(',') + 1);
}

/** Lưu `blob` thành tệp `fileName`. Ném lỗi nếu app Android không lưu được. */
export async function saveFile(blob: Blob, fileName: string): Promise<SaveResult> {
  const bridge = typeof window !== 'undefined' ? window.PiEmNative : undefined;
  if (!bridge?.saveFile) {
    viaBrowser(blob, fileName);
    return 'browser';
  }
  // Gọi qua chính đối tượng cầu nối (tách hàm ra gọi riêng thì WebView báo lỗi).
  const res = bridge.saveFile(fileName, blob.type, await toBase64(blob));
  if (res === 'downloads' || res === 'shared') return res;
  throw new Error(t('Không lưu được tệp'));
}
