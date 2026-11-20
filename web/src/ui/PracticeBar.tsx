import { useEffect, useState, type ReactNode } from 'react';
import type { PracticeStats } from '../core/practice';
import type { Hand } from '../core/song';
import type { PracticeController, PracticeMode } from '../practice/PracticeController';
import { formatPercent, isTypingTarget, noteName } from './format';
import { Segmented, type SegOption } from './Segmented';

const MODES: SegOption<PracticeMode>[] = [
  { value: 'listen', label: 'Nghe', title: 'Nghe app phát cả bài, không chấm điểm' },
  { value: 'practice', label: 'Luyện tập', title: 'Chơi theo bài, chấm đúng/sai và độ chính xác thời gian' },
  { value: 'wait', label: 'Chờ phím', title: 'Bài dừng ở mỗi nốt/hợp âm cho tới khi bạn bấm đủ' },
];

type HandChoice = 'L' | 'R' | 'both';
const HANDS: SegOption<HandChoice>[] = [
  { value: 'L', label: 'Trái', title: 'Bạn chơi tay trái, app phát tay phải' },
  { value: 'R', label: 'Phải', title: 'Bạn chơi tay phải, app phát tay trái' },
  { value: 'both', label: 'Cả hai', title: 'Bạn chơi cả hai tay' },
];

const toChoice = (h: Record<Hand, boolean>): HandChoice => (h.L && h.R ? 'both' : h.L ? 'L' : 'R');
const fromChoice = (c: HandChoice): Record<Hand, boolean> => ({ L: c !== 'R', R: c !== 'L' });

interface PracticeBarProps {
  controller: PracticeController;
  hasSong: boolean;
  /** Khối bên phải (bảng thiết bị MIDI). */
  children?: ReactNode;
}

/**
 * Chọn chế độ Nghe / Luyện tập / Chờ phím (phím tắt M nằm ở PracticeBar). Đặt ở góc trên cạnh nút Cài đặt
 * để dock phía dưới gọn hơn, nhất là khi điện thoại nằm ngang.
 */
export function PracticeModeSwitch({ controller }: { controller: PracticeController }) {
  const [, setTick] = useState(0);
  useEffect(() => controller.onChange(() => setTick((n) => n + 1)), [controller]);
  return (
    <Segmented
      label="Chế độ"
      hint="M"
      options={MODES}
      value={controller.mode}
      onSelect={(m) => controller.setMode(m)}
      className="mode-switch"
    />
  );
}

/** Thanh luyện tập trong dock: tay luyện, điểm trực tiếp, làm lại; bên phải là đàn MIDI. Chế độ ở PracticeModeSwitch. */
export function PracticeBar({ controller, hasSong, children }: PracticeBarProps) {
  const [, setTick] = useState(0);

  // Controller báo khi đổi chế độ/tay/thống kê/trạng thái chờ → vẽ lại (không theo frame).
  useEffect(() => controller.onChange(() => setTick((n) => n + 1)), [controller]);

  // Phím tắt M: đổi chế độ luyện (không trùng phím đàn, phím điều khiển phát và C/V của camera).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || isTypingTarget(e.target)) return;
      if (e.code !== 'KeyM') return;
      e.preventDefault();
      controller.cycleMode();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [controller]);

  const mode = controller.mode;
  const active = mode !== 'listen';
  const stats = controller.stats;
  const group = controller.group;
  const waiting = mode === 'wait' && controller.holding && group;
  const pending = waiting ? [...new Set(group.midis)].filter((m) => !group.satisfied.includes(m)) : [];

  return (
    <div className={`practice-bar${active ? ' active' : ''}`}>
      {active && (
        <Segmented
          label="Tay"
          options={HANDS}
          value={toChoice(controller.hands)}
          onSelect={(c) => controller.setHands(fromChoice(c))}
          className={`hands-${toChoice(controller.hands)}`}
        />
      )}
      {active ? (
        <div className="pb-status">
          {controller.error ? (
            <span className="pb-note error">{controller.error}</span>
          ) : !hasSong ? (
            <span className="pb-note">Mở một bài để luyện</span>
          ) : waiting ? (
            <span className="pb-note waiting" title="Bấm đủ các phím đang nhấp nháy để phát tiếp">
              Chờ bấm: <b>{pending.map(noteName).join(' ')}</b>
            </span>
          ) : (
            <Score stats={stats} wait={mode === 'wait'} />
          )}
          <button
            type="button"
            className="btn pb-reset"
            title="Xoá điểm, chấm lại từ vị trí hiện tại"
            disabled={!hasSong}
            onClick={(e) => {
              e.currentTarget.blur();
              controller.resetStats();
            }}
          >
            ↺
          </button>
        </div>
      ) : (
        <div className="pb-status">
          <span className="pb-note">Chọn Luyện tập hoặc Chờ phím ở góc trên để chơi theo bài</span>
        </div>
      )}
      <div className="pb-right">{children}</div>
    </div>
  );
}

/** Điểm trực tiếp: độ chính xác, combo, số lượng từng loại kết quả. */
export function Score({ stats, wait }: { stats: PracticeStats; wait: boolean }) {
  const played = stats.total + stats.wrong > 0;
  return (
    <div className="score" aria-label="Điểm luyện tập">
      <span className="score-acc" title="Độ chính xác">
        {played ? formatPercent(stats.accuracy) : '—'}
      </span>
      <span className="score-combo" title={`Combo (cao nhất ${stats.maxCombo})`}>
        ×{stats.combo}
      </span>
      <span className="score-counts">
        {wait ? (
          <Count kind="ok" label="Đúng" value={stats.perfect} />
        ) : (
          <>
            <Count kind="ok" label="Perfect" value={stats.perfect} />
            <Count kind="ok" label="Tốt" value={stats.good} />
            <Count kind="timing" label="Sớm/muộn" value={stats.early + stats.late} />
          </>
        )}
        <Count kind="bad" label="Sai" value={stats.wrong} />
        {!wait && <Count kind="miss" label="Lỡ" value={stats.miss} />}
      </span>
    </div>
  );
}

function Count({ kind, label, value }: { kind: string; label: string; value: number }) {
  return (
    <span className={`count ${kind}`} title={label}>
      <span className="count-label">{label}</span> {value}
    </span>
  );
}
