import { useState, useEffect } from 'react';
import { t } from '../i18n';

/** Màn hình nhắc xoay ngang khi mở trên điện thoại / thiết bị cầm tay ở chế độ dọc. */
export function RotatePrompt() {
  const [dismissed, setDismissed] = useState(false);
  const [isPortrait, setIsPortrait] = useState(false);

  useEffect(() => {
    // Chỉ kích hoạt khi màn hình hẹp và đang ở chiều dọc (điện thoại / tablet dọc)
    const mql = window.matchMedia('(orientation: portrait) and (max-width: 800px)');
    const update = () => setIsPortrait(mql.matches);
    update();
    mql.addEventListener('change', update);
    return () => mql.removeEventListener('change', update);
  }, []);

  // Tự động thử khoá xoay ngang nếu trình duyệt hỗ trợ Screen Orientation API
  useEffect(() => {
    try {
      (screen.orientation as any)?.lock?.('landscape').catch(() => {});
    } catch {
      // Bỏ qua nếu trình duyệt không hỗ trợ lock khi chưa fullscreen
    }
  }, []);

  if (!isPortrait || dismissed) return null;

  return (
    <div className="rotate-prompt-overlay" role="dialog" aria-modal="true">
      <div className="rotate-prompt-card">
        <div className="rotate-prompt-icon">
          <svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" strokeWidth="1.75">
            <rect x="5" y="2" width="14" height="20" rx="3" />
            <path d="M12 18h.01" strokeWidth="2.5" />
            <path d="M19 8l3-3m0 0l-3-3m3 3H16" strokeDasharray="3 3" />
          </svg>
        </div>
        <h2>{t('Vui lòng xoay ngang màn hình')}</h2>
        <p>{t('Để có trải nghiệm đàn piano 3D tốt nhất')}</p>
        <button type="button" className="btn ghost" onClick={() => setDismissed(true)}>
          {t('Tiếp tục xem')}
        </button>
      </div>
    </div>
  );
}
