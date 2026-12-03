// Bàn phím 2D nhỏ (SVG) cho thẻ lý thuyết: tô phím, ghi số ngón / tên nốt. Không phụ thuộc cảnh 3D.
import { isBlack } from '../../learn/notes';
import { handCss } from '../../appearance';
import type { KeyMark, Tone } from '../../learn/courses';

const WHITE_W = 22;
const WHITE_H = 84;
const BLACK_W = 13;
const BLACK_H = 52;

// accent = đỏ dạ thương hiệu ("phím cần nhìn"), warn = vàng sao — khác hẳn màu tay (left/right) và phím đúng (ok),
// vì một hình có thể dùng accent cùng left + right.
const TONE_FILL: Record<Tone, string> = {
  accent: '#ef5a5e',
  ok: '#4ade80',
  warn: '#f2c94c',
  get left() {
    return handCss('L');
  },
  get right() {
    return handCss('R');
  },
  muted: '#6b6a66',
};

export interface MiniKeyboardProps {
  from: number;
  to: number;
  marks: KeyMark[];
  /** Tên nốt cho dấu có `name`. */
  nameOf: (midi: number) => string;
  className?: string;
}

/** Vị trí x của mép trái một phím trắng (theo số phím trắng tính từ `from`). */
function layout(from: number, to: number) {
  // Bắt đầu / kết thúc ở phím trắng để khung gọn.
  let lo = from;
  while (isBlack(lo)) lo--;
  let hi = to;
  while (isBlack(hi)) hi++;
  const whites: number[] = [];
  for (let m = lo; m <= hi; m++) if (!isBlack(m)) whites.push(m);
  const xOf = new Map<number, number>();
  whites.forEach((m, i) => xOf.set(m, i * WHITE_W));
  const blacks: { midi: number; x: number }[] = [];
  for (let m = lo; m <= hi; m++) {
    if (!isBlack(m)) continue;
    const left = xOf.get(m - 1);
    if (left === undefined) continue;
    blacks.push({ midi: m, x: left + WHITE_W - BLACK_W / 2 });
  }
  return { whites, xOf, blacks, width: whites.length * WHITE_W };
}

export function MiniKeyboard({ from, to, marks, nameOf, className }: MiniKeyboardProps) {
  const { whites, xOf, blacks, width } = layout(from, to);
  const byMidi = new Map(marks.map((m) => [m.midi, m]));
  const text = (m: KeyMark) => m.label ?? (m.name ? nameOf(m.midi) : '');
  return (
    <svg className={`mini-kb${className ? ` ${className}` : ''}`} viewBox={`-1 -1 ${width + 2} ${WHITE_H + 2}`} role="img" aria-hidden>
      {whites.map((midi) => {
        const mark = byMidi.get(midi);
        const x = xOf.get(midi)!;
        const fill = mark?.tone ? TONE_FILL[mark.tone] : '#f4f1ea';
        return (
          <g key={midi}>
            <rect x={x} y={0} width={WHITE_W} height={WHITE_H} rx={2.5} fill={fill} stroke="#1e1e21" strokeWidth={1} opacity={mark?.tone === 'muted' ? 0.55 : 1} />
            {midi % 12 === 0 && !mark && (
              <text x={x + WHITE_W / 2} y={WHITE_H - 7} textAnchor="middle" className="mini-kb-c">
                C{Math.floor(midi / 12) - 1}
              </text>
            )}
            {mark && text(mark) && (
              <text x={x + WHITE_W / 2} y={WHITE_H - 9} textAnchor="middle" className="mini-kb-label">
                {text(mark)}
              </text>
            )}
          </g>
        );
      })}
      {blacks.map(({ midi, x }) => {
        const mark = byMidi.get(midi);
        const fill = mark?.tone ? TONE_FILL[mark.tone] : '#141416';
        const label = mark ? text(mark) : '';
        return (
          <g key={midi}>
            <rect x={x} y={0} width={BLACK_W} height={BLACK_H} rx={2} fill={fill} stroke="#0a0a0b" strokeWidth={1} />
            {label && (
              <text x={x + BLACK_W / 2} y={BLACK_H + 13} textAnchor="middle" className="mini-kb-label black">
                {label}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
