// Kiểu dữ liệu của API tài khoản / bài / chia sẻ / tiến độ (apps/server/src/account, JSON camelCase).
// Mốc thời gian: ms từ epoch (số nguyên).

import type { Composition } from '../compose/types';

export interface User {
  id: string;
  email: string;
  /** Tên hiển thị (từ Google), có thể thiếu. */
  name?: string;
  created: number;
  /** Đã đặt mật khẩu (tài khoản cũ / Google có thể chưa có). Máy chủ cũ không gửi → coi như chưa. */
  hasPassword?: boolean;
}

export interface AuthConfig {
  /** Client ID của Google Sign-In; null = máy chủ chưa bật đăng nhập Google. */
  googleClientId: string | null;
  /** 'log' = máy chủ chưa cấu hình SMTP (mã chỉ in ra log máy chủ). */
  emailDelivery: 'resend' | 'smtp' | 'log';
  /** Máy chủ chạy chế độ phát triển (trả devCode). */
  dev: boolean;
  /** Site key Google reCAPTCHA v2; có thì đăng ký / gửi mã / quên mật khẩu / đăng nhập mật khẩu cần token captcha.
   *  Máy chủ cũ không có trường này. */
  recaptchaSiteKey?: string | null;
}

export interface LoginResult {
  token: string;
  user: User;
  expires: number;
}

export interface EmailCodeResult {
  ok: true;
  /** Chỉ có khi máy chủ chạy PIEM_DEV=1. */
  devCode?: string;
}

export type PieceRole = 'owner' | 'edit';

export interface PieceMeta {
  id: string;
  title: string;
  rev: number;
  modified: number;
  /** Đang trong thùng rác (xoá mềm, giữ 30 ngày). */
  deleted: boolean;
  /** Email chủ bài. */
  owner: string;
  role: PieceRole;
  /** Cỡ JSON (byte, chưa nén). */
  size: number;
}

export interface PieceDoc {
  id: string;
  rev: number;
  data: Composition;
  title: string;
  modified: number;
  deleted: boolean;
  role: PieceRole;
}

/** Bản trên máy chủ khi PUT bị 409 — client gộp 3 chiều với bản chung gần nhất rồi PUT lại với `baseRev = rev`. */
export interface Conflict<T> {
  rev: number;
  /** null: máy chủ chưa có bản nào (PUT bài mới với baseRev ≠ 0). */
  data: T | null;
  /** Chỉ có với bài: bài trên máy chủ đang trong thùng rác. */
  deleted?: boolean;
}

export type PutResult<T> = { ok: true; rev: number; modified: number } | { ok: false; conflict: Conflict<T> };

export interface HistoryEntry {
  rev: number;
  modified: number;
  size: number;
  /** Email người ghi bản này; null nếu tài khoản đó đã xoá. */
  author: string | null;
}

export interface HistoryDoc {
  rev: number;
  modified: number;
  data: Composition;
}

export type ShareMode = 'snapshot' | 'live';

export interface ShareInfo {
  /** Mã ≥ 128 bit (base64url). */
  code: string;
  /** Link đầy đủ `${PIEM_PUBLIC_URL}/s/<code>`. */
  url: string;
  mode: ShareMode;
  allowDownload: boolean;
  created: number;
  /** Bản chụp: rev lúc chụp; live: null. */
  rev: number | null;
}

/** Nội dung mở bằng link chia sẻ (công khai, không cần đăng nhập). */
export interface SharedPiece {
  title: string;
  composer: string | null;
  data: Composition;
  allowDownload: boolean;
  mode: ShareMode;
  rev: number;
}

export interface Collaborator {
  email: string;
  added: number;
}

export interface CollaboratorList {
  /** Email chủ bài. */
  owner: string;
  collaborators: Collaborator[];
}

export interface ProgressDoc<T> {
  /** 0 = máy chủ chưa có gì. */
  rev: number;
  modified: number;
  data: T | null;
}

export interface SessionInfo {
  id: string;
  created: number;
  lastUsed: number;
  expires: number;
  userAgent: string | null;
  ip: string | null;
  deviceId: string | null;
  isCurrent: boolean;
}

export interface ExportData {
  user: User;
  exportedAt: number;
  pieces: Array<{
    id: string;
    title: string;
    composer?: string;
    rev: number;
    modified: number;
    data: unknown;
    history: Array<{
      rev: number;
      modified: number;
      author: string | null;
      data: unknown;
    }>;
  }>;
  progress: unknown;
  license: unknown;
}
