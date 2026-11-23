import { useEffect, useMemo, useState } from 'react';
import { aiHealth } from '../account/api';
import type { Song, SongWarning } from '../core/song';
import { upgradeFromError } from '../license/upgrade';
import { applyNotes, reviewMeasure, type AiResult } from './aiReview';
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
  /** Thay bản nhận dạng bằng MusicXML mới (sau khi nhận đề xuất của AI / hoàn tác). */
  onApplyXml?: (xml: string) => Promise<void>;
  /** Mở bản nhận dạng thành bài trong chế độ Sáng tác để sửa (kèm dấu ở các ô có cảnh báo). */
  onCompose?: () => void;
}

/** Trạng thái AI soát một ô. */
type AiState =
  | { scoreIndex: number; phase: 'loading' }
  | { scoreIndex: number; phase: 'done'; result: AiResult }
  | { scoreIndex: number; phase: 'applied'; result: AiResult; before: string }
  | { scoreIndex: number; phase: 'error'; message: string };

export const kindLabel = (k: SongWarning['kind']): string =>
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
                ? t('Hợp âm một tay')
                : t('Khác');

/**
 * Màn hình kiểm tra kết quả OMR, phủ cả cửa sổ: trái là bản gốc (pdf.js / ảnh), phải là bản nhận dạng (OSMD).
 * Thanh trên: tóm tắt bài, danh sách cảnh báo (bấm để tới ô nhịp), Dùng bài này / Mở bằng MuseScore / Huỷ.
 */
export function ReviewScreen({ data, isCurrent, onUse, onClose, onEdit, onApplyXml, onCompose }: ReviewScreenProps) {
  const { song } = data;
  const [focus, setFocus] = useState<MeasureFocus | null>(null);
  const [editing, setEditing] = useState<'idle' | 'opening' | 'opened'>('idle');
  const [editPath, setEditPath] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [showWarnings, setShowWarnings] = useState(true);
  // AI soát ô: chỉ khi máy chủ bật AI, có bản gốc để cắt ảnh và App cho thay bản nhận dạng.
  const [aiOn, setAiOn] = useState(false);
  const [ai, setAi] = useState<AiState | null>(null);
  useModalKeys(onClose);
  useEffect(() => {
    if (!data.original || !onApplyXml) return;
    let alive = true;
    aiHealth()
      .then((h) => alive && setAiOn(h.ok))
      .catch(() => alive && setAiOn(false));
    return () => {
      alive = false;
    };
  }, [data.original, onApplyXml]);

  const summary = useMemo(() => summarize(song), [song]);
  const xmlKey = useMemo(() => hashText(data.xml), [data.xml]);
  const warnings = song.warnings ?? [];
  const labelOf = (scoreIndex: number) =>
    song.measures?.find((m) => m.scoreIndex === scoreIndex)?.number ?? String(scoreIndex + 1);

  /** Part của cảnh báo ở ô này (bản OMR thường chỉ một part piano; không có thì part đầu). */
  const partOf = (scoreIndex: number) => warnings.find((x) => x.scoreIndex === scoreIndex && x.part)?.part;

  const askAi = async (scoreIndex: number, part?: string) => {
    if (!data.original) return;
    setFocus((f) => ({ scoreIndex, seq: (f?.seq ?? 0) + 1 }));
    setAi({ scoreIndex, phase: 'loading' });
    const related = warnings.filter((x) => x.scoreIndex === scoreIndex).map((x) => x.message);
    try {
      const result = await reviewMeasure(data.original, data.xml, part ?? partOf(scoreIndex), scoreIndex, related);
      setAi((cur) => (cur && cur.scoreIndex === scoreIndex ? { scoreIndex, phase: 'done', result } : cur));
    } catch (err) {
      upgradeFromError(err);
      setAi({ scoreIndex, phase: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  };

  const acceptAi = async () => {
    if (!ai || ai.phase !== 'done' || !onApplyXml) return;
    try {
      const before = data.xml;
      await onApplyXml(applyNotes(data.xml, partOf(ai.scoreIndex), ai.scoreIndex, ai.result.review.notes));
      setAi({ ...ai, phase: 'applied', before });
      setFocus((f) => ({ scoreIndex: ai.scoreIndex, seq: (f?.seq ?? 0) + 1 }));
    } catch (err) {
      setAi({
        scoreIndex: ai.scoreIndex,
        phase: 'error',
        message: t('Không áp dụng được đề xuất: {e}', { e: err instanceof Error ? err.message : String(err) }),
      });
    }
  };

  const undoAi = async () => {
    if (!ai || ai.phase !== 'applied' || !onApplyXml) return;
    await onApplyXml(ai.before);
    setAi({ scoreIndex: ai.scoreIndex, phase: 'done', result: ai.result });
  };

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
          {aiOn && focus && (
            <button
              type="button"
              className="btn"
              disabled={ai?.phase === 'loading'}
              title={t('AI so ô này với bản gốc và đề xuất cách sửa (gói Pro)')}
              onClick={() => void askAi(focus.scoreIndex)}
            >
              {t('AI xem ô {n}', { n: labelOf(focus.scoreIndex) })}
            </button>
          )}
          {onCompose && (
            <button
              type="button"
              className={`btn${warnings.length > 0 ? ' primary' : ''}`}
              onClick={onCompose}
              title={t('Mở bản nhận dạng thành bài trong chế độ Sáng tác: sửa nốt trên piano roll / khuông, các ô có cảnh báo được đánh dấu ⚠')}
            >
              {t('Sửa trong Sáng tác')}
            </button>
          )}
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
            <button type="button" className={`btn${warnings.length > 0 && onCompose ? '' : ' primary'}`} onClick={onUse}>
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
                    {aiOn && clickable && (
                      <button
                        type="button"
                        className="btn tiny warn-ai"
                        disabled={ai?.phase === 'loading'}
                        title={t('AI so ô này với bản gốc và đề xuất cách sửa (gói Pro)')}
                        onClick={() => void askAi(w.scoreIndex!, w.part)}
                      >
                        {t('AI xem ô')}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : (
        <div className="review-note ok">
          {t('Không phát hiện lỗi rõ ràng. Vẫn nên so nhanh với bản gốc.')}
          {aiOn && <> {t('Bấm vào một ô trên bản nhận dạng rồi chọn "AI xem ô" để AI so ô đó với bản gốc.')}</>}
        </div>
      )}

      {ai && (
        <AiPanel
          state={ai}
          label={labelOf(ai.scoreIndex)}
          onAccept={() => void acceptAi()}
          onUndo={() => void undoAi()}
          onClose={() => setAi(null)}
        />
      )}

      <div className="review-body">
        <OriginalView file={data.original} />
        <ScorePane
          // Đổi nội dung (nhận đề xuất AI / hoàn tác) → dựng lại khung: OSMD chỉ vẽ sạch khi tạo mới.
          key={xmlKey}
          xml={data.xml}
          title={data.mxlName}
          focus={focus}
          onPick={(scoreIndex) => setFocus((f) => ({ scoreIndex, seq: (f?.seq ?? 0) + 1 }))}
        />
      </div>
    </div>
  );
}

interface AiPanelProps {
  state: AiState;
  label: string;
  onAccept: () => void;
  onUndo: () => void;
  onClose: () => void;
}

function AiPanel({ state, label, onAccept, onUndo, onClose }: AiPanelProps) {
  const result = state.phase === 'done' || state.phase === 'applied' ? state.result : null;
  const verdict = result?.review.verdict;
  return (
    <div className={`review-ai${state.phase === 'error' ? ' error' : ''}`} role="status">
      <div className="review-ai-head">
        <b>{t('AI xem ô {n}', { n: label })}</b>
        {verdict && (
          <span className={`ai-verdict ${verdict}`}>
            {verdict === 'ok' ? t('Khớp bản gốc') : verdict === 'fix' ? t('Có đề xuất sửa') : t('Không chắc')}
          </span>
        )}
        {result?.cached && <span className="ai-cached">{t('đã xem trước đó')}</span>}
        <span className="sheet-spacer" />
        <button type="button" className="btn tiny" title={t('Đóng')} onClick={onClose}>
          ✕
        </button>
      </div>
      {state.phase === 'loading' && <div className="review-ai-msg">{t('Đang cắt ảnh ô nhịp và hỏi AI… (thường 10–40 giây)')}</div>}
      {state.phase === 'error' && <div className="review-ai-msg">{state.message}</div>}
      {result && (
        <div className="review-ai-body">
          <img className="review-ai-img" src={result.image} alt={t('Ảnh ô {n} trên bản gốc', { n: label })} />
          <div className="review-ai-text">
            <p>{result.review.explanation}</p>
            {verdict === 'fix' && state.phase === 'done' && (
              <p className="review-ai-actions">
                <button type="button" className="btn primary" onClick={onAccept}>
                  {t('Nhận đề xuất')}
                </button>
                <button type="button" className="btn" onClick={onClose}>
                  {t('Bỏ')}
                </button>
                <span className="review-ai-hint">{t('AI có thể sai — so lại với bản gốc sau khi nhận.')}</span>
              </p>
            )}
            {state.phase === 'applied' && (
              <p className="review-ai-actions">
                <span>{t('Đã thay ô {n} bằng đề xuất của AI.', { n: label })}</span>
                <button type="button" className="btn" onClick={onUndo}>
                  {t('Hoàn tác')}
                </button>
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Băm nhanh (djb2) để làm key React theo nội dung MusicXML. */
function hashText(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return `${s.length}:${h >>> 0}`;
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
