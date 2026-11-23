// Biểu mẫu đăng nhập / đăng ký / quên mật khẩu (email + mật khẩu, mã 6 số qua email, Google trên web). Tách khỏi AccountPanel để landing page web
// dùng được mà không kéo theo các lớp đồng bộ bài / tiến độ và MIDI.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import { ApiError, getAuthConfig, isApiError, type AuthConfig } from '../account/api';
import {
  changePassword,
  confirmSignUp,
  forgotPassword,
  requestCode,
  resetPassword,
  signInWithCode,
  signInWithGoogle,
  signInWithPassword,
  signUp,
  useSession,
} from '../account/session';
import { t } from '../i18n';
import { isTauri } from '../platform';
import { Recaptcha, type RecaptchaHandle } from './Recaptcha';

/** Ô nhập chữ cùng kiểu với ô dán mã tiến độ (styles.css chưa có lớp riêng cho ô nhập). */
/** Ô nhập theo token giao diện (theme.css): nền surface-2, không viền, bo 12px, cao 42px; viền ngà khi focus (CSS). */
export const fieldStyle: CSSProperties = {
  flex: '1 1 160px',
  minWidth: 0,
  minHeight: 42,
  boxSizing: 'border-box',
  padding: '9px 14px',
  color: 'var(--fg)',
  font: 'inherit',
  fontSize: 14,
  background: 'var(--surface-2)',
  border: '1px solid transparent',
  borderRadius: 12,
};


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
  intent = 'signin',
  onError,
  onBusy,
  onSuccess,
}: {
  clientId: string;
  intent?: 'signin' | 'signup';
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
          g.accounts.id.renderButton(el, { type: 'standard', theme: 'filled_black', size: 'medium', text: intent === 'signup' ? 'signup_with' : 'signin_with', shape: 'pill' });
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
  }, [clientId, intent]);
  return <div ref={ref} style={{ minHeight: 32 }} />;
}

// ───────────────────────── Đăng nhập ─────────────────────────

/** Ô nhập trong biểu mẫu dọc (một ô một dòng). */
const inputStyle: CSSProperties = { ...fieldStyle, flex: 'none', width: '100%' };
const stackStyle: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 8 };
const linksStyle: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: '4px 14px', alignItems: 'center' };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 8;

type Mode = 'signin' | 'signup' | 'otp' | 'forgot';
type Msg = { text: string; ok: boolean } | null;

/** Nút chữ (link) trong biểu mẫu. */
function TextButton({ onClick, children, disabled }: { onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" className="auth-link" onClick={onClick} disabled={disabled}>
      {children}
    </button>
  );
}

function PasswordInput({
  value,
  onChange,
  autoComplete,
  placeholder,
  show,
  disabled,
  inputRef,
}: {
  value: string;
  onChange: (v: string) => void;
  autoComplete: 'current-password' | 'new-password';
  placeholder: string;
  show: boolean;
  disabled?: boolean;
  inputRef?: Ref<HTMLInputElement>;
}) {
  return (
    <input
      ref={inputRef}
      type={show ? 'text' : 'password'}
      autoComplete={autoComplete}
      placeholder={placeholder}
      aria-label={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      style={inputStyle}
      disabled={disabled}
      maxLength={128}
    />
  );
}

function ShowPassword({ show, onChange }: { show: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="auth-check">
      <input type="checkbox" checked={show} onChange={(e) => onChange(e.target.checked)} /> {t('Hiện mật khẩu')}
    </label>
  );
}

/** Lỗi API → câu báo; trả mã lỗi máy chủ (`body.code`) và yêu cầu "đăng xuất thiết bị cũ" nếu có. */
function describeError(err: unknown): { text: string; code?: string; deviceLimit: boolean } {
  if (err instanceof ApiError) {
    const code = typeof err.body?.code === 'string' ? err.body.code : undefined;
    const left = typeof err.body?.attemptsLeft === 'number' ? err.body.attemptsLeft : null;
    // Lỗi mã 6 số: câu theo ngôn ngữ của app (máy chủ cũ không có `code` → dùng câu máy chủ gửi).
    const codeText =
      code === 'code_wrong' && left !== null
        ? t('Mã không đúng. Hãy kiểm tra lại 6 số trong email mới nhất (còn {n} lần thử).', { n: left })
        : code === 'code_expired'
          ? t('Mã đã hết hạn hoặc không còn dùng được (mỗi mã chỉ dùng trong 15 phút). Bấm "Gửi lại mã" để nhận mã mới.')
          : code === 'code_too_many'
            ? t('Bạn đã nhập sai 5 lần nên mã này không dùng được nữa. Bấm "Gửi lại mã" để nhận mã mới.')
            : null;
    const text =
      codeText ??
      (left !== null && !err.message.includes(String(left)) ? t('{e} (còn {n} lần thử)', { e: accountErrorText(err), n: left }) : accountErrorText(err));
    return { text, code, deviceLimit: !!err.body?.devicesLimitReached };
  }
  return { text: accountErrorText(err), deviceLimit: false };
}

/**
 * Biểu mẫu tài khoản dùng chung cho web và app: đăng nhập (email + mật khẩu, hoặc mã 6 số qua email, hoặc Google),
 * đăng ký (email + mật khẩu, xác nhận email bằng mã), quên mật khẩu (mã qua email → mật khẩu mới).
 */
export function SignInForm({
  compact,
  intent: intentProp = 'signin',
  initialIntent = 'signin',
  showIntentTabs = false,
  onSuccess,
}: {
  compact?: boolean;
  /** Chế độ ban đầu khi không có tab (AccountModal tự làm tab và đổi prop này). */
  intent?: 'signin' | 'signup';
  /** Tab chọn sẵn khi showIntentTabs. */
  initialIntent?: 'signin' | 'signup';
  showIntentTabs?: boolean;
  onSuccess?: () => void;
}) {
  const [mode, setMode] = useState<Mode>(showIntentTabs ? initialIntent : intentProp);
  const [codeStep, setCodeStep] = useState(false);
  const [cfg, setCfg] = useState<AuthConfig | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [hint, setHint] = useState<'no_password' | 'account_exists' | null>(null);
  /** Lần thử lại với `force` (đăng xuất thiết bị cũ nhất) khi vượt giới hạn 3 thiết bị. */
  const [retry, setRetry] = useState<{ fn: () => Promise<void>; captcha: boolean } | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  /** Token reCAPTCHA hiện tại (ref để các lần thử lại đọc được token mới nhất). */
  const captchaTok = useRef<string | null>(null);
  const captchaRef = useRef<RecaptchaHandle>(null);
  /** Ở bước nhập mã: hiện ô xác nhận khi người dùng bấm "Gửi lại mã". */
  const [resendCaptcha, setResendCaptcha] = useState(false);

  useEffect(() => {
    const ctl = new AbortController();
    getAuthConfig({ signal: ctl.signal })
      .then(setCfg)
      .catch(() => {});
    return () => ctl.abort();
  }, []);

  const siteKey = cfg?.recaptchaSiteKey || null;

  const go = (m: Mode) => {
    setMode(m);
    setCodeStep(false);
    setResendCaptcha(false);
    setCode('');
    setMsg(null);
    setHint(null);
    setRetry(null);
  };

  // AccountModal đổi tab bằng prop `intent`.
  useEffect(() => {
    if (!showIntentTabs) go(intentProp);
  }, [intentProp, showIntentTabs]);

  const done = () => {
    setPassword('');
    setCode('');
    setCodeStep(false);
    setMsg(null);
    onSuccess?.();
  };

  /**
   * Chạy một thao tác: khoá nút, xử lý lỗi; `again` = cùng thao tác với force (giới hạn thiết bị).
   * `captcha`: thao tác cần token reCAPTCHA (khi máy chủ bật) — chưa tích ô thì nhắc, không gửi; đã gửi thì token
   * hết dùng được, nên ô được làm mới.
   */
  const run = async (fn: () => Promise<void>, again?: () => Promise<void>, captcha = false) => {
    const useCaptcha = captcha && !!siteKey;
    if (useCaptcha && !captchaTok.current) {
      setMsg({ text: t('Hãy bấm ô "Tôi không phải người máy" trước.'), ok: false });
      return;
    }
    setBusy(true);
    setMsg(null);
    setHint(null);
    setRetry(null);
    try {
      await fn();
    } catch (err) {
      const d = describeError(err);
      setMsg({ text: d.text, ok: false });
      if (d.deviceLimit && again) setRetry({ fn: again, captcha });
      if (d.code === 'no_password' || d.code === 'account_exists') setHint(d.code);
    } finally {
      if (useCaptcha) captchaRef.current?.reset();
      setBusy(false);
    }
  };
  const tok = () => captchaTok.current ?? undefined;

  const checkEmail = () => {
    if (EMAIL_RE.test(email.trim())) return true;
    setMsg({ text: t('Email không hợp lệ'), ok: false });
    return false;
  };
  const checkNewPassword = () => {
    if (password.length >= MIN_PASSWORD) return true;
    setMsg({ text: t('Mật khẩu cần ít nhất {n} ký tự', { n: MIN_PASSWORD }), ok: false });
    return false;
  };
  const checkCode = () => {
    if (/^\d{6}$/.test(code.trim())) return true;
    setMsg({ text: t('Mã gồm 6 chữ số'), ok: false });
    return false;
  };

  /** Đã gửi mã: sang bước nhập mã (chế độ dev điền sẵn mã). */
  const codeSent = (devCode: string | undefined, text: string) => {
    setCodeStep(true);
    setResendCaptcha(false);
    if (devCode) setCode(devCode);
    setMsg({ text: devCode ? t('Máy chủ đang chạy chế độ thử: mã là {code}', { code: devCode }) : text, ok: true });
    setTimeout(() => codeRef.current?.focus(), 0);
  };

  const sendCode = () => {
    if (!checkEmail()) return;
    if (mode === 'signup') {
      if (!checkNewPassword()) return;
      void run(async () => {
        const r = await signUp(email, password, name, tok());
        codeSent(r.devCode, t('Đã gửi mã xác nhận tới {email} (hết hạn sau 15 phút). Trên trình duyệt có thể bấm luôn link trong thư.', { email: email.trim() }));
      }, undefined, true);
    } else if (mode === 'forgot') {
      void run(async () => {
        const r = await forgotPassword(email, tok());
        setPassword('');
        codeSent(r.devCode, t('Nếu {email} có tài khoản PiEm, mã đặt lại mật khẩu đã được gửi (hết hạn sau 15 phút).', { email: email.trim() }));
      }, undefined, true);
    } else {
      void run(async () => {
        const r = await requestCode(email, tok());
        codeSent(r.devCode, t('Đã gửi mã 6 số tới {email} (hết hạn sau 15 phút). Trên trình duyệt có thể bấm luôn link trong thư.', { email: email.trim() }));
      }, undefined, true);
    }
  };

  const submitCode = () => {
    if (!checkCode()) return;
    if (mode === 'signup') {
      void run(
        async () => {
          await confirmSignUp(email, code);
          done();
        },
        async () => {
          await confirmSignUp(email, code, true);
          done();
        },
      );
    } else if (mode === 'forgot') {
      if (!checkNewPassword()) return;
      const body = { email, code, password };
      void run(
        async () => {
          await resetPassword(body);
          done();
        },
        async () => {
          await resetPassword({ ...body, force: true });
          done();
        },
      );
    } else {
      void run(
        async () => {
          await signInWithCode(email, code);
          done();
        },
        async () => {
          await signInWithCode(email, code, true);
          done();
        },
      );
    }
  };

  const passwordLogin = () => {
    if (!checkEmail()) return;
    if (!password) {
      setMsg({ text: t('Nhập mật khẩu'), ok: false });
      return;
    }
    void run(
      async () => {
        await signInWithPassword(email, password, false, tok());
        done();
      },
      async () => {
        await signInWithPassword(email, password, true, tok());
        done();
      },
      true,
    );
  };

  const gid = googleClientId(cfg);
  const signinTab = mode !== 'signup';
  const emailInput = (
    <input
      type="email"
      inputMode="email"
      autoComplete="email username"
      placeholder={t('Email của bạn')}
      aria-label={t('Email của bạn')}
      value={email}
      onChange={(e) => setEmail(e.target.value)}
      style={inputStyle}
      disabled={busy}
      maxLength={254}
    />
  );

  return (
    <div className="progress-settings signin-form">
      {showIntentTabs && (
        <div className="account-auth-tabs" role="tablist" aria-label={t('Tài khoản')}>
          <button type="button" role="tab" aria-selected={signinTab} className={signinTab ? 'active' : ''} onClick={() => go('signin')}>
            {t('Đăng nhập')}
          </button>
          <button type="button" role="tab" aria-selected={!signinTab} className={!signinTab ? 'active' : ''} onClick={() => go('signup')}>
            {t('Đăng ký')}
          </button>
        </div>
      )}

      {mode === 'signin' && !compact && !showIntentTabs && (
        <p className="settings-note">{t('Đăng nhập để đồng bộ bài sáng tác và tiến độ học giữa các máy, và chia sẻ bài bằng link.')}</p>
      )}
      {mode === 'signup' && <p className="settings-note">{t('Tạo tài khoản bằng email và mật khẩu. Chúng tôi gửi mã 6 số để xác nhận email của bạn.')}</p>}
      {mode === 'otp' && <p className="settings-note">{t('Nhận mã 6 số qua email để đăng nhập, không cần mật khẩu.')}</p>}
      {mode === 'forgot' && <p className="settings-note">{t('Nhập email tài khoản. Chúng tôi gửi mã 6 số để bạn đặt mật khẩu mới.')}</p>}

      {!codeStep ? (
        <form
          style={stackStyle}
          onSubmit={(e) => {
            e.preventDefault();
            if (mode === 'signin') passwordLogin();
            else sendCode();
          }}
        >
          {mode === 'signup' && (
            <input
              type="text"
              autoComplete="name"
              placeholder={t('Tên hiển thị (không bắt buộc)')}
              aria-label={t('Tên hiển thị (không bắt buộc)')}
              value={name}
              onChange={(e) => setName(e.target.value)}
              style={inputStyle}
              disabled={busy}
              maxLength={80}
            />
          )}
          {emailInput}
          {(mode === 'signin' || mode === 'signup') && (
            <>
              <PasswordInput
                value={password}
                onChange={setPassword}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                placeholder={mode === 'signup' ? t('Mật khẩu (ít nhất 8 ký tự)') : t('Mật khẩu')}
                show={showPw}
                disabled={busy}
              />
              <ShowPassword show={showPw} onChange={setShowPw} />
            </>
          )}
          {siteKey && <Recaptcha ref={captchaRef} siteKey={siteKey} onToken={(v) => (captchaTok.current = v)} />}
          <div className="signin-submit" style={linksStyle}>
            <button type="submit" className="btn active" disabled={busy || !email.trim()}>
              {busy
                ? t('Đang xử lý…')
                : mode === 'signin'
                  ? t('Đăng nhập')
                  : mode === 'signup'
                    ? t('Tạo tài khoản')
                    : mode === 'forgot'
                      ? t('Gửi mã đặt lại')
                      : t('Gửi mã')}
            </button>
          </div>
          <div className="signin-links" style={linksStyle}>
            {mode === 'signin' && (
              <>
                <TextButton onClick={() => go('forgot')}>{t('Quên mật khẩu?')}</TextButton>
                <TextButton onClick={() => go('otp')}>{t('Đăng nhập bằng mã email')}</TextButton>
                {!showIntentTabs && <TextButton onClick={() => go('signup')}>{t('Chưa có tài khoản? Đăng ký')}</TextButton>}
              </>
            )}
            {mode === 'signup' && !showIntentTabs && <TextButton onClick={() => go('signin')}>{t('Đã có tài khoản? Đăng nhập')}</TextButton>}
            {(mode === 'otp' || mode === 'forgot') && <TextButton onClick={() => go('signin')}>{t('← Đăng nhập bằng mật khẩu')}</TextButton>}
          </div>
        </form>
      ) : (
        <form
          style={stackStyle}
          onSubmit={(e) => {
            e.preventDefault();
            submitCode();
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
            style={{ ...inputStyle, letterSpacing: 3, fontVariantNumeric: 'tabular-nums' }}
            disabled={busy}
          />
          {mode === 'forgot' && (
            <>
              <PasswordInput
                value={password}
                onChange={setPassword}
                autoComplete="new-password"
                placeholder={t('Mật khẩu mới (ít nhất 8 ký tự)')}
                show={showPw}
                disabled={busy}
              />
              <ShowPassword show={showPw} onChange={setShowPw} />
            </>
          )}
          {siteKey && resendCaptcha && <Recaptcha ref={captchaRef} siteKey={siteKey} onToken={(v) => (captchaTok.current = v)} />}
          <div className="signin-submit" style={linksStyle}>
            <button type="submit" className="btn active" disabled={busy || code.length !== 6}>
              {mode === 'signup' ? t('Xác nhận') : mode === 'forgot' ? t('Đặt mật khẩu mới') : t('Đăng nhập')}
            </button>
            <button
              type="button"
              className="btn tiny"
              disabled={busy}
              onClick={() => {
                // Gửi lại cũng cần xác nhận: lần bấm đầu chỉ hiện ô, tích xong bấm lại.
                if (siteKey && !resendCaptcha) {
                  setResendCaptcha(true);
                  setMsg({ text: t('Bấm ô "Tôi không phải người máy" rồi bấm Gửi lại mã.'), ok: true });
                  return;
                }
                sendCode();
              }}
            >
              {t('Gửi lại mã')}
            </button>
            <button
              type="button"
              className="btn tiny"
              disabled={busy}
              onClick={() => {
                setCodeStep(false);
                setResendCaptcha(false);
                setCode('');
                setMsg(null);
              }}
            >
              {t('Đổi email')}
            </button>
          </div>
        </form>
      )}

      {gid && !codeStep && mode !== 'forgot' && (
        <GoogleButton
          clientId={gid}
          intent={mode === 'signup' ? 'signup' : 'signin'}
          onError={(text, tok) => {
            setMsg({ text, ok: false });
            if (tok) {
              setRetry({
                fn: async () => {
                  await signInWithGoogle(tok, true);
                  done();
                },
                captcha: false,
              });
            }
          }}
          onBusy={setBusy}
          onSuccess={onSuccess}
        />
      )}

      {msg && <p className={`progress-msg${msg.ok ? ' ok' : ' bad'}`}>{msg.text}</p>}

      {hint === 'no_password' && (
        <div style={linksStyle}>
          <button
            type="button"
            className="btn tiny"
            disabled={busy}
            onClick={() => {
              // Có captcha: token đã dùng cho lần đăng nhập mật khẩu → sang form mã email để tích ô rồi gửi.
              if (siteKey) return go('otp');
              setMode('otp');
              setHint(null);
              void run(async () => {
                const r = await requestCode(email);
                codeSent(r.devCode, t('Đã gửi mã 6 số tới {email} (hết hạn sau 15 phút). Trên trình duyệt có thể bấm luôn link trong thư.', { email: email.trim() }));
              });
            }}
          >
            {t('Gửi mã đăng nhập')}
          </button>
          <button type="button" className="btn tiny" disabled={busy} onClick={() => go('forgot')}>
            {t('Đặt mật khẩu')}
          </button>
        </div>
      )}
      {hint === 'account_exists' && (
        <div style={linksStyle}>
          <button type="button" className="btn tiny" disabled={busy} onClick={() => go('signin')}>
            {t('Đăng nhập')}
          </button>
          <button type="button" className="btn tiny" disabled={busy} onClick={() => go('forgot')}>
            {t('Quên mật khẩu?')}
          </button>
        </div>
      )}
      {retry && (
        <div style={{ marginTop: 6 }}>
          <button
            type="button"
            className="lib-btn small"
            style={{ color: '#f87171', borderColor: 'rgba(239, 68, 68, 0.4)' }}
            disabled={busy}
            onClick={() => void run(retry.fn, undefined, retry.captcha)}
          >
            {t('Đăng xuất thiết bị cũ nhất và tiếp tục')}
          </button>
        </div>
      )}
      {cfg?.emailDelivery === 'log' && !cfg.dev && codeStep && (
        <p className="settings-note">{t('Máy chủ chưa cấu hình gửi thư — mã chỉ được ghi vào nhật ký máy chủ.')}</p>
      )}
    </div>
  );
}

/** Đặt mật khẩu mới từ link trong thư "Quên mật khẩu" (web: /account/reset?email=…&token=…). */
export function ResetPasswordForm({ email, token, onSuccess }: { email: string; token: string; onSuccess?: () => void }) {
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const [retry, setRetry] = useState(false);

  const submit = async (force = false) => {
    if (password.length < MIN_PASSWORD) {
      setMsg({ text: t('Mật khẩu cần ít nhất {n} ký tự', { n: MIN_PASSWORD }), ok: false });
      return;
    }
    setBusy(true);
    setMsg(null);
    setRetry(false);
    try {
      await resetPassword({ email, token, password, force });
      setPassword('');
      onSuccess?.();
    } catch (err) {
      const d = describeError(err);
      setMsg({ text: d.text, ok: false });
      setRetry(d.deviceLimit);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="progress-settings signin-form">
      <p className="settings-note">{t('Đặt mật khẩu mới cho {email}. Mọi thiết bị đang đăng nhập sẽ bị đăng xuất.', { email })}</p>
      <form
        style={stackStyle}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <input type="email" autoComplete="username" value={email} readOnly hidden />
        <PasswordInput value={password} onChange={setPassword} autoComplete="new-password" placeholder={t('Mật khẩu mới (ít nhất 8 ký tự)')} show={showPw} disabled={busy} />
        <ShowPassword show={showPw} onChange={setShowPw} />
        <div style={linksStyle}>
          <button type="submit" className="btn active" disabled={busy || !password}>
            {busy ? t('Đang xử lý…') : t('Đặt mật khẩu mới')}
          </button>
        </div>
      </form>
      {msg && <p className={`progress-msg${msg.ok ? ' ok' : ' bad'}`}>{msg.text}</p>}
      {retry && (
        <button type="button" className="lib-btn small" disabled={busy} onClick={() => void submit(true)}>
          {t('Đăng xuất thiết bị cũ nhất và tiếp tục')}
        </button>
      )}
    </div>
  );
}

/** Đặt / đổi mật khẩu khi đã đăng nhập (cửa sổ Tài khoản của app, trang Tài khoản của web). */
export function PasswordSettings() {
  const session = useSession();
  const hasPassword = !!session.user?.hasPassword;
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);

  const submit = async () => {
    if (next.length < MIN_PASSWORD) {
      setMsg({ text: t('Mật khẩu cần ít nhất {n} ký tự', { n: MIN_PASSWORD }), ok: false });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      await changePassword(next, hasPassword ? current : undefined);
      setCurrent('');
      setNext('');
      setOpen(false);
      setMsg({ text: hasPassword ? t('Đã đổi mật khẩu. Các thiết bị khác đã được đăng xuất.') : t('Đã đặt mật khẩu. Từ giờ bạn có thể đăng nhập bằng email và mật khẩu.'), ok: true });
    } catch (err) {
      setMsg({ text: describeError(err).text, ok: false });
    } finally {
      setBusy(false);
    }
  };

  if (session.status !== 'signedIn') return null;
  return (
    <div className="progress-settings signin-form password-settings">
      {!open ? (
        <div style={linksStyle}>
          <span className="settings-note">{hasPassword ? t('Mật khẩu: đã đặt') : t('Chưa đặt mật khẩu — bạn đang đăng nhập bằng mã email / Google.')}</span>
          <button
            type="button"
            className="btn tiny"
            onClick={() => {
              setOpen(true);
              setMsg(null);
            }}
          >
            {hasPassword ? t('Đổi mật khẩu') : t('Đặt mật khẩu')}
          </button>
        </div>
      ) : (
        <form
          style={stackStyle}
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <input type="email" autoComplete="username" value={session.user?.email ?? ''} readOnly hidden />
          {hasPassword && (
            <PasswordInput value={current} onChange={setCurrent} autoComplete="current-password" placeholder={t('Mật khẩu hiện tại')} show={showPw} disabled={busy} />
          )}
          <PasswordInput value={next} onChange={setNext} autoComplete="new-password" placeholder={t('Mật khẩu mới (ít nhất 8 ký tự)')} show={showPw} disabled={busy} />
          <ShowPassword show={showPw} onChange={setShowPw} />
          <div style={linksStyle}>
            <button type="submit" className="btn active" disabled={busy || !next || (hasPassword && !current)}>
              {busy ? t('Đang xử lý…') : t('Lưu mật khẩu')}
            </button>
            <button type="button" className="btn tiny" disabled={busy} onClick={() => setOpen(false)}>
              {t('Huỷ')}
            </button>
          </div>
        </form>
      )}
      {msg && <p className={`progress-msg${msg.ok ? ' ok' : ' bad'}`}>{msg.text}</p>}
    </div>
  );
}
