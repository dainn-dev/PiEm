// Xoá tài khoản trên web (trang /account). Google Play yêu cầu một link web để xoá tài khoản mà không cần cài lại app
// (Data safety → Account deletion); chính sách quyền riêng tư mục 5 trỏ tới đây. Cùng API với nút trong app
// (DELETE /api/me — xem apps/server/src/account/auth.rs). Hộp xác nhận bắt gõ lại email vì không hoàn tác được.
import { useEffect, useId, useState } from 'react';
import { exportUserData } from '../account/api';
import { deleteAccount } from '../account/session';
import { t } from '../i18n';
import { accountErrorText } from '../ui/SignInForm';
import { navigate } from './router';

/** Tải toàn bộ dữ liệu tài khoản thành tệp JSON (giống nút trong cửa sổ Tài khoản của app). */
async function downloadMyData(): Promise<void> {
  const data = await exportUserData();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `piem-du-lieu-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function AccountDataSection({ email }: { email: string }) {
  const [open, setOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const doExport = async () => {
    setExporting(true);
    setErr(null);
    try {
      await downloadMyData();
    } catch (e) {
      setErr(accountErrorText(e));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="lp-danger">
      <h3>{t('Dữ liệu & xoá tài khoản')}</h3>
      <p className="lp-muted lp-small">{t('Tải về bản sao bài sáng tác, tiến độ học, lớp học và đơn mua của bạn (tệp JSON).')}</p>
      <button type="button" className="lp-btn lp-btn-outline lp-btn-sm" disabled={exporting} onClick={() => void doExport()}>
        {exporting ? t('Đang chuẩn bị…') : t('Tải dữ liệu của tôi')}
      </button>
      <button type="button" className="lp-btn lp-btn-danger-ghost lp-btn-sm" onClick={() => setOpen(true)}>
        {t('Xoá tài khoản')}
      </button>
      {err && <p className="lp-msg bad">{err}</p>}
      {open && <DeleteDialog email={email} onClose={() => setOpen(false)} />}
    </div>
  );
}

function DeleteDialog({ email, onClose }: { email: string; onClose: () => void }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const titleId = useId();
  const match = typed.trim().toLowerCase() === email.trim().toLowerCase();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [busy, onClose]);

  const doDelete = async () => {
    if (!match) return;
    setBusy(true);
    setErr(null);
    try {
      await deleteAccount();
      navigate('/account?deleted=1', { replace: true });
    } catch (e) {
      setErr(accountErrorText(e));
      setBusy(false);
    }
  };

  return (
    <div className="lp-modal-backdrop" onClick={() => !busy && onClose()}>
      <div className="lp-card lp-modal" role="alertdialog" aria-modal="true" aria-labelledby={titleId} onClick={(e) => e.stopPropagation()}>
        <h3 id={titleId}>{t('Xoá vĩnh viễn tài khoản?')}</h3>
        <p>{t('Những dữ liệu sau trên máy chủ sẽ bị xoá và không khôi phục được:')}</p>
        <ul className="lp-modal-list">
          <li>{t('Tài khoản, phiên đăng nhập trên mọi thiết bị')}</li>
          <li>{t('Bài sáng tác, lịch sử sửa và link chia sẻ')}</li>
          <li>{t('Tiến độ học, lớp học, thông báo')}</li>
          <li>{t('Gói Pro còn hạn (không hoàn tiền phần còn lại) và quyền dùng thử Pro')}</li>
        </ul>
        <p className="lp-muted lp-small">
          {t('Đơn mua Pro được giữ riêng theo thời hạn pháp luật kế toán, không còn gắn với tài khoản. Bài và tiến độ đã lưu trên máy của bạn vẫn còn.')}
        </p>
        <label className="lp-modal-label">
          {t('Gõ email {email} để xác nhận', { email })}
          <input
            className="lp-input"
            type="email"
            autoComplete="off"
            autoFocus
            value={typed}
            disabled={busy}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void doDelete()}
          />
        </label>
        {err && <p className="lp-msg bad">{err}</p>}
        <div className="lp-modal-actions">
          <button type="button" className="lp-btn lp-btn-ghost" disabled={busy} onClick={onClose}>
            {t('Huỷ')}
          </button>
          <button type="button" className="lp-btn lp-btn-danger" disabled={!match || busy} onClick={() => void doDelete()}>
            {busy ? t('Đang xoá…') : t('Xoá vĩnh viễn')}
          </button>
        </div>
      </div>
    </div>
  );
}
