// Ô Google reCAPTCHA v2 ("Tôi không phải người máy") cho biểu mẫu đăng nhập / đăng ký. Script của Google chỉ được nạp
// khi máy chủ bật captcha (`recaptchaSiteKey` trong /api/auth/config) và biểu mẫu đang hiện ô này.
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { getLang, t } from '../i18n';

interface Grecaptcha {
  render(
    el: HTMLElement,
    o: {
      sitekey: string;
      theme?: 'dark' | 'light';
      size?: 'normal' | 'compact';
      callback?: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
    },
  ): number;
  reset(id?: number): void;
}

type W = Window & { grecaptcha?: Grecaptcha; __piemRecaptchaReady?: () => void };

let loading: Promise<Grecaptcha> | null = null;

/** Nạp api.js một lần (render=explicit, ngôn ngữ theo app). Lỗi → lần sau thử nạp lại. */
function loadRecaptcha(): Promise<Grecaptcha> {
  if (loading) return loading;
  loading = new Promise<Grecaptcha>((resolve, reject) => {
    const w = window as W;
    if (w.grecaptcha?.render) return resolve(w.grecaptcha);
    w.__piemRecaptchaReady = () => (w.grecaptcha ? resolve(w.grecaptcha) : reject(new Error('reCAPTCHA')));
    const s = document.createElement('script');
    s.src = `https://www.google.com/recaptcha/api.js?onload=__piemRecaptchaReady&render=explicit&hl=${getLang() === 'en' ? 'en' : 'vi'}`;
    s.async = true;
    s.defer = true;
    s.onerror = () => reject(new Error('reCAPTCHA'));
    document.head.appendChild(s);
  }).catch((e) => {
    loading = null;
    throw e;
  });
  return loading;
}

export interface RecaptchaHandle {
  /** Bỏ token hiện tại và vẽ lại ô (token chỉ dùng được một lần — gọi sau mỗi lần gửi). */
  reset(): void;
}

/**
 * Ô xác nhận. `onToken(token)` khi người dùng tích ô, `onToken(null)` khi token hết hạn (2 phút) hoặc bị reset.
 * Không nạp được Google (mất mạng, bị chặn) → hiện câu báo thay cho ô.
 */
export const Recaptcha = forwardRef<RecaptchaHandle, { siteKey: string; onToken: (token: string | null) => void }>(function Recaptcha(
  { siteKey, onToken },
  ref,
) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<number | null>(null);
  const api = useRef<Grecaptcha | null>(null);
  const cb = useRef(onToken);
  cb.current = onToken;
  const [failed, setFailed] = useState(false);
  // Ô của Google rộng cố định 304px: khung hẹp hơn thì dùng bản gọn.
  const [compact] = useState(() => typeof window !== 'undefined' && window.innerWidth < 360);

  useImperativeHandle(ref, () => ({
    reset() {
      cb.current(null);
      if (api.current && widget.current !== null) api.current.reset(widget.current);
    },
  }));

  useEffect(() => {
    let alive = true;
    loadRecaptcha()
      .then((g) => {
        if (!alive || !box.current) return;
        api.current = g;
        // Mỗi lần gắn dùng một phần tử con mới: grecaptcha không cho render hai lần vào cùng một phần tử.
        const el = document.createElement('div');
        box.current.replaceChildren(el);
        widget.current = g.render(el, {
          sitekey: siteKey,
          theme: 'dark',
          size: compact ? 'compact' : 'normal',
          callback: (tok) => cb.current(tok),
          'expired-callback': () => cb.current(null),
          'error-callback': () => cb.current(null),
        });
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
      widget.current = null;
      cb.current(null);
    };
  }, [siteKey, compact]);

  if (failed) {
    return <p className="progress-msg bad">{t('Không tải được ô xác nhận của Google. Kiểm tra kết nối mạng rồi mở lại.')}</p>;
  }
  return <div ref={box} className="recaptcha-box" />;
});
