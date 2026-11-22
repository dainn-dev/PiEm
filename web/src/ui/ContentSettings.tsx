// Cài đặt → Nội dung bài học: phiên bản mục lục, gói đã tải (dung lượng), kiểm tra bản mới, xoá gói đã tải.
// Xoá chỉ bỏ thân bài đã tải về (học lại thì tự tải); tiến độ, sao, lịch sử luyện không bị đụng tới.
import { useState } from 'react';
import { contentStore, useContentVersion } from '../content/store';
import { locale, t } from '../i18n';

const kb = (n: number) => `${Math.max(1, Math.round(n / 1024))} KB`;

export function ContentSettings() {
  useContentVersion();
  const info = contentStore.info();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const check = async () => {
    setBusy(true);
    setMsg(null);
    const changed = await contentStore.refresh();
    setBusy(false);
    setMsg(changed ? t('Đã cập nhật nội dung mới.') : t('Nội dung đang là bản mới nhất (hoặc chưa kết nối được máy chủ).'));
  };
  const clear = async () => {
    const freed = await contentStore.clearDownloaded();
    setMsg(t('Đã xoá {n} — tiến độ học vẫn giữ nguyên.', { n: kb(freed) }));
  };
  return (
    <>
      <p className="settings-note">
        {t('Bản {v} · cập nhật {d}', { v: info.version.slice(0, 8), d: new Date(info.built).toLocaleDateString(locale()) })}
        <br />
        {info.downloaded
          ? t('{n} gói đã tải về ({size}). Phần miễn phí có sẵn trong app.', { n: info.downloaded, size: kb(info.downloadedBytes) })
          : t('Phần miễn phí có sẵn trong app; bài Pro được tải khi bạn mở.')}
      </p>
      <div className="progress-actions">
        <button type="button" className="btn" disabled={busy} onClick={() => void check()}>
          {t('Kiểm tra cập nhật')}
        </button>
        <button type="button" className="btn" disabled={!info.downloaded} onClick={() => void clear()}>
          {t('Xoá nội dung đã tải')}
        </button>
      </div>
      {msg && <p className="settings-note">{msg}</p>}
    </>
  );
}
