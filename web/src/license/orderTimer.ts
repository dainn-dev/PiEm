// Đếm ngược hạn thanh toán của đơn (máy chủ huỷ đơn chưa trả sau 10 phút, link PayOS hết hạn cùng lúc).
import { useEffect, useState } from 'react';

/** Mili-giây còn lại tới `expiresAt` (cập nhật mỗi giây); null nếu máy chủ cũ không gửi hạn. */
export function useCountdown(expiresAt: number | undefined | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!expiresAt) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [expiresAt]);
  return expiresAt ? Math.max(0, expiresAt - now) : null;
}

/** 542000 → "09:02". */
export const formatMmSs = (ms: number): string => {
  const s = Math.ceil(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
