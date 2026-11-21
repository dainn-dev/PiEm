import { useEffect, useState } from 'react';
import { t } from '../i18n';

export interface ToastMessage {
  /** Đổi id để hiện lại cùng một nội dung (vd. mở lại đúng file lỗi). */
  id: number;
  text: string;
}

const SHOW_MS = 6000;
const FADE_MS = 400;

/** Thông báo lỗi nổi phía trên thanh điều khiển: tự mờ dần sau vài giây, bấm ✕ để đóng ngay. */
export function Toast({ message, onDismiss }: { message: ToastMessage | null; onDismiss: () => void }) {
  const [fading, setFading] = useState(false);

  useEffect(() => {
    setFading(false);
    if (!message) return;
    const fade = window.setTimeout(() => setFading(true), SHOW_MS);
    const close = window.setTimeout(onDismiss, SHOW_MS + FADE_MS);
    return () => {
      window.clearTimeout(fade);
      window.clearTimeout(close);
    };
  }, [message, onDismiss]);

  if (!message) return null;
  return (
    <div className={`toast${fading ? ' fading' : ''}`} role="alert">
      <span className="toast-text">{message.text}</span>
      <button
        type="button"
        className="toast-close"
        title={t('Đóng')}
        aria-label={t('Đóng thông báo')}
        onClick={(e) => {
          e.currentTarget.blur();
          onDismiss();
        }}
      >
        ✕
      </button>
    </div>
  );
}
