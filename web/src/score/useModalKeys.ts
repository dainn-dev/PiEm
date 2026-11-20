import { useEffect, useRef } from 'react';

/**
 * Khi một lớp phủ (màn hình kiểm tra, hộp OMR) đang mở: chặn phím tắt và phím đàn của app
 * (bắt ở pha capture trên window, trước mọi listener khác), Esc gọi `onEscape`.
 * Chỉ chặn keydown; keyup vẫn đi qua để phím đang giữ được nhả, không bị kẹt nốt.
 */
export function useModalKeys(onEscape?: () => void) {
  const escRef = useRef(onEscape);
  escRef.current = onEscape;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape' && escRef.current) {
        e.preventDefault();
        escRef.current();
      }
      // Tab / Enter trong nút của lớp phủ vẫn chạy (không preventDefault), chỉ không tới listener của app.
      e.stopImmediatePropagation();
      if (e.code === 'Space' && !(e.target instanceof HTMLButtonElement)) e.preventDefault();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}
