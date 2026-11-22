// Cài đặt → Tài khoản & đồng bộ: đăng nhập bằng mã 6 số qua email (và Google trên bản web), trạng thái đồng bộ bài
// sáng tác + tiến độ học, đăng xuất, xoá tài khoản (xác nhận ngay trong bảng — WebView Android không có confirm()).
//
// Bảng Cài đặt luôn gắn trong DOM nên khi gắn, panel này bật luôn các lớp đồng bộ dùng chung (initSession,
// startComposeSync, startProgressSync) — các lớp đó không làm gì khi chưa đăng nhập.

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ApiError, getAuthConfig, isApiError, type AuthConfig } from '../account/api';
import {
  clearLinkResult,
  deleteAccount,
  initSession,
  requestCode,
  signInWithCode,
  signInWithGoogle,
  signOut,
  useSession,
} from '../account/session';
import { startComposeSync, syncStateLabel, useSyncState } from '../compose/sync';
import { t } from '../i18n';
import { startProgressSync, type ProgressSync, type ProgressSyncState } from '../learn/progressSync';
import type { Trainer } from '../learn/Trainer';
import { isTauri } from '../platform';
import { Toggle } from './MidiPanel';

/** Ô nhập chữ cùng kiểu với ô dán mã tiến độ (styles.css chưa có lớp riêng cho ô nhập). */
export const fieldStyle: CSSProperties = {
  flex: '1 1 160px',
  minWidth: 0,
  boxSizing: 'border-box',
  padding: '6px 8px',
  color: 'var(--fg)',
  font: 'inherit',
  fontSize: 13,
  background: 'rgba(0, 0, 0, 0.3)',
  border: '1px solid var(--border-strong)',
  borderRadius: 8,
};

const rowStyle: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' };

/** Câu báo lỗi thân thiện cho lỗi API (máy chủ không chạy → câu riêng). */
export function accountErrorText(e: unknown): string {
  if (isApiError(e)) {
    if (e.offline) return t('Không kết nối được máy chủ tài khoản (máy chủ chưa chạy hoặc mất mạng). Bài và tiến độ vẫn lưu trên máy.');
    return e.message;
  }
  return e instanceof Error ? e.message : String(e);
}

// ───────────────────────── Google Identity Services ─────────────────────────

interface GsiApi {
  accounts: {
    id: {
      initialize(o: { client_id: string; callback: (r: { credential?: string }) => void; ux_mode?: 'popup' | 'redirect'; auto_select?: boolean }): void;
      renderButton(el: HTMLElement, o: Record<string, unknown>): void;
      disableAutoSelect(): void;
    };
  };
}

let gsiLoading: Promise<GsiApi> | null = null;

/** Nạp https://accounts.google.com/gsi/client một lần (lười, chỉ khi bảng đăng nhập hiện ra). */
function loadGsi(): Promise<GsiApi> {
  gsiLoading ??= new Promise<GsiApi>((resolve, reject) => {
    const w = window as Window & { google?: GsiApi };
    if (w.google?.accounts?.id) return resolve(w.google);
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => (w.google?.accounts?.id ? resolve(w.google) : reject(new Error('GSI')));
    s.onerror = () => {
      gsiLoading = null;
      reject(new Error(t('Không tải được nút đăng nhập Google')));
    };
    document.head.appendChild(s);
  });
  return gsiLoading;
}

/** Client ID Google: biến build VITE_GOOGLE_CLIENT_ID, hoặc máy chủ báo trong /api/auth/config. Không có trên app Tauri. */
function googleClientId(cfg: AuthConfig | null): string | null {
  if (isTauri) return null;
  const env = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;
  return env || cfg?.googleClientId || null;
}

function GoogleButton({
  clientId,
  onError,
  onBusy,
  onSuccess,
}: {
  clientId: string;
  onError: (msg: string, idToken?: string) => void;
  onBusy: (b: boolean) => void;
  onSuccess?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const cb = useRef({ onError, onBusy, onSuccess });
  cb.current = { onError, onBusy, onSuccess };
  useEffect(() => {
    const el = ref.current;
    const onError = (m: string, tok?: string) => cb.current.onError(m, tok);
    const onBusy = (b: boolean) => cb.current.onBusy(b);
    const onSuccess = () => cb.current.onSuccess?.();
    if (!el) return;
    let cancelled = false;
    let rendered = false;
    const render = () => {
      if (rendered) return;
      rendered = true;
      loadGsi()
        .then((g) => {
          if (cancelled) return;
          g.accounts.id.initialize({
            client_id: clientId,
            ux_mode: 'popup',
            callback: (r) => {
              if (!r.credential) return onError(t('Đăng nhập Google không thành công'));
              const token = r.credential;
              onBusy(true);
              signInWithGoogle(token)
                .then(() => onSuccess())
                .catch((e: unknown) => {
                  if (e instanceof ApiError && e.body?.devicesLimitReached) {
                    onError(e.message, token);
                  } else {
                    onError(accountErrorText(e));
                  }
                })
                .finally(() => onBusy(false));
            },
          });
          g.accounts.id.renderButton(el, { type: 'standard', theme: 'filled_black', size: 'medium', text: 'signin_with', shape: 'pill' });
        })
        .catch((e: unknown) => !cancelled && onError(accountErrorText(e)));
    };
    // Chỉ nạp script khi nút thật sự hiện ra (bảng Cài đặt luôn gắn trong DOM).
    if (typeof IntersectionObserver === 'undefined') {
      render();
      return () => {
        cancelled = true;
      };
    }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        render();
      }
    });
    io.observe(el);
    return () => {
      cancelled = true;
      io.disconnect();
    };
  }, [clientId]);
  return <div ref={ref} style={{ minHeight: 32 }} />;
}

// ───────────────────────── Đăng nhập ─────────────────────────

/** Biểu mẫu đăng nhập (email → mã 6 số, Google trên web). Dùng lại ở SharedView / ShareDialog. */
export function SignInForm({ compact, onSuccess }: { compact?: boolean; onSuccess?: () => void }) {
  const [cfg, setCfg] = useState<AuthConfig | null>(null);
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [deviceLimit, setDeviceLimit] = useState(false);
  const [googleCredential, setGoogleCredential] = useState<string | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const ctl = new AbortController();
    getAuthConfig({ signal: ctl.signal })
      .then(setCfg)
      .catch(() => {});
    return () => ctl.abort();
  }, []);

  const send = async () => {
    const e = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) {
      setMsg({ text: t('Email không hợp lệ'), ok: false });
      return;
    }
    setBusy(true);
    setMsg(null);
    setDeviceLimit(false);
    setGoogleCredential(null);
    try {
      const r = await requestCode(e);
      setStep('code');
      if (r.devCode) setCode(r.devCode);
      setMsg({
        text: r.devCode
          ? t('Máy chủ đang chạy chế độ thử: mã là {code}', { code: r.devCode })
          : t('Đã gửi mã 6 số tới {email} (hết hạn sau 15 phút). Trên trình duyệt có thể bấm luôn link trong thư.', { email: e }),
        ok: true,
      });
      setTimeout(() => codeRef.current?.focus(), 0);
    } catch (err) {
      setMsg({ text: accountErrorText(err), ok: false });
    } finally {
      setBusy(false);
    }
  };

  const verify = async (force = false) => {
    if (!/^\d{6}$/.test(code.trim())) {
      setMsg({ text: t('Mã gồm 6 chữ số'), ok: false });
      return;
    }
    setBusy(true);
    setMsg(null);
    setDeviceLimit(false);
    try {
      await signInWithCode(email, code, force);
      setCode('');
      setStep('email');
      onSuccess?.();
    } catch (err) {
      if (err instanceof ApiError && err.body?.devicesLimitReached) {
        setDeviceLimit(true);
        setMsg({ text: err.message, ok: false });
      } else {
        const left = err instanceof ApiError && typeof err.body?.attemptsLeft === 'number' ? err.body.attemptsLeft : null;
        setMsg({ text: left !== null ? t('{e} (còn {n} lần thử)', { e: accountErrorText(err), n: left }) : accountErrorText(err), ok: false });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleForceGoogle = async () => {
    if (!googleCredential) return;
    setBusy(true);
    setMsg(null);
    setDeviceLimit(false);
    try {
      await signInWithGoogle(googleCredential, true);
      setGoogleCredential(null);
      onSuccess?.();
    } catch (err) {
      setMsg({ text: accountErrorText(err), ok: false });
    } finally {
      setBusy(false);
    }
  };

  const gid = googleClientId(cfg);

  return (
    <div className="progress-settings">
      {!compact && <p className="settings-note">{t('Đăng nhập để đồng bộ bài sáng tác và tiến độ học giữa các máy, và chia sẻ bài bằng link.')}</p>}
      {step === 'email' ? (
        <form
          style={rowStyle}
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <input
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder={t('Email của bạn')}
            aria-label={t('Email của bạn')}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            style={fieldStyle}
            disabled={busy}
          />
          <button type="submit" className="btn" disabled={busy || !email.trim()}>
            {busy ? t('Đang gửi…') : t('Gửi mã')}
          </button>
        </form>
      ) : (
        <form
          style={rowStyle}
          onSubmit={(e) => {
            e.preventDefault();
            void verify();
          }}
        >
          <input
            ref={codeRef}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            placeholder={t('Mã 6 số')}
            aria-label={t('Mã 6 số')}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            style={{ ...fieldStyle, flex: '0 1 120px', letterSpacing: 3, fontVariantNumeric: 'tabular-nums' }}
            disabled={busy}
          />
          <button type="submit" className="btn active" disabled={busy || code.length !== 6}>
            {t('Đăng nhập')}
          </button>
          <button type="button" className="btn tiny" disabled={busy} onClick={() => void send()}>
            {t('Gửi lại mã')}
          </button>
          <button
            type="button"
            className="btn tiny"
            disabled={busy}
            onClick={() => {
              setStep('email');
              setCode('');
              setMsg(null);
            }}
          >
            {t('Đổi email')}
          </button>
        </form>
      )}
      {gid && step === 'email' && (
        <GoogleButton
          clientId={gid}
          onError={(text, tok) => {
            setMsg({ text, ok: false });
            if (tok) {
              setGoogleCredential(tok);
              setDeviceLimit(true);
            }
          }}
          onBusy={setBusy}
          onSuccess={onSuccess}
        />
      )}
      {msg && <p className={`progress-msg${msg.ok ? ' ok' : ' bad'}`}>{msg.text}</p>}
      {deviceLimit && (
        <div style={{ marginTop: 6 }}>
          {googleCredential ? (
            <button
              type="button"
              className="lib-btn small"
              style={{ color: '#f87171', borderColor: 'rgba(239, 68, 68, 0.4)' }}
              disabled={busy}
              onClick={() => void handleForceGoogle()}
            >
              {t('Đăng xuất thiết bị cũ nhất và đăng nhập Google')}
            </button>
          ) : step === 'code' ? (
            <button
              type="button"
              className="lib-btn small"
              style={{ color: '#f87171', borderColor: 'rgba(239, 68, 68, 0.4)' }}
              disabled={busy}
              onClick={() => void verify(true)}
            >
              {t('Đăng xuất thiết bị cũ nhất và tiếp tục')}
            </button>
          ) : null}
        </div>
      )}
      {cfg?.emailDelivery === 'log' && !cfg.dev && step === 'code' && (
        <p className="settings-note">{t('Máy chủ chưa cấu hình gửi thư — mã chỉ được ghi vào nhật ký máy chủ.')}</p>
      )}
    </div>
  );
}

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
        <SignInForm />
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
          <span>{t('Xoá tài khoản {email} cùng mọi bài, link chia sẻ và tiến độ trên máy chủ? Không hoàn tác được. Dữ liệu trên máy này vẫn giữ.', { email: user.email })}</span>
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
