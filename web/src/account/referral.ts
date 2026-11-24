// Giới thiệu bạn bè: link https://piano.dainn.online/?ref=MÃ. Trang nào mở với `?ref=` cũng lưu mã (lần chạm đầu
// tiên thắng, giữ 60 ngày) vào localStorage; api.ts gửi kèm `ref` khi đăng ký / đăng nhập (máy chủ chỉ tính khi tài
// khoản vừa được tạo, xem apps/server/src/account/referral.rs) và xoá sau khi đăng nhập xong.

const KEY = 'piem.referral';
const TTL_MS = 60 * 86_400_000;
const CODE_RE = /^[A-HJ-NP-Z2-9]{8}$/;

interface Stored {
  code: string;
  at: number;
}

function read(): Stored | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Stored;
    if (typeof v?.code !== 'string' || typeof v.at !== 'number' || Date.now() - v.at > TTL_MS) {
      localStorage.removeItem(KEY);
      return null;
    }
    return v;
  } catch {
    return null;
  }
}

/** Đọc `?ref=` của trang hiện tại: lưu nếu chưa có mã còn hạn, rồi bỏ tham số khỏi thanh địa chỉ. */
export function captureReferral(loc: Location = window.location): void {
  let url: URL;
  try {
    url = new URL(loc.href);
  } catch {
    return;
  }
  const raw = url.searchParams.get('ref');
  if (raw === null) return;
  const code = raw.trim().toUpperCase();
  if (CODE_RE.test(code) && !read()) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ code, at: Date.now() } satisfies Stored));
    } catch {
      // localStorage bị chặn: bỏ qua
    }
  }
  url.searchParams.delete('ref');
  try {
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  } catch {
    // bỏ qua
  }
}

/** Mã giới thiệu đang chờ (còn hạn) để gửi kèm khi đăng ký. */
export function pendingReferral(): string | undefined {
  return read()?.code;
}

/** Đã đăng nhập xong (tài khoản mới đã được ghi nhận, hoặc tài khoản cũ không cần nữa). */
export function clearReferral(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // bỏ qua
  }
}
