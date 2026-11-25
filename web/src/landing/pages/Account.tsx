import { useEffect, useState } from 'react';
import { listOrders, type OrderSummary } from '../../account/api';
import { signOut, useSession } from '../../account/session';
import { getLang, t, type MsgKey } from '../../i18n';
import { daysLeft, useLicense } from '../../license/entitlements';
import { formatVnd, planLabel, PLANS, type PlanOption } from '../../license/plans';
import { PasswordSettings, ResetPasswordForm, SignInForm } from '../../ui/SignInForm';
import { ReferralCard } from '../../ui/ReferralCard';
import { CheckoutPanel } from '../Checkout';
import { AccountDataSection } from '../DeleteAccount';
import { Link, navigate, useQuery } from '../router';
import { PrimaryDownload } from '../parts';

const PLAN_IDS: PlanOption[] = ['pro_month', 'pro_year', 'pro_lifetime'];

const STATUS: Record<OrderSummary['status'], MsgKey> = {
  pending: 'Chưa thanh toán',
  paid: 'Đã thanh toán',
  cancelled: 'Đã huỷ',
  refunded: 'Đã hoàn tiền',
};

/** Lịch sử mua: mã đơn hàng cần khi yêu cầu hoàn tiền / chứng từ. Tải lại khi quyền Pro đổi (vừa thanh toán xong). */
function OrderHistory({ version }: { version: string }) {
  const [orders, setOrders] = useState<OrderSummary[] | null>(null);
  useEffect(() => {
    let live = true;
    listOrders()
      .then((o) => live && setOrders(o))
      .catch(() => live && setOrders([]));
    return () => {
      live = false;
    };
  }, [version]);
  if (!orders?.length) return null;
  const date = (ms: number) => new Date(ms).toLocaleDateString(getLang() === 'en' ? 'en-GB' : 'vi-VN');
  return (
    <div className="lp-orders">
      <h2 className="lp-h3">{t('Lịch sử mua')}</h2>
      <div className="lp-legal-table">
        <table>
          <thead>
            <tr>
              <th>{t('Mã đơn hàng')}</th>
              <th>{t('Gói')}</th>
              <th>{t('Số tiền')}</th>
              <th>{t('Ngày')}</th>
              <th>{t('Trạng thái')}</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => {
              const p = PLANS.find((x) => x.id === o.plan);
              const day = date(o.paidAt ?? o.created);
              return (
                <tr key={o.orderCode}>
                  {/* data-date: dạng thẻ trên điện thoại ghép ngày sau mã đơn (landing.css). */}
                  <td className="o-code" data-date={day}>
                    <code>{o.orderCode}</code>
                  </td>
                  <td className="o-plan">{p ? t(p.name) : o.plan}</td>
                  <td className="o-amount">{formatVnd(o.amount)}</td>
                  <td className="o-date">{day}</td>
                  <td className={`o-status ${o.status === 'paid' ? 'lp-ok' : 'lp-muted'}`}>{t(STATUS[o.status] ?? 'Chưa thanh toán')}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="lp-muted lp-tiny">
        {t('Cần hoàn tiền hoặc chứng từ? Xem')} <Link to="/refund">{t('Chính sách hoàn tiền')}</Link>.
      </p>
    </div>
  );
}

export function AccountPage() {
  const session = useSession();
  const lic = useLicense();
  const query = useQuery();
  const [busy, setBusy] = useState(false);
  const wantPlan = query.get('plan');
  const plan = PLAN_IDS.includes(wantPlan as PlanOption) ? (wantPlan as PlanOption) : 'pro_year';
  const signupFirst = query.get('mode') === 'signup';

  if (session.status === 'unknown')
    return (
      <section className="lp-section">
        <div className="lp-wrap lp-center lp-muted">{t('Đang kiểm tra đăng nhập…')}</div>
      </section>
    );

  if (session.status !== 'signedIn' || !session.user)
    return (
      <section className="lp-section lp-auth">
        <div className="lp-wrap lp-auth-grid">
          <div className="lp-auth-copy">
            <p className="lp-eyebrow">{t('Tài khoản PiEm')}</p>
            <h1 className="lp-h1 lp-h1-sm">{signupFirst ? t('Tạo tài khoản miễn phí') : t('Chào mừng trở lại')}</h1>
            <p className="lp-lead lp-lead-sm">
              {t('Một tài khoản cho web và app: gói Pro, tiến độ học và bài sáng tác được đồng bộ trên tối đa 3 thiết bị.')}
            </p>
            {query.get('deleted') === '1' && (
              <p className="lp-msg ok">{t('Đã xoá tài khoản và dữ liệu trên máy chủ. Cảm ơn bạn đã dùng PiEm.')}</p>
            )}
            {session.linkResult === 'expired' && <p className="lp-msg bad">{t('Link đăng nhập đã hết hạn hoặc đã dùng — hãy xin mã mới.')}</p>}
          </div>
          <div className="lp-card lp-auth-card">
            <SignInForm key={signupFirst ? 'signup' : 'signin'} showIntentTabs initialIntent={signupFirst ? 'signup' : 'signin'} />
            <p className="lp-legal-note">
              {t('Khi tiếp tục, bạn đồng ý với')} <Link to="/terms">{t('Điều khoản sử dụng')}</Link> {t('và')}{' '}
              <Link to="/privacy">{t('Chính sách quyền riêng tư')}</Link>.
            </p>
          </div>
        </div>
      </section>
    );

  const user = session.user;
  const doSignOut = async () => {
    setBusy(true);
    try {
      await signOut();
      navigate('/account', { replace: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <section className="lp-page-head lp-page-head-left">
        <div className="lp-wrap lp-account-head">
          <span className="lp-avatar" aria-hidden>
            {(user.name ?? user.email)[0]?.toUpperCase()}
          </span>
          <div>
            <p className="lp-eyebrow">{t('Tài khoản của tôi')}</p>
            <h1 className="lp-h2">{user.name ?? user.email}</h1>
            <p className="lp-muted lp-small">{user.email}</p>
          </div>
          <span className={`lp-plan-badge ${lic.plan}`}>
            {t(planLabel(lic.plan))}
            {lic.plan === 'trial' && ` · ${t('Còn {n} ngày', { n: daysLeft(lic) })}`}
          </span>
        </div>
      </section>

      <section className="lp-section lp-section-tight">
        <div className="lp-wrap lp-account-grid">
          <div>
            <h2 className="lp-h3">{lic.plan === 'pro' ? t('Gói của bạn') : t('Nâng cấp PiEm Pro')}</h2>
            <CheckoutPanel initialPlan={plan} />
            <OrderHistory version={`${lic.plan}:${lic.expires ?? ''}`} />
          </div>
          <aside className="lp-card lp-side-card">
            <h3>{t('Học trong app')}</h3>
            <p className="lp-muted">{t('Mở app PiEm và đăng nhập cùng email này để dùng gói Pro, học tiếp và đồng bộ bài sáng tác.')}</p>
            <PrimaryDownload />
            <Link to="/download" className="lp-link">
              {t('Tất cả bản tải')} →
            </Link>
            <hr />
            <h3>{t('Mật khẩu')}</h3>
            <PasswordSettings />
            <hr />
            <ReferralCard variant="landing" />
            <hr />
            <button type="button" className="lp-btn lp-btn-ghost" disabled={busy} onClick={() => void doSignOut()}>
              {t('Đăng xuất')}
            </button>
            <hr />
            <AccountDataSection email={user.email} />
          </aside>
        </div>
      </section>
    </>
  );
}

/** Trang mở từ link trong thư "Quên mật khẩu": /account/reset?email=…&token=… */
export function ResetPasswordPage() {
  const query = useQuery();
  const email = query.get('email') ?? '';
  const token = query.get('token') ?? '';
  const valid = /^[^\s@]+@[^\s@]+$/.test(email) && token.length > 10;
  return (
    <section className="lp-section lp-auth">
      <div className="lp-wrap lp-auth-grid">
        <div className="lp-auth-copy">
          <p className="lp-eyebrow">{t('Tài khoản PiEm')}</p>
          <h1 className="lp-h1 lp-h1-sm">{t('Đặt lại mật khẩu')}</h1>
          <p className="lp-lead lp-lead-sm">{t('Chọn mật khẩu mới. Sau khi lưu, bạn được đăng nhập ở đây và các thiết bị khác cần đăng nhập lại.')}</p>
        </div>
        <div className="lp-card lp-auth-card">
          {valid ? (
            <ResetPasswordForm email={email} token={token} onSuccess={() => navigate('/account', { replace: true })} />
          ) : (
            <>
              <p className="lp-msg bad">{t('Link đặt lại mật khẩu không hợp lệ. Hãy yêu cầu link mới.')}</p>
              <SignInForm showIntentTabs />
            </>
          )}
        </div>
      </div>
    </section>
  );
}
