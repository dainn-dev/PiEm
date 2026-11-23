// Bảng nâng cấp Pro: bảng so sánh Free / Pro, dùng thử 14 ngày, mua gói (PayOS / VietQR).
import { useEffect, useState } from 'react';
import { createCheckout, getOrder, redeemPromo, type CheckoutResponse } from '../account/api';
import { formatMmSs, useCountdown } from './orderTimer';
import { checkoutQr, QrCode, TransferDetails } from './PaymentQr';
import { t, type MsgKey } from '../i18n';
import { IconCheck, IconCrown } from '../ui/library/icons';
import { daysLeft, refreshLicense, startTrial, useLicense } from './entitlements';
import { PLAN_ROWS, type PlanOption } from './plans';

export type { PlanOption } from './plans';

interface Props {
  onClose: () => void;
  /** Đang bị chặn vì nội dung này (null = mở từ thẻ gói). */
  reason?: string | null;
  /** Mã khuyến mãi điền sẵn (từ campaign hoặc link). */
  initialPromoCode?: string | null;
  /** Gọi sau khi bắt đầu dùng thử / mua Pro thành công. */
  onUnlocked?: () => void;
  /** Chưa đăng nhập → mở trang đăng nhập. */
  onSignIn?: () => void;
}

export function UpgradeSheet({ onClose, reason, initialPromoCode, onUnlocked, onSignIn }: Props) {
  const lic = useLicense();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedPlan, setSelectedPlan] = useState<PlanOption>('pro_year');
  const [checkout, setCheckout] = useState<CheckoutResponse | null>(null);
  const [paidSuccess, setPaidSuccess] = useState(false);
  const [expired, setExpired] = useState(false);
  const left = useCountdown(checkout?.expiresAt);
  const isExpired = expired || left === 0;
  const qr = checkout ? checkoutQr(checkout) : null;
  const [promoCode, setPromoCode] = useState(initialPromoCode ?? '');
  const [promoSuccess, setPromoSuccess] = useState<string | null>(null);
  const [promoBusy, setPromoBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Polling trạng thái đơn hàng khi đang mở màn hình thanh toán
  useEffect(() => {
    if (!checkout || paidSuccess || expired) return;
    const interval = window.setInterval(async () => {
      try {
        const order = await getOrder(checkout.orderCode);
        if (order.status === 'paid') {
          setPaidSuccess(true);
          await refreshLicense();
          window.clearInterval(interval);
          setTimeout(() => {
            onClose();
            onUnlocked?.();
          }, 2000);
        } else if (order.status === 'cancelled') {
          setExpired(true);
          window.clearInterval(interval);
        }
      } catch {
        // lỗi mạng thì bỏ qua, chờ lượt poll sau
      }
    }, 2500);

    return () => window.clearInterval(interval);
  }, [checkout, paidSuccess, expired, onClose, onUnlocked]);

  const cell = (v: MsgKey | true) => (v === true ? <IconCheck size={18} /> : t(v));

  const trial = async () => {
    if (!lic.signedIn) {
      onClose();
      onSignIn?.();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await startTrial();
      onClose();
      onUnlocked?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const startCheckout = async () => {
    if (!lic.signedIn) {
      onClose();
      onSignIn?.();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await createCheckout(selectedPlan);
      setExpired(false);
      setCheckout(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleRedeemPromo = async () => {
    if (!promoCode.trim()) return;
    if (!lic.signedIn) {
      onSignIn?.();
      return;
    }
    setPromoBusy(true);
    setError(null);
    try {
      const res = await redeemPromo(promoCode.trim());
      setPromoSuccess(res.message);
      await refreshLicense();
      setTimeout(() => {
        onClose();
        onUnlocked?.();
      }, 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPromoBusy(false);
    }
  };

  return (
    <div className="lib-modal-back" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="lib-modal lib-pro-sheet" role="dialog" aria-label={t('PiEm Pro')} style={{ maxWidth: 640 }}>
        <div className="lib-pro-hero">
          <IconCrown size={28} />
          <h2>PiEm Pro</h2>
          <p>{reason ?? t('Mở toàn bộ khoá học, Tutor, thư viện bài hát và đồng bộ đám mây.')}</p>
        </div>

        {lic.plan === 'pro' && <p className="lib-plan-note ok">{t('Bạn đang dùng PiEm Pro. Cảm ơn bạn!')}</p>}
        {lic.plan === 'trial' && <p className="lib-plan-note ok">{t('Đang dùng thử Pro · còn {n} ngày', { n: daysLeft(lic) })}</p>}
        {error && <p className="lib-plan-note error">{error}</p>}

        {checkout ? (
          /* Màn hình hiển thị thanh toán PayOS / VietQR */
          <div className="lib-checkout">
            {paidSuccess ? (
              <div className="lib-checkout-card ok">
                <h3>✓ {t('Thanh toán thành công! Chúc mừng bạn đã nâng cấp PiEm Pro')}</h3>
                <p>{t('Đang mở khoá các tính năng Pro…')}</p>
              </div>
            ) : isExpired || !qr ? (
              <div className="lib-checkout-card">
                <h3>{isExpired ? t('Mã thanh toán đã hết hạn') : t('Không tạo được mã QR thanh toán')}</h3>
                <p className="lib-checkout-note">
                  {isExpired
                    ? t('Đơn {code} chưa được thanh toán trong 10 phút nên đã bị huỷ. Nếu bạn vừa chuyển khoản, gói Pro vẫn được kích hoạt khi tiền về — không cần trả lại.', { code: checkout.orderCode })
                    : t('Vui lòng tạo lại mã. Nếu vẫn lỗi, hãy liên hệ hỗ trợ kèm mã đơn {code}.', { code: checkout.orderCode })}
                </p>
                <div className="lib-checkout-actions">
                  <button type="button" className="lib-btn primary" disabled={busy} onClick={() => void startCheckout()}>
                    {t('Tạo mã mới')}
                  </button>
                  <button type="button" className="lib-btn" onClick={() => setCheckout(null)}>
                    {t('Quay lại')}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="lib-checkout-card">
                  <h3>{checkout.description}</h3>
                  <div className="lib-checkout-amount">
                    {checkout.amount.toLocaleString('vi-VN')} đ
                  </div>
                  <div className="lib-checkout-qr">
                    <QrCode text={qr} size={220} />
                  </div>
                  <p className="lib-checkout-note">
                    {t('Quét mã QR bằng app ngân hàng, hoặc chuyển khoản tay theo thông tin bên dưới.')}
                  </p>
                  <TransferDetails checkout={checkout} className="lib-transfer" />
                  <p className="lib-checkout-note small">{t('Mã đơn hàng: {code}', { code: checkout.orderCode })}</p>
                </div>

                <div className="lib-checkout-wait">
                  <span className="lib-checkout-spin" aria-hidden />
                  {t('Đang chờ xác nhận thanh toán…')}
                  {left !== null && <span>· {t('Mã QR hết hạn sau {time}', { time: formatMmSs(left) })}</span>}
                </div>

                <div className="lib-checkout-actions">
                  <button type="button" className="lib-btn" onClick={() => setCheckout(null)}>
                    {t('Quay lại')}
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          /* Màn hình chọn gói & bảng tính năng */
          <>
            {/* Chọn gói thanh toán */}
            {lic.plan !== 'pro' && (
              <div className="lib-plan-picks">
                {(
                  [
                    ['pro_month', t('Gói 1 tháng'), '99.000 đ', null],
                    ['pro_year', t('Gói 1 năm'), '699.000 đ', t('Tiết kiệm 41%')],
                    ['pro_lifetime', t('Trọn đời'), '1.490.000 đ', null],
                  ] as const
                ).map(([id, name, price, badge]) => (
                  <button key={id} type="button" className={`lib-plan-pick${selectedPlan === id ? ' on' : ''}`} aria-pressed={selectedPlan === id} onClick={() => setSelectedPlan(id)}>
                    {badge && <span className="lib-plan-save">{badge}</span>}
                    <span className="lib-plan-pick-name">{name}</span>
                    <b className="lib-plan-pick-price">{price}</b>
                  </button>
                ))}
              </div>
            )}

            {lic.plan !== 'pro' && (
              <div className="lib-promo">
                <input
                  type="text"
                  placeholder={t('Nhập mã ưu đãi / Gift code…')}
                  value={promoCode}
                  onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                  className="lib-promo-input"
                />
                <button
                  type="button"
                  className="lib-btn"
                  disabled={promoBusy || !promoCode.trim()}
                  onClick={() => void handleRedeemPromo()}
                >
                  {promoBusy ? '…' : t('Kích hoạt')}
                </button>
              </div>
            )}
            {promoSuccess && (
              <div className="lib-promo-ok">
                ✓ {promoSuccess}
              </div>
            )}

            <table className="lib-plan-table">
              <thead>
                <tr>
                  <th />
                  <th>{t('Miễn phí')}</th>
                  <th className="pro">Pro</th>
                </tr>
              </thead>
              <tbody>
                {PLAN_ROWS.map((r) => (
                  <tr key={r.feature}>
                    <td>{t(r.feature)}</td>
                    <td>{cell(r.free)}</td>
                    <td className="pro">{cell(r.pro)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="lib-modal-actions">
              <button type="button" className="lib-btn" onClick={onClose}>
                {t('Để sau')}
              </button>
              {lic.plan === 'free' && !lic.trialUsed && (
                <button type="button" className="lib-btn" disabled={busy} onClick={() => void trial()}>
                  {lic.signedIn ? t('Dùng thử {n} ngày miễn phí', { n: lic.trialDays }) : t('Đăng nhập để dùng thử {n} ngày', { n: lic.trialDays })}
                </button>
              )}
              {lic.plan !== 'pro' && (
                <button type="button" className="lib-btn pro" disabled={busy} onClick={() => void startCheckout()}>
                  ⚡ {t('Thanh toán qua PayOS (VietQR / Chuyển khoản)')}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export { planLabel } from './plans';
