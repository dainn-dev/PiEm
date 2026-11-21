import { useEffect, useState } from 'react';
import type { PracticeController, PracticeSummary } from '../practice/PracticeController';
import { formatPercent } from './format';
import { t } from '../i18n';

/** Vòng lặp A–B vẫn chạy tiếp nên bảng tổng kết vòng tự đóng sau chừng này. */
const LOOP_SHOW_MS = 7000;

function grade(acc: number): string {
  if (acc >= 0.95) return t('Xuất sắc');
  if (acc >= 0.85) return t('Rất tốt');
  if (acc >= 0.7) return t('Khá');
  if (acc >= 0.5) return t('Cần luyện thêm');
  return t('Thử chậm lại nhé');
}

const handsText = (h: Record<'L' | 'R', boolean>) => (h.L && h.R ? t('hai tay') : h.L ? t('tay trái') : t('tay phải'));

interface ResultsCardProps {
  controller: PracticeController;
  /** Luyện lại từ đầu bài / đầu đoạn lặp (gọi trong sự kiện bấm nút → mở khoá âm thanh được). */
  onReplay: () => void;
}

/** Bảng tổng kết khi hết bài hoặc hết một vòng lặp A–B. */
export function ResultsCard({ controller, onReplay }: ResultsCardProps) {
  const [summary, setSummary] = useState<PracticeSummary | null>(null);

  useEffect(() => controller.onSummary(setSummary), [controller]);

  // Tổng kết vòng lặp tự đóng; rời chế độ luyện, đổi chế độ, hoặc bắt đầu lượt mới (hết bài rồi phát lại) → đóng.
  useEffect(() => {
    if (!summary) return;
    const off = controller.onChange(() => {
      const newPass = summary.reason === 'end' && controller.accepting;
      if (!controller.active || controller.mode !== summary.mode || newPass) setSummary(null);
    });
    if (summary.reason !== 'loop') return off;
    const timer = window.setTimeout(() => setSummary(null), LOOP_SHOW_MS);
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [controller, summary]);

  if (!summary) return null;
  const s = summary.stats;
  const wait = summary.mode === 'wait';
  const rows: [string, number, string][] = wait
    ? [
        [t('Đúng'), s.perfect, 'ok'],
        [t('Sai'), s.wrong, 'bad'],
      ]
    : [
        ['Perfect', s.perfect, 'ok'],
        [t('Tốt'), s.good, 'ok'],
        [t('Sớm'), s.early, 'timing'],
        [t('Muộn'), s.late, 'timing'],
        [t('Sai'), s.wrong, 'bad'],
        [t('Lỡ'), s.miss, 'miss'],
      ];

  return (
    <div className={`results ${summary.reason}`} role="dialog" aria-label={t('Kết quả luyện tập')}>
      <div className="results-head">
        <div>
          <div className="results-title">{summary.reason === 'loop' ? t('Hết một vòng lặp') : t('Kết quả')}</div>
          <div className="results-sub" title={summary.songName}>
            {summary.songName} · {wait ? t('Chờ phím') : t('Luyện tập')} · {handsText(summary.hands)}
          </div>
        </div>
        <button
          type="button"
          className="toast-close"
          title={t('Đóng')}
          aria-label={t('Đóng bảng kết quả')}
          onClick={(e) => {
            e.currentTarget.blur();
            setSummary(null);
          }}
        >
          ✕
        </button>
      </div>
      <div className="results-main">
        <div className="results-acc">{formatPercent(s.accuracy)}</div>
        <div className="results-grade">
          <div>{grade(s.accuracy)}</div>
          <div className="results-sub">
            {t('{n} note · combo cao nhất {c}', { n: s.total, c: s.maxCombo })}
          </div>
        </div>
      </div>
      <div className="results-grid">
        {rows.map(([label, value, kind]) => (
          <div key={label} className={`count ${kind}`}>
            <span className="count-label">{label}</span>
            <b>{value}</b>
          </div>
        ))}
      </div>
      {summary.reason === 'end' && (
        <div className="results-actions">
          <button
            type="button"
            className="btn active"
            onClick={(e) => {
              e.currentTarget.blur();
              setSummary(null);
              onReplay();
            }}
          >
            {t('Luyện lại')}
          </button>
          <button
            type="button"
            className="btn"
            onClick={(e) => {
              e.currentTarget.blur();
              setSummary(null);
            }}
          >
            {t('Đóng')}
          </button>
        </div>
      )}
    </div>
  );
}
