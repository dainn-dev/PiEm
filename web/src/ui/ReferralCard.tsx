// Thẻ "Giới thiệu bạn bè": link mời (có nút sao chép), số người đã đăng ký / đã mua Pro. Dùng ở trang Tài khoản của
// landing (variant "landing", lớp lp-*) và hộp Tài khoản trong app (variant "app"). Máy chủ: GET /api/me/referral.
import { useEffect, useState } from 'react';
import { getReferral, type ReferralInfo } from '../account/api';
import { t } from '../i18n';

export function ReferralCard({ variant }: { variant: 'landing' | 'app' }) {
  const [info, setInfo] = useState<ReferralInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let live = true;
    getReferral()
      .then((r) => live && setInfo(r))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  const copy = () => {
    if (!info) return;
    void navigator.clipboard?.writeText(info.link).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      },
      () => {},
    );
  };

  const landing = variant === 'landing';
  const explain = t('Bạn bè mua Pro lần đầu: cả hai được thêm {n} ngày Pro', { n: info?.rewardDays ?? 30 });
  const stats = info && (
    <>
      {t('Đã đăng ký: {n} · Đã mua Pro: {m}', { n: info.invited, m: info.rewarded })}
      {info.earnedDays > 0 && ` · ${t('Bạn đã được thêm {n} ngày Pro', { n: info.earnedDays })}`}
    </>
  );
  const body = failed ? (
    <p className={landing ? 'lp-msg bad' : undefined} style={landing ? undefined : { margin: 0, fontSize: 13, color: 'var(--danger)' }}>
      {t('Không tải được link giới thiệu.')}
    </p>
  ) : (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', width: '100%' }}>
      <input
        type="text"
        readOnly
        className={landing ? 'lp-input' : 'lib-promo-input'}
        aria-label={t('Link giới thiệu của bạn')}
        value={info?.link ?? t('Đang tải…')}
        onFocus={(e) => e.currentTarget.select()}
        style={{ flex: '1 1 0', minWidth: 0, fontSize: 13 }}
      />
      <button
        type="button"
        className={landing ? 'lp-btn lp-btn-outline lp-btn-sm' : 'lib-btn small'}
        disabled={!info}
        onClick={copy}
        style={{ flex: 'none', width: 'auto' }}
      >
        {copied ? t('Đã chép') : t('Sao chép')}
      </button>
    </div>
  );

  if (landing)
    return (
      <>
        <h3>{t('Giới thiệu bạn bè')}</h3>
        <p className="lp-muted lp-small">{explain}</p>
        {body}
        {stats && <p className="lp-muted lp-tiny">{stats}</p>}
      </>
    );

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: '12px 14px',
        borderRadius: 16,
        background: 'var(--surface-2)',
      }}
    >
      <span style={{ fontSize: 14, fontWeight: 600 }}>{t('Giới thiệu bạn bè')}</span>
      <span style={{ fontSize: 13, color: 'var(--muted, #94a3b8)' }}>{explain}</span>
      {body}
      {stats && <span style={{ fontSize: 12, color: 'var(--muted, #94a3b8)' }}>{stats}</span>}
    </div>
  );
}
