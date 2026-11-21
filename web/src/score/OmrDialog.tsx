import { useEffect, useState } from 'react';
import type { OmrProgress } from '../platform/omrTypes';
import { useModalKeys } from './useModalKeys';
import { t } from '../i18n';

export type OmrUiState =
  | { phase: 'checking'; fileName: string }
  | { phase: 'unavailable'; fileName: string; reason: string; advice: string[] }
  | { phase: 'running'; fileName: string; startedAt: number; progress: OmrProgress | null; engine?: string }
  | { phase: 'parsing'; fileName: string; startedAt: number; engine?: string };

const stageLabel = (s: OmrProgress['stage']): string =>
  s === 'queued'
    ? t('Đang chờ')
    : s === 'loading'
      ? t('Đang đọc file')
      : s === 'recognizing'
        ? t('Đang nhận dạng')
        : s === 'exporting'
          ? t('Đang xuất MusicXML')
          : t('Xong');

/** Hộp thoại OMR: kiểm tra Audiveris/server, tiến độ nhận dạng (Huỷ được), hoặc hướng dẫn khi không dùng được. */
export function OmrDialog({ state, onCancel }: { state: OmrUiState; onCancel: () => void }) {
  useModalKeys(onCancel);
  const [now, setNow] = useState(() => performance.now());
  const running = state.phase === 'running' || state.phase === 'parsing';

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(performance.now()), 250);
    return () => window.clearInterval(id);
  }, [running]);

  const elapsed = running ? Math.max(0, (now - state.startedAt) / 1000) : 0;
  const progress = state.phase === 'running' ? state.progress : null;
  const fraction = state.phase === 'parsing' ? 1 : progress?.fraction;
  const message =
    state.phase === 'checking'
      ? t('Đang kiểm tra công cụ nhận dạng…')
      : state.phase === 'parsing'
        ? t('Đang đọc bản MusicXML…')
        : state.phase === 'running'
          ? (progress?.message ?? t('Đang gửi bản nhạc…'))
          : '';

  return (
    <div className="modal-backdrop">
      <div className="modal omr" role="dialog" aria-label={t('Nhận dạng bản nhạc')}>
        <div className="modal-head">
          <div className="modal-title">{t('Nhận dạng bản nhạc')}</div>
          <div className="modal-sub" title={state.fileName}>
            {state.fileName}
            {'engine' in state && state.engine ? ` · ${state.engine}` : ''}
          </div>
        </div>

        {state.phase === 'unavailable' ? (
          <div className="omr-unavailable">
            <div className="omr-reason">{state.reason}</div>
            <ul className="omr-advice">
              {state.advice.map((a, i) => (
                <li key={i}>{a}</li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="omr-progress">
            <div className="omr-stage">
              {progress && <span className="omr-stage-tag">{stageLabel(progress.stage)}</span>}
              <span className="omr-msg">{message}</span>
              {running && <span className="omr-time">{Math.floor(elapsed)} s</span>}
            </div>
            <div className={`progress${fraction === undefined ? ' indeterminate' : ''}`}>
              <div
                className="progress-fill"
                style={fraction === undefined ? undefined : { width: `${Math.round(Math.min(1, fraction) * 100)}%` }}
              />
            </div>
            <div className="omr-hint">
              {t('Thường mất 15–30 giây cho mỗi 1–2 trang. Bản xuất từ phần mềm nhận tốt nhất; ảnh chụp dễ sai.')}
            </div>
          </div>
        )}

        <div className="modal-actions">
          <button type="button" className="btn" onClick={onCancel}>
            {state.phase === 'unavailable' ? t('Đóng') : t('Huỷ')}
          </button>
        </div>
      </div>
    </div>
  );
}
