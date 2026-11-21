// Đa ngôn ngữ (tiếng Việt / tiếng Anh) kiểu gettext: câu tiếng Việt trong code chính là khoá, `t('Mở bài')`.
// Tiếng Việt trả lại nguyên câu; tiếng Anh tra trong EN (en.ts). Khoá phải có trong EN (kiểu MsgKey) → thiếu bản dịch
// là lỗi typecheck. Tham số: `t('Có bản mới {v}', { v: '0.5.0' })`.
// Đổi ngôn ngữ: Root (main.tsx) theo dõi useLang() và vẽ lại cả cây; chuỗi do controller tạo sẵn (thông báo lỗi…)
// giữ ngôn ngữ lúc tạo.
import { useSyncExternalStore } from 'react';
import { EN } from './en';

export type Lang = 'vi' | 'en';
export type MsgKey = keyof typeof EN;
export type MsgParams = Record<string, string | number>;

const KEY = 'piem.lang';

function detect(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'vi' || saved === 'en') return saved;
  } catch {
    // không đọc được → theo trình duyệt
  }
  const langs = typeof navigator !== 'undefined' ? navigator.languages ?? [navigator.language] : [];
  return langs.some((l) => /^vi\b/i.test(l)) || langs.length === 0 ? 'vi' : 'en';
}

let lang: Lang = detect();
const listeners = new Set<() => void>();
if (typeof document !== 'undefined') document.documentElement.lang = lang;

export function getLang(): Lang {
  return lang;
}

export function setLang(next: Lang): void {
  if (next === lang) return;
  lang = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // không lưu được thì thôi
  }
  document.documentElement.lang = next;
  for (const cb of listeners) cb();
}

export function onLangChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Ngôn ngữ hiện tại; component gọi hook này được vẽ lại khi đổi ngôn ngữ. */
export function useLang(): Lang {
  return useSyncExternalStore(onLangChange, getLang, getLang);
}

/** Dịch một câu (khoá = câu tiếng Việt), thay {tham_số}. */
export function t(key: MsgKey, params?: MsgParams): string {
  const s: string = lang === 'en' ? EN[key] : key;
  return params ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m)) : s;
}

/** Locale cho Intl / toLocaleString. */
export const locale = (): string => (lang === 'en' ? 'en-US' : 'vi-VN');

/** Số nguyên có phân cách hàng nghìn theo ngôn ngữ. */
export const fmtInt = (n: number): string => n.toLocaleString(locale());

/** Số thập phân theo ngôn ngữ (vi: 1,2 · en: 1.2). */
export const fmtDec = (n: number, digits = 1): string =>
  n.toLocaleString(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
