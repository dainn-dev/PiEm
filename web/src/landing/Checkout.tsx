// Chọn gói và thanh toán PiEm Pro trên web (PayOS / VietQR), nhập mã khuyến mãi, bắt đầu dùng thử.
// Cùng luồng với UpgradeSheet trong app: tạo đơn → hiện mã VietQR → hỏi trạng thái đơn mỗi 2,5 giây.
import { useEffect, useState } from 'react';
import { createCheckout, getOrder, redeemPromo, type CheckoutResponse } from '../account/api';
import { formatMmSs, useCountdown } from '../license/orderTimer';
import { checkoutQr, QrCode, TransferDetails } from '../license/PaymentQr';
import { t } from '../i18n';
import { daysLeft, refreshLicense, startTrial, useLicense } from '../license/entitlements';
import { formatVnd, PLANS, usePlans, type PlanOption } from '../license/plans';
import { IconCheck } from '../ui/library/icons';
import { Link, navigate } from './router';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Thẻ giá. `onChoose`: bấm chọn gói (trang Bảng giá dùng để chuyển sang Tài khoản). */
export function PlanCards({ selected, onSelect }: { selected: PlanOption; onSelect: (p: PlanOption) => void }) {
  const plans = usePlans();
  return (
    <div className="lp-plans">
      {plans.map((p) => (
        <button key={p.id} type="button" className={`lp-plan${selected === p.id ? ' on' : ''}`} aria-pressed={selected === p.id} onClick={() => onSelect(p.id)}>
          {p.badge && <span className="lp-badge">{p.badge}</span>}
          <span className="lp-plan-name">{t(p.name)}</span>
          <span className="lp-plan-price">
            {formatVnd(p.price)}
            {p.per && <small> {t(p.per)}</small>}
          </span>
          <span className="lp-plan-check" aria-hidden>
            {selected === p.id && <IconCheck size={16} />}
          </span>
        </button>
      ))}
    </div>
  );
}

/** Khối mua gói đầy đủ cho người đã đăng nhập (trang Tài khoản). */
export function CheckoutPanel({ initialPlan = 'pro_year' }: { initialPlan?: PlanOption }) {
  const lic = useLicense();
  const [plan, setPlan] = useState<PlanOption>(initialPlan);
  const [checkout, setCheckout] = useState<CheckoutResponse | null>(null);
  const [paid, setPaid] = useState(false);
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [promo, setPromo] = useState('');
  const [promoMsg, setPromoMsg] = useState<string | null>(null);

  useEffect(() => setPlan(initialPlan), [initialPlan]);

  useEffect(() => {
    if (!checkout || paid || expired) return;
    const id = window.setInterval(async () => {
      try {
        const order = await getOrder(checkout.orderCode);
        if (order.status === 'paid') {
          setPaid(true);
          window.clearInterval(id);
          await refreshLicense();
        } else if (order.status === 'cancelled') {
          setExpired(true);
          window.clearInterval(id);
        }
      } catch {
        // lỗi mạng → chờ lượt sau
      }
    }, 2500);
    return () => window.clearInterval(id);
  }, [checkout, paid, expired]);

  const buy = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await createCheckout(plan);
      setExpired(false);
      setCheckout(res);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const trial = async () => {
    setBusy(true);
    setError(null);
    try {
      await startTrial();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const redeem = async () => {
    if (!promo.trim()) return;
    setBusy(true);
    setError(null);
    setPromoMsg(null);
    try {
      const res = await redeemPromo(promo.trim());
      setPromoMsg(res.message);
      setPromo('');
      await refreshLicense();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  if (paid)
    return (
      <div className="lp-notice ok">
        <h3>✓ {t('Thanh toán thành công! Chúc mừng bạn đã nâng cấp PiEm Pro')}</h3>
        <p>{t('Mở app PiEm và đăng nhập cùng tài khoản này để dùng các tính năng Pro.')}</p>
      </div>
    );

  if (checkout)
    return (
      <PaymentView
        checkout={checkout}
        plan={plan}
        expired={expired}
        busy={busy}
        onRenew={() => void buy()}
        onBack={() => {
          setCheckout(null);
          setExpired(false);
        }}
      />
    );

  return (
    <div className="lp-checkout-wrap">
      {lic.plan === 'pro' ? (
        <div className="lp-notice ok">
          <h3>{t('Bạn đang dùng PiEm Pro. Cảm ơn bạn!')}</h3>
          {lic.expires && <p>{t('Hết hạn: {d}', { d: new Date(lic.expires).toLocaleDateString('vi-VN') })}</p>}
        </div>
      ) : (
        <>
          {lic.plan === 'trial' && <div className="lp-notice ok">{t('Đang dùng thử Pro · còn {n} ngày', { n: daysLeft(lic) })}</div>}
          <PlanCards selected={plan} onSelect={setPlan} />
          <div className="lp-actions">
            <button type="button" className="lp-btn lp-btn-primary lp-btn-lg" disabled={busy} onClick={() => void buy()}>
              {t('Thanh toán qua PayOS (VietQR / Chuyển khoản)')}
            </button>
            {lic.plan === 'free' && !lic.trialUsed && (
              <button type="button" className="lp-btn lp-btn-outline lp-btn-lg" disabled={busy} onClick={() => void trial()}>
                {t('Dùng thử {n} ngày miễn phí', { n: lic.trialDays })}
              </button>
            )}
          </div>
        </>
      )}
      <form
        className="lp-promo"
        onSubmit={(e) => {
          e.preventDefault();
          void redeem();
        }}
      >
        <input
          className="lp-input"
          value={promo}
          onChange={(e) => setPromo(e.target.value.toUpperCase())}
          placeholder={t('Nhập mã ưu đãi / Gift code…')}
          aria-label={t('Nhập mã ưu đãi / Gift code…')}
        />
        <button type="submit" className="lp-btn lp-btn-outline" disabled={busy || !promo.trim()}>
          {t('Kích hoạt')}
        </button>
      </form>
      <p className="lp-legal-note">
        {t('Khi thanh toán, bạn đồng ý với')} <Link to="/terms">{t('Điều khoản sử dụng')}</Link>,{' '}
        <Link to="/payment">{t('Chính sách thanh toán')}</Link> {t('và')} <Link to="/refund">{t('Chính sách hoàn tiền')}</Link>.{' '}
        {t('Hoàn 100% trong 7 ngày với lần mua đầu tiên.')}
      </p>
      {promoMsg && <p className="lp-msg ok">✓ {promoMsg}</p>}
      {error && <p className="lp-msg bad">{error}</p>}
    </div>
  );
}

/** Màn hình chờ thanh toán: mã QR VietQR, các bước, trạng thái chờ; báo rõ khi máy chủ chưa bật PayOS. */
export function PaymentView({
  checkout,
  plan,
  onBack,
  expired: expiredProp = false,
  busy = false,
  onRenew,
}: {
  checkout: CheckoutResponse;
  plan: PlanOption;
  onBack: () => void;
  /** Máy chủ đã huỷ đơn (quá 10 phút chưa thanh toán). */
  expired?: boolean;
  busy?: boolean;
  /** Tạo đơn + mã QR mới cùng gói. */
  onRenew?: () => void;
}) {
  const info = PLANS.find((p) => p.id === plan);
  const left = useCountdown(checkout.expiresAt);
  const expired = expiredProp || left === 0;
  // Máy chủ chưa cấu hình PayOS → đơn giả (?mock_checkout=…), không thanh toán được ngoài chế độ dev.
  if (checkout.checkoutUrl.includes('mock_checkout'))
    return (
      <div className="lp-card lp-pay">
        <div className="lp-notice">
          <h3>{t('Thanh toán online chưa được bật')}</h3>
          <p>{t('Cổng thanh toán PayOS đang được thiết lập. Bạn có thể dùng thử Pro miễn phí hoặc nhập mã khuyến mãi trong lúc chờ.')}</p>
        </div>
        <div className="lp-actions">
          <button type="button" className="lp-btn lp-btn-outline" onClick={() => onBack()}>
            {t('Quay lại')}
          </button>
        </div>
      </div>
    );
  const qr = checkoutQr(checkout);
  if (expired || !qr)
    return (
      <div className="lp-card lp-pay">
        <div className="lp-notice">
          <h3>{expired ? t('Mã thanh toán đã hết hạn') : t('Không tạo được mã QR thanh toán')}</h3>
          <p>{expired ? t('Đơn {code} chưa được thanh toán trong 10 phút nên đã bị huỷ. Nếu bạn vừa chuyển khoản, gói Pro vẫn được kích hoạt khi tiền về — không cần trả lại.', { code: checkout.orderCode }) : t('Vui lòng tạo lại mã. Nếu vẫn lỗi, hãy liên hệ hỗ trợ kèm mã đơn {code}.', { code: checkout.orderCode })}</p>
        </div>
        <div className="lp-actions">
          {onRenew && (
            <button type="button" className="lp-btn lp-btn-primary" disabled={busy} onClick={onRenew}>
              {t('Tạo mã mới')}
            </button>
          )}
          <button type="button" className="lp-btn lp-btn-ghost" onClick={() => onBack()}>
            {t('Chọn gói khác')}
          </button>
        </div>
      </div>
    );
  return (
    <div className="lp-card lp-pay has-qr">
      <div className="lp-pay-qr">
        <QrCode text={qr} className="lp-qr" />
        <small>{t('Quét bằng app ngân hàng (VietQR)')}</small>
      </div>
      <div className="lp-pay-info">
        <p className="lp-eyebrow">{info ? `PiEm Pro · ${t(info.name)}` : 'PiEm Pro'}</p>
        <div className="lp-plan-price lp-plan-price-lg">{formatVnd(checkout.amount)}</div>
        <ol className="lp-pay-steps">
          <li>{t('Quét mã QR bằng app ngân hàng, hoặc chuyển khoản tay theo thông tin bên dưới.')}</li>
          <li>{t('Giữ trang này mở — gói Pro được kích hoạt ngay khi thanh toán được xác nhận.')}</li>
        </ol>
        <TransferDetails checkout={checkout} className="lp-transfer" />
        <p className="lp-waiting">
          <span className="lp-spinner" aria-hidden /> {t('Đang chờ xác nhận thanh toán…')}
        </p>
        {left !== null && <p className="lp-muted lp-small">{t('Mã QR hết hạn sau {time}', { time: formatMmSs(left) })}</p>}
        <div className="lp-actions">
          <button type="button" className="lp-btn lp-btn-ghost" onClick={() => onBack()}>
            {t('Chọn gói khác')}
          </button>
        </div>
        <p className="lp-muted lp-tiny">{t('Mã đơn hàng: {code}', { code: checkout.orderCode })}</p>
      </div>
    </div>
  );
}

/** Nút mua trên trang Bảng giá: đã đăng nhập → Tài khoản (chọn sẵn gói); chưa → Đăng nhập rồi quay lại. */
export function goBuy(plan: PlanOption, signedIn: boolean): void {
  navigate(signedIn ? `/account?plan=${plan}` : `/account?mode=signup&plan=${plan}`);
}
