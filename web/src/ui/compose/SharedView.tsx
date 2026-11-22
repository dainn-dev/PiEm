// Màn hình mở bài qua link chia sẻ `https://<host>/s/<mã>` (bản web, E7): tải /api/s/:code (không cần đăng nhập),
// hiện tên / tác giả, đưa cho App một Composition chỉ-xem (onOpen) để xem / nghe / luyện, cho tải tệp nếu chủ bài cho
// phép, và "Lưu bản sao để sửa" (cần đăng nhập → bài mới, id mới, trong "Bài của tôi").
//
// App lúc khởi động: `const code = getShareCodeFromLocation(); if (code) <SharedView code={code} onOpen={…} />`.

import { useEffect, useRef, useState } from 'react';
import { getShared, isApiError, shareCodeFromLocation, submitReport, type SharedPiece } from '../../account/api';
import { useSession } from '../../account/session';
import { compositionToMidi, compositionToMusicXml } from '../../core/compose';
import { compositionId } from '../../compose/ids';
import { normalizeComposition } from '../../compose/model';
import { exportPiem, openComposeStore, piemFileName } from '../../compose/storage';
import { getComposeSync, startComposeSync } from '../../compose/sync';
import type { Composition } from '../../compose/types';
import { t } from '../../i18n';
import { accountErrorText, SignInForm } from '../AccountPanel';

/**
 * Mã chia sẻ của trang hiện tại: đường dẫn `/s/<mã>` (link chia sẻ), hoặc `?s=<mã>` (dự phòng cho máy chủ tĩnh không
 * trả index.html cho /s/…). null nếu không phải trang chia sẻ.
 */
export function getShareCodeFromLocation(loc: Pick<Location, 'pathname' | 'search'> = window.location): string | null {
  const fromPath = shareCodeFromLocation(loc);
  if (fromPath) return fromPath;
  const q = new URLSearchParams(loc.search).get('s');
  return q && /^[A-Za-z0-9_-]{8,64}$/.test(q) ? q : null;
}

/** Rời trang chia sẻ: đổi URL về `/` (không tải lại trang) để lần tải lại sau không mở lại link. */
export function clearShareLocation(): void {
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('s');
    const path = shareCodeFromLocation(url) ? '/' : url.pathname;
    history.replaceState(history.state, '', path + url.search + url.hash);
  } catch {
    // bỏ qua
  }
}

export interface SharedOpenInfo {
  readOnly: true;
  allowDownload: boolean;
  /** Mã link (để App hiện / tải lại). */
  code: string;
  title: string;
  composer: string | null;
  mode: SharedPiece['mode'];
}

export interface SharedViewProps {
  code: string;
  /** Đưa bài chỉ-xem cho App (mở trong trình soạn ở chế độ chỉ đọc / chế độ luyện). Gọi một lần khi tải xong (autoOpen) hoặc khi bấm "Xem & nghe". */
  onOpen: (composition: Composition, info: SharedOpenInfo) => void;
  /** Đã lưu bản sao (bài mới trên máy, sẽ được đồng bộ) → App mở bài này để sửa. */
  onCopySaved?: (copy: Composition) => void;
  /** Đóng màn hình chia sẻ (về app bình thường). SharedView tự gọi clearShareLocation() trước. */
  onClose?: () => void;
  /** Gọi onOpen ngay khi tải xong (mặc định true); false = chờ người dùng bấm "Xem & nghe". */
  autoOpen?: boolean;
}

function download(blob: Blob, name: string): void {
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

const barStyle = {
  position: 'absolute',
  top: 'calc(var(--safe-top, 0px) + 10px)',
  left: '50%',
  transform: 'translateX(-50%)',
  zIndex: 25,
  width: 'min(560px, calc(100% - 32px))',
  boxSizing: 'border-box',
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  padding: '10px 14px',
  background: 'rgba(24, 25, 30, 0.94)',
  border: '1px solid var(--border-strong)',
  borderRadius: 12,
  boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4)',
} as const;

export function SharedView({ code, onOpen, onCopySaved, onClose, autoOpen = true }: SharedViewProps) {
  const session = useSession();
  const [piece, setPiece] = useState<SharedPiece | null>(null);
  const [comp, setComp] = useState<Composition | null>(null);
  const [error, setError] = useState<{ gone: boolean; text: string } | null>(null);
  const [opened, setOpened] = useState(false);
  const [wantCopy, setWantCopy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [reporting, setReporting] = useState(false);
  const [reportReason, setReportReason] = useState('Vi phạm bản quyền');
  const [reportDetails, setReportDetails] = useState('');
  const openRef = useRef(onOpen);
  openRef.current = onOpen;

  const handleSendReport = async () => {
    if (!reportReason.trim()) return;
    setBusy(true);
    try {
      const res = await submitReport(code, reportReason, reportDetails.trim() || undefined);
      setMsg({ text: res.message, ok: true });
      setReporting(false);
      setReportDetails('');
    } catch (e: any) {
      setMsg({ text: e?.message ?? t('Lỗi khi gửi báo cáo'), ok: false });
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const ctl = new AbortController();
    setPiece(null);
    setComp(null);
    setError(null);
    setOpened(false);
    getShared(code, { signal: ctl.signal })
      .then((p) => {
        const c = normalizeComposition(p.data);
        setPiece(p);
        setComp(c);
        if (autoOpen) {
          setOpened(true);
          openRef.current(c, { readOnly: true, allowDownload: p.allowDownload, code, title: p.title, composer: p.composer, mode: p.mode });
        }
      })
      .catch((e: unknown) => {
        if (ctl.signal.aborted) return;
        if (isApiError(e) && e.status === 404) setError({ gone: true, text: t('Link này không còn — chủ bài đã tắt link hoặc xoá bài.') });
        else setError({ gone: false, text: accountErrorText(e) });
      });
    return () => ctl.abort();
  }, [code, autoOpen]);

  const close = () => {
    clearShareLocation();
    onClose?.();
  };

  const open = () => {
    if (!comp || !piece) return;
    setOpened(true);
    onOpen(comp, { readOnly: true, allowDownload: piece.allowDownload, code, title: piece.title, composer: piece.composer, mode: piece.mode });
  };

  const saveCopy = async () => {
    if (!comp) return;
    setBusy(true);
    setMsg(null);
    try {
      const now = Date.now();
      const copy: Composition = { ...structuredClone(comp), id: compositionId(), created: now, modified: now };
      const store = await openComposeStore();
      await store.put(copy, { dirty: true });
      (getComposeSync() ?? startComposeSync()).notifyLocalChange(copy.id);
      setMsg({ text: t('Đã lưu bản sao vào "Bài của tôi".'), ok: true });
      setWantCopy(false);
      onCopySaved?.(copy);
    } catch (e) {
      setMsg({ text: accountErrorText(e), ok: false });
    } finally {
      setBusy(false);
    }
  };

  // Đăng nhập xong trong lúc đang muốn lưu bản sao → lưu luôn.
  useEffect(() => {
    if (wantCopy && session.status === 'signedIn' && !busy) void saveCopy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantCopy, session.status]);

  const dl = async (kind: 'piem' | 'mid' | 'xml') => {
    if (!comp) return;
    try {
      const base = piemFileName(comp).replace(/\.piem$/, '');
      if (kind === 'piem') download(await exportPiem(comp), piemFileName(comp));
      else if (kind === 'mid') download(new Blob([(await compositionToMidi(comp)) as BlobPart], { type: 'audio/midi' }), base + '.mid');
      else download(new Blob([await compositionToMusicXml(comp)], { type: 'application/vnd.recordare.musicxml+xml' }), base + '.musicxml');
    } catch (e) {
      setMsg({ text: accountErrorText(e), ok: false });
    }
  };

  if (error) {
    return (
      <div className="modal-backdrop">
        <div className="modal" role="dialog" aria-modal="true" aria-label={t('Bài được chia sẻ')}>
          <div className="modal-title">{error.gone ? t('Link không còn') : t('Không mở được link')}</div>
          <p className="settings-note">{error.text}</p>
          <div className="modal-actions">
            <button type="button" className="btn active" onClick={close}>
              {t('Mở PiEm')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!piece || !comp) {
    return (
      <div className="modal-backdrop">
        <div className="modal" role="status">
          <div className="modal-title">{t('Đang mở bài được chia sẻ…')}</div>
        </div>
      </div>
    );
  }

  const body = (
    <>
      <div>
        <div className="modal-title" style={{ fontSize: opened ? 14 : undefined }}>
          {piece.title || t('Bài không tên')}
        </div>
        <div className="modal-sub">
          {[piece.composer, t('Chỉ xem'), piece.mode === 'snapshot' ? t('Bản chụp') : t('Bản mới nhất')].filter(Boolean).join(' · ')}
        </div>
      </div>
      <div className="progress-actions">
        {!opened && (
          <button type="button" className="btn active" onClick={open}>
            {t('Xem & nghe')}
          </button>
        )}
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => (session.status === 'signedIn' ? void saveCopy() : setWantCopy((w) => !w))}
        >
          {t('Lưu bản sao để sửa')}
        </button>
        {piece.allowDownload && (
          <>
            <button type="button" className="btn tiny" onClick={() => void dl('piem')}>
              .piem
            </button>
            <button type="button" className="btn tiny" onClick={() => void dl('mid')}>
              MIDI
            </button>
            <button type="button" className="btn tiny" onClick={() => void dl('xml')}>
              MusicXML
            </button>
          </>
        )}
        <button
          type="button"
          className="btn tiny ghost"
          onClick={() => setReporting((r) => !r)}
          title={t('Báo cáo nội dung vi phạm')}
          style={{ opacity: 0.7 }}
        >
          🚩
        </button>
        {onClose && (
          <button type="button" className="btn tiny" onClick={close} title={t('Về PiEm')}>
            ✕
          </button>
        )}
      </div>
      {reporting && (
        <div style={{ padding: '10px 12px', background: 'rgba(255, 255, 255, 0.04)', borderRadius: 8, border: '1px solid rgba(255,255,255,0.1)', display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
          <b style={{ color: '#f87171' }}>{t('Báo cáo nội dung vi phạm')}</b>
          <select
            value={reportReason}
            onChange={(e) => setReportReason(e.target.value)}
            style={{ padding: '4px 8px', borderRadius: 6, background: '#1c1e28', border: '1px solid rgba(255,255,255,0.15)', color: '#fff', fontSize: 13 }}
          >
            <option value="Vi phạm bản quyền">{t('Vi phạm bản quyền')}</option>
            <option value="Nội dung phản cảm">{t('Nội dung phản cảm')}</option>
            <option value="Spam / Quảng cáo">{t('Spam / Quảng cáo')}</option>
            <option value="Khác">{t('Khác')}</option>
          </select>
          <input
            type="text"
            className="input"
            placeholder={t('Chi tiết thêm (tuỳ chọn)…')}
            value={reportDetails}
            onChange={(e) => setReportDetails(e.target.value)}
            style={{ padding: '4px 8px', fontSize: 13 }}
          />
          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
            <button type="button" className="btn tiny ghost" onClick={() => setReporting(false)}>
              {t('Huỷ')}
            </button>
            <button type="button" className="lib-btn tiny primary" disabled={busy} onClick={() => void handleSendReport()}>
              {t('Gửi báo cáo')}
            </button>
          </div>
        </div>
      )}
      {wantCopy && session.status !== 'signedIn' && (
        <>
          <p className="settings-note">{t('Đăng nhập để lưu bản sao vào "Bài của tôi" và sửa trên mọi máy.')}</p>
          <SignInForm compact />
        </>
      )}
      {msg && <p className={`progress-msg${msg.ok ? ' ok' : ' bad'}`}>{msg.text}</p>}
    </>
  );

  if (opened) {
    return (
      <div style={barStyle} role="region" aria-label={t('Bài được chia sẻ')}>
        {body}
      </div>
    );
  }
  return (
    <div className="modal-backdrop">
      <div className="modal" role="dialog" aria-modal="true" aria-label={t('Bài được chia sẻ')}>
        {body}
      </div>
    </div>
  );
}
