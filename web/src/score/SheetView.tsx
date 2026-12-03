import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
} from 'react';
import type { OpenSheetMusicDisplay } from 'opensheetmusicdisplay';
import type { PlaybackEngine } from '../audio/types';
import type { Song } from '../core/song';
import { cursorSystemIndex, measureRect, renderScore, ScoreFollower, systemBands } from './osmd';
import { t } from '../i18n';
import { effectiveTheme, handCss, musicInk, useAppearance } from '../appearance';
import { useMediaQuery } from '../ui/useMediaQuery';

/** Đồng bộ con trỏ tối đa ~30 lần/giây (con trỏ nhảy theo nốt, không cần mỗi frame). */
const SYNC_MS = 33;
/** Màu tay theo Cài đặt → Giao diện (đọc lúc tô). */
const HAND_COLOR: Record<'L' | 'R', string> = { get L() { return handCss('L'); }, get R() { return handCss('R'); } };
const SIZE_KEY = 'piem.sheet.size';
const LAYOUT_KEY = 'piem.sheet.layout';
/** Người dùng cuộn tay → ngừng tự cuộn; đang phát mà không cuộn thêm trong chừng này (ms) thì theo con trỏ lại. */
const RESUME_MS = 5000;
/** Chế độ một dòng: con trỏ đứng ở chừng này bề ngang khung (phần còn lại để nhìn trước). */
const LINE_ANCHOR = 0.3;
/** Hằng số thời gian (s) cho cuộn ngang mượt theo con trỏ. */
const LINE_SMOOTH = 0.18;
/** Kéo quá chừng này (px) thì là kéo cuộn, không phải bấm để tua. */
const DRAG_PX = 5;
/** Vị trí phát nhảy quá chừng này (s) giữa hai lần đồng bộ → coi là tua → theo con trỏ lại. */
const JUMP_S = 1;

/** Lật trang: khoảng chừa (px) trên/dưới mỗi dòng khuông trong ô. */
const TURN_PAD = 4;

/** Vị trí + cỡ bảng khi người dùng đã kéo / đổi cỡ (px, theo khung .app). null = vị trí mặc định. */
interface PanelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
const RECT_KEY = 'piem.sheet.rect';
const MIN_W = 320;
const MIN_H = 110;
/** Khoảng chừa (px) giữa bảng thả nổi và mép trái / phải khung. */
const SIDE_GAP = 6;
type Edge = 'e' | 'w' | 's' | 'se' | 'sw';

function loadRect(): PanelRect | null {
  try {
    const r = JSON.parse(localStorage.getItem(RECT_KEY) ?? 'null') as PanelRect | null;
    return r && [r.x, r.y, r.w, r.h].every(Number.isFinite) ? r : null;
  } catch {
    return null;
  }
}

/** Giữ cả bảng trong khung W×H (cỡ trong [tối thiểu, khung]). */
/**
 * Giữ cả bảng trong khung W×H, mép trên không cao hơn `minY` (đáy hàng HUD / Cài đặt). Trên điện thoại, vuốt từ mép
 * trên màn hình là thao tác của hệ thống (kéo thanh thông báo) → bảng nằm sát mép trên sẽ không kéo đi được nữa.
 */
function clampRect(r: PanelRect, W: number, H: number, minY = 0): PanelRect {
  // Chừa SIDE_GAP hai bên: vuốt từ mép trái/phải là thao tác "Quay lại" của Android.
  const w = Math.min(Math.max(MIN_W, r.w), Math.max(MIN_W, W - 2 * SIDE_GAP));
  const h = Math.min(Math.max(MIN_H, r.h), Math.max(MIN_H, H - minY));
  const x = Math.min(Math.max(SIDE_GAP, r.x), Math.max(SIDE_GAP, W - w - SIDE_GAP));
  const y = Math.min(Math.max(minY, r.y), Math.max(minY, H - h));
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

/** Đáy hàng trên cùng (px trong khung .app): App đặt biến CSS --sheet-top trên khung cha của bảng. */
function sheetMinTop(parent: HTMLElement | null): number {
  if (!parent) return 0;
  const v = parseFloat(getComputedStyle(parent).getPropertyValue('--sheet-top'));
  return Number.isFinite(v) ? Math.max(0, v) : 0;
}

type SheetSize = 'small' | 'large';
/**
 * line: một dòng khuông dài, trượt ngang qua con trỏ · turn: lật trang — 2 dòng, chơi tới dòng dưới thì dòng trên
 * đổi thành dòng kế tiếp · pages: nhiều dòng, cuộn dọc.
 */
export type SheetLayout = 'line' | 'turn' | 'pages';
export const LAYOUTS: SheetLayout[] = ['line', 'turn', 'pages'];
export const layoutLabel = (l: SheetLayout): string =>
  l === 'line' ? t('1 dòng') : l === 'turn' ? t('Lật trang') : t('Cuộn dọc');
export const layoutTitle = (l: SheetLayout): string =>
  l === 'line'
    ? t('Một dòng khuông trượt ngang theo con trỏ')
    : l === 'turn'
      ? t('Lật trang: 2 dòng, chơi tới dòng dưới thì dòng trên đổi sang dòng kế tiếp')
      : t('Nhiều dòng, cuộn dọc');

function loadSize(): SheetSize {
  try {
    return localStorage.getItem(SIZE_KEY) === 'large' ? 'large' : 'small';
  } catch {
    return 'small';
  }
}

/** Cách hiện bản nhạc đã lưu (App giữ trạng thái, bảng cài đặt và nút trên bảng cùng đổi). */
export function loadLayout(): SheetLayout {
  try {
    const v = localStorage.getItem(LAYOUT_KEY);
    return LAYOUTS.includes(v as SheetLayout) ? (v as SheetLayout) : 'line';
  } catch {
    return 'line';
  }
}

/** Lưu cách hiện bản nhạc. */
export function saveLayout(layout: SheetLayout): void {
  save(LAYOUT_KEY, layout);
}

function save(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // không lưu được thì thôi
  }
}

interface SheetViewProps {
  song: Song;
  /** MusicXML (đã giải nén) của bài. */
  xml: string;
  /** `xml` do app dựng từ bài MIDI (songToMusicXml): ghi chú ở đầu bảng, OSMD tự nối móc. */
  generated?: boolean;
  player: PlaybackEngine;
  onClose: () => void;
  /** Bài đến từ OMR → hiện liên kết "Xem lại bản nhận dạng". */
  onReview?: () => void;
  /** Báo ScoreFollower hiện tại (cho hook dev / test). */
  onFollower?: (f: ScoreFollower | null) => void;
  panelRef?: Ref<HTMLDivElement>;
  layout: SheetLayout;
  onLayoutChange: (layout: SheetLayout) => void;
}

/**
 * Bảng bản nhạc phía trên đàn 3D (OSMD, nền tối), con trỏ chạy theo player.time. Bấm vào một ô nhịp để tua.
 * Chỉ hiện các part có trong bài (part piano), ẩn part hát.
 *
 * Hai cách dàn: "một dòng" (mặc định) — cả bài trên một dải khuông, trượt ngang mượt để con trỏ đứng ở ~30%
 * bề ngang, luôn thấy trước vài ô nhịp; "nhiều dòng" — ngắt dòng theo bề ngang, cuộn dọc khi con trỏ sang dòng.
 *
 * Cuộn tay (lăn chuột, kéo thanh cuộn, kéo bản nhạc) → ngừng tự cuộn để đọc trước; hiện nút "Về con trỏ".
 * Tự theo lại khi: bấm nút, bấm ô nhịp / tua, hoặc đang phát mà 5 s không cuộn thêm.
 */
export function SheetView({ song, xml, generated = false, player, onClose, onReview, onFollower, panelRef, layout, onLayoutChange }: SheetViewProps) {
  // Màn thấp (điện thoại ngang): vẽ khuông nhỏ hơn, bỏ dấu tempo (xem renderScore bên dưới).
  const compactSheet = useMediaQuery('(max-height: 600px)');
  // Đổi theme sáng / tối → vẽ lại với màu nốt hợp nền.
  const theme = effectiveTheme(useAppearance()) === 'light';
  const scrollRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);
  const osmdRef = useRef<OpenSheetMusicDisplay | null>(null);
  const followerRef = useRef<ScoreFollower | null>(null);
  const [size, setSize] = useState<SheetSize>(loadSize);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');

  // ── kéo / đổi cỡ bảng ──
  const panelEl = useRef<HTMLElement | null>(null);
  const setPanel = useCallback(
    (el: HTMLElement | null) => {
      panelEl.current = el;
      if (typeof panelRef === 'function') panelRef(el as HTMLDivElement | null);
      else if (panelRef) (panelRef as { current: HTMLElement | null }).current = el;
    },
    [panelRef],
  );
  const [rect, setRect] = useState<PanelRect | null>(loadRect);
  const gesture = useRef<{ id: number; kind: 'move' | Edge; sx: number; sy: number; start: PanelRect } | null>(null);

  /** Giữ bảng trong khung .app. Lật trang: chiều cao tự động → giữ theo chiều cao thật, không đổi h đã lưu. */
  const fit = useCallback((r: PanelRect): PanelRect => {
    const el = panelEl.current;
    const parent = el?.offsetParent as HTMLElement | null;
    const W = parent?.clientWidth ?? window.innerWidth;
    const H = parent?.clientHeight ?? window.innerHeight;
    const minY = sheetMinTop(parent);
    if (layoutRef.current !== 'turn' || !el) return clampRect(r, W, H, minY);
    return { ...clampRect({ ...r, h: el.offsetHeight }, W, H, minY), h: r.h };
  }, []);

  const startGesture = (kind: 'move' | Edge) => (e: ReactPointerEvent<HTMLElement>) => {
    const el = panelEl.current;
    if (e.button !== 0 || !el) return;
    if (kind === 'move' && (e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    el.classList.add('moving');
    const start = rect ?? { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
    gesture.current = { id: e.pointerId, kind, sx: e.clientX, sy: e.clientY, start };
  };

  const onGestureMove = (e: ReactPointerEvent<HTMLElement>) => {
    const g = gesture.current;
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.sx;
    const dy = e.clientY - g.sy;
    const s = g.start;
    const r = { ...s };
    if (g.kind === 'move') {
      r.x = s.x + dx;
      r.y = s.y + dy;
    } else {
      if (g.kind.includes('e')) r.w = s.w + dx;
      if (g.kind.includes('w')) {
        r.w = Math.max(MIN_W, s.w - dx);
        r.x = s.x + s.w - r.w; // kéo cạnh trái: cạnh phải đứng yên
      }
      if (g.kind.includes('s')) r.h = s.h + dy;
    }
    setRect(fit(r));
  };

  const onGestureEnd = (e: ReactPointerEvent<HTMLElement>) => {
    const g = gesture.current;
    if (!g || e.pointerId !== g.id) return;
    gesture.current = null;
    panelEl.current?.classList.remove('moving');
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setRect((r) => {
      if (r) save(RECT_KEY, JSON.stringify(r));
      return r;
    });
  };

  const resetRect = () => {
    setRect(null);
    try {
      localStorage.removeItem(RECT_KEY);
    } catch {
      // không xoá được thì thôi
    }
  };

  // Cửa sổ thu nhỏ → kéo bảng vào lại trong khung.
  useEffect(() => {
    const onResize = () => setRect((r) => r && fit(r));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [fit]);

  // Báo App đo lại phần bảng che đàn 3D (chỉ đổi vị trí thì ResizeObserver không báo).
  useEffect(() => {
    panelEl.current?.dispatchEvent(new Event('sheetgeometry'));
  }, [rect, layout, size]);

  // ── tự cuộn / cuộn tay ──
  const followRef = useRef(true);
  const [following, setFollowing] = useState(true);
  const userScrollAt = useRef(0);
  /** Chế độ một dòng: scrollLeft đích (cuộn mượt tới đó mỗi frame); null = chưa có. */
  const lineTarget = useRef<number | null>(null);
  const drag = useRef<{ id: number; x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  // ── lật trang ──
  /** Khung con chứa bản vẽ OSMD hiện tại (nằm trong hostRef). */
  const boxRef = useRef<HTMLDivElement | null>(null);
  /** Ô "đọc trước": bản sao tĩnh của bản vẽ, dịch tới dòng kế tiếp. */
  const aheadRef = useRef<HTMLDivElement>(null);
  const turnRef = useRef<{ bands: { top: number; bottom: number }[]; line: number } | null>(null);

  /**
   * Chuẩn bị lật trang sau mỗi lần OSMD vẽ (gọi trước khi tô màu nốt, để bản sao không mang màu con trỏ):
   * đo các dòng khuông, đặt 2 ô cao bằng dòng cao nhất, chép bản vẽ sang ô đọc trước.
   */
  const setupTurn = useCallback((osmd: OpenSheetMusicDisplay, box: HTMLDivElement) => {
    const host = hostRef.current;
    const ahead = aheadRef.current;
    if (!host || !ahead) return;
    box.style.transform = box.style.clipPath = '';
    const bands = systemBands(osmd, box);
    if (!bands.length) return;
    // Lề dưới của một dòng chồng lên số ô nhịp in phía trên dòng kế → dừng trước đỉnh dòng kế.
    for (let i = 0; i + 1 < bands.length; i++) bands[i].bottom = Math.min(bands[i].bottom, bands[i + 1].top - TURN_PAD);
    const slot = Math.ceil(Math.max(...bands.map((b) => b.bottom - b.top)) + 2 * TURN_PAD);
    host.style.height = ahead.style.height = `${slot}px`;
    const clone = box.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('img').forEach((el) => el.remove()); // con trỏ OSMD
    for (const el of [clone, ...clone.querySelectorAll('[id]')]) el.removeAttribute('id');
    ahead.replaceChildren(clone);
    turnRef.current = { bands, line: -1 };
  }, []);

  /** Đặt 2 ô theo dòng chứa con trỏ: dòng chẵn ở ô trên, dòng lẻ ở ô dưới; ô còn lại hiện dòng kế tiếp. */
  const layoutTurn = useCallback((force = false) => {
    const st = turnRef.current;
    const osmd = osmdRef.current;
    const box = boxRef.current;
    const host = hostRef.current;
    const ahead = aheadRef.current;
    if (!st || !osmd || !box || !host || !ahead || !st.bands.length) return;
    const line = Math.min(st.bands.length - 1, Math.max(0, cursorSystemIndex(osmd)));
    if (!force && line === st.line) return;
    st.line = line;
    const top = line % 2 === 0;
    host.style.order = top ? '0' : '1';
    ahead.style.order = top ? '1' : '0';
    host.dataset.line = String(line);
    // Dịch tới dòng cần hiện và cắt đúng dải của dòng đó (ô cao bằng dòng cao nhất → không lộ mép dòng bên cạnh).
    const show = (el: HTMLElement, band: { top: number; bottom: number }) => {
      const below = Math.max(0, el.offsetHeight - band.bottom - TURN_PAD);
      el.style.transform = `translateY(${-(band.top - TURN_PAD)}px)`;
      el.style.clipPath = `inset(${Math.max(0, band.top - TURN_PAD)}px 0 ${below}px 0)`;
    };
    show(box, st.bands[line]);
    const next = st.bands[line + 1];
    const clone = ahead.firstElementChild as HTMLElement | null;
    ahead.dataset.line = next ? String(line + 1) : '';
    if (clone) {
      clone.style.visibility = next ? 'visible' : 'hidden';
      if (next) show(clone, next);
    }
  }, []);

  const pauseFollow = useCallback(() => {
    userScrollAt.current = performance.now();
    if (!followRef.current) return;
    followRef.current = false;
    lineTarget.current = null;
    setFollowing(false);
  }, []);

  /** Cuộn khung để con trỏ nằm trong vùng nhìn. `force`: kể cả khi đang tạm dừng theo con trỏ. */
  const keepCursorVisible = useCallback((smooth: boolean, force = false) => {
    if (!followRef.current && !force) return;
    const el = followerRef.current?.cursorElement;
    const sc = scrollRef.current;
    if (!el || !sc || el.style.display === 'none') return;
    if (layoutRef.current === 'turn') {
      layoutTurn(force);
      return;
    }
    const r = el.getBoundingClientRect();
    const s = sc.getBoundingClientRect();
    if (layoutRef.current === 'line') {
      const x = r.left - s.left + sc.scrollLeft;
      const target = Math.max(0, Math.min(sc.scrollWidth - sc.clientWidth, x - sc.clientWidth * LINE_ANCHOR));
      lineTarget.current = target;
      // Không trượt khi nhảy xa: tua, hoặc bài rất dài bị OSMD ngắt thành nhiều dải (mỗi dải tối đa 32767 px)
      // và con trỏ vừa sang đầu dải kế tiếp.
      if (!smooth || Math.abs(target - sc.scrollLeft) > 2 * sc.clientWidth) sc.scrollLeft = target;
      // Một dòng nhưng hệ khuông cao hơn khung (bảng thu gọn) → giữ khuông trong vùng nhìn theo chiều dọc.
      const top = r.top - s.top + sc.scrollTop;
      if (top < sc.scrollTop || top + r.height > sc.scrollTop + sc.clientHeight) sc.scrollTop = Math.max(0, top - 4);
      return;
    }
    const top = r.top - s.top + sc.scrollTop;
    const margin = 6;
    if (force || top - margin < sc.scrollTop || top + r.height + margin > sc.scrollTop + sc.clientHeight) {
      sc.scrollTo({ top: Math.max(0, top - margin), behavior: smooth ? 'smooth' : 'auto' });
    }
  }, [layoutTurn]);

  const resumeFollow = useCallback(() => {
    followRef.current = true;
    setFollowing(true);
    keepCursorVisible(true, true);
  }, [keepCursorVisible]);

  const updateLabel = useCallback(() => {
    const f = followerRef.current;
    const label = labelRef.current;
    if (!f || !label) return;
    const loc = f.locate(player.time);
    const m = loc ? song.measures?.[loc.playIndex] : undefined;
    label.textContent = m ? t('Ô {n}', { n: m.number || m.scoreIndex + 1 }) : '';
  }, [player, song]);

  // Vẽ bản nhạc + dựng bảng tra con trỏ. Đổi cách dàn → vẽ lại từ đầu.
  useEffect(() => {
    const outer = hostRef.current;
    if (!outer) return;
    // Mỗi lần vẽ một khung con riêng: lần vẽ cũ (bất đồng bộ) xong muộn sau khi đã đổi bài chỉ vẽ vào khung đã gỡ.
    const host = document.createElement('div');
    outer.appendChild(host);
    boxRef.current = host;
    let cancelled = false;
    setState('loading');
    lineTarget.current = null;
    const started = performance.now();
    // Bản dựng từ MIDI chỉ có một part (track của bài là track MIDI, không phải part) → không lọc.
    const parts = generated ? undefined : new Set(song.tracks.map((t) => t.index));
    renderScore(
      host,
      xml,
      {
        // Lật trang hiện 2 dòng → nhỏ hơn chút để bảng không lấn chỗ đàn 3D. Màn thấp (điện thoại ngang) vẽ nhỏ hơn
        // nữa để chừa chỗ cho đàn mà vẫn đủ nốt.
        zoom: compactSheet ? (layout === 'turn' ? 0.46 : 0.52) : layout === 'turn' ? 0.64 : 0.72,
        // Dấu tempo (♩ = …) chiếm cả một khoảng phía trên khuông — thanh bài học / Gõ nhịp đã có tempo.
        drawMetronomeMarks: !compactSheet,
        drawingParameters: 'compacttight',
        drawTitle: false,
        drawSubtitle: false,
        drawComposer: false,
        drawLyricist: false,
        drawCredits: false,
        drawPartNames: false,
        drawPartAbbreviations: false,
        drawMeasureNumbers: true,
        drawLyrics: true,
        defaultColorMusic: musicInk(),
        defaultColorNotehead: musicInk(),
        defaultColorStem: musicInk(),
        defaultColorRest: musicInk(),
        defaultColorLabel: musicInk(),
        defaultColorTitle: musicInk(),
        cursorsOptions: [{ type: 0, color: '#38bdf8', alpha: 0.22, follow: false }],
        // Bản dựng từ MIDI không ghi <beam>: để OSMD tự nối móc theo phách.
        autoBeam: generated,
        renderSingleHorizontalStaffline: layout === 'line',
      },
      parts,
    )
      .then((osmd) => {
        if (cancelled) {
          osmd.clear();
          return;
        }
        osmdRef.current = osmd;
        if (layout === 'turn') setupTurn(osmd, host);
        // Một dòng: bảng cao đúng bằng khuông vừa vẽ (đủ cả hai khuông, không thừa chỗ) — CSS dùng --sheet-fit-h.
        if (layout === 'line') {
          const svg = host.querySelector('svg');
          const h = svg ? svg.getBoundingClientRect().height : 0;
          if (h > 0) outer.closest<HTMLElement>('.sheet-panel')?.style.setProperty('--sheet-fit-h', `${Math.ceil(h) + 6}px`);
        }
        const follower = new ScoreFollower(osmd, song, { highlight: HAND_COLOR, baseColor: musicInk() });
        followerRef.current = follower;
        follower.sync(player.time);
        onFollower?.(follower);
        outer.dataset.renderMs = String(Math.round(performance.now() - started));
        setState('ready');
        requestAnimationFrame(() => {
          keepCursorVisible(false, true);
          updateLabel();
        });
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('SheetView', err);
        setState('error');
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
      followerRef.current?.dispose();
      followerRef.current = null;
      onFollower?.(null);
      osmdRef.current?.clear();
      osmdRef.current = null;
      delete outer.dataset.renderMs;
      host.remove();
      if (boxRef.current === host) boxRef.current = null;
      // Bỏ dàn lật trang (nếu có) để chế độ khác dùng khung như bình thường.
      turnRef.current = null;
      outer.style.height = outer.style.order = '';
      delete outer.dataset.line;
      const ahead = aheadRef.current;
      if (ahead) {
        ahead.replaceChildren();
        ahead.style.height = ahead.style.order = '';
      }
    };
  }, [song, xml, generated, layout, compactSheet, player, onFollower, keepCursorVisible, updateLabel, setupTurn, theme]);

  // Khung đổi bề ngang → nhiều dòng: dàn trang lại; một dòng: chỉ đặt lại vị trí cuộn.
  useEffect(() => {
    const sc = scrollRef.current;
    if (!sc) return;
    let width = sc.clientWidth;
    let timer = 0;
    const ro = new ResizeObserver(() => {
      if (Math.abs(sc.clientWidth - width) < 2) return;
      width = sc.clientWidth;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const osmd = osmdRef.current;
        const f = followerRef.current;
        if (!osmd || !f) return;
        if (layoutRef.current !== 'line') {
          osmd.render();
          const box = boxRef.current;
          if (layoutRef.current === 'turn' && box) setupTurn(osmd, box); // trước refresh: bản sao chưa tô màu
          f.refresh();
        }
        keepCursorVisible(false, true);
      }, 150);
    });
    ro.observe(sc);
    return () => {
      window.clearTimeout(timer);
      ro.disconnect();
    };
  }, [keepCursorVisible, setupTurn]);

  // Mỗi frame: cuộn ngang mượt (một dòng); ~30 Hz: dời con trỏ theo player.time; tự theo lại khi hết thời gian chờ.
  useEffect(() => {
    let raf = 0;
    let last = 0;
    let prev = performance.now();
    let lastTime = player.time;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.1, (now - prev) / 1000);
      prev = now;
      const sc = scrollRef.current;
      const target = lineTarget.current;
      if (sc && target !== null && followRef.current && layoutRef.current === 'line' && !drag.current) {
        const diff = target - sc.scrollLeft;
        if (Math.abs(diff) > 0.5) sc.scrollLeft += diff * (1 - Math.exp(-dt / LINE_SMOOTH));
      }
      if (now - last < SYNC_MS) return;
      last = now;
      const f = followerRef.current;
      if (!f) return;
      const t = player.time;
      const jumped = Math.abs(t - lastTime) > JUMP_S;
      lastTime = t;
      if (!followRef.current && (jumped || (player.playing && now - userScrollAt.current > RESUME_MS))) {
        resumeFollow();
      }
      if (f.sync(t)) {
        keepCursorVisible(player.playing && !jumped);
        updateLabel();
      }
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [player, keepCursorVisible, updateLabel, resumeFollow]);

  // Cuộn tay: lăn chuột (một dòng: lăn dọc → cuộn ngang), kéo thanh cuộn, kéo bản nhạc.
  useEffect(() => {
    const sc = scrollRef.current;
    if (!sc) return;
    const onWheel = (e: WheelEvent) => {
      if (layoutRef.current === 'turn') return; // lật trang: không cuộn tay
      if (layoutRef.current === 'line' && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        const step = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
        sc.scrollLeft += step;
        e.preventDefault();
      }
      pauseFollow();
    };
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || layoutRef.current === 'turn') return;
      // Bấm trên thanh cuộn của khung (ngoài vùng nội dung).
      const box = sc.getBoundingClientRect();
      if (e.clientX - box.left >= sc.clientWidth || e.clientY - box.top >= sc.clientHeight) {
        pauseFollow();
        return;
      }
      drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, left: sc.scrollLeft, top: sc.scrollTop, moved: false };
    };
    const onMove = (e: PointerEvent) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.id) return;
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < DRAG_PX) return;
      if (!d.moved) {
        d.moved = true;
        sc.setPointerCapture(e.pointerId);
        sc.classList.add('dragging');
      }
      pauseFollow();
      sc.scrollLeft = d.left - dx;
      sc.scrollTop = d.top - dy;
    };
    const onUp = (e: PointerEvent) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.id) return;
      drag.current = null;
      sc.classList.remove('dragging');
      if (d.moved) {
        suppressClick.current = true; // kéo xong không tính là bấm để tua
        if (sc.hasPointerCapture(e.pointerId)) sc.releasePointerCapture(e.pointerId);
      }
    };
    sc.addEventListener('wheel', onWheel, { passive: false });
    sc.addEventListener('pointerdown', onDown);
    sc.addEventListener('pointermove', onMove);
    sc.addEventListener('pointerup', onUp);
    sc.addEventListener('pointercancel', onUp);
    return () => {
      sc.removeEventListener('wheel', onWheel);
      sc.removeEventListener('pointerdown', onDown);
      sc.removeEventListener('pointermove', onMove);
      sc.removeEventListener('pointerup', onUp);
      sc.removeEventListener('pointercancel', onUp);
    };
  }, [pauseFollow]);

  // Bấm vào ô nhịp → tua tới lần phát gần vị trí hiện tại nhất của ô đó.
  const onClick = useCallback(
    (e: MouseEvent<HTMLDivElement>) => {
      if (suppressClick.current) {
        suppressClick.current = false;
        return;
      }
      const osmd = osmdRef.current;
      const host = boxRef.current;
      const measures = song.measures;
      if (!osmd || !host || !measures?.length) return;
      // Lật trang: bấm vào ô đọc trước (bản sao) → toạ độ theo bản sao, cùng bố cục với bản vẽ thật.
      const clone = aheadRef.current?.firstElementChild;
      const onClone = !!clone && aheadRef.current!.contains(e.target as Node);
      const box = (onClone ? clone : host).getBoundingClientRect();
      const x = e.clientX - box.left;
      const y = e.clientY - box.top;
      const count = osmd.GraphicSheet?.MeasureList.length ?? 0;
      for (let i = 0; i < count; i++) {
        const r = measureRect(osmd, host, i);
        if (!r || x < r.x || x > r.x + r.width || y < r.y || y > r.y + r.height) continue;
        const t = player.time;
        let best: number | null = null;
        for (const m of measures) {
          if (m.scoreIndex !== i) continue;
          if (best === null || Math.abs(m.start - t) < Math.abs(best - t)) best = m.start;
        }
        if (best !== null) {
          player.seek(best);
          resumeFollow();
        }
        return;
      }
    },
    [player, song, resumeFollow],
  );

  const toggleSize = () => {
    const next: SheetSize = size === 'small' ? 'large' : 'small';
    setSize(next);
    save(SIZE_KEY, next);
  };

  const toggleLayout = () => {
    const next = LAYOUTS[(LAYOUTS.indexOf(layout) + 1) % LAYOUTS.length];
    followRef.current = true;
    setFollowing(true);
    onLayoutChange(next);
  };

  // top: max(...) → vị trí đã lưu (kể cả từ bản cũ, khi chưa có giới hạn này) hay hàng trên cùng cao lên (thanh luyện
  // tập xuống dòng, xoay máy) thì bảng vẫn nằm dưới hàng HUD / Cài đặt mà không cần đo lại bằng JS.
  const panelStyle: CSSProperties | undefined = rect
    ? {
        left: `max(${rect.x}px, ${SIDE_GAP}px)`,
        top: `max(${rect.y}px, var(--sheet-top, 0px))`,
        width: rect.w,
        right: 'auto',
        ...(layout === 'turn' ? {} : { height: rect.h }),
      }
    : undefined;
  const edges: Edge[] = layout === 'turn' ? ['e', 'w'] : ['e', 'w', 's', 'se', 'sw'];

  return (
    <section
      ref={setPanel}
      className={`sheet-panel ${size} ${layout}${rect ? ' floating' : ''}`}
      style={panelStyle}
      aria-label={t('Bản nhạc')}
    >
      <div
        className="sheet-head"
        title={t('Kéo để di chuyển · nhấp đúp để về vị trí mặc định')}
        onPointerDown={startGesture('move')}
        onPointerMove={onGestureMove}
        onPointerUp={onGestureEnd}
        onPointerCancel={onGestureEnd}
        onDoubleClick={(e) => !(e.target as HTMLElement).closest('button') && resetRect()}
      >
        <span className="sheet-title" style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>
          {t('Bản nhạc')}
        </span>
        <span ref={labelRef} className="sheet-measure" />
        {generated && (
          <span
            className="sheet-legend sheet-generated"
            style={{ flexShrink: 10, minWidth: 0, textOverflow: 'ellipsis' }}
            title={t('Bài MIDI không kèm bản nhạc: khuông nhạc được dựng tự động từ note (làm tròn theo phách), có thể khác bản in gốc')}
          >
            {t('Bản nhạc dựng tự động từ MIDI')} ·
          </span>
        )}
        <span className="sheet-legend">
          <span className="dot hand-r" /> {t('phải')} <span className="dot hand-l" /> {t('trái')} · {t('bấm ô nhịp để tua')}
        </span>
        <span className="sheet-spacer" />
        {!following && (
          <button
            type="button"
            className="btn tiny sheet-follow"
            title={t('Cuộn về con trỏ và tự cuộn theo bài lại')}
            onClick={(e) => (e.currentTarget.blur(), resumeFollow())}
          >
            {t('Về con trỏ')}
          </button>
        )}
        {onReview && (
          <button type="button" className="btn tiny" onClick={(e) => (e.currentTarget.blur(), onReview())}>
            {t('Xem lại bản nhận dạng')}
          </button>
        )}
        <button
          type="button"
          className="btn tiny sheet-layout"
          title={t('{title} — bấm để chuyển sang: {next}', {
            title: layoutTitle(layout),
            next: layoutLabel(LAYOUTS[(LAYOUTS.indexOf(layout) + 1) % LAYOUTS.length]),
          })}
          onClick={(e) => (e.currentTarget.blur(), toggleLayout())}
        >
          {layoutLabel(layout)}
        </button>
        {rect && (
          <button
            type="button"
            className="btn tiny"
            title={t('Về vị trí và cỡ mặc định (hoặc nhấp đúp thanh tiêu đề)')}
            onClick={(e) => (e.currentTarget.blur(), resetRect())}
          >
            ⟲
          </button>
        )}
        {layout !== 'turn' && !rect && (
          <button
            type="button"
            className="btn tiny"
            title={size === 'small' ? t('Mở rộng bảng') : t('Thu gọn bảng')}
            onClick={(e) => (e.currentTarget.blur(), toggleSize())}
          >
            {size === 'small' ? '⤢' : '⤡'}
          </button>
        )}
        <button
          type="button"
          className="btn tiny"
          title={t('Ẩn bản nhạc (N)')}
          onClick={(e) => (e.currentTarget.blur(), onClose())}
        >
          ✕
        </button>
      </div>
      <div ref={scrollRef} className="sheet-scroll" onClick={onClick}>
        {state === 'loading' && <div className="sheet-msg">{t('Đang vẽ bản nhạc…')}</div>}
        {state === 'error' && <div className="sheet-msg error">{t('Không vẽ được bản nhạc: {e}', { e: error ?? '' })}</div>}
        <div ref={hostRef} className="osmd-host" />
        {/* Lật trang: ô đọc trước (nội dung do setupTurn gắn, React không quản). */}
        <div ref={aheadRef} className="sheet-ahead" aria-hidden="true" />
      </div>
      {edges.map((edge) => (
        <div
          key={edge}
          className={`sheet-resize ${edge}`}
          aria-hidden="true"
          onPointerDown={startGesture(edge)}
          onPointerMove={onGestureMove}
          onPointerUp={onGestureEnd}
          onPointerCancel={onGestureEnd}
        />
      ))}
    </section>
  );
}
