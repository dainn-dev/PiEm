// Kiểu xem "nốt rơi": nốt sắp tới rơi xuống một dải phím 2D (màu theo tay, số ngón trên thanh nốt), đặt cùng chỗ với bảng
// bản nhạc. Dải phím thu theo vùng nốt của bài (tối thiểu 2 quãng tám) nên phím to, dễ nhìn trên điện thoại. Vẽ bằng
// requestAnimationFrame thẳng lên canvas.
import { useEffect, useRef, type Ref } from 'react';
import type { PlaybackEngine } from '../audio/types';
import type { Hand, SongNote } from '../core/song';
import { HAND_COLOR, USER_COLOR } from '../scene/PlaybackVisualizer';
import { t } from '../i18n';

const BLACK_PCS = new Set([1, 3, 6, 8, 10]);
const isBlack = (m: number) => BLACK_PCS.has(((m % 12) + 12) % 12);
const css = (hex: number) => `#${hex.toString(16).padStart(6, '0')}`;
const HAND_CSS: Record<Hand, string> = { L: css(HAND_COLOR.L), R: css(HAND_COLOR.R) };
const USER_CSS = css(USER_COLOR);
/** Giây (thời gian bài) hiện phía trên vạch "bây giờ". */
const LOOKAHEAD = 3.2;
const MIN_SPAN = 24;

interface Lane {
  midi: number;
  black: boolean;
  x: number;
  w: number;
}

/** Làn của từng phím trong dải [lo, hi]: phím trắng chia đều, phím đen hẹp đặt giữa hai phím trắng. */
function lanes(lo: number, hi: number, width: number): Map<number, Lane> {
  while (isBlack(lo)) lo--;
  while (isBlack(hi)) hi++;
  const whites: number[] = [];
  for (let m = lo; m <= hi; m++) if (!isBlack(m)) whites.push(m);
  const ww = width / whites.length;
  const out = new Map<number, Lane>();
  whites.forEach((m, i) => out.set(m, { midi: m, black: false, x: i * ww, w: ww }));
  for (let m = lo; m <= hi; m++) {
    if (!isBlack(m)) continue;
    const left = out.get(m - 1);
    if (left) out.set(m, { midi: m, black: true, x: left.x + ww * 0.68, w: ww * 0.64 });
  }
  return out;
}

function upperBound(notes: SongNote[], time: number): number {
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (notes[mid].start <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2)));
}

interface Props {
  player: PlaybackEngine;
  userKeys: ReadonlyMap<number, number>;
  /** Tay đang luyện (tay kia vẽ mờ — app tự phát). null = không luyện. */
  practiceHands: () => Record<Hand, boolean> | null;
  onClose: () => void;
  panelRef?: Ref<HTMLDivElement>;
}

export function FallingNotes({ player, userKeys, practiceHands, onClose, panelRef }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    let cssW = 0;
    let cssH = 0;
    let dpr = 0;
    const resize = () => {
      const r = canvas.getBoundingClientRect();
      const d = window.devicePixelRatio || 1;
      if (r.width === cssW && r.height === cssH && d === dpr) return;
      cssW = r.width;
      cssH = r.height;
      dpr = d;
      canvas.width = Math.max(1, Math.round(cssW * dpr));
      canvas.height = Math.max(1, Math.round(cssH * dpr));
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    let song = player.song;
    let maxDur = 0;
    let range: [number, number] = [48, 72];
    const prepare = () => {
      song = player.song;
      maxDur = 0;
      for (const n of song?.notes ?? []) maxDur = Math.max(maxDur, n.end - n.start);
      if (song) {
        let [lo, hi] = song.range;
        lo -= 2;
        hi += 2;
        if (hi - lo < MIN_SPAN) {
          const c = (lo + hi) / 2;
          lo = Math.round(c - MIN_SPAN / 2);
          hi = lo + MIN_SPAN;
        }
        range = [Math.max(21, lo), Math.min(108, hi)];
      }
    };
    prepare();
    const sounding = new Map<number, Hand>();

    const draw = () => {
      if (player.song !== song) prepare();
      if (cssW <= 0 || cssH <= 0) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);
      const L = lanes(range[0], range[1], cssW);
      const keysH = Math.round(Math.min(70, Math.max(34, cssH * 0.22)));
      const lane = cssH - keysH - 2;
      const t0 = player.time;
      const notes = song?.notes ?? [];
      const hands = practiceHands();

      // nền làn: vạch mờ ở mỗi phím Đô, phím đen tối hơn
      ctx.fillStyle = '#0d0e12';
      ctx.fillRect(0, 0, cssW, lane);
      for (const k of L.values()) {
        if (k.black) {
          ctx.fillStyle = 'rgba(255,255,255,0.025)';
          ctx.fillRect(k.x, 0, k.w, lane);
        } else if (k.midi % 12 === 0) {
          ctx.fillStyle = 'rgba(255,255,255,0.08)';
          ctx.fillRect(Math.round(k.x), 0, 1, lane);
        }
      }

      const yOf = (time: number) => lane * (1 - Math.min(LOOKAHEAD, Math.max(0, time - t0)) / LOOKAHEAD);
      const first = upperBound(notes, t0 - maxDur - 1e-6);
      sounding.clear();
      for (const pass of [false, true]) {
        for (let i = first; i < notes.length; i++) {
          const n = notes[i];
          if (n.start > t0 + LOOKAHEAD) break;
          if (n.end <= t0) continue;
          if (n.start <= t0 && !sounding.has(n.midi)) sounding.set(n.midi, n.hand);
          const k = L.get(n.midi);
          if (!k || k.black !== pass) continue;
          const yb = yOf(n.start);
          const yt = Math.min(yOf(n.end) + 2, yb - 6);
          const w = k.black ? k.w : k.w * 0.82;
          const x = k.x + (k.w - w) / 2;
          const dim = hands && !hands[n.hand];
          ctx.globalAlpha = dim ? 0.28 : 1;
          ctx.fillStyle = HAND_CSS[n.hand];
          rr(ctx, x, yt, w, yb - yt, 5);
          ctx.fill();
          ctx.strokeStyle = 'rgba(0,0,0,0.55)';
          ctx.lineWidth = 1;
          ctx.stroke();
          if (n.finger && w >= 12 && yb - yt >= 16 && !dim) {
            ctx.fillStyle = '#0b1220';
            ctx.font = `700 ${Math.min(14, w * 0.6)}px system-ui, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'bottom';
            ctx.fillText(String(n.finger), x + w / 2, yb - 3);
          }
          ctx.globalAlpha = 1;
        }
      }
      // vạch "bây giờ"
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.fillRect(0, lane, cssW, 2);

      // dải phím
      const top = lane + 2;
      const color = (m: number) => (userKeys.has(m) ? USER_CSS : sounding.has(m) ? HAND_CSS[sounding.get(m)!] : null);
      for (const k of L.values()) {
        if (k.black) continue;
        ctx.fillStyle = color(k.midi) ?? '#ece9e2';
        ctx.fillRect(k.x + 0.5, top, k.w - 1, keysH);
        if (k.midi % 12 === 0) {
          ctx.fillStyle = 'rgba(30,30,36,0.6)';
          ctx.font = `600 ${Math.min(11, k.w * 0.45)}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(`C${Math.floor(k.midi / 12) - 1}`, k.x + k.w / 2, top + keysH - 3);
        }
      }
      for (const k of L.values()) {
        if (!k.black) continue;
        ctx.fillStyle = color(k.midi) ?? '#1b1c21';
        rr(ctx, k.x, top, k.w, keysH * 0.62, 2);
        ctx.fill();
      }
    };

    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      draw();
    };
    frame();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [player, userKeys, practiceHands]);

  return (
    <div ref={panelRef} className="sheet-panel falling-panel large" role="region" aria-label={t('Nốt rơi')}>
      <div className="sheet-head">
        <span className="sheet-title">{t('Nốt rơi')}</span>
        <span className="falling-legend">
          <i style={{ background: HAND_CSS.R }} /> {t('phải')} <i style={{ background: HAND_CSS.L }} /> {t('trái')}
        </span>
        <span className="sheet-spacer" />
        <button type="button" className="btn tiny" title={t('Đóng')} onClick={(e) => (e.currentTarget.blur(), onClose())}>
          ✕
        </button>
      </div>
      <canvas ref={canvasRef} className="falling-canvas" />
    </div>
  );
}
