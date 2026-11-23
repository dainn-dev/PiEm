import { useMemo, useState } from 'react';
import type { Song, SongWarning } from '../core/song';
import { formatTime } from '../ui/format';
import { OriginalView } from './OriginalView';
import { ScorePane, type MeasureFocus } from './ScorePane';
import { useModalKeys } from './useModalKeys';
import { t, fmtInt } from '../i18n';

/** Kết quả OMR giữ trong bộ nhớ: bản gốc + .mxl + bài đã đọc, để mở lại màn hình kiểm tra bất cứ lúc nào. */
export interface ReviewData {
  /** File PDF/ảnh gốc (null nếu mở thẳng từ .mxl qua hook dev mà không kèm bản gốc). */
  original: File | null;
  mxl: Uint8Array;
  /** Tên file .mxl, vd "bai-hat.mxl". */
  mxlName: string;
  song: Song;
  /** MusicXML đã giải nén, cho OSMD. */
  xml: string;
  /** Kết quả lấy từ cache OMR. */
  cached?: boolean;
  /** Thời gian nhận dạng (giây). */
  elapsed?: number;
}

interface ReviewScreenProps {
  data: ReviewData;
  /** Bài này đang được nạp trong player (mở lại từ giao diện chính). */
  isCurrent: boolean;
  onUse: () => void;
  onClose: () => void;
  /** Mở .mxl bằng MuseScore; trả về đường dẫn file đã ghi (desktop) hoặc null (web: đã tải về). */
  onEdit: () => Promise<string | null>;
}

const kindLabel = (k: SongWarning['kind']): string =>
  k === 'measure-count'
    ? t('Số ô nhịp')
    : k === 'measure-duration'
      ? t('Độ dài ô nhịp')
      : k === 'no-piano-part'
        ? t('Part piano')
        : k === 'octave-shift'
          ? t('8va / 8vb')
          : k === 'hand-crossing'
            ? t('Khoá nhạc')
            : k === 'measure-width'
              ? t('Số chỉ nhịp')
              : k === 'hand-span'
                ? t('Hợp âm')
                : t('Khác');

/**
 * Màn hình kiểm tra kết quả OMR, phủ cả cửa sổ: trái là bản gốc (pdf.js / ảnh), phải là bản nhận dạng (OSMD).
 * Thanh trên: tóm tắt bài, danh sách cảnh báo (bấm để tới ô nhịp), Dùng bài này / Mở bằng MuseScore / Huỷ.
 */
export function ReviewScreen({ data, isCurrent, onUse, onClose, onEdit }: ReviewScreenProps) {
  const { song } = data;
  const [focus, setFocus] = useState<MeasureFocus | null>(null);
  const [editing, setEditing] = useState<'idle' | 'opening' | 'opened'>('idle');
  const [editPath, setEditPath] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [showWarnings, setShowWarnings] = useState(true);
  useModalKeys(onClose);

  const summary = useMemo(() => summarize(song), [song]);
  const warnings = song.warnings ?? [];
  const labelOf = (scoreIndex: number) =>
    song.measures?.find((m) => m.scoreIndex === scoreIndex)?.number ?? String(scoreIndex + 1);

  const edit = async () => {
    setEditing('opening');
    setEditError(null);
    try {
      setEditPath(await onEdit());
      setEditing('opened');
    } catch (err) {
      setEditing('idle');
      setEditError(t('Không mở được MuseScore: {e}', { e: err instanceof Error ? err.message : String(err) }));
    }
  };

  return (
    <div className="review" role="dialog" aria-label={t('Kiểm tra bản nhận dạng')}>
      <header className="review-bar">
        <div className="review-summary">
          <div className="review-title" title={song.name}>
            {song.name}
          </div>
          <div className="review-facts">
            <Fact label={t('Ô nhịp')} value={summary.measures} />
            <Fact label="Note" value={fmtInt(song.notes.length)} />
            <Fact label={t('Tay trái')} value={summary.left} kind="hand-l" />
            <Fact label={t('Tay phải')} value={summary.right} kind="hand-r" />
            <Fact label={t('Số ngón')} value={summary.fingers} />
            <Fact label={t('Thời lượng')} value={formatTime(song.duration)} />
            {summary.parts && <Fact label="Part" value={summary.parts} />}
            {data.elapsed !== undefined && (
              <Fact label="OMR" value={data.cached ? t('từ cache') : `${Math.round(data.elapsed)} s`} />
            )}
          </div>
        </div>
        <div className="review-actions">
          <button
            type="button"
            className="btn"
            onClick={() => void edit()}
            disabled={editing === 'opening'}
            title={t('Sửa lỗi nhận dạng trong MuseScore, lưu lại rồi mở file .mxl bằng nút Mở bài')}
          >
            {editing === 'opening' ? t('Đang mở…') : t('Mở bằng MuseScore để sửa')}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            {isCurrent ? t('Đóng') : t('Huỷ')}
          </button>
          {!isCurrent && (
            <button type="button" className="btn primary" onClick={onUse}>
              {t('Dùng bài này')}
            </button>
          )}
        </div>
      </header>

      {(editing === 'opened' || editError) && (
        <div className={`review-note${editError ? ' error' : ''}`}>
          {editError ?? (
            <>
              {t('Sửa xong, lưu và mở lại file .mxl bằng')} <b>{t('Mở bài')}</b>.
              {editPath ? (
                <>
                  {' '}
                  {t('File:')} <code>{editPath}</code>
                </>
              ) : (
                t(' (File .mxl đã được tải về máy.)')
              )}
            </>
          )}
        </div>
      )}

      {warnings.length > 0 ? (
        <div className={`review-warnings${showWarnings ? '' : ' collapsed'}`}>
          <button type="button" className="review-warn-head" onClick={() => setShowWarnings((v) => !v)}>
            <span className="warn-icon">!</span>{' '}
            {t('{n} cảnh báo — bản nhận dạng có thể sai, so với bản gốc trước khi luyện', { n: warnings.length })}{' '}
            <span className="caret">{showWarnings ? '▴' : '▾'}</span>
          </button>
          {showWarnings && (
            <ul className="review-warn-list">
              {warnings.map((w, i) => {
                const clickable = w.scoreIndex !== undefined;
                return (
                  <li key={i}>
                    <button
                      type="button"
                      className={`warn-item${clickable ? ' link' : ''}${focus && focus.scoreIndex === w.scoreIndex ? ' active' : ''}`}
                      disabled={!clickable}
                      title={clickable ? t('Tới ô nhịp này trong bản nhận dạng') : undefined}
                      onClick={() =>
                        clickable && setFocus((f) => ({ scoreIndex: w.scoreIndex!, seq: (f?.seq ?? 0) + 1 }))
                      }
                    >
                      <span className="warn-kind">{kindLabel(w.kind)}</span>
                      {w.scoreIndex !== undefined && <span className="warn-measure">{t('Ô {n}', { n: labelOf(w.scoreIndex) })}</span>}
                      {w.part && <span className="warn-part">{w.part}</span>}
                      <span className="warn-msg">{w.message}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : (
        <div className="review-note ok">{t('Không phát hiện lỗi rõ ràng. Vẫn nên so nhanh với bản gốc.')}</div>
      )}

      <div className="review-body">
        <OriginalView file={data.original} />
        <ScorePane xml={data.xml} title={data.mxlName} focus={focus} />
      </div>
    </div>
  );
}

function Fact({ label, value, kind }: { label: string; value: string | number; kind?: string }) {
  return (
    <span className={`fact${kind ? ` ${kind}` : ''}`}>
      <span className="fact-label">{label}</span> <b>{value}</b>
    </span>
  );
}

function summarize(song: Song) {
  let left = 0;
  let right = 0;
  let fingers = 0;
  for (const n of song.notes) {
    if (n.hand === 'L') left++;
    else right++;
    if (n.finger) fingers++;
  }
  const measures = song.measures ?? [];
  const scoreCount = new Set(measures.map((m) => m.scoreIndex)).size;
  const measureText =
    measures.length === 0
      ? '—'
      : measures.length === scoreCount
        ? String(scoreCount)
        : t('{n} (phát {p} do lặp)', { n: scoreCount, p: measures.length });
  return {
    left,
    right,
    fingers,
    measures: measureText,
    parts: song.tracks.map((t) => t.name).filter(Boolean).join(', '),
  };
}
