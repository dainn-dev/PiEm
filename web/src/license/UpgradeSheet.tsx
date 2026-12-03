// Bảng nâng cấp Pro: bảng so sánh Free / Pro, dùng thử 14 ngày, mua gói (PayOS / VietQR).
import { useEffect, useState } from 'react';
import { track } from '../analytics';
import { createCheckout, getOrder, type CheckoutResponse } from '../account/api';
import { formatMmSs, useCountdown } from './orderTimer';
import { checkoutQr, QrCode, TransferDetails } from './PaymentQr';
import { t, type MsgKey } from '../i18n';
import { IconCheck, IconClose, IconCrown } from '../ui/library/icons';
import { daysLeft, refreshLicense, startTrial, useLicense } from './entitlements';
import { PLAN_ROWS, usePlans, type PlanOption } from './plans';
import { PriceTag, PromoSummary, SaleNote, usePromoCode } from './promo';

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
  const plans = usePlans();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedPlan, setSelectedPlan] = useState<PlanOption>('pro_year');
  const [checkout, setCheckout] = useState<CheckoutResponse | null>(null);
  const [paidSuccess, setPaidSuccess] = useState(false);
  const [expired, setExpired] = useState(false);
  // Ô mã ưu đãi thu gọn sau một dòng chữ, trừ khi đã có mã điền sẵn.
  const [promoOpen, setPromoOpen] = useState(Boolean(initialPromoCode));
  const left = useCountdown(checkout?.expiresAt);
  const isExpired = expired || left === 0;
  const qr = checkout ? checkoutQr(checkout) : null;
  // Mã ưu đãi (điền sẵn từ chiến dịch): giảm giá / tặng thêm ngày → giá mới, gửi kèm khi tạo đơn; mã tặng ngày → đổi ngay.
  const promo = usePromoCode({
    plan: selectedPlan,
    signedIn: lic.signedIn,
    initialCode: initialPromoCode,
    onRedeemed: async () => {
      await refreshLicense();
      setTimeout(() => {
        onClose();
        onUnlocked?.();
      }, 1500);
    },
    onNeedSignIn: () => onSignIn?.(),
  });

  useEffect(() => track('upgrade_view'), []);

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
          track('purchase', { plan: selectedPlan, where: 'app' });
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
      const res = await createCheckout(selectedPlan, promo.checkoutCode);
      track('checkout_start', { plan: selectedPlan, where: 'app', ...(res.promoCode ? { promo: res.promoCode } : {}) });
      setExpired(false);
      setCheckout(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lib-modal-back" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`lib-modal lib-pro-sheet${checkout || lic.plan === 'pro' ? '' : ' has-foot'}`} role="dialog" aria-label={t('PiEm Pro')}>
        <button type="button" className="lib-pro-x" aria-label={t('Đóng')} title={t('Đóng')} onClick={onClose}>
          <IconClose size={18} />
        </button>
        <div className="lib-pro-hero">
          <h2>
            <IconCrown size={22} /> PiEm Pro
          </h2>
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
                    <PriceTag price={checkout.amount} original={checkout.original} />
                  </div>
                  {(checkout.bonusDays ?? 0) > 0 && <p className="lib-checkout-note">{t('+{n} ngày Pro tặng thêm', { n: checkout.bonusDays ?? 0 })}</p>}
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
                {plans.map((p) => (
                  <button key={p.id} type="button" className={`lib-plan-pick${selectedPlan === p.id ? ' on' : ''}`} aria-pressed={selectedPlan === p.id} onClick={() => setSelectedPlan(p.id)}>
                    {p.badge && <span className="lib-plan-save">{p.badge}</span>}
                    <span className="lib-plan-pick-name">{t(p.name)}</span>
                    <b className="lib-plan-pick-price">
                      <PriceTag price={p.price} original={p.original} />
                    </b>
                    {p.sale && <SaleNote sale={p.sale} className="lib-sale-note" />}
                  </button>
                ))}
              </div>
            )}

            {lic.plan !== 'pro' && !promoOpen && !promo.quote && !promo.input && (
              <button type="button" className="lib-promo-toggle" onClick={() => setPromoOpen(true)}>
                {t('Có mã ưu đãi?')}
              </button>
            )}
            {lic.plan !== 'pro' && (promoOpen || promo.quote || promo.input) && (
              <div className="lib-promo">
                <input
                  type="text"
                  placeholder={t('Nhập mã ưu đãi / Gift code…')}
                  value={promo.input}
                  onChange={(e) => promo.setInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void promo.apply()}
                  className="lib-promo-input"
                  autoFocus={promoOpen && !initialPromoCode}
                />
                {promo.quote ? (
                  <button type="button" className="lib-btn" onClick={promo.clear}>
                    {t('Bỏ mã')}
                  </button>
                ) : (
                  <button type="button" className="lib-btn" disabled={promo.busy || !promo.input.trim()} onClick={() => void promo.apply()}>
                    {promo.busy ? '…' : t('Áp dụng')}
                  </button>
                )}
              </div>
            )}
            {lic.plan !== 'pro' && promo.quote && <PromoSummary quote={promo.quote} className="lib-promo-sum" />}
            {promo.error && <p className="lib-plan-note error">{promo.error}</p>}
            {promo.success && (
              <div className="lib-promo-ok">
                ✓ {promo.success}
              </div>
            )}

            <details className="lib-plan-compare" open={lic.plan === 'pro'}>
              <summary>{t('So sánh Free và Pro')}</summary>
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
            </details>

            {lic.plan !== 'pro' && (
              <div className="lib-modal-actions lib-upgrade-actions">
                <button type="button" className="lib-btn pro" disabled={busy} onClick={() => void startCheckout()}>
                  <span>⚡ {t('Thanh toán qua PayOS')}</span>
                  <small>{t('VietQR / Chuyển khoản')}</small>
                </button>
                {lic.plan === 'free' && !lic.trialUsed && (
                  <button type="button" className="lib-btn" disabled={busy} onClick={() => void trial()}>
                    {lic.signedIn ? t('Dùng thử {n} ngày miễn phí', { n: lic.trialDays }) : t('Đăng nhập để dùng thử {n} ngày', { n: lic.trialDays })}
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export { planLabel } from './plans';
