// Giao diện: theme màu (gắn data-theme lên <html>, token trong theme.css) và màu hai tay (CSS --hand-l/--hand-r + HAND_COLOR
// cho cảnh 3D / canvas). Lưu ở localStorage `piem.appearance`. Theme có màu là quyền lợi Pro: hết Pro thì tự về theme
// mặc định (lựa chọn vẫn giữ, gia hạn là có lại). Màu tay miễn phí (hỗ trợ người khó phân biệt màu).
import { useSyncExternalStore } from 'react';
import type { Hand } from './core/song';
import type { MsgKey } from './i18n';
import { has, onLicenseChange } from './license/entitlements';

export type ThemeId = 'ivory' | 'violet' | 'ocean' | 'forest' | 'sunset' | 'light';

export interface ThemeInfo {
  id: ThemeId;
  name: MsgKey;
  pro: boolean;
  /** Ô màu xem trước: [nền, bề mặt, màu nhấn]. */
  swatch: [string, string, string];
}

export const THEMES: readonly ThemeInfo[] = [
  { id: 'ivory', name: 'Đen ngà', pro: false, swatch: ['#0d0d0f', '#1e1e21', '#f4efe6'] },
  { id: 'light', name: 'Sáng', pro: false, swatch: ['#f5f3ee', '#ffffff', '#1d1b17'] },
  { id: 'violet', name: 'Tím đêm', pro: true, swatch: ['#0e0c15', '#201b2b', '#b69cff'] },
  { id: 'ocean', name: 'Đại dương', pro: true, swatch: ['#091113', '#162327', '#3ddbb5'] },
  { id: 'forest', name: 'Rừng thông', pro: true, swatch: ['#0c100c', '#1b231b', '#c9e29b'] },
  { id: 'sunset', name: 'Hoàng hôn', pro: true, swatch: ['#130d0d', '#261b1a', '#ff9e8c'] },
];

export const DEFAULT_HAND: Record<Hand, string> = { L: '#f59e0b', R: '#38bdf8' };

/** Màu chọn được cho mỗi tay (không có xanh lá — màu phím người chơi bấm). */
export const HAND_SWATCHES: readonly { color: string; name: MsgKey }[] = [
  { color: '#f59e0b', name: 'Cam' },
  { color: '#38bdf8', name: 'Xanh dương' },
  { color: '#f472b6', name: 'Hồng' },
  { color: '#a78bfa', name: 'Tím' },
  { color: '#f87171', name: 'Đỏ' },
  { color: '#facc15', name: 'Vàng' },
  { color: '#2dd4bf', name: 'Xanh ngọc' },
  { color: '#e7e5e4', name: 'Trắng' },
];

/**
 * Màu tay dạng số cho three.js / canvas. Đối tượng dùng chung, đổi giá trị tại chỗ khi người dùng chọn màu, nên nơi
 * nào đọc lúc vẽ là tự theo; nơi nào dựng sẵn vật liệu (bàn tay ảo) thì nghe onAppearanceChange.
 */
export const HAND_COLOR: Record<Hand, number> = { L: 0xf59e0b, R: 0x38bdf8 };

export const handCss = (hand: Hand): string => `#${HAND_COLOR[hand].toString(16).padStart(6, '0')}`;

export interface Appearance {
  theme: ThemeId;
  hand: Record<Hand, string>;
}

const KEY = 'piem.appearance';
const HEX = /^#[0-9a-f]{6}$/i;

function load(): Appearance {
  const out: Appearance = { theme: 'ivory', hand: { ...DEFAULT_HAND } };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Appearance> | null;
    if (raw && THEMES.some((th) => th.id === raw.theme)) out.theme = raw.theme as ThemeId;
    for (const h of ['L', 'R'] as const) if (typeof raw?.hand?.[h] === 'string' && HEX.test(raw.hand[h])) out.hand[h] = raw.hand[h];
  } catch {
    // hỏng / không có → mặc định
  }
  return out;
}

let state: Appearance = typeof localStorage !== 'undefined' ? load() : { theme: 'ivory', hand: { ...DEFAULT_HAND } };
const listeners = new Set<() => void>();

/** Theme thật sự đang hiện: theme Pro mà không còn quyền thì về mặc định. */
export function effectiveTheme(s: Appearance = state): ThemeId {
  const info = THEMES.find((th) => th.id === s.theme);
  return info && (!info.pro || has('themes')) ? s.theme : 'ivory';
}

export const canUseTheme = (id: ThemeId): boolean => !THEMES.find((th) => th.id === id)?.pro || has('themes');

let applied = '';
function apply(): void {
  if (typeof document === 'undefined') return;
  const theme = effectiveTheme();
  const root = document.documentElement;
  const key = `${theme}|${state.hand.L}|${state.hand.R}`;
  if (key === applied) return;
  applied = key;
  varCache.clear();
  if (theme === 'ivory') delete root.dataset.theme;
  else root.dataset.theme = theme;
  for (const h of ['L', 'R'] as const) {
    root.style.setProperty(h === 'L' ? '--hand-l' : '--hand-r', state.hand[h]);
    HAND_COLOR[h] = parseInt(state.hand[h].slice(1), 16);
  }
  // Thanh trạng thái trình duyệt / Android theo màu nền.
  const bg = getComputedStyle(root).getPropertyValue('--canvas').trim();
  if (bg) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
  listeners.forEach((f) => f());
}

function save(next: Appearance): void {
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // hết chỗ / chế độ riêng tư: vẫn áp dụng trong phiên
  }
  applied = '';
  apply();
}

export const getAppearance = (): Appearance => state;

export function setTheme(theme: ThemeId): void {
  if (theme !== state.theme) save({ ...state, theme });
}

/** Chọn màu cho một tay; trùng màu tay kia thì hai tay đổi màu cho nhau (hai tay không bao giờ cùng màu). */
export function setHandColor(hand: Hand, color: string): void {
  if (!HEX.test(color) || color === state.hand[hand]) return;
  const other = hand === 'L' ? 'R' : 'L';
  const next = { ...state.hand, [hand]: color };
  if (state.hand[other] === color) next[other] = state.hand[hand];
  save({ ...state, hand: next });
}

export function resetHandColors(): void {
  save({ ...state, hand: { ...DEFAULT_HAND } });
}

/** Màu nốt nhạc của bản nhạc (OSMD vẽ trên nền trong suốt của bảng): đậm trên theme sáng, ngà trên nền tối. */
export const musicInk = (): string => (effectiveTheme() === 'light' ? '#2b2925' : '#d6d3cc');

/** Gọi khi theme / màu tay thật sự đổi (đã áp dụng xong lên <html>). */
export function onAppearanceChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useAppearance(): Appearance {
  return useSyncExternalStore(onAppearanceChange, getAppearance, getAppearance);
}

const varCache = new Map<string, string>();
/** Giá trị một biến CSS trên <html> (có cache, xoá khi đổi theme) — dùng được trong vòng vẽ canvas mỗi frame. */
export function cssVar(name: string, fallback: string): string {
  let v = varCache.get(name);
  if (v === undefined) {
    v = typeof document === 'undefined' ? '' : getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    varCache.set(name, v);
  }
  return v || fallback;
}

/** Đọc một token màu (vd '--scene-bg') thành số 0xRRGGBB cho three.js; không đọc được thì `fallback`. */
export function cssColorNumber(name: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return HEX.test(v) ? parseInt(v.slice(1), 16) : fallback;
}

// Áp dụng ngay khi nạp module (trước lần vẽ đầu) và mỗi khi quyền Pro đổi.
apply();
onLicenseChange(() => {
  applied = '';
  apply();
});
