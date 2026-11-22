// Nội dung dài của khoá học / Tutor (lý thuyết, mục tiêu, mẹo) viết song ngữ ngay trong dữ liệu thay vì qua bảng dịch
// en.ts — mỗi đoạn là một cặp { vi, en }. Câu ngắn của giao diện vẫn dùng t().
import { getLang, t, type MsgKey } from '../i18n';

export interface L {
  vi: string;
  en: string;
}

export const tx = (x: L): string => (getLang() === 'en' ? x.en : x.vi);

export const l = (vi: string, en: string): L => ({ vi, en });

/** Chữ hiển thị: đoạn song ngữ, hoặc khoá dịch có sẵn (tên mức bài, tên bài hát…). */
export type Text = L | MsgKey;

export const say = (x: Text): string => (typeof x === 'string' ? t(x) : tx(x));
