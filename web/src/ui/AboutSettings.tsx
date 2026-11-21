import { useEffect, useState } from 'react';
import { loadCore } from '../core';
import { nativeInfo, platformName, type NativeInfo } from '../platform';
import type { UpdateKind, UpdateManager, UpdateState } from '../platform/updater';
import { Toggle } from './MidiPanel';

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
  return safari ? `Safari ${safari}` : 'Không rõ';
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
  return 'Không rõ';
}

const fmtBytes = (n: number) => (n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);
const fmtDate = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('vi-VN', { dateStyle: 'medium', timeStyle: 'short' });
};

/** Mục "Thông tin & cập nhật" trong bảng cài đặt. */
export function AboutSettings({ updates }: { updates: UpdateManager }) {
  const [core, setCore] = useState<string | null>(null);
  const [native, setNative] = useState<NativeInfo | null>(null);
  const [state, setState] = useState<UpdateState>(updates.state);
  const [auto, setAuto] = useState(updates.autoCheck);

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
    ['Phiên bản', __APP_VERSION__ + (import.meta.env.DEV ? ' (dev)' : '')],
    ['Ngày build', fmtDate(__BUILD_TIME__)],
    ['Nền tảng', platformName],
    ['piano-core', core ? `${core} (WebAssembly)` : '—'],
    ...(native ? ([['Lõi native', `Rust ${native.version}`]] as [string, string][]) : []),
    ['Hệ điều hành', osName(native)],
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
          <div className="progress" aria-label="Tiến độ tải">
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
        label="Tự kiểm tra cập nhật khi mở ứng dụng"
        hint={updates.kind === 'web' ? 'Báo khi có bản web mới' : 'Chỉ kiểm tra và báo; tải về và cài khi bạn đồng ý'}
      />

      <details className="about-credits">
        <summary>Ghi công & giấy phép</summary>
        <ul>
          <li>Tiếng đàn: Salamander Grand Piano — Alexander Holm (CC-BY 3.0)</li>
          <li>Mô hình bàn tay: WebXR Input Profiles generic hand — Amazon (MIT)</li>
          <li>Nhận dạng PDF: Audiveris (AGPL-3.0), chạy như chương trình riêng</li>
          <li>Hiển thị bản nhạc: OpenSheetMusicDisplay (BSD-3-Clause) · 3D: three.js (MIT)</li>
        </ul>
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
            ? 'Bản Android này chưa tự cập nhật được — cài file APK mới từ trang phát hành.'
            : kind === 'desktop'
              ? 'Chưa cấu hình máy chủ cập nhật (plugins.updater.endpoints trong tauri.conf.json).'
              : 'Bản dev — chỉ bản build mới kiểm tra cập nhật.'}
        </div>
      );
    case 'checking':
      return <div className="update-status">Đang kiểm tra…</div>;
    case 'uptodate':
      return <div className="update-status ok">✓ Đang dùng bản mới nhất.</div>;
    case 'available':
      return (
        <div className="update-status new">
          Có bản mới <b>{v}</b>
          {state.info?.date ? ` · ${fmtDate(state.info.date)}` : ''}
        </div>
      );
    case 'downloading': {
      const p = state.progress;
      const pct = p?.total ? ` ${Math.round((100 * p.downloaded) / p.total)}%` : '';
      return (
        <div className="update-status new">
          Đang tải bản {v}…{pct} {p ? `(${fmtBytes(p.downloaded)}${p.total ? ` / ${fmtBytes(p.total)}` : ''})` : ''}
        </div>
      );
    }
    case 'ready':
      return (
        <div className="update-status new">
          Đã tải và kiểm tra {kind === 'android' ? 'mã băm, chữ ký' : 'chữ ký'} bản <b>{v}</b> — sẵn sàng cài.
        </div>
      );
    case 'installing':
      return <div className="update-status new">Đang cài… ứng dụng sẽ tự mở lại.</div>;
    case 'error':
      return <div className="update-status">Không kiểm tra được.</div>;
    default:
      return <div className="update-status">Chưa kiểm tra cập nhật.</div>;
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
        Tải lại để cập nhật
      </button>
    );
  }
  if (s === 'available') {
    return (
      <button key="download" type="button" className="btn primary" onClick={(e) => (blur(e), void updates.download())}>
        Tải bản {state.info?.version}
      </button>
    );
  }
  if (s === 'ready' && !confirming) {
    return (
      <button key="install" type="button" className="btn primary" onClick={(e) => (blur(e), setConfirming(true))}>
        Cài đặt bản {state.info?.version}…
      </button>
    );
  }
  if (s === 'ready') {
    return (
      <div key="confirm" className="update-confirm" role="alertdialog" aria-label="Xác nhận cài đặt">
        <span>
          {updates.kind === 'android'
            ? `Android sẽ mở trình cài đặt — bấm Cài đặt / Cập nhật để lên bản ${state.info?.version}.`
            : `Ứng dụng sẽ đóng để cài bản ${state.info?.version} rồi tự mở lại.`}
        </span>
        <div className="update-actions">
          <button
            type="button"
            className="btn primary"
            disabled={!armed}
            onClick={(e) => (blur(e), void updates.install())}
          >
            Cài ngay
          </button>
          <button type="button" className="btn" onClick={(e) => (blur(e), setConfirming(false))}>
            Để sau
          </button>
        </div>
      </div>
    );
  }
  const busy = s === 'checking' || s === 'downloading' || s === 'installing';
  return (
    <button key="check" type="button" className="btn" disabled={busy} onClick={(e) => (blur(e), void updates.check())}>
      ↻ Kiểm tra cập nhật
    </button>
  );
}
