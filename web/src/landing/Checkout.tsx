// Chọn gói và thanh toán PiEm Pro trên web (PayOS / VietQR), nhập mã khuyến mãi, bắt đầu dùng thử.
// Cùng luồng với UpgradeSheet trong app: tạo đơn → mở trang PayOS ở tab mới → hỏi trạng thái đơn mỗi 2,5 giây.
import { useEffect, useState } from 'react';
import { encode } from 'uqr';
import { createCheckout, getOrder, redeemPromo, type CheckoutResponse } from '../account/api';
import { t } from '../i18n';
import { daysLeft, refreshLicense, startTrial, useLicense } from '../license/entitlements';
import { formatVnd, PLANS, type PlanOption } from '../license/plans';
import { IconCheck } from '../ui/library/icons';
import { Link, navigate } from './router';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Thẻ giá. `onChoose`: bấm chọn gói (trang Bảng giá dùng để chuyển sang Tài khoản). */
export function PlanCards({ selected, onSelect }: { selected: PlanOption; onSelect: (p: PlanOption) => void }) {
  return (
    <div className="lp-plans">
      {PLANS.map((p) => (
        <button key={p.id} type="button" className={`lp-plan${selected === p.id ? ' on' : ''}`} aria-pressed={selected === p.id} onClick={() => onSelect(p.id)}>
          {p.badge && <span className="lp-badge">{t(p.badge)}</span>}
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [promo, setPromo] = useState('');
  const [promoMsg, setPromoMsg] = useState<string | null>(null);

  useEffect(() => setPlan(initialPlan), [initialPlan]);

  useEffect(() => {
    if (!checkout || paid) return;
    const id = window.setInterval(async () => {
      try {
        const order = await getOrder(checkout.orderCode);
        if (order.status === 'paid') {
          setPaid(true);
          window.clearInterval(id);
          await refreshLicense();
        }
      } catch {
        // lỗi mạng → chờ lượt sau
      }
    }, 2500);
    return () => window.clearInterval(id);
  }, [checkout, paid]);

  const buy = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await createCheckout(plan);
      setCheckout(res);
      if (res.checkoutUrl && !res.checkoutUrl.includes('mock_checkout')) window.open(res.checkoutUrl, '_blank', 'noopener,noreferrer');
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

  if (checkout) return <PaymentView checkout={checkout} plan={plan} onBack={() => setCheckout(null)} />;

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
export function PaymentView({ checkout, plan, onBack }: { checkout: CheckoutResponse; plan: PlanOption; onBack: () => void }) {
  const info = PLANS.find((p) => p.id === plan);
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
  const qr = checkout.qrCode && !checkout.qrCode.startsWith('vietqr://mock') ? checkout.qrCode : null;
  return (
    <div className={`lp-card lp-pay${qr ? ' has-qr' : ''}`}>
      {qr && (
        <div className="lp-pay-qr">
          <QrCode text={qr} />
          <small>{t('Quét bằng app ngân hàng (VietQR)')}</small>
        </div>
      )}
      <div className="lp-pay-info">
        <p className="lp-eyebrow">{info ? `PiEm Pro · ${t(info.name)}` : 'PiEm Pro'}</p>
        <div className="lp-plan-price lp-plan-price-lg">{formatVnd(checkout.amount)}</div>
        <ol className="lp-pay-steps">
          <li>{qr ? t('Quét mã QR bằng app ngân hàng, hoặc mở trang PayOS để chuyển khoản.') : t('Mở trang PayOS và chuyển khoản theo hướng dẫn.')}</li>
          <li>{t('Giữ trang này mở — gói Pro được kích hoạt ngay khi thanh toán được xác nhận.')}</li>
        </ol>
        <p className="lp-waiting">
          <span className="lp-spinner" aria-hidden /> {t('Đang chờ xác nhận thanh toán…')}
        </p>
        <div className="lp-actions">
          <a className="lp-btn lp-btn-primary" href={checkout.checkoutUrl} target="_blank" rel="noopener noreferrer">
            {t('Mở trang thanh toán PayOS')}
          </a>
          <button type="button" className="lp-btn lp-btn-ghost" onClick={() => onBack()}>
            {t('Chọn gói khác')}
          </button>
        </div>
        <p className="lp-muted lp-tiny">{t('Mã đơn hàng: {code}', { code: checkout.orderCode })}</p>
      </div>
    </div>
  );
}

/** Mã QR (VietQR do PayOS trả về) vẽ bằng SVG, không gửi dữ liệu thanh toán ra dịch vụ ngoài. */
function QrCode({ text }: { text: string }) {
  const { data } = encode(text, { border: 2, ecc: 'M' });
  const n = data.length;
  let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (data[y][x]) d += `M${x} ${y}h1v1h-1z`;
  return (
    <svg className="lp-qr" viewBox={`0 0 ${n} ${n}`} shapeRendering="crispEdges" role="img" aria-label={t('Mã QR thanh toán')}>
      <rect width={n} height={n} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

/** Nút mua trên trang Bảng giá: đã đăng nhập → Tài khoản (chọn sẵn gói); chưa → Đăng nhập rồi quay lại. */
export function goBuy(plan: PlanOption, signedIn: boolean): void {
  navigate(signedIn ? `/account?plan=${plan}` : `/account?mode=signup&plan=${plan}`);
}
