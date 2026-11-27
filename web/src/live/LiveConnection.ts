// Kết nối WebSocket tới phòng dạy trực tiếp của một lớp (máy chủ: apps/server/src/account/live.rs — giao thức ở đầu file).
//
// Mỗi lần mở xin một vé mới (POST /api/classes/{id}/live/ticket, có đăng nhập) rồi mở ws với vé — token phiên không
// nằm trên URL. Rớt kết nối (mạng chập chờn, máy chủ khởi động lại) → tự kết nối lại, chờ tăng dần 1 → 10 s.
// Dừng hẳn khi: gọi stop(), giáo viên bị máy khác thay chỗ ("replaced"), hoặc máy chủ từ chối vé (không còn ở lớp).

import { isApiError, liveSocketUrl, liveTicket } from '../account/api';

export type LiveRole = 'teacher' | 'student';

/** Màn hình giáo viên đang xem: học trò "xem theo giáo viên" bật / tắt bản nhạc, nốt rơi và phát theo đúng chỗ. */
export interface LiveView {
  sheet: boolean;
  falling: boolean;
  /** Phiên bản bài đã gửi cho phòng (GET /live/song), null = giáo viên chưa mở bài. */
  song: number | null;
  /** Vị trí phát (giây trong bài) lúc gửi. */
  time: number;
  playing: boolean;
  rate: number;
}

/** Một người trong phòng (mỗi tài khoản một dòng). */
export interface LivePersonIn {
  id: string;
  name: string;
  role: LiveRole;
  /** Số thứ tự giơ tay (giơ trước nhỏ hơn), null = không giơ. */
  hand: number | null;
  /** Xin chia sẻ phím đàn / đang chia sẻ. */
  share: 'asked' | 'on' | null;
}

/** Tin máy chủ gửi. */
export type LiveIn =
  | { t: 'welcome'; me: string; role: LiveRole }
  | { t: 'on'; m: number; v: number }
  | { t: 'off'; m: number }
  | { t: 'pedal'; d: boolean }
  | {
      t: 'state';
      /** Giáo viên đang ở trong phòng. */
      on: boolean;
      teacher: string;
      keys: [number, number][];
      pedal: boolean;
      /** Học trò đang chia sẻ phím đàn (null = giáo viên phát). */
      src: string | null;
      presenter: string | null;
    }
  | { t: 'roster'; people: LivePersonIn[] }
  | { t: 'chat'; from: string; name: string; role: LiveRole; text: string; at: number }
  | { t: 'song'; v: number; name: string }
  | ({ t: 'view' } & LiveView)
  | { t: 'viewers'; n: number }
  | { t: 'replaced' };

/** Tin client gửi (phím: chỉ người đang phát; giơ tay / xin chia sẻ: học trò; duyệt: giáo viên; chat: mọi người). */
export type LiveOut =
  | { t: 'on'; m: number; v: number }
  | { t: 'off'; m: number }
  | { t: 'pedal'; d: boolean }
  | { t: 'reset' }
  | { t: 'hand'; up: boolean }
  | { t: 'lower'; u: string }
  | { t: 'share'; on: boolean }
  | { t: 'grant'; u: string }
  | { t: 'deny'; u: string }
  | { t: 'revoke' }
  | { t: 'chat'; text: string }
  | ({ t: 'view' } & LiveView);

/** Độ dài tối đa một tin chat (như MAX_CHAT_CHARS của máy chủ). */
export const MAX_CHAT_CHARS = 300;

/**
 * - connecting: đang mở lần đầu; open: đã kết nối; reconnecting: rớt, đang thử lại;
 * - replaced: giáo viên mở phiên ở máy khác (máy này dừng); denied: máy chủ không cho vào (không còn ở lớp…); closed: đã dừng.
 */
export type LiveConnStatus = 'connecting' | 'open' | 'reconnecting' | 'replaced' | 'denied' | 'closed';

const BACKOFF_MS = [1000, 2000, 4000, 7000, 10_000];

export class LiveConnection {
  status: LiveConnStatus = 'connecting';
  /** Lỗi gần nhất (để hiện cho người dùng), null khi ổn. */
  error: string | null = null;
  onMessage: (msg: LiveIn) => void = () => {};
  onStatus: (status: LiveConnStatus) => void = () => {};
  /** Gọi mỗi lần kết nối (lại) thành công — giáo viên gửi lại trạng thái phím ở đây. */
  onOpen: () => void = () => {};

  private ws: WebSocket | null = null;
  private stopped = false;
  private attempt = 0;
  private timer: number | undefined;

  constructor(
    readonly classId: string,
    readonly role: LiveRole,
  ) {}

  start(): void {
    void this.connect();
  }

  send(msg: LiveOut): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  stop(): void {
    this.stopped = true;
    window.clearTimeout(this.timer);
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = null;
      ws.close();
    }
    this.setStatus('closed');
  }

  private setStatus(s: LiveConnStatus): void {
    if (this.status === s) return;
    this.status = s;
    this.onStatus(s);
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    let ticket: string;
    try {
      const r = await liveTicket(this.classId);
      if (r.role !== this.role) {
        this.error = null;
        this.finish('denied');
        return;
      }
      ticket = r.ticket;
    } catch (e) {
      if (this.stopped) return;
      // 403 / 404: không còn quyền với lớp → dừng; mất mạng / 5xx / 429 → thử lại.
      if (isApiError(e) && (e.status === 401 || e.status === 403 || e.status === 404)) {
        this.error = e.message;
        this.finish('denied');
        return;
      }
      this.error = e instanceof Error ? e.message : String(e);
      this.retry();
      return;
    }
    if (this.stopped) return;
    const ws = new WebSocket(liveSocketUrl(ticket));
    this.ws = ws;
    ws.onopen = () => {
      this.attempt = 0;
      this.error = null;
      this.setStatus('open');
      this.onOpen();
    };
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string') return;
      let msg: LiveIn;
      try {
        msg = JSON.parse(e.data) as LiveIn;
      } catch {
        return;
      }
      if (msg.t === 'replaced') {
        this.finish('replaced');
        return;
      }
      this.onMessage(msg);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.retry();
    };
  }

  private retry(): void {
    if (this.stopped) return;
    const wait = BACKOFF_MS[Math.min(this.attempt, BACKOFF_MS.length - 1)];
    this.attempt++;
    this.setStatus('reconnecting');
    this.timer = window.setTimeout(() => void this.connect(), wait);
  }

  /** Dừng hẳn với trạng thái cuối (replaced / denied). */
  private finish(status: LiveConnStatus): void {
    this.stopped = true;
    window.clearTimeout(this.timer);
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = null;
      ws.close();
    }
    this.setStatus(status);
  }
}
