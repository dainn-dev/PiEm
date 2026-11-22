// Lịch sử mua gói Pro trong cửa sổ Tài khoản của app (mã đơn hàng cần khi yêu cầu hoàn tiền / chứng từ).
import { useEffect, useState } from 'react';
import { listOrders, type OrderSummary } from '../account/api';
import { getLang, t, type MsgKey } from '../i18n';
import { formatVnd, PLANS } from '../license/plans';

const STATUS: Record<OrderSummary['status'], MsgKey> = {
  pending: 'Chưa thanh toán',
  paid: 'Đã thanh toán',
  cancelled: 'Đã huỷ',
  refunded: 'Đã hoàn tiền',
};

/** `version` đổi (vd. gói Pro vừa đổi) → tải lại. Không có đơn nào → không hiện gì. */
export function OrderList({ version }: { version?: string }) {
  const [orders, setOrders] = useState<OrderSummary[] | null>(null);
  useEffect(() => {
    let live = true;
    listOrders()
      .then((o) => live && setOrders(o.filter((x) => x.status !== 'pending' || Date.now() - x.created < 86_400_000)))
      .catch(() => live && setOrders([]));
    return () => {
      live = false;
    };
  }, [version]);
  if (!orders?.length) return null;
  const date = (ms: number) => new Date(ms).toLocaleDateString(getLang() === 'en' ? 'en-GB' : 'vi-VN');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span style={{ fontSize: 13, fontWeight: 600 }}>{t('Lịch sử mua')}</span>
      {orders.map((o) => {
        const p = PLANS.find((x) => x.id === o.plan);
        return (
          <div
            key={o.orderCode}
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr auto',
              gap: '2px 10px',
              padding: '6px 10px',
              borderRadius: 6,
              border: '1px solid rgba(255,255,255,0.06)',
              background: 'rgba(255,255,255,0.02)',
              fontSize: 12,
            }}
          >
            <span style={{ fontWeight: 600 }}>{p ? t(p.name) : o.plan}</span>
            <span style={{ fontVariantNumeric: 'tabular-nums' }}>{formatVnd(o.amount)}</span>
            <span style={{ color: 'var(--muted, #94a3b8)' }}>
              {t('Mã đơn hàng')}: <code>{o.orderCode}</code> · {date(o.paidAt ?? o.created)}
            </span>
            <span style={{ color: o.status === 'paid' ? '#4ade80' : 'var(--muted, #94a3b8)' }}>{t(STATUS[o.status] ?? 'Chưa thanh toán')}</span>
          </div>
        );
      })}
      <span style={{ fontSize: 11, color: 'var(--muted, #94a3b8)' }}>{t('Cần hoàn tiền hoặc chứng từ? Gửi mã đơn hàng tới dainndev@gmail.com.')}</span>
    </div>
  );
}
