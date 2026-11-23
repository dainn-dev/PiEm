// Mảnh giao diện dùng chung của thư viện: sao, thanh tiến độ, nhãn Pro / mức, biểu đồ tiến bộ, sơ đồ lý thuyết.
import { useEffect, useMemo, useReducer, type ReactNode } from 'react';
import { parseChord } from '../../learn/arrange';
import type { Diagram, KeyMark } from '../../learn/courses';
import { noteLabel, type NoteNameSettings } from '../../learn/notes';
import type { SongLevel } from '../../learn/songs';
import { spell } from '../../learn/theory';
import type { Attempt, Trainer } from '../../learn/Trainer';
import { t, type MsgKey } from '../../i18n';
import { StaffPrompt } from '../StaffPrompt';
import { IconStar } from './icons';
import { MiniKeyboard } from './MiniKeyboard';

/** Vẽ lại khi tiến độ học đổi. */
export function useTrainerVersion(trainer: Trainer): number {
  const [v, bump] = useReducer((x: number) => x + 1, 0);
  useEffect(() => trainer.onChange(bump), [trainer]);
  return v;
}

export function Stars({ n, size = 14, max = 3 }: { n: number; size?: number; max?: number }) {
  return (
    <span className="lib-stars" aria-label={t('{n}/3 sao', { n })}>
      {Array.from({ length: max }, (_, i) => (
        <span key={i} className={i < n ? 'on' : 'off'}>
          <IconStar size={size} filled={i < n} />
        </span>
      ))}
    </span>
  );
}

export function ProgressBar({ value, tone = 'accent', label }: { value: number; tone?: 'accent' | 'ok' | 'gold'; label?: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className={`lib-progress ${tone}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={label}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Vòng tròn tiến độ (mục tiêu phút hôm nay). */
export function Ring({ value, size = 64, children }: { value: number; size?: number; children?: ReactNode }) {
  const r = (size - 8) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value));
  return (
    <div className={`lib-ring${v >= 1 ? ' done' : ''}`} style={{ width: size, height: size }}>
      <svg width={size} height={size} aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} className="track" />
        {v > 0 && <circle cx={size / 2} cy={size / 2} r={r} className="bar" strokeDasharray={`${c * v} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
      </svg>
      <div className="lib-ring-text">{children}</div>
    </div>
  );
}

export const ProBadge = () => <span className="lib-pro">PRO</span>;

const LEVEL_NAMES: Record<SongLevel, MsgKey> = { basic: 'Cơ bản', elementary: 'Sơ cấp', intermediate: 'Trung cấp' };
export const levelName = (lv: SongLevel): MsgKey => LEVEL_NAMES[lv];

export function LevelBadge({ level }: { level: SongLevel }) {
  return <span className={`lib-level ${level}`}>{t(LEVEL_NAMES[level])}</span>;
}

/** Đường tiến bộ: độ chính xác các lượt (cũ → mới), vạch ngang ở 80 %. */
export function Sparkline({ attempts, width = 96, height = 28 }: { attempts: Attempt[]; width?: number; height?: number }) {
  if (attempts.length < 2) return null;
  const pts = attempts.slice(-12);
  const x = (i: number) => 2 + (i / (pts.length - 1)) * (width - 4);
  const y = (a: number) => height - 2 - Math.max(0, Math.min(1, a)) * (height - 4);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.a).toFixed(1)}`).join(' ');
  return (
    <svg className="lib-spark" width={width} height={height} aria-hidden>
      <line x1={0} x2={width} y1={y(0.8)} y2={y(0.8)} className="pass" />
      <path d={d} />
      <circle cx={x(pts.length - 1)} cy={y(pts[pts.length - 1].a)} r={2.6} />
    </svg>
  );
}

const pct = (a: number) => `${Math.round(a * 100)}%`;

/** "62% → 94%" khi đã tiến bộ so với lượt đầu. */
export function Improvement({ first, best }: { first: number | null; best: number | null }) {
  if (best === null) return null;
  if (first === null || best - first < 0.02) return <span className="lib-impr">{t('Tốt nhất {p}', { p: pct(best) })}</span>;
  return (
    <span className="lib-impr up" title={t('Lượt đầu → tốt nhất')}>
      {pct(first)} → <b>{pct(best)}</b>
    </span>
  );
}

// ---------------------------------------------------------------- sơ đồ lý thuyết

function chordMarks(symbol: string): { from: number; to: number; marks: KeyMark[] } {
  const c = parseChord(symbol);
  let notes = c.tones.map((x) => 60 + c.root.pc + x);
  if (c.bass) {
    const bpc = c.bass.pc;
    if (notes.some((n) => n % 12 === bpc)) {
      for (let guard = 0; notes[0] % 12 !== bpc && guard < 4; guard++) notes = [...notes.slice(1), notes[0] + 12].sort((a, b) => a - b);
    } else {
      let b = notes[0] - 1;
      while (b % 12 !== bpc) b--;
      notes = [b, ...notes];
    }
  }
  const lo = notes[0];
  const hi = notes[notes.length - 1];
  return { from: lo - 3, to: hi + 3, marks: notes.map((midi, i) => ({ midi, name: true, tone: i === 0 && c.bass ? 'left' : 'accent' })) };
}

export function DiagramView({ diagram, names }: { diagram: Diagram; names: NoteNameSettings }) {
  const nameOf = useMemo(() => (m: number) => noteLabel(m, names.style === 'both' ? 'letter' : names.style), [names.style]);
  switch (diagram.kind) {
    case 'keys':
      return <MiniKeyboard from={diagram.from} to={diagram.to} marks={diagram.marks} nameOf={nameOf} />;
    case 'chords':
      return (
        <div className="lib-chords">
          {diagram.symbols.map((s) => {
            const k = chordMarks(s);
            return (
              <figure key={s}>
                <figcaption>{s}</figcaption>
                <MiniKeyboard from={k.from} to={k.to} marks={k.marks} nameOf={nameOf} />
              </figure>
            );
          })}
        </div>
      );
    case 'staff':
      return (
        <div className="lib-staff">
          <StaffPrompt notes={diagram.notes.map((m) => spell(m))} clef={diagram.clef} />
        </div>
      );
    case 'count':
      return (
        <div className="lib-count">
          {diagram.beats.map((b, i) => (
            <span key={i} className={diagram.accents?.includes(i) ? 'accent' : ''}>
              {b === 'bass' ? t('trầm') : b === 'chord' ? t('hợp âm') : b === '5th' ? t('quãng 5') : b}
            </span>
          ))}
        </div>
      );
  }
}
