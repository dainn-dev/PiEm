import { useEffect, useState } from 'react';
import {
  exportUserData,
  getSessions,
  redeemPromo,
  revokeOtherSessions,
  revokeSession,
  updateProfile,
  type SessionInfo,
} from '../account/api';
import { signOut, useSession } from '../account/session';
import { t } from '../i18n';
import { refreshLicense, startTrial, useLicense } from '../license/entitlements';
import { planLabel } from '../license/UpgradeSheet';
import { PasswordSettings, SignInForm } from './SignInForm';
import { OrderList } from './OrderList';
import { ReferralCard } from './ReferralCard';
import { IconCrown } from './library/icons';
import { saveFile } from '../platform/saveFile';

export interface AccountModalProps {
  onClose: () => void;
  onOpenSettings?: () => void;
  initialIntent?: 'signin' | 'signup';
}

export function AccountModal({ onClose, onOpenSettings, initialIntent = 'signin' }: AccountModalProps) {
  const [authIntent, setAuthIntent] = useState<'signin' | 'signup'>(initialIntent);
  useEffect(() => setAuthIntent(initialIntent), [initialIntent]);
  const session = useSession();
  const lic = useLicense();
  const [busy, setBusy] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const [showSessions, setShowSessions] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  /** Kết quả nút "Tải dữ liệu" — hiện ngay dưới nút (nút nằm cuối cửa sổ, xa chỗ hiện `actionMsg`). */
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [promoInput, setPromoInput] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const signedIn = session.status === 'signedIn' && !!session.user;
  const user = session.user;

  useEffect(() => {
    if (user?.name) {
      setNameInput(user.name);
    } else {
      setNameInput('');
    }
  }, [user?.name]);

  const doSignOut = async () => {
    setBusy(true);
    try {
      await signOut();
    } finally {
      setBusy(false);
    }
  };

  const handleRedeemPromo = async () => {
    if (!promoInput.trim()) return;
    setBusy(true);
    try {
      const res = await redeemPromo(promoInput.trim());
      setActionMsg(res.message);
      setPromoInput('');
      await refreshLicense();
      setTimeout(() => setActionMsg(null), 4000);
    } catch (e: any) {
      setActionMsg(e?.message ?? t('Mã khuyến mãi không hợp lệ'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveName = async () => {
    if (!nameInput.trim()) return;
    setBusy(true);
    try {
      await updateProfile(nameInput.trim());
      if (user) user.name = nameInput.trim();
      setEditingName(false);
      setActionMsg(t('Đã cập nhật tên'));
      setTimeout(() => setActionMsg(null), 3000);
    } catch (e: any) {
      setActionMsg(e?.message ?? t('Lỗi khi lưu tên'));
    } finally {
      setBusy(false);
    }
  };

  const handleStartTrial = async () => {
    setBusy(true);
    try {
      await startTrial();
      setActionMsg(t('Đã kích hoạt 14 ngày dùng thử Pro!'));
      setTimeout(() => setActionMsg(null), 4000);
    } catch (e: any) {
      setActionMsg(e?.message ?? t('Không kích hoạt được dùng thử'));
    } finally {
      setBusy(false);
    }
  };

  const loadSessions = async () => {
    setShowSessions(true);
    try {
      const list = await getSessions();
      setSessions(list);
    } catch (e: any) {
      setActionMsg(t('Lỗi khi tải danh sách thiết bị'));
    }
  };

  const handleRevokeOthers = async () => {
    setBusy(true);
    try {
      await revokeOtherSessions();
      await loadSessions();
      setActionMsg(t('Đã đăng xuất khỏi các thiết bị khác'));
      setTimeout(() => setActionMsg(null), 3000);
    } catch (e: any) {
      setActionMsg(e?.message ?? t('Lỗi khi đăng xuất'));
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeOne = async (id: string) => {
    setBusy(true);
    try {
      await revokeSession(id);
      await loadSessions();
    } catch (e: any) {
      setActionMsg(e?.message ?? t('Lỗi khi thu hồi phiên'));
    } finally {
      setBusy(false);
    }
  };

  const handleExportData = async () => {
    setBusy(true);
    try {
      setExportMsg(null);
      const data = await exportUserData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const name = `piem-backup-${new Date().toISOString().slice(0, 10)}.json`;
      const res = await saveFile(blob, name);
      setExportMsg(res === 'downloads' ? t('Đã lưu {name} vào thư mục Tải xuống', { name }) : res === 'shared' ? null : t('Đã tải xuống bản sao dữ liệu'));
      if (res !== 'downloads') setTimeout(() => setExportMsg(null), 4000);
    } catch (e: any) {
      setExportMsg(e?.message ?? t('Lỗi khi tải dữ liệu'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lib-modal-back" onPointerDown={onClose}>
      <div
        className="lib-modal"
        role="dialog"
        aria-modal="true"
        aria-label={signedIn ? t('Tài khoản') : authIntent === 'signup' ? t('Đăng ký') : t('Đăng nhập')}
        onPointerDown={(e) => e.stopPropagation()}
        style={{ width: 'min(480px, 100%)', maxHeight: '90vh', overflowY: 'auto' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
            {signedIn ? t('Tài khoản') : authIntent === 'signup' ? t('Đăng ký') : t('Đăng nhập')}
          </h2>
          <button
            type="button"
            className="btn tiny"
            title={t('Đóng (Esc)')}
            onClick={onClose}
            style={{ width: 32, height: 32, fontSize: 16, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            ✕
          </button>
        </div>

        {!signedIn && (
          <div className="account-auth-tabs" role="tablist" aria-label={t('Tài khoản')}>
            <button type="button" role="tab" aria-selected={authIntent === 'signin'} className={authIntent === 'signin' ? 'active' : ''} onClick={() => setAuthIntent('signin')}>
              {t('Đăng nhập')}
            </button>
            <button type="button" role="tab" aria-selected={authIntent === 'signup'} className={authIntent === 'signup' ? 'active' : ''} onClick={() => setAuthIntent('signup')}>
              {t('Đăng ký')}
            </button>
          </div>
        )}

        {signedIn && user ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {/* User Profile */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <div
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: '50%',
                  background: 'var(--surface-3)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 20,
                  fontWeight: 700,
                  color: 'var(--ink)',
                  flexShrink: 0,
                }}
              >
                {(user.name ?? user.email ?? 'U')[0].toUpperCase()}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                {editingName ? (
                  <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
                    <input
                      type="text"
                      className="input"
                      value={nameInput}
                      onChange={(e) => setNameInput(e.target.value)}
                      placeholder={t('Nhập họ tên…')}
                      style={{ padding: '4px 8px', fontSize: 14, flex: 1 }}
                      autoFocus
                    />
                    <button type="button" className="lib-btn tiny" disabled={busy} onClick={() => void handleSaveName()}>
                      {t('Lưu')}
                    </button>
                    <button type="button" className="btn tiny ghost" onClick={() => setEditingName(false)}>
                      ✕
                    </button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <b style={{ fontSize: 16, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {user.name || user.email}
                    </b>
                    <button
                      type="button"
                      className="btn tiny ghost"
                      title={t('Đổi tên hiển thị')}
                      style={{ padding: '2px 6px', fontSize: 12, height: 'auto' }}
                      onClick={() => setEditingName(true)}
                    >
                      ✏️
                    </button>
                  </div>
                )}
                <small style={{ color: 'var(--muted, #94a3b8)', display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {user.email}
                </small>
              </div>
            </div>

            {/* Plan Badge & Trial Promo */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
                padding: '12px 14px',
                borderRadius: 16,
                background: 'var(--surface-2)',
                border: '0',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <IconCrown size={16} />
                  <span style={{ fontSize: 14, fontWeight: 600 }}>{t(planLabel(lic.plan))}</span>
                </div>
                {lic.plan === 'trial' && (
                  <span style={{ fontSize: 12, color: 'var(--ink)' }}>
                    {t('Còn {n} ngày', { n: lic.trialDays })}
                  </span>
                )}
              </div>

              {lic.omr && lic.omr.limit > 0 && (
                <div style={{ fontSize: 13, color: 'var(--muted, #94a3b8)' }}>
                  {t('PDF → bản nhạc (OMR): đã dùng {u}/{l} trang tháng này', { u: lic.omr.used, l: lic.omr.limit })}
                </div>
              )}

              {lic.plan === 'free' && !lic.trialUsed && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderTop: '1px solid var(--hairline)', paddingTop: 10 }}>
                  <span style={{ fontSize: 13, color: 'var(--muted, #94a3b8)' }}>{t('Trải nghiệm toàn bộ khoá học & tính năng Pro')}</span>
                  <button type="button" className="lib-btn tiny" disabled={busy} onClick={() => void handleStartTrial()}>
                    {t('Dùng thử 14 ngày')}
                  </button>
                </div>
              )}

              {/* Promo Code Redemption */}
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', borderTop: '1px solid var(--hairline)', paddingTop: 12 }}>
                {/* minWidth 0: ô nhập được co lại, nút Kích hoạt không bị đẩy ra ngoài thẻ trên điện thoại. */}
                <input
                  type="text"
                  className="lib-promo-input"
                  placeholder={t('Nhập mã ưu đãi / Gift code…')}
                  value={promoInput}
                  onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                  style={{ flex: '1 1 0', minWidth: 0 }}
                />
                <button
                  type="button"
                  className="lib-btn small"
                  disabled={busy || !promoInput.trim()}
                  onClick={() => void handleRedeemPromo()}
                  style={{ flex: 'none' }}
                >
                  {t('Kích hoạt')}
                </button>
              </div>
            </div>

            {actionMsg && (
              <div style={{ padding: '8px 12px', background: 'var(--surface-2)', color: 'var(--ink)', borderRadius: 12, fontSize: 13 }}>
                {actionMsg}
              </div>
            )}

            {/* Giới thiệu bạn bè */}
            <ReferralCard variant="app" />

            {/* Mật khẩu */}
            <div style={{ borderTop: '1px solid var(--hairline)', paddingTop: 10 }}>
              <PasswordSettings />
            </div>

            {/* Lịch sử mua */}
            <OrderList version={`${lic.plan}:${lic.expires ?? ''}`} />

            {/* Devices & Sessions Management */}
            <div>
              {/* Màn hẹp: nút xuống dòng dưới tiêu đề thay vì bị ép hẹp hơn chữ của nó. */}
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '6px 12px', marginBottom: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 600, flex: '1 1 160px', minWidth: 0 }}>{t('Thiết bị đang đăng nhập (tối đa 3)')}</span>
                {!showSessions ? (
                  <button type="button" className="btn tiny ghost" onClick={() => void loadSessions()} style={{ fontSize: 12, height: 26, flexShrink: 0, whiteSpace: 'nowrap' }}>
                    {t('Xem danh sách')}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn tiny ghost"
                    disabled={busy}
                    onClick={() => void handleRevokeOthers()}
                    style={{ fontSize: 12, height: 26, flexShrink: 0, whiteSpace: 'nowrap', color: 'var(--danger)' }}
                  >
                    {t('Đăng xuất thiết bị khác')}
                  </button>
                )}
              </div>

              {showSessions && sessions && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 160, overflowY: 'auto' }}>
                  {sessions.map((s) => (
                    <div
                      key={s.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '6px 10px',
                        background: 'var(--surface-2)',
                        borderRadius: 10,
                        border: '0',
                        fontSize: 12,
                      }}
                    >
                      <div style={{ overflow: 'hidden' }}>
                        <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span>{s.userAgent ? (s.userAgent.includes('Mobile') ? '📱 Điện thoại' : '💻 Máy tính') : 'Thiết bị'}</span>
                          {s.isCurrent && <span style={{ color: 'var(--ink)', fontSize: 11 }}>({t('Hiện tại')})</span>}
                        </div>
                        <div style={{ color: 'var(--muted, #94a3b8)', fontSize: 11 }}>
                          {new Date(s.lastUsed).toLocaleDateString()}
                        </div>
                      </div>
                      {!s.isCurrent && (
                        <button
                          type="button"
                          className="btn tiny ghost"
                          title={t('Đăng xuất thiết bị này')}
                          disabled={busy}
                          onClick={() => void handleRevokeOne(s.id)}
                          style={{ padding: '2px 6px', height: 'auto', color: 'var(--danger)' }}
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Data Export */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 8, borderTop: '1px solid var(--hairline)' }}>
              <span style={{ fontSize: 13, color: 'var(--muted, #94a3b8)' }}>{t('Bản sao lưu dữ liệu cá nhân')}</span>
              <button type="button" className="btn tiny ghost" disabled={busy} onClick={() => void handleExportData()} style={{ fontSize: 12, height: 28 }}>
                📥 {t('Tải dữ liệu (.json)')}
              </button>
            </div>
            {exportMsg && (
              <div role="status" style={{ padding: '8px 12px', background: 'var(--surface-2)', color: 'var(--ink)', borderRadius: 12, fontSize: 13 }}>
                {exportMsg}
              </div>
            )}

            <div className="lib-modal-actions" style={{ marginTop: 8 }}>
              {onOpenSettings && (
                <button
                  type="button"
                  className="lib-btn"
                  onClick={() => {
                    onClose();
                    onOpenSettings();
                  }}
                >
                  {t('Cài đặt')}
                </button>
              )}
              <button
                type="button"
                className="lib-btn danger"
                disabled={busy}
                onClick={() => void doSignOut()}
              >
                {busy ? t('Đang xử lý…') : t('Đăng xuất')}
              </button>
            </div>
          </div>
        ) : (
          <>
            <SignInForm intent={authIntent} onSuccess={onClose} />
          </>
        )}
      </div>
    </div>
  );
}
