import { useEffect, useRef } from 'react';
import type { PlaybackEngine } from '../audio/types';
import type { Hand, SongNote } from '../core/song';
import type { CameraRigApi } from '../scene/cameraTypes';
import { USER_COLOR } from '../scene/PlaybackVisualizer';
import { handCss } from '../appearance';
import { FIRST_KEY, LAST_KEY } from '../scene/PianoScene';
import { t } from '../i18n';

// ------------------------------------------------------------------ hình học bàn phím

const KEY_COUNT = LAST_KEY - FIRST_KEY + 1; // 88
const BLACK_PCS = new Set([1, 3, 6, 8, 10]);
const isBlack = (midi: number) => BLACK_PCS.has(midi % 12);
/** Thứ tự phím trắng trong octave (C=0 … B=6); phím đen lấy phím trắng ngay dưới. */
const WHITE_IN_OCTAVE = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const whiteAbs = (midi: number) => Math.floor(midi / 12) * 7 + WHITE_IN_OCTAVE[midi % 12];
const WHITE_BASE = whiteAbs(FIRST_KEY);
const WHITE_COUNT = whiteAbs(LAST_KEY) - WHITE_BASE + 1; // 52

const BLACK_HEIGHT = 0.63; // 95 / 150 mm

interface KeyRect {
  midi: number;
  black: boolean;
  /** Đơn vị: bề rộng một phím trắng. */
  x: number;
  w: number;
}

/**
 * Vị trí phím như đàn thật: phím trắng đều nhau; trong octave, C–E (3 phím trắng) chia 5 ô bằng nhau,
 * F–B (4 phím trắng) chia 7 ô; phím đen chiếm ô lẻ (C# ô 1, D# ô 3; F# ô 1, G# ô 3, A# ô 5).
 */
const KEYS: KeyRect[] = Array.from({ length: KEY_COUNT }, (_, i) => {
  const midi = FIRST_KEY + i;
  const pc = midi % 12;
  if (!isBlack(midi)) return { midi, black: false, x: whiteAbs(midi) - WHITE_BASE, w: 1 };
  const lowGroup = pc < 5; // C–E
  const groupStart = whiteAbs(midi - pc + (lowGroup ? 0 : 5)) - WHITE_BASE;
  const slotW = lowGroup ? 3 / 5 : 4 / 7;
  const slot = lowGroup ? (pc === 1 ? 1 : 3) : pc === 6 ? 1 : pc === 8 ? 3 : 5;
  return { midi, black: true, x: groupStart + slot * slotW, w: slotW };
});
/** Tâm từng phím (đơn vị phím trắng), tăng dần theo midi. */
const CENTERS = KEYS.map((k) => k.x + k.w / 2);

/** midi (có thể lẻ) → toạ độ ngang (đơn vị phím trắng), nội suy giữa tâm các phím. */
function midiToUnit(midi: number): number {
  const f = Math.min(KEY_COUNT - 1, Math.max(0, midi - FIRST_KEY));
  const i = Math.floor(f);
  if (i >= KEY_COUNT - 1) return CENTERS[KEY_COUNT - 1];
  return CENTERS[i] + (CENTERS[i + 1] - CENTERS[i]) * (f - i);
}

/** Ngược lại của midiToUnit. */
function unitToMidi(u: number): number {
  if (u <= CENTERS[0]) return FIRST_KEY;
  if (u >= CENTERS[KEY_COUNT - 1]) return LAST_KEY;
  let lo = 0;
  let hi = KEY_COUNT - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (CENTERS[mid] <= u) lo = mid;
    else hi = mid;
  }
  return FIRST_KEY + lo + (u - CENTERS[lo]) / (CENTERS[hi] - CENTERS[lo]);
}

/** Dải [lo, hi] số nguyên, độ rộng span, tâm gần center nhất, nằm gọn trong 88 phím. */
function rangeAround(center: number, span: number): [number, number] {
  span = Math.round(Math.min(KEY_COUNT - 1, Math.max(1, span)));
  let lo = Math.round(center - span / 2);
  lo = Math.min(LAST_KEY - span, Math.max(FIRST_KEY, lo));
  return [lo, lo + span];
}

// ------------------------------------------------------------------ tìm note theo thời gian

/** Chỉ số đầu tiên có start > t (notes sắp theo start). */
function upperBound(notes: SongNote[], t: number): number {
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (notes[mid].start <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const css = (hex: number) => `#${hex.toString(16).padStart(6, '0')}`;
/** Màu tay theo Cài đặt → Giao diện (đọc lúc vẽ). */
const HAND_CSS: Record<Hand, string> = { get L() { return handCss('L'); }, get R() { return handCss('R'); } };
const USER_CSS = css(USER_COLOR);

const LOOKAHEAD = 3; // giây (theo tempo gốc) hiện ở piano roll "note sắp tới"
/** Phần phím chiếm bao nhiêu chiều cao canvas (phần còn lại là piano roll), giới hạn theo px. */
const KEYS_FRACTION = 0.4;
const KEYS_MIN = 26;
const KEYS_MAX = 40;
/** Canvas thấp (bố cục gọn khi điện thoại nằm ngang): dải phím mỏng hơn để chừa chỗ cho note sắp tới. */
const COMPACT_H = 64;
const COMPACT_KEYS_FRACTION = 0.36;
const COMPACT_KEYS_MIN = 14;
/** Canvas thấp hơn chừng này (px) → bỏ piano roll, chỉ còn dải phím + khung camera. */
const ROLL_MIN_H = 36;
/** Khe (px) cắt ở đầu nhả của mỗi thanh note, để 2 note liền nhau cùng cao độ không dính thành một. */
const NOTE_GAP = 2;
const NOTE_MIN_H = 3;
const SPAN_MIN = 12;
const ZOOM_STEP = 1.2;

interface MinimapProps {
  player: PlaybackEngine;
  rig: CameraRigApi;
  /** Phím người dùng đang giữ (midi → số nguồn giữ). */
  userKeys: ReadonlyMap<number, number>;
}

/**
 * Minimap 88 phím phía trên thanh điều khiển: dải note của bài, phím đang kêu theo màu tay,
 * phím người dùng giữ, note sắp tới, và khung camera (rig.viewRange). Bấm/kéo để dời khung,
 * lăn chuột để phóng to/thu nhỏ. Vẽ bằng requestAnimationFrame thẳng lên canvas, không qua state React.
 */
export function Minimap({ player, rig, userKeys }: MinimapProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    let cssW = 0;
    let cssH = 0;
    let dpr = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const nextDpr = window.devicePixelRatio || 1;
      if (rect.width === cssW && rect.height === cssH && nextDpr === dpr) return;
      cssW = rect.width;
      cssH = rect.height;
      dpr = nextDpr;
      canvas.width = Math.max(1, Math.round(cssW * dpr));
      canvas.height = Math.max(1, Math.round(cssH * dpr));
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    // Dữ liệu theo bài, tính lại khi player đổi bài.
    let song = player.song;
    let maxDur = 0;
    const prepare = () => {
      song = player.song;
      maxDur = 0;
      for (const n of song?.notes ?? []) maxDur = Math.max(maxDur, n.end - n.start);
    };
    prepare();

    // Khung đang kéo: vẽ theo con trỏ ngay, không chờ camera đuổi kịp.
    let drag: { pointerId: number; span: number; grab: number } | null = null;
    let pending: [number, number] | null = null;
    let pendingUntil = 0;

    const sounding = new Map<number, Hand>();

    const draw = () => {
      if (player.song !== song) prepare();
      if (window.devicePixelRatio !== dpr) resize();
      if (cssW <= 0 || cssH <= 0) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const unit = cssW / WHITE_COUNT;
      const roll = cssH >= ROLL_MIN_H;
      const keysH = !roll
        ? cssH
        : cssH < COMPACT_H
          ? Math.round(Math.max(COMPACT_KEYS_MIN, cssH * COMPACT_KEYS_FRACTION))
          : Math.round(Math.min(KEYS_MAX, Math.max(KEYS_MIN, cssH * KEYS_FRACTION)));
      const LANE = roll ? Math.max(8, cssH - keysH - 1) : 0;
      const keysTop = roll ? LANE + 1 : 0;
      const blackH = Math.round(keysH * BLACK_HEIGHT);
      const t = player.time;
      const notes = song?.notes ?? [];

      // Note đang kêu: chỉ xét note bắt đầu trong [t - maxDur, t] (binary search).
      sounding.clear();
      const firstI = upperBound(notes, t - maxDur - 1e-6);
      const nowEnd = upperBound(notes, t);
      for (let i = firstI; i < nowEnd; i++) {
        const n = notes[i];
        if (t < n.end && !sounding.has(n.midi)) sounding.set(n.midi, n.hand);
      }

      // --- piano roll: note sắp tới chảy xuống phía phím; chiều cao thanh = thời gian giữ phím
      if (roll) {
        ctx.fillStyle = 'rgba(10, 11, 14, 0.55)';
        ctx.fillRect(0, 0, cssW, LANE);
        // vạch mờ ở mỗi phím C để định vị octave
        ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
        for (let midi = FIRST_KEY; midi <= LAST_KEY; midi++) {
          if (midi % 12 === 0) ctx.fillRect(Math.round(KEYS[midi - FIRST_KEY].x * unit), 0, 1, LANE);
        }
        if (song) {
          const [rlo, rhi] = song.range;
          const x0 = KEYS[rlo - FIRST_KEY].x * unit;
          const x1 = (KEYS[rhi - FIRST_KEY].x + KEYS[rhi - FIRST_KEY].w) * unit;
          ctx.fillStyle = 'rgba(56, 189, 248, 0.05)';
          ctx.fillRect(x0, 0, x1 - x0, LANE);
          const yOf = (time: number) => LANE * (1 - Math.min(LOOKAHEAD, Math.max(0, time - t)) / LOOKAHEAD);
          const limit = t + LOOKAHEAD;
          // Vẽ phím trắng trước, phím đen sau (thanh phím đen hẹp hơn, nằm đè lên giữa 2 làn trắng).
          for (const pass of [false, true]) {
            for (let i = firstI; i < notes.length; i++) {
              const n = notes[i];
              if (n.start > limit) break;
              if (n.end <= t) continue;
              const k = KEYS[n.midi - FIRST_KEY];
              if (!k || k.black !== pass) continue;
              const yBottom = yOf(n.start);
              const yTop = Math.min(yOf(n.end) + NOTE_GAP, yBottom - NOTE_MIN_H);
              const w = k.black ? k.w * unit * 0.9 : unit * 0.72;
              const x = (k.x + k.w / 2) * unit - w / 2;
              const near = 1 - Math.max(0, n.start - t) / LOOKAHEAD;
              ctx.globalAlpha = 0.55 + 0.45 * near;
              ctx.fillStyle = HAND_CSS[n.hand];
              roundRect(ctx, x, yTop, w, yBottom - yTop, Math.min(3, w / 3));
              ctx.fill();
              ctx.globalAlpha = 1;
              ctx.strokeStyle = 'rgba(10, 11, 14, 0.85)';
              ctx.lineWidth = 1;
              ctx.stroke();
            }
          }
        }
        // vạch "bây giờ"
        ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.fillRect(0, LANE, cssW, 1);
      }

      // --- phím
      const colorOf = (midi: number): string | null =>
        userKeys.has(midi) ? USER_CSS : sounding.has(midi) ? HAND_CSS[sounding.get(midi)!] : null;

      for (const k of KEYS) {
        if (k.black) continue;
        const x = k.x * unit;
        ctx.fillStyle = colorOf(k.midi) ?? '#d6d3cc';
        ctx.fillRect(x, keysTop, unit, keysH);
        ctx.fillStyle = 'rgba(20, 21, 25, 0.55)';
        ctx.fillRect(x, keysTop, Math.min(1, unit * 0.12), keysH);
      }
      for (const k of KEYS) {
        if (!k.black) continue;
        const active = colorOf(k.midi);
        ctx.fillStyle = active ?? '#1d1e23';
        ctx.fillRect(k.x * unit, keysTop, k.w * unit, blackH);
        if (active) {
          // viền tối để phím đen sáng màu vẫn phân biệt với phím trắng bên cạnh
          ctx.strokeStyle = 'rgba(20, 21, 25, 0.8)';
          ctx.lineWidth = 1;
          ctx.strokeRect(k.x * unit + 0.5, keysTop + 0.5, k.w * unit - 1, blackH - 1);
        }
      }
      // C4 (đô giữa): chấm nhỏ để định hướng
      ctx.fillStyle = 'rgba(20, 21, 25, 0.45)';
      const c4 = KEYS[60 - FIRST_KEY];
      ctx.beginPath();
      ctx.arc((c4.x + 0.5) * unit, cssH - 5, Math.min(2, unit * 0.2), 0, Math.PI * 2);
      ctx.fill();

      // --- làm tối phím ngoài dải note của bài
      if (song) {
        const [rlo, rhi] = song.range;
        const x0 = KEYS[rlo - FIRST_KEY].x * unit;
        const x1 = (KEYS[rhi - FIRST_KEY].x + KEYS[rhi - FIRST_KEY].w) * unit;
        ctx.fillStyle = 'rgba(20, 21, 25, 0.5)';
        ctx.fillRect(0, keysTop, Math.max(0, x0), keysH);
        ctx.fillRect(x1, keysTop, Math.max(0, cssW - x1), keysH);
      }

      // --- khung camera
      const now = performance.now();
      const view = drag || now < pendingUntil ? (pending ?? rig.viewRange) : rig.viewRange;
      const [vx0, vx1] = viewPixels(view, unit);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
      ctx.fillRect(vx0, 0, vx1 - vx0, cssH);
      ctx.strokeStyle = drag ? '#ffffff' : 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 2;
      roundRect(ctx, vx0 + 1, 1, Math.max(2, vx1 - vx0 - 2), cssH - 2, 4);
      ctx.stroke();
    };

    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      draw();
    };
    frame();

    // --- tương tác
    const unitAt = (e: { clientX: number }) => {
      const rect = canvas.getBoundingClientRect();
      return ((e.clientX - rect.left) / rect.width) * WHITE_COUNT;
    };
    const focus = (range: [number, number]) => {
      if (pending && pending[0] === range[0] && pending[1] === range[1] && performance.now() < pendingUntil) return;
      pending = range;
      pendingUntil = performance.now() + 700; // camera cần chút thời gian để đuổi kịp
      rig.focusRange(range[0], range[1]);
    };
    const currentSpan = () => {
      const [lo, hi] = rig.viewRange;
      return Math.max(SPAN_MIN, Math.round(hi - lo));
    };

    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      const u = unitAt(e);
      const [u0, u1] = viewPixels(rig.viewRange, 1);
      // Bấm trong khung → kéo giữ nguyên chỗ nắm; bấm ngoài → khung nhảy tới, tâm tại con trỏ.
      const grab = u >= u0 && u <= u1 ? u - (u0 + u1) / 2 : 0;
      drag = { pointerId: e.pointerId, span: currentSpan(), grab };
      canvas.classList.add('dragging');
      focus(rangeAround(unitToMidi(u - grab), drag.span));
    };
    const move = (e: PointerEvent) => {
      if (drag && e.pointerId === drag.pointerId) {
        focus(rangeAround(unitToMidi(unitAt(e) - drag.grab), drag.span));
        return;
      }
      // con trỏ: "grab" khi ở trong khung
      const u = unitAt(e);
      const [u0, u1] = viewPixels(rig.viewRange, 1);
      canvas.style.cursor = u >= u0 && u <= u1 ? 'grab' : 'pointer';
    };
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      drag = null;
      canvas.classList.remove('dragging');
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    };
    const wheel = (e: WheelEvent) => {
      if (e.deltaY === 0) return;
      e.preventDefault();
      const [lo, hi] = pending && performance.now() < pendingUntil ? pending : rig.viewRange;
      const span = hi - lo;
      let next = Math.round(e.deltaY > 0 ? span * ZOOM_STEP : span / ZOOM_STEP);
      if (next === Math.round(span)) next += e.deltaY > 0 ? 1 : -1;
      next = Math.min(KEY_COUNT - 1, Math.max(SPAN_MIN, next));
      focus(rangeAround((lo + hi) / 2, next));
    };

    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('wheel', wheel);
    };
  }, [player, rig, userKeys]);

  return (
    <div className="minimap" title={t('Bấm hoặc kéo để dời khung camera · lăn chuột để phóng to/thu nhỏ')}>
      <canvas ref={canvasRef} aria-label={t('Bản đồ 88 phím và khung camera')} />
    </div>
  );
}

/** Khung [lo, hi] (midi) → [x0, x1] theo đơn vị `unit` mỗi phím trắng; nới nửa phím trắng mỗi bên. */
function viewPixels([lo, hi]: readonly [number, number], unit: number): [number, number] {
  const x0 = Math.max(0, midiToUnit(lo) - 0.5);
  const x1 = Math.min(WHITE_COUNT, midiToUnit(hi) + 0.5);
  return [x0 * unit, Math.max(x0 + 0.5, x1) * unit];
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
}
