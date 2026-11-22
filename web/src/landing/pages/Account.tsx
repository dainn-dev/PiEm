import { useState } from 'react';
import { signOut, useSession } from '../../account/session';
import { t } from '../../i18n';
import { daysLeft, useLicense } from '../../license/entitlements';
import { planLabel, type PlanOption } from '../../license/plans';
import { SignInForm } from '../../ui/SignInForm';
import { CheckoutPanel } from '../Checkout';
import { Link, navigate, useQuery } from '../router';
import { PrimaryDownload } from '../parts';

const PLAN_IDS: PlanOption[] = ['pro_month', 'pro_year', 'pro_lifetime'];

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
          </div>
          <aside className="lp-card lp-side-card">
            <h3>{t('Học trong app')}</h3>
            <p className="lp-muted">{t('Mở app PiEm và đăng nhập cùng email này để dùng gói Pro, học tiếp và đồng bộ bài sáng tác.')}</p>
            <PrimaryDownload />
            <Link to="/download" className="lp-link">
              {t('Tất cả bản tải')} →
            </Link>
            <hr />
            <button type="button" className="lp-btn lp-btn-ghost" disabled={busy} onClick={() => void doSignOut()}>
              {t('Đăng xuất')}
            </button>
          </aside>
        </div>
      </section>
    </>
  );
}
