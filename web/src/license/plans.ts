// Gói PiEm Pro dùng chung cho bảng nâng cấp trong app và trang Bảng giá / Tài khoản của landing page.
// Giá thật do máy chủ tính khi tạo đơn (POST /api/billing/checkout); ở đây chỉ để hiển thị.
import type { MsgKey } from '../i18n';

export type PlanOption = 'pro_month' | 'pro_year' | 'pro_lifetime';

export interface PlanInfo {
  id: PlanOption;
  name: MsgKey;
  /** Giá (đồng). */
  price: number;
  /** Đơn vị hiển thị sau giá (null = trả một lần). */
  per: MsgKey | null;
  badge?: MsgKey;
}

export const PLANS: PlanInfo[] = [
  { id: 'pro_month', name: 'Gói 1 tháng', price: 99_000, per: '/ tháng' },
  // 399.000 so với 12 × 99.000 = 1.188.000 → tiết kiệm 66%.
  { id: 'pro_year', name: 'Gói 1 năm', price: 399_000, per: '/ năm', badge: 'Tiết kiệm 66%' },
  { id: 'pro_lifetime', name: 'Trọn đời', price: 999_000, per: null },
];

/** Bảng so sánh Free / Pro (true = có). */
export const PLAN_ROWS: { feature: MsgKey; free: MsgKey | true; pro: MsgKey | true }[] = [
  { feature: 'Đàn 3D, bàn tay ảo, phát MIDI / MusicXML', free: true, pro: true },
  { feature: 'Chấm điểm qua đàn MIDI và micro', free: true, pro: true },
  { feature: 'Khoá Solo', free: '4 chương đầu', pro: 'Cả 8 chương' },
  { feature: 'Khoá Đệm hát', free: 'Chương 1', pro: 'Cả 6 chương' },
  { feature: 'Luyện kỹ năng', free: 'Tìm phím, luyện ngón', pro: 'Cả 7 nhóm' },
  { feature: 'Tutor & bài hát', free: 'Bài Cơ bản', pro: 'Toàn bộ thư viện' },
  { feature: 'PDF → bản nhạc (OMR)', free: '3 trang / tháng', pro: '200 trang / tháng' },
  { feature: 'Sáng tác: nhiều bè, lời, xuất WAV / PDF', free: '—', pro: true },
  { feature: 'Chia sẻ, mời sửa chung, đồng bộ bài sáng tác', free: '—', pro: true },
  { feature: 'Đồng bộ tiến độ học', free: true, pro: true },
];

/** 699000 → "699.000 đ". */
export const formatVnd = (n: number): string => `${n.toLocaleString('vi-VN')} đ`;

/** Nhãn gói (thẻ ở thanh bên, trang Tài khoản). */
export function planLabel(plan: 'free' | 'trial' | 'pro'): MsgKey {
  return plan === 'pro' ? 'PiEm Pro' : plan === 'trial' ? 'Dùng thử Pro' : 'Gói miễn phí';
}
