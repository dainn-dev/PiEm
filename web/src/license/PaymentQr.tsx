// Mã QR thanh toán (chuỗi VietQR do PayOS trả về) vẽ bằng SVG, không gửi dữ liệu thanh toán ra dịch vụ ngoài.
// Dùng chung cho trang Tài khoản trên web (landing/Checkout) và bảng nâng cấp trong app (UpgradeSheet).
import { encode } from 'uqr';
import { t } from '../i18n';
import type { CheckoutResponse } from '../account/api';

/** Chuỗi VietQR thật của đơn; null nếu máy chủ không trả hoặc là đơn giả (chưa bật PayOS). */
export const checkoutQr = (c: CheckoutResponse): string | null =>
  c.qrCode && !c.qrCode.startsWith('vietqr://mock') ? c.qrCode : null;

export function QrCode({ text, className, size }: { text: string; className?: string; size?: number }) {
  const { data } = encode(text, { border: 2, ecc: 'M' });
  const n = data.length;
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (data[y][x]) d += `M${x} ${y}h1v1h-1z`;
  return (
    <svg
      className={className}
      style={size ? { display: 'block', width: size, height: size, borderRadius: 12 } : undefined}
      viewBox={`0 0 ${n} ${n}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label={t('Mã QR thanh toán')}
    >
      <rect width={n} height={n} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}
