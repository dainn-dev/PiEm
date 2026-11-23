// Cài đặt → Tài khoản & đồng bộ: đăng nhập bằng mã 6 số qua email (và Google trên bản web), trạng thái đồng bộ bài
// sáng tác + tiến độ học, đăng xuất, xoá tài khoản (xác nhận ngay trong bảng — WebView Android không có confirm()).
//
// Bảng Cài đặt luôn gắn trong DOM nên khi gắn, panel này bật luôn các lớp đồng bộ dùng chung (initSession,
// startComposeSync, startProgressSync) — các lớp đó không làm gì khi chưa đăng nhập.

import { useEffect, useState } from 'react';
import {
  clearLinkResult,
  deleteAccount,
  initSession,
  signOut,
  useSession,
} from '../account/session';
import { startComposeSync, syncStateLabel, useSyncState } from '../compose/sync';
import { t } from '../i18n';
import { startProgressSync, type ProgressSync, type ProgressSyncState } from '../learn/progressSync';
import type { Trainer } from '../learn/Trainer';
import { Toggle } from './MidiPanel';

import { accountErrorText, fieldStyle, PasswordSettings, SignInForm } from './SignInForm';

export { accountErrorText, fieldStyle, PasswordSettings, SignInForm };

// ───────────────────────── Bảng tài khoản ─────────────────────────

function useProgressSyncState(ps: ProgressSync | null): ProgressSyncState | null {
  const [s, setS] = useState(() => ps?.state ?? null);
  useEffect(() => {
    if (!ps) return;
    setS(ps.state);
    return ps.onChange(setS);
  }, [ps]);
  return s;
}

function progressLabel(s: ProgressSyncState): string {
  switch (s.status) {
    case 'disabled':
      return t('Đồng bộ tiến độ đang tắt.');
    case 'signedOut':
      return t('Chưa đăng nhập — bài chỉ lưu trên máy này.');
    case 'syncing':
      return t('Đang đồng bộ…');
    case 'offline':
      return t('Không kết nối được máy chủ tài khoản (máy chủ chưa chạy hoặc mất mạng). Bài và tiến độ vẫn lưu trên máy.');
    case 'error':
      return t('Lỗi đồng bộ: {e}', { e: s.error ?? '' });
    case 'idle':
      return s.lastSync ? t('Tiến độ đã đồng bộ lúc {time}', { time: new Date(s.lastSync).toLocaleTimeString() }) : t('Đã đồng bộ');
  }
}

export interface AccountPanelProps {
  /** Có thì bật đồng bộ tiến độ học cho Trainer này. */
  trainer?: Trainer;
}

/** Mục "Tài khoản & đồng bộ" trong Cài đặt. */
export function AccountPanel({ trainer }: AccountPanelProps) {
  const session = useSession();
  const [progress, setProgress] = useState<ProgressSync | null>(null);
  const [sync] = useState(() => startComposeSync());
  const syncState = useSyncState(sync);
  const pState = useProgressSyncState(progress);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  useEffect(() => {
    void initSession();
  }, []);

  useEffect(() => {
    if (trainer) setProgress(startProgressSync(trainer));
  }, [trainer]);

  // Kết quả bấm link đăng nhập trong email (bản web).
  useEffect(() => {
    if (session.linkResult === 'ok') setMsg({ text: t('Đã đăng nhập bằng link trong email.'), ok: true });
    else if (session.linkResult === 'expired') setMsg({ text: t('Link đăng nhập đã hết hạn hoặc đã dùng — hãy xin mã mới.'), ok: false });
    if (session.linkResult) clearLinkResult();
  }, [session.linkResult]);

  if (session.status === 'unknown') return <p className="settings-note">{t('Đang kiểm tra đăng nhập…')}</p>;

  if (session.status !== 'signedIn' || !session.user) {
    return (
      <>
        <SignInForm showIntentTabs />
        {msg && <p className={`progress-msg${msg.ok ? ' ok' : ' bad'}`}>{msg.text}</p>}
      </>
    );
  }

  const user = session.user;

  const doSignOut = async () => {
    setBusy(true);
    await signOut();
    setBusy(false);
    setMsg({ text: t('Đã đăng xuất. Bài và tiến độ vẫn còn trên máy này.'), ok: true });
  };

  const doDelete = async () => {
    setBusy(true);
    try {
      await deleteAccount();
      setConfirmDelete(false);
      setMsg({ text: t('Đã xoá tài khoản và mọi dữ liệu trên máy chủ. Bài trên máy này vẫn giữ.'), ok: true });
    } catch (e) {
      setMsg({ text: accountErrorText(e), ok: false });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="progress-settings">
      <p className="settings-note">
        {user.name ? t('Đăng nhập: {name} ({email})', { name: user.name, email: user.email }) : t('Đăng nhập: {email}', { email: user.email })}
      </p>
      <p className={`progress-msg${syncState.status === 'error' || syncState.status === 'offline' ? ' bad' : ''}`}>
        {t('Bài sáng tác')}: {syncStateLabel(syncState)}
      </p>
      <div className="progress-actions">
        <button type="button" className="btn" disabled={syncState.status === 'syncing'} onClick={() => void sync.syncNow()}>
          {t('Đồng bộ ngay')}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={() => void doSignOut()}>
          {t('Đăng xuất')}
        </button>
      </div>
      {trainer && pState && (
        <>
          <Toggle
            checked={pState.enabled}
            onChange={(on) => progress?.setEnabled(on)}
            label={t('Đồng bộ tiến độ học')}
            hint={t('Sao, kỷ lục và chuỗi ngày được gộp giữa các máy (lấy kết quả tốt nhất).')}
          />
          {pState.enabled && <p className={`progress-msg${pState.status === 'error' || pState.status === 'offline' ? ' bad' : ''}`}>{progressLabel(pState)}</p>}
        </>
      )}
      {confirmDelete && (
        <div className="progress-confirm" role="alertdialog">
          <span>{t('Xoá tài khoản {email} cùng mọi bài, link chia sẻ và tiến độ trên máy chủ? Gói Pro còn hạn và lịch sử đơn hàng cũng mất — đăng ký lại bằng email này không khôi phục được, và không được dùng thử Pro lần nữa. Không hoàn tác được. Dữ liệu trên máy này vẫn giữ.', { email: user.email })}</span>
          <button type="button" className="btn active" disabled={busy} onClick={() => void doDelete()}>
            {t('Xoá')}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => setConfirmDelete(false)}>
            {t('Huỷ')}
          </button>
        </div>
      )}
      {msg && <p className={`progress-msg${msg.ok ? ' ok' : ' bad'}`}>{msg.text}</p>}
      {!confirmDelete && (
        <button type="button" className="btn tiny progress-reset" onClick={() => setConfirmDelete(true)}>
          {t('Xoá tài khoản')}
        </button>
      )}
    </div>
  );
}
