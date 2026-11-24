import { useEffect, useState } from 'react';
import { loadCore } from '../core';
import { nativeInfo, platformName, type NativeInfo } from '../platform';
import { isStoreBuild, type UpdateKind, type UpdateManager, type UpdateState } from '../platform/updater';
import { Toggle } from './MidiPanel';
import { analyticsAvailable, analyticsEnabled, setAnalyticsEnabled } from '../analytics';
import { AUDIVERIS_SOURCE_URL, LegalLinks, ThirdPartyLicenses } from './ThirdPartyLicenses';
import { t, locale } from '../i18n';

/** Tên + phiên bản engine hiển thị (WebView2 trên desktop Windows, trình duyệt trên web). */
function engineName(): string {
  const ua = navigator.userAgent;
  const pick = (re: RegExp) => ua.match(re)?.[1];
  const edge = pick(/Edg\/([\d.]+)/);
  if (edge) return `${'__TAURI_INTERNALS__' in window ? 'WebView2' : 'Edge'} ${edge}`;
  const androidWv = /Android/.test(ua) && /; wv\)/.test(ua) ? pick(/Chrome\/([\d.]+)/) : undefined;
  if (androidWv) return `Android WebView ${androidWv}`;
  const chrome = pick(/Chrome\/([\d.]+)/);
  if (chrome) return `Chrome ${chrome}`;
  const firefox = pick(/Firefox\/([\d.]+)/);
  if (firefox) return `Firefox ${firefox}`;
  const safari = pick(/Version\/([\d.]+).*Safari/);
  return safari ? `Safari ${safari}` : t('Không rõ');
}

function osName(native: NativeInfo | null): string {
  if (native) {
    const names: Record<string, string> = { windows: 'Windows', macos: 'macOS', linux: 'Linux', android: 'Android', ios: 'iOS' };
    return names[native.os] ?? native.os;
  }
  const ua = navigator.userAgent;
  if (/Windows/.test(ua)) return 'Windows';
  if (/Mac OS X/.test(ua)) return 'macOS';
  if (/Android/.test(ua)) return 'Android';
  if (/Linux/.test(ua)) return 'Linux';
  return t('Không rõ');
}

const fmtBytes = (n: number) => (n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);
const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
};

/** Mục "Thông tin & cập nhật" trong bảng cài đặt. */
export function AboutSettings({ updates }: { updates: UpdateManager }) {
  const [core, setCore] = useState<string | null>(null);
  const [native, setNative] = useState<NativeInfo | null>(null);
  const [state, setState] = useState<UpdateState>(updates.state);
  const [auto, setAuto] = useState(updates.autoCheck);
  const [licensesOpen, setLicensesOpen] = useState(false);
  const [stats, setStats] = useState(analyticsEnabled);

  useEffect(() => {
    loadCore()
      .then((c) => setCore(c.core_version()))
      .catch(() => setCore(null));
    nativeInfo()
      .then(setNative)
      .catch(() => setNative(null));
  }, []);

  useEffect(
    () =>
      updates.onChange(() => {
        setState(updates.state);
        setAuto(updates.autoCheck);
      }),
    [updates],
  );

  const rows: [string, string][] = [
    [t('Phiên bản'), __APP_VERSION__ + (import.meta.env.DEV ? ' (dev)' : '')],
    [t('Ngày build'), fmtDate(__BUILD_TIME__)],
    [t('Nền tảng'), platformName],
    ['piano-core', core ? `${core} (WebAssembly)` : '—'],
    ...(native ? ([[t('Lõi native'), `Rust ${native.version}`]] as [string, string][]) : []),
    [t('Hệ điều hành'), osName(native)],
    ['Engine', engineName()],
  ];

  return (
    <div className="about">
      <div className="about-brand">
        <span className="about-name">PiEm</span>
        <span className="about-tag">Piano simulator 3D</span>
      </div>
      <dl className="about-info">
        {rows.map(([k, v]) => (
          <div key={k} className="about-row">
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>

      <div className="update-box" data-status={state.status}>
        <UpdateStatusLine state={state} kind={updates.kind} />
        {state.status === 'downloading' && state.progress && (
          <div className="progress" aria-label={t('Tiến độ tải')}>
            <div
              className="progress-fill"
              style={{
                width: state.progress.total ? `${(100 * state.progress.downloaded) / state.progress.total}%` : '30%',
              }}
            />
          </div>
        )}
        {state.info?.notes && ['available', 'downloading', 'ready'].includes(state.status) && (
          <pre className="update-notes">{state.info.notes}</pre>
        )}
        {state.error && <div className="update-error">{state.error}</div>}
        <div className="update-actions">
          <UpdateActions updates={updates} state={state} />
        </div>
      </div>

      <Toggle
        checked={auto}
        onChange={(on) => updates.setAutoCheck(on)}
        label={t('Tự kiểm tra cập nhật khi mở ứng dụng')}
        hint={updates.kind === 'web' ? t('Báo khi có bản web mới') : t('Chỉ kiểm tra và báo; tải về và cài khi bạn đồng ý')}
      />

      {analyticsAvailable() && (
        <Toggle
          checked={stats}
          onChange={(on) => {
            setAnalyticsEnabled(on);
            setStats(on);
          }}
          label={t('Gửi thống kê sử dụng ẩn danh')}
          hint={t('Chỉ gồm sự kiện như mở app, học xong bài, mua gói — không có email, tên hay nội dung bài của bạn. Giúp PiEm biết tính năng nào hữu ích.')}
        />
      )}

      <details className="about-credits">
        <summary>{t('Ghi công & giấy phép')}</summary>
        <ul>
          <li>{t('Tiếng đàn: Salamander Grand Piano — Alexander Holm (CC-BY 3.0)')}</li>
          <li>{t('Tiếng nhạc cụ bè đệm: FluidR3_GM — Frank Wen, bản mp3 MIDI.js Soundfonts của Benjamin Gleitzman (CC-BY 3.0)')}</li>
          <li>{t('Mô hình bàn tay: WebXR Input Profiles generic hand — Amazon (MIT)')}</li>
          <li>
            {t('Nhận dạng PDF: Audiveris (AGPL-3.0), chạy như chương trình riêng')} ·{' '}
            <a href={AUDIVERIS_SOURCE_URL} target="_blank" rel="noreferrer" style={{ color: 'inherit' }}>
              {t('Mã nguồn Audiveris')}
            </a>
            <br />
            {t('Audiveris không nằm trong bộ cài PiEm: bản desktop dùng Audiveris bạn tự cài, bản web gửi tệp tới máy chủ PiEm chạy Audiveris không sửa đổi.')}
          </li>
          <li>{t('Hiển thị bản nhạc: OpenSheetMusicDisplay (BSD-3-Clause) · 3D: three.js (MIT)')}</li>
        </ul>
      </details>

      <details className="about-credits" onToggle={(e) => setLicensesOpen(e.currentTarget.open)}>
        <summary>{t('Giấy phép bên thứ ba')}</summary>
        {licensesOpen && (
          <div style={{ marginTop: 8 }}>
            <ThirdPartyLicenses />
          </div>
        )}
      </details>

      <details className="about-credits">
        <summary>{t('Điều khoản & quyền riêng tư')}</summary>
        <div style={{ marginTop: 8 }}>
          <div style={{ marginBottom: 6 }}>{t('PiEm là phần mềm độc quyền, phát hành kèm Thoả thuận cấp phép người dùng cuối (EULA).')}</div>
          <LegalLinks />
        </div>
      </details>
    </div>
  );
}

function UpdateStatusLine({ state, kind }: { state: UpdateState; kind: UpdateKind }) {
  const v = state.info?.version;
  switch (state.status) {
    case 'unconfigured':
      return (
        <div className="update-status">
          {kind === 'android'
            ? t('Bản Android này chưa tự cập nhật được — cài file APK mới từ trang phát hành.')
            : kind === 'desktop' && isStoreBuild()
              ? t('Bản Microsoft Store — app được cập nhật tự động qua Microsoft Store.')
              : kind === 'desktop'
                ? t('Chưa cấu hình máy chủ cập nhật (plugins.updater.endpoints trong tauri.conf.json).')
              : t('Bản dev — chỉ bản build mới kiểm tra cập nhật.')}
        </div>
      );
    case 'checking':
      return <div className="update-status">{t('Đang kiểm tra…')}</div>;
    case 'uptodate':
      return <div className="update-status ok">{t('✓ Đang dùng bản mới nhất.')}</div>;
    case 'available':
      return (
        <div className="update-status new">
          {t('Có bản mới')} <b>{v}</b>
          {state.info?.date ? ` · ${fmtDate(state.info.date)}` : ''}
        </div>
      );
    case 'downloading': {
      const p = state.progress;
      const pct = p?.total ? ` ${Math.round((100 * p.downloaded) / p.total)}%` : '';
      return (
        <div className="update-status new">
          {t('Đang tải bản {v}…', { v: v ?? '' })}
          {pct} {p ? `(${fmtBytes(p.downloaded)}${p.total ? ` / ${fmtBytes(p.total)}` : ''})` : ''}
        </div>
      );
    }
    case 'ready':
      return (
        <div className="update-status new">
          {kind === 'android' ? t('Đã tải và kiểm tra mã băm, chữ ký bản') : t('Đã tải và kiểm tra chữ ký bản')} <b>{v}</b>{' '}
          {t('— sẵn sàng cài.')}
        </div>
      );
    case 'installing':
      return <div className="update-status new">{t('Đang cài… ứng dụng sẽ tự mở lại.')}</div>;
    case 'error':
      return <div className="update-status">{t('Không kiểm tra được.')}</div>;
    default:
      return <div className="update-status">{t('Chưa kiểm tra cập nhật.')}</div>;
  }
}

/** Nút xác nhận chỉ bấm được sau chừng này (ms) — nhấp đúp nhầm không cài được. */
const CONFIRM_ARM_MS = 700;

function UpdateActions({ updates, state }: { updates: UpdateManager; state: UpdateState }) {
  const blur = (e: { currentTarget: HTMLElement }) => e.currentTarget.blur();
  const s = state.status;
  const [confirming, setConfirming] = useState(false);
  const [armed, setArmed] = useState(false);

  // Rời trạng thái "sẵn sàng cài" → bỏ bước xác nhận.
  useEffect(() => {
    if (s !== 'ready') setConfirming(false);
  }, [s]);
  useEffect(() => {
    if (!confirming) return setArmed(false);
    const t = window.setTimeout(() => setArmed(true), CONFIRM_ARM_MS);
    return () => window.clearTimeout(t);
  }, [confirming]);

  // Mỗi trạng thái một `key` riêng: React không dùng lại cùng nút khi trạng thái đổi.
  if (s === 'available' && updates.kind === 'web') {
    return (
      <button key="web-reload" type="button" className="btn primary" onClick={(e) => (blur(e), void updates.download().then(() => updates.install()))}>
        {t('Tải lại để cập nhật')}
      </button>
    );
  }
  if (s === 'available') {
    return (
      <button key="download" type="button" className="btn primary" onClick={(e) => (blur(e), void updates.download())}>
        {t('Tải bản {v}', { v: state.info?.version ?? '' })}
      </button>
    );
  }
  if (s === 'ready' && !confirming) {
    return (
      <button key="install" type="button" className="btn primary" onClick={(e) => (blur(e), setConfirming(true))}>
        {t('Cài đặt bản {v}…', { v: state.info?.version ?? '' })}
      </button>
    );
  }
  if (s === 'ready') {
    return (
      <div key="confirm" className="update-confirm" role="alertdialog" aria-label={t('Xác nhận cài đặt')}>
        <span>
          {updates.kind === 'android'
            ? t('Android sẽ mở trình cài đặt — bấm Cài đặt / Cập nhật để lên bản {v}.', { v: state.info?.version ?? '' })
            : t('Ứng dụng sẽ đóng để cài bản {v} rồi tự mở lại.', { v: state.info?.version ?? '' })}
        </span>
        <div className="update-actions">
          <button
            type="button"
            className="btn primary"
            disabled={!armed}
            onClick={(e) => (blur(e), void updates.install())}
          >
            {t('Cài ngay')}
          </button>
          <button type="button" className="btn" onClick={(e) => (blur(e), setConfirming(false))}>
            {t('Để sau')}
          </button>
        </div>
      </div>
    );
  }
  const busy = s === 'checking' || s === 'downloading' || s === 'installing';
  return (
    <button key="check" type="button" className="btn" disabled={busy} onClick={(e) => (blur(e), void updates.check())}>
      ↻ {t('Kiểm tra cập nhật')}
    </button>
  );
}
