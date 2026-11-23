// Mã QR thanh toán (chuỗi VietQR do PayOS trả về) vẽ bằng SVG, không gửi dữ liệu thanh toán ra dịch vụ ngoài, kèm
// thông tin chuyển khoản tay (ngân hàng, số tài khoản, nội dung) đọc từ chính chuỗi VietQR nên luôn khớp với mã QR.
// Dùng chung cho trang Tài khoản trên web (landing/Checkout) và bảng nâng cấp trong app (UpgradeSheet).
import { useState, type CSSProperties } from 'react';
import { encode } from 'uqr';
import { t } from '../i18n';
import type { CheckoutResponse } from '../account/api';
import { formatVnd } from './plans';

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

// ───────────────────────────── Đọc chuỗi VietQR (EMVCo) ─────────────────────────────

/** Tách các trường TLV EMVCo: mã 2 số, độ dài 2 số, giá trị. Chuỗi hỏng → null. */
function tlv(s: string): Map<string, string> | null {
  const out = new Map<string, string>();
  let i = 0;
  while (i < s.length) {
    if (i + 4 > s.length) return null;
    const id = s.slice(i, i + 2);
    const len = Number(s.slice(i + 2, i + 4));
    if (!Number.isInteger(len) || i + 4 + len > s.length) return null;
    out.set(id, s.slice(i + 4, i + 4 + len));
    i += 4 + len;
  }
  return out;
}

export interface VietQrInfo {
  /** Mã BIN ngân hàng (Napas), vd. 970418. */
  bin: string;
  accountNumber: string;
  /** Số tiền (VND) nếu mã có ghi. */
  amount: number | null;
  /** Nội dung chuyển khoản; PayOS dùng mã ở đầu để đối soát nên phải nhập đúng. */
  content: string;
}

/** Đọc ngân hàng, số tài khoản, số tiền, nội dung từ chuỗi VietQR; không đọc được → null. */
export function parseVietQr(qr: string): VietQrInfo | null {
  const root = tlv(qr);
  const m = root?.get('38');
  const merchant = m ? tlv(m) : null;
  const b = merchant?.get('01');
  const beneficiary = b ? tlv(b) : null;
  const bin = beneficiary?.get('00');
  const accountNumber = beneficiary?.get('01');
  if (!root || !bin || !accountNumber) return null;
  const extra = root.get('62') ? tlv(root.get('62')!) : null;
  const amount = root.get('54') ? Number(root.get('54')) : NaN;
  return { bin, accountNumber, amount: Number.isFinite(amount) ? amount : null, content: extra?.get('08') ?? '' };
}

/** Tên ngắn các ngân hàng theo mã BIN Napas (ngân hàng lạ → hiện mã BIN). */
const BANKS: Record<string, string> = {
  '970400': 'Saigonbank',
  '970403': 'Sacombank',
  '970405': 'Agribank',
  '970406': 'DongA Bank',
  '970407': 'Techcombank',
  '970408': 'GPBank',
  '970409': 'Bac A Bank',
  '970410': 'Standard Chartered',
  '970412': 'PVcomBank',
  '970414': 'OceanBank',
  '970415': 'VietinBank',
  '970416': 'ACB',
  '970418': 'BIDV',
  '970419': 'NCB',
  '970421': 'VRB',
  '970422': 'MB Bank',
  '970423': 'TPBank',
  '970424': 'Shinhan Bank',
  '970425': 'ABBANK',
  '970426': 'MSB',
  '970427': 'VietABank',
  '970428': 'Nam A Bank',
  '970429': 'SCB',
  '970430': 'PG Bank',
  '970431': 'Eximbank',
  '970432': 'VPBank',
  '970433': 'Vietbank',
  '970434': 'Indovina Bank',
  '970436': 'Vietcombank',
  '970437': 'HDBank',
  '970438': 'BaoViet Bank',
  '970439': 'Public Bank',
  '970440': 'SeABank',
  '970441': 'VIB',
  '970443': 'SHB',
  '970446': 'Co-opBank',
  '970448': 'OCB',
  '970449': 'LPBank',
  '970452': 'KienlongBank',
  '970454': 'BVBank',
  '970457': 'Woori Bank',
  '970458': 'UOB',
  '546034': 'CAKE by VPBank',
  '546035': 'Ubank by VPBank',
};

export const bankName = (bin: string): string => BANKS[bin] ?? `BIN ${bin}`;

// ───────────────────────────── Thông tin chuyển khoản tay ─────────────────────────────

const rowStyle: CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '7px 0' };
const labelStyle: CSSProperties = { opacity: 0.65, fontSize: 13, flex: 'none' };
const valueStyle: CSSProperties = { fontWeight: 600, fontSize: 14, textAlign: 'right', wordBreak: 'break-all', display: 'flex', alignItems: 'center', gap: 8 };
const copyStyle: CSSProperties = {
  flex: 'none',
  font: 'inherit',
  fontSize: 12,
  fontWeight: 600,
  padding: '3px 10px',
  borderRadius: 999,
  border: '1px solid currentColor',
  background: 'transparent',
  color: 'inherit',
  opacity: 0.8,
  cursor: 'pointer',
};

function CopyButton({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      style={copyStyle}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(
          () => {
            setDone(true);
            window.setTimeout(() => setDone(false), 1500);
          },
          () => {},
        );
      }}
    >
      {done ? t('Đã chép') : t('Sao chép')}
    </button>
  );
}

/** Ngân hàng, số tài khoản, chủ tài khoản, số tiền, nội dung — cho người chuyển khoản tay thay vì quét mã. */
export function TransferDetails({ checkout, className }: { checkout: CheckoutResponse; className?: string }) {
  const qr = checkoutQr(checkout);
  const info = qr ? parseVietQr(qr) : null;
  if (!info) return null;
  const rows: { label: string; value: string; copy?: boolean }[] = [
    { label: t('Ngân hàng'), value: bankName(info.bin) },
    { label: t('Số tài khoản'), value: info.accountNumber, copy: true },
    ...(checkout.accountName ? [{ label: t('Chủ tài khoản'), value: checkout.accountName }] : []),
    { label: t('Số tiền'), value: formatVnd(info.amount ?? checkout.amount) },
    ...(info.content ? [{ label: t('Nội dung'), value: info.content, copy: true }] : []),
  ];
  return (
    <div className={className} style={{ textAlign: 'left' }}>
      <div>
        {rows.map((r) => (
          <div key={r.label} style={{ ...rowStyle, borderBottom: '1px solid var(--hairline, rgba(255,255,255,0.08))' }}>
            <span style={labelStyle}>{r.label}</span>
            <span style={valueStyle}>
              {r.value}
              {r.copy && <CopyButton value={r.value} />}
            </span>
          </div>
        ))}
      </div>
      {info.content && (
        <p style={{ margin: '8px 0 0', fontSize: 12, opacity: 0.7 }}>
          {t('Chuyển khoản tay: nhập đúng số tiền và nội dung ở trên, nếu không đơn sẽ không được xác nhận tự động.')}
        </p>
      )}
    </div>
  );
}
