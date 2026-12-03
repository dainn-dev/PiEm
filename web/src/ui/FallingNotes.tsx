// Kiểu xem "nốt rơi": nốt sắp tới rơi xuống một dải phím 2D (màu theo tay, số ngón trên thanh nốt), đặt cùng chỗ với bảng
// bản nhạc. Dải phím thu theo vùng nốt của bài (tối thiểu 2 quãng tám) nên phím to, dễ nhìn trên điện thoại. Vẽ bằng
// requestAnimationFrame thẳng lên canvas. Kéo mép dưới để đổi chiều cao (nhớ giữa các lần mở; nhấp đúp để về mặc định).
// Phóng to theo chiều ngang (nút −/+, chụm hai ngón, Ctrl + lăn chuột) để phím to, dễ bấm trên điện thoại: khung tự trượt
// theo nốt sắp tới; kéo ngang vùng nốt rơi để tự dời khung (một lúc sau không chạm thì lại tự theo nốt).
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type Ref,
} from 'react';
import type { PlaybackEngine } from '../audio/types';
import type { Hand, SongNote } from '../core/song';
import { USER_COLOR } from '../scene/PlaybackVisualizer';
import { cssVar, handCss } from '../appearance';
import { cellExtentX, fallingRange, isBlack, keyExtentX, WHITE_PITCH, type Range } from '../scene/framing';
import { t } from '../i18n';

const css = (hex: number) => `#${hex.toString(16).padStart(6, '0')}`;
/** Màu tay theo Cài đặt → Giao diện (đọc lúc vẽ). */
const HAND_CSS: Record<Hand, string> = { get L() { return handCss('L'); }, get R() { return handCss('R'); } };
const USER_CSS = css(USER_COLOR);
/** Giây (thời gian bài) hiện phía trên vạch "bây giờ". */
const LOOKAHEAD = 3.2;
const MIN_SPAN = 24;
/** Chiều cao người dùng tự kéo (px), lưu giữa các lần mở. */
const HEIGHT_KEY = 'piem.falling.h';
const MIN_H = 96;
const DOUBLE_TAP_MS = 350;
/** Mức phóng to (số phím trắng thấy được), lưu giữa các lần mở; không có = cả dải của bài. */
const ZOOM_KEY = 'piem.falling.zoom';
/** Phóng to tối đa: còn chừng này phím trắng (1 quãng tám). */
const MIN_WHITES = 7;
/** Mỗi lần bấm −/+ đổi bề rộng khung theo tỉ lệ này. */
const ZOOM_STEP = 0.75;
/** Tự dời khung xong, bao lâu (ms) không chạm thì khung lại tự theo nốt. */
const MANUAL_HOLD_MS = 4000;
/** Khung tự theo nốt: nhìn trước gần (giây trong bài) khi các nốt trong cả LOOKAHEAD không vừa khung. */
const NEAR_AHEAD = 1;

function loadZoom(): number | null {
  try {
    const z = Number(localStorage.getItem(ZOOM_KEY));
    return Number.isFinite(z) && z >= MIN_WHITES ? z : null;
  } catch {
    return null;
  }
}

function saveZoom(z: number | null) {
  try {
    if (z === null) localStorage.removeItem(ZOOM_KEY);
    else localStorage.setItem(ZOOM_KEY, z.toFixed(2));
  } catch {
    // chỉ giữ trong phiên
  }
}

function loadHeight(): number | null {
  try {
    const h = Number(localStorage.getItem(HEIGHT_KEY));
    return Number.isFinite(h) && h >= MIN_H ? h : null;
  } catch {
    return null;
  }
}

function saveHeight(h: number | null) {
  try {
    if (h === null) localStorage.removeItem(HEIGHT_KEY);
    else localStorage.setItem(HEIGHT_KEY, String(Math.round(h)));
  } catch {
    // không lưu được (chế độ riêng tư…) thì chỉ giữ trong phiên
  }
}

interface Lane {
  midi: number;
  black: boolean;
  x: number;
  w: number;
}

/**
 * Làn của từng phím trong dải [lo, hi] (hai đầu là phím trắng): theo đúng hình học phím của đàn 3D (framing.ts) —
 * phím trắng chia đều, phím đen đặt và rộng như trên đàn — để khi camera nhìn từ trên xuống, phím 3D nằm ngay dưới làn.
 * `x0` = toạ độ thế giới (m) ở mép trái canvas, `k` = px trên 1 m (phóng to → canvas chỉ hiện một đoạn của dải).
 */
function lanes(lo: number, hi: number, x0: number, k: number): Map<number, Lane> {
  const out = new Map<number, Lane>();
  for (let m = lo; m <= hi; m++) {
    if (isBlack(m)) {
      const [a, b] = keyExtentX(m);
      out.set(m, { midi: m, black: true, x: (a - x0) * k, w: (b - a) * k });
    } else {
      const [a, b] = cellExtentX(m, m);
      out.set(m, { midi: m, black: false, x: (a - x0) * k, w: (b - a) * k });
    }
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
  /**
   * Bấm được trên dải phím 2D (khi đàn 3D đang ẩn): nhấn/nhả phím đi cùng đường với bấm trên đàn 3D.
   * undefined = dải phím chỉ để xem.
   */
  keys?: { down: (midi: number) => void; up: (midi: number) => void };
  /** Đoạn bàn phím (toạ độ x thế giới, m) đang hiện trên canvas, cập nhật mỗi frame — camera đàn 3D khớp theo đoạn này. */
  viewRef?: MutableRefObject<Range | null>;
}

/** Khung nhìn (dùng chung giữa vòng vẽ và xử lý chạm, không qua React để khỏi vẽ lại). */
interface View {
  /** Mức phóng to người dùng chọn (số phím trắng), null = cả dải. */
  zoom: number | null;
  /** Biên thế giới của cả dải phím của bài. */
  full: Range;
  /** Mép trái và bề rộng khung (m). */
  pos: number;
  span: number;
  /** Bề rộng canvas (px CSS) ở frame vừa vẽ. */
  cssW: number;
  /** Người dùng tự dời khung: tới lúc này (performance.now) mới tự theo nốt lại. */
  manualUntil: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Bề rộng khung (m) ứng với mức phóng to, kẹp trong [1 quãng tám, cả dải]. */
function spanOf(zoom: number | null, full: Range): number {
  const all = full[1] - full[0];
  return zoom === null ? all : clamp(zoom * WHITE_PITCH, Math.min(all, MIN_WHITES * WHITE_PITCH), all);
}

function clampPos(v: View) {
  v.pos = clamp(v.pos, v.full[0], v.full[1] - v.span);
}

/** Phím đen dài bằng chừng này chiều cao dải phím (vẽ và bấm dùng chung). */
const BLACK_LEN = 0.62;

/** Vị trí dải phím trên canvas ở frame vừa vẽ (px CSS), để dò phím khi bấm. */
interface KeyGeom {
  lanes: Map<number, Lane>;
  top: number;
  keysH: number;
}

/** Phím ở toạ độ (x, y) trên canvas: chỉ trong dải phím; phím đen nằm đè lên phím trắng nên dò trước. */
function keyAt(g: KeyGeom | null, x: number, y: number): number | null {
  if (!g || y < g.top || y > g.top + g.keysH) return null;
  if (y <= g.top + g.keysH * BLACK_LEN) {
    for (const k of g.lanes.values()) if (k.black && x >= k.x && x < k.x + k.w) return k.midi;
  }
  for (const k of g.lanes.values()) if (!k.black && x >= k.x && x < k.x + k.w) return k.midi;
  return null;
}

export function FallingNotes({ player, userKeys, practiceHands, onClose, panelRef, keys, viewRef }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const view = useRef<View>({ zoom: loadZoom(), full: [0, 1], pos: 0, span: 1, cssW: 0, manualUntil: 0 });
  /** Nút −/+ bấm được không (đổi khi chạm giới hạn). */
  const [zoomLimits, setZoomLimits] = useState({ canIn: true, canOut: false });
  /** Ngón đang kéo/chụm trên vùng nốt rơi (pointerId → toạ độ x px). */
  const gestures = useRef(new Map<number, number>());

  const syncLimits = useCallback(() => {
    const v = view.current;
    const all = v.full[1] - v.full[0];
    const canIn = v.span > MIN_WHITES * WHITE_PITCH + 1e-6;
    const canOut = v.span < all - 1e-6;
    setZoomLimits((l) => (l.canIn === canIn && l.canOut === canOut ? l : { canIn, canOut }));
  }, []);

  /** Đổi bề rộng khung theo tỉ lệ, giữ nguyên điểm bàn phím dưới toạ độ x (px) — như chụm ngón trên ảnh. */
  const zoomAt = useCallback(
    (xPx: number, factor: number) => {
      const v = view.current;
      if (v.cssW <= 0) return;
      const all = v.full[1] - v.full[0];
      const span = clamp(v.span * factor, Math.min(all, MIN_WHITES * WHITE_PITCH), all);
      const world = v.pos + (xPx * v.span) / v.cssW;
      v.span = span;
      v.pos = world - (xPx * span) / v.cssW;
      v.zoom = span >= all - 1e-6 ? null : span / WHITE_PITCH;
      clampPos(v);
      v.manualUntil = performance.now() + MANUAL_HOLD_MS;
      saveZoom(v.zoom);
      syncLimits();
    },
    [syncLimits],
  );

  /** Dời khung theo ngón kéo (px): nội dung chạy theo ngón. */
  const panBy = useCallback((dxPx: number) => {
    const v = view.current;
    if (v.cssW <= 0) return;
    v.pos -= (dxPx * v.span) / v.cssW;
    clampPos(v);
    v.manualUntil = performance.now() + MANUAL_HOLD_MS;
  }, []);
  const geom = useRef<KeyGeom | null>(null);
  /** Ngón/chuột đang giữ phím nào (pointerId → midi). */
  const held = useRef(new Map<number, number>());
  const keysRef = useRef(keys);
  keysRef.current = keys;

  // Thôi cho bấm (đàn 3D hiện lại) hoặc đóng bảng khi đang giữ phím → nhả hết, không để kẹt nốt.
  useEffect(() => {
    if (!keys) return;
    const map = held.current;
    return () => {
      for (const m of map.values()) keys.up(m);
      map.clear();
    };
  }, [keys]);

  const pointXY = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  const onKeyDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const k = keysRef.current;
    const [x, y] = pointXY(e);
    const midi = k ? keyAt(geom.current, x, y) : null;
    if (!k || midi === null) {
      // Vùng nốt rơi (hoặc dải phím khi không cho bấm): một ngón kéo ngang = dời khung, hai ngón = phóng to/thu nhỏ.
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      gestures.current.set(e.pointerId, x);
      return;
    }
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const prev = held.current.get(e.pointerId);
    if (prev !== undefined) k.up(prev);
    held.current.set(e.pointerId, midi);
    k.down(midi);
  };
  const onKeyMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const g = gestures.current;
    const old = g.get(e.pointerId);
    if (old !== undefined) {
      const x = pointXY(e)[0];
      if (g.size >= 2) {
        const [a, b] = [...g.keys()];
        const mid0 = (g.get(a)! + g.get(b)!) / 2;
        const d0 = Math.abs(g.get(b)! - g.get(a)!);
        g.set(e.pointerId, x);
        const mid1 = (g.get(a)! + g.get(b)!) / 2;
        const d1 = Math.abs(g.get(b)! - g.get(a)!);
        // Chụm ngón: phóng to/thu nhỏ quanh điểm giữa hai ngón, đồng thời dời theo điểm giữa.
        if (d0 > 8 && d1 > 8) zoomAt(mid0, d0 / d1);
        panBy(mid1 - mid0);
      } else {
        g.set(e.pointerId, x);
        panBy(x - old);
      }
      return;
    }
    const k = keysRef.current;
    if (!k) return;
    const [x, y] = pointXY(e);
    const midi = keyAt(geom.current, x, y);
    e.currentTarget.style.cursor = midi !== null ? 'pointer' : '';
    const prev = held.current.get(e.pointerId);
    // Lướt ngón qua các phím (glissando); trượt ra ngoài dải phím thì giữ phím cuối.
    if (prev === undefined || midi === null || midi === prev) return;
    k.up(prev);
    held.current.set(e.pointerId, midi);
    k.down(midi);
  };
  const onKeyUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    gestures.current.delete(e.pointerId);
    const prev = held.current.get(e.pointerId);
    if (prev === undefined) return;
    held.current.delete(e.pointerId);
    keysRef.current?.up(prev);
  };
  const panelEl = useRef<HTMLDivElement | null>(null);
  const setPanel = useCallback(
    (el: HTMLDivElement | null) => {
      panelEl.current = el;
      if (typeof panelRef === 'function') panelRef(el);
      else if (panelRef) (panelRef as { current: HTMLDivElement | null }).current = el;
    },
    [panelRef],
  );
  const [height, setHeight] = useState<number | null>(loadHeight);
  const drag = useRef<{ id: number; sy: number; h: number; moved: boolean } | null>(null);
  /** Lúc thả tay lần bấm trước (không kéo) — bấm lần nữa trong DOUBLE_TAP_MS = về mặc định. Tự nhận vì `dblclick`
   *  không chắc có trên màn cảm ứng. */
  const lastTap = useRef(0);

  // App đo lại bố cục (giới hạn chiều cao, vùng che đàn 3D): bảng đã tự kéo được cao hơn mức mặc định, nên App cần biết
  // ngay cả khi chiều cao chưa đổi (ResizeObserver không báo).
  const announce = () => {
    panelEl.current?.dispatchEvent(new Event('fallinggeometry'));
  };
  useEffect(announce, [height]);

  const resetHeight = () => {
    setHeight(null);
    saveHeight(null);
    if (panelEl.current) delete panelEl.current.dataset.resized;
  };

  const onResizeDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = panelEl.current;
    if (e.button !== 0 || !el) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    if (performance.now() - lastTap.current < DOUBLE_TAP_MS) {
      lastTap.current = 0;
      resetHeight();
      return;
    }
    el.dataset.resized = '1';
    announce();
    drag.current = { id: e.pointerId, sy: e.clientY, h: el.offsetHeight, moved: false };
  };
  const onResizeMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const el = panelEl.current;
    if (!d || !el || e.pointerId !== d.id) return;
    if (!d.moved && Math.abs(e.clientY - d.sy) < 4) return;
    d.moved = true;
    const max = parseFloat(getComputedStyle(el).maxHeight);
    const h = Math.max(MIN_H, d.h + e.clientY - d.sy);
    setHeight(Number.isFinite(max) ? Math.min(h, Math.max(MIN_H, max)) : h);
  };
  const onResizeEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    drag.current = null;
    lastTap.current = d.moved ? 0 : performance.now();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setHeight((h) => {
      saveHeight(h);
      // Chỉ bấm, không kéo: bỏ cờ đã đặt lúc bấm xuống.
      if (h === null && panelEl.current) delete panelEl.current.dataset.resized;
      return h;
    });
    announce();
  };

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
    let range: [number, number] = [48, 72]; // C3–C5
    const v = view.current;
    const prepare = () => {
      song = player.song;
      maxDur = 0;
      for (const n of song?.notes ?? []) maxDur = Math.max(maxDur, n.end - n.start);
      if (song) range = fallingRange(song.range, MIN_SPAN);
      v.full = cellExtentX(range[0], range[1]);
      v.span = spanOf(v.zoom, v.full);
      v.pos = v.full[0];
      v.manualUntil = 0;
      syncLimits();
    };
    prepare();
    const sounding = new Map<number, Hand>();

    /** Biên thế giới các nốt kêu trong [t0, t0 + ahead] (chừa nửa phím mỗi bên); không có → null. */
    const notesX = (notes: SongNote[], t0: number, ahead: number): Range | null => {
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = upperBound(notes, t0 - maxDur - 1e-6); i < notes.length; i++) {
        const n = notes[i];
        if (n.start > t0 + ahead) break;
        if (n.end <= t0) continue;
        lo = Math.min(lo, n.midi);
        hi = Math.max(hi, n.midi);
      }
      if (lo > hi) return null;
      return [keyExtentX(lo)[0] - WHITE_PITCH / 2, keyExtentX(hi)[1] + WHITE_PITCH / 2];
    };

    /**
     * Đang phóng to và người dùng không tự dời: trượt khung (mượt) tới chỗ thấy các nốt sắp tới, dời ít nhất có thể.
     * Nốt trong cả LOOKAHEAD không vừa khung → chỉ lo các nốt gần (NEAR_AHEAD); vẫn không vừa → canh giữa.
     */
    const follow = (notes: SongNote[], t0: number, dt: number) => {
      if (v.span >= v.full[1] - v.full[0] - 1e-6 || performance.now() < v.manualUntil) return;
      const far = notesX(notes, t0, LOOKAHEAD);
      const use = far && far[1] - far[0] <= v.span ? far : (notesX(notes, t0, NEAR_AHEAD) ?? far);
      if (!use) return;
      const target = use[1] - use[0] > v.span ? (use[0] + use[1] - v.span) / 2 : clamp(v.pos, use[1] - v.span, use[0]);
      v.pos += (target - v.pos) * (1 - Math.exp(-dt * 5));
      clampPos(v);
    };

    let last = performance.now();
    const draw = () => {
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (player.song !== song) prepare();
      if (cssW <= 0 || cssH <= 0) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);
      const t0 = player.time;
      const notes = song?.notes ?? [];
      v.cssW = cssW;
      follow(notes, t0, dt);
      if (viewRef) viewRef.current = [v.pos, v.pos + v.span];
      const L = lanes(range[0], range[1], v.pos, cssW / v.span);
      // Bấm được (đàn 3D ẩn): phím cao hơn cho dễ chạm.
      const keysH = keysRef.current
        ? Math.round(clamp(cssH * 0.3, 44, 110))
        : Math.round(Math.min(70, Math.max(34, cssH * 0.22)));
      const lane = cssH - keysH - 2;
      const hands = practiceHands();

      // nền làn: vạch mờ ở mỗi phím Đô, phím đen tối hơn
      ctx.fillStyle = cssVar('--stage-bg', '#0d0e12');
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
      geom.current = { lanes: L, top, keysH };
      const color = (m: number) => (userKeys.has(m) ? USER_CSS : sounding.has(m) ? HAND_CSS[sounding.get(m)!] : null);
      for (const k of L.values()) {
        if (k.black) continue;
        ctx.fillStyle = color(k.midi) ?? '#ece9e2';
        ctx.fillRect(k.x + 0.5, top, k.w - 1, keysH);
        if (k.midi % 12 === 0) {
          ctx.fillStyle = 'rgba(30,30,36,0.6)';
          ctx.font = `600 ${Math.min(13, k.w * 0.45)}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(`C${Math.floor(k.midi / 12) - 1}`, k.x + k.w / 2, top + keysH - 3);
        }
      }
      for (const k of L.values()) {
        if (!k.black) continue;
        ctx.fillStyle = color(k.midi) ?? '#1b1c21';
        rr(ctx, k.x, top, k.w, keysH * BLACK_LEN, 2);
        ctx.fill();
      }
    };

    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      draw();
    };
    frame();
    // Ctrl + lăn (cũng là chụm hai ngón trên touchpad) = phóng to quanh con trỏ; lăn ngang / Shift + lăn = dời khung.
    const onWheel = (e: WheelEvent) => {
      const x = e.clientX - canvas.getBoundingClientRect().left;
      if (e.ctrlKey) {
        e.preventDefault();
        zoomAt(x, Math.exp(e.deltaY * 0.01));
      } else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        e.preventDefault();
        panBy(-(e.deltaX || e.deltaY));
      }
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener('wheel', onWheel);
      if (viewRef) viewRef.current = null;
    };
  }, [player, userKeys, practiceHands, viewRef, zoomAt, panBy, syncLimits]);

  return (
    <div
      ref={setPanel}
      className={`sheet-panel falling-panel large${keys ? ' playable' : ''}`}
      role="region"
      aria-label={t('Nốt rơi')}
      data-resized={height !== null ? '1' : undefined}
      style={height !== null ? { height } : undefined}
    >
      <div className="sheet-head">
        <span className="sheet-title">{t('Nốt rơi')}</span>
        <span className="falling-legend">
          <i style={{ background: HAND_CSS.R }} /> {t('phải')} <i style={{ background: HAND_CSS.L }} /> {t('trái')}
        </span>
        <span className="sheet-spacer" />
        <button
          type="button"
          className="btn tiny"
          title={t('Thu nhỏ')}
          aria-label={t('Thu nhỏ')}
          disabled={!zoomLimits.canOut}
          onClick={() => zoomAt(view.current.cssW / 2, 1 / ZOOM_STEP)}
        >
          −
        </button>
        <button
          type="button"
          className="btn tiny"
          title={t('Phóng to (hoặc chụm hai ngón trên vùng nốt rơi)')}
          aria-label={t('Phóng to')}
          disabled={!zoomLimits.canIn}
          onClick={() => zoomAt(view.current.cssW / 2, ZOOM_STEP)}
        >
          +
        </button>
        <button type="button" className="btn tiny" title={t('Đóng')} onClick={(e) => (e.currentTarget.blur(), onClose())}>
          ✕
        </button>
      </div>
      <canvas
        ref={canvasRef}
        className={`falling-canvas${keys ? ' playable' : ''}`}
        onPointerDown={onKeyDown}
        onPointerMove={onKeyMove}
        onPointerUp={onKeyUp}
        onPointerCancel={onKeyUp}
        onLostPointerCapture={onKeyUp}
      />
      <div
        className="falling-resize"
        title={t('Kéo để đổi chiều cao · nhấp đúp để về mặc định')}
        aria-hidden="true"
        onPointerDown={onResizeDown}
        onPointerMove={onResizeMove}
        onPointerUp={onResizeEnd}
        onPointerCancel={onResizeEnd}
      />
    </div>
  );
}
