// Phần dùng chung của màn hình Sáng tác: hook đọc ComposeController, nút không giữ focus, hộp thoại, biểu tượng,
// tên giọng / nhạc cụ.
import { useEffect, useRef, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import type { ComposeController, ComposeSnapshot } from '../../compose/ComposeController';
import type { InstrumentId } from '../../compose/types';
import { INSTRUMENTS } from '../../compose/model';
import { t } from '../../i18n';

/** Snapshot của controller (vẽ lại khi đổi). */
export function useCompose(ctl: ComposeController): ComposeSnapshot {
  return useSyncExternalStore(ctl.subscribe, ctl.getSnapshot, ctl.getSnapshot);
}

export const INSTRUMENT_IDS: readonly InstrumentId[] = [
  'piano',
  'voice',
  'choir',
  'strings',
  'violin',
  'cello',
  'flute',
  'clarinet',
  'trumpet',
  'guitar',
  'bass',
  'drums',
];

export const instrumentName = (id: InstrumentId): string => t(INSTRUMENTS[id].name);

// Màu bè: chỉ một nguồn duy nhất — `partColor` / `PART_COLORS` trong pianoRollMath.ts (piano roll vẽ nốt cùng màu).

const MAJOR = ['C♭', 'G♭', 'D♭', 'A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯'];
const MINOR = ['A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯', 'G♯', 'D♯', 'A♯'];

/** "G trưởng", "E thứ"… */
export function keyName(fifths: number, mode: 'major' | 'minor'): string {
  const i = Math.max(-7, Math.min(7, Math.round(fifths))) + 7;
  return mode === 'minor' ? t('{n} thứ', { n: MINOR[i] }) : t('{n} trưởng', { n: MAJOR[i] });
}

/** Tick → "ô.phách" (1-based) để hiện vị trí con trỏ. */
export function positionLabel(snap: ComposeSnapshot): string {
  const m = snap.cursorMeasure;
  if (!m) return '1.1';
  const beat = (480 * 4) / m.beatType;
  const b = Math.floor((snap.cursorTick - m.start) / beat) + 1;
  return `${m.index + 1}.${Math.max(1, Math.min(m.beats, b))}`;
}

/**
 * Vị trí (position: fixed) cho menu bật ra từ `anchor`: ngay dưới, căn trái / phải theo nút; thiếu chỗ phía dưới thì
 * mở lên trên. Dùng fixed để không bị khung cuộn của thanh công cụ cắt.
 */
export function popoverStyle(anchor: HTMLElement | null, align: 'left' | 'right'): CSSProperties {
  if (!anchor) return {};
  const r = anchor.getBoundingClientRect();
  const W = window.innerWidth;
  const H = window.innerHeight;
  const below = H - r.bottom - 8;
  const above = r.top - 8;
  const style: CSSProperties = align === 'right' ? { right: Math.max(8, W - r.right) } : { left: Math.max(8, Math.min(r.left, W - 328)) };
  if (below >= 220 || below >= above) {
    style.top = r.bottom + 4;
    style.maxHeight = below - 4;
  } else {
    style.bottom = H - r.top + 4;
    style.maxHeight = above - 4;
  }
  return style;
}

interface BtnProps {
  children: ReactNode;
  onClick: () => void;
  title?: string;
  className?: string;
  disabled?: boolean;
  active?: boolean;
  ariaLabel?: string;
}

/** Nút không giữ focus sau khi bấm (Space / phím đàn không bấm lại nút). */
export function Btn({ children, onClick, title, className, disabled, active, ariaLabel }: BtnProps) {
  return (
    <button
      type="button"
      className={`btn${className ? ` ${className}` : ''}${active ? ' active' : ''}`}
      title={title}
      aria-label={ariaLabel ?? title}
      aria-pressed={active}
      disabled={disabled}
      onClick={(e) => {
        e.currentTarget.blur();
        onClick();
      }}
    >
      {children}
    </button>
  );
}

/** Hộp thoại giữa màn hình (Esc / bấm nền để đóng). */
export function Modal({
  title,
  onClose,
  children,
  wide,
  className,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  className?: string;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    // Đưa focus vào hộp: phím tắt chế độ Sáng tác không chạy khi đang gõ trong hộp.
    const first = boxRef.current?.querySelector<HTMLElement>('input, select, textarea, button');
    first?.focus();
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <div className="cmp-modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={boxRef}
        className={`cmp-modal${wide ? ' wide' : ''}${className ? ` ${className}` : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-compose-dialog=""
      >
        <div className="cmp-modal-head">
          <span className="cmp-modal-title">{title}</span>
          <button type="button" className="btn tiny" onClick={onClose} aria-label={t('Đóng')} title={t('Đóng (Esc)')}>
            ✕
          </button>
        </div>
        <div className="cmp-modal-body">{children}</div>
      </div>
    </div>
  );
}

// ───────── Biểu tượng (SVG nhỏ, theo màu chữ) ─────────

const svg = (d: ReactNode, size = 16) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {d}
  </svg>
);

export const Icon = {
  play: () => (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
      <path d="M8 5.5v13l11-6.5z" fill="currentColor" />
    </svg>
  ),
  pause: () => (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
      <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" />
    </svg>
  ),
  record: () => (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
      <circle cx="12" cy="12" r="6.5" fill="currentColor" />
    </svg>
  ),
  stop: () => (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
      <rect x="6.5" y="6.5" width="11" height="11" rx="1.5" fill="currentColor" />
    </svg>
  ),
  draw: () => svg(<path d="M4 20l4-1 11-11-3-3L5 16zM14 6l3 3" />),
  select: () => svg(<path d="M5 3l12 9-5.5 1L9 19z" />),
  erase: () => svg(<path d="M8 20h12M5.5 14.5l7-7 5 5-5.5 5.5H9z" />),
  undo: () => svg(<path d="M9 7H4v5M4 12a8 8 0 1 1 2.3 5.7" />),
  redo: () => svg(<path d="M15 7h5v5M20 12a8 8 0 1 0-2.3 5.7" />),
  step: () => svg(<path d="M9 18V6l9-2v12M9 18a2.5 2 0 1 1-5 0 2.5 2 0 0 1 5 0zM18 16a2.5 2 0 1 1-5 0 2.5 2 0 0 1 5 0z" />),
  chord: () => svg(<path d="M5 18h14M5 13h14M5 8h14M9 18V8M15 18V8" />),
  piano: () => svg(<path d="M3 6h18v12H3zM8 6v7M12 6v7M16 6v7M6.5 13h3M10.5 13h3M14.5 13h3" />),
  export: () => svg(<path d="M12 3v12M7 8l5-5 5 5M5 15v4h14v-4" />),
  folder: () => svg(<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l2 2h8.8A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" />),
  sheet: () => svg(<path d="M3 7h18M3 10.5h18M3 14h18M3 17.5h18" />),
  more: () => (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
      <circle cx="5" cy="12" r="1.8" fill="currentColor" />
      <circle cx="12" cy="12" r="1.8" fill="currentColor" />
      <circle cx="19" cy="12" r="1.8" fill="currentColor" />
    </svg>
  ),
  parts: () => svg(<path d="M4 6h16M4 12h16M4 18h10" />),
  close: () => svg(<path d="M6 6l12 12M18 6L6 18" />),
  practice: () => svg(<path d="M4 19V5l8 7zM12 19V5l8 7z" />),
  lyric: () => svg(<path d="M4 7h10M4 12h7M4 17h12M17 5v9a2 2 0 1 1-2-2" />),
  loop: () => svg(<path d="M17 2l3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4" />),
  up: () => svg(<path d="M6 15l6-6 6 6" />, 14),
  down: () => svg(<path d="M6 9l6 6 6-6" />, 14),
  trash: () => svg(<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />, 14),
};
