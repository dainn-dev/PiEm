// Gói PiEm Pro dùng chung cho bảng nâng cấp trong app và trang Bảng giá / Tài khoản của landing page.
// Giá soạn ở mục "Bảng giá" trong CMS; máy chủ tính giá khi tạo đơn (POST /api/billing/checkout) và trả giá đang bán ở
// GET /api/billing/plans — `usePlans()` lấy giá đó, chưa lấy được (mất mạng, máy chủ cũ) thì dùng giá mặc định dưới đây.
import { useEffect, useState } from 'react';
import { apiUrl, type SaleInfo } from '../account/api';
import { t, type MsgKey } from '../i18n';

export type PlanOption = 'pro_month' | 'pro_year' | 'pro_lifetime';

export interface PlanInfo {
  id: PlanOption;
  name: MsgKey;
  /** Giá phải trả (đồng) — đã tính flash sale nếu đang chạy. */
  price: number;
  /** Giá thường khi đang sale (để gạch ngang); không sale thì không có. */
  original?: number;
  /** Flash sale đang áp cho gói (nhãn, lúc kết thúc). */
  sale?: SaleInfo | null;
  /** Đơn vị hiển thị sau giá (null = trả một lần). */
  per: MsgKey | null;
  /** Nhãn nổi bật đã dịch (gói năm: "Tiết kiệm N%" so với 12 tháng). */
  badge?: string;
}

/** Tên / đơn vị gói và giá mặc định (khi chưa lấy được giá từ máy chủ). Hiển thị giá dùng `usePlans()`. */
export const PLANS: readonly PlanInfo[] = [
  { id: 'pro_month', name: 'Gói 1 tháng', price: 99_000, per: '/ tháng' },
  { id: 'pro_year', name: 'Gói 1 năm', price: 399_000, per: '/ năm' },
  { id: 'pro_lifetime', name: 'Trọn đời', price: 999_000, per: null },
];

/** Giá đang bán từ máy chủ (đồng), theo gói: giá phải trả, giá thường, sale. */
const live: Partial<Record<PlanOption, { amount: number; original: number; sale: SaleInfo | null }>> = {};
let loading: Promise<void> | null = null;
const subscribers = new Set<() => void>();

function loadPrices(): Promise<void> {
  loading ??= fetch(apiUrl('/api/billing/plans'))
    .then((r) => (r.ok ? r.json() : null))
    .then((body: { plans?: { id: PlanOption; amount?: number; original?: number; sale?: SaleInfo | null }[] } | null) => {
      for (const p of body?.plans ?? [])
        if (typeof p.amount === 'number' && p.amount > 0)
          // Máy chủ cũ không có `original` / `sale`.
          live[p.id] = { amount: p.amount, original: typeof p.original === 'number' ? p.original : p.amount, sale: p.sale ?? null };
      subscribers.forEach((f) => f());
      // Sale hết giờ → lấy lại giá (một lần, khi tới giờ kết thúc sớm nhất trong vòng 24 giờ).
      const ends = Object.values(live)
        .map((l) => l?.sale?.endsAt ?? Infinity)
        .reduce((a, b) => Math.min(a, b), Infinity);
      const wait = ends - Date.now();
      if (wait > 0 && wait < 86_400_000)
        setTimeout(() => {
          loading = null;
          void loadPrices();
        }, wait + 1000);
    })
    .catch(() => {
      loading = null; // lần sau mở lại thì thử tiếp
    });
  return loading;
}

/** Gói kèm giá hiện hành (giá máy chủ nếu đã lấy được, đã tính flash sale) và % tiết kiệm của gói năm (theo giá thường). */
export function currentPlans(): PlanInfo[] {
  const list: PlanInfo[] = PLANS.map((p) => {
    const l = live[p.id];
    if (!l) return { ...p };
    const onSale = !!l.sale && l.amount < l.original;
    return { ...p, price: l.amount, ...(onSale ? { original: l.original, sale: l.sale } : {}) };
  });
  const pct = yearSavingPct(list.map((p) => ({ ...p, price: p.original ?? p.price })));
  if (pct !== null) list[1] = { ...list[1], badge: t('Tiết kiệm {n}%', { n: pct }) };
  return list;
}

/** % tiết kiệm của gói năm so với trả 12 tháng; dưới 5% thì không nêu. */
export function yearSavingPct(plans: readonly PlanInfo[]): number | null {
  const month = plans.find((p) => p.id === 'pro_month')?.price;
  const year = plans.find((p) => p.id === 'pro_year')?.price;
  if (!month || !year) return null;
  const pct = Math.round((1 - year / (12 * month)) * 100);
  return pct >= 5 ? pct : null;
}

/** Hook: gói với giá từ máy chủ (vẽ lại khi giá về). */
export function usePlans(): PlanInfo[] {
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((x) => x + 1);
    subscribers.add(f);
    void loadPrices();
    return () => {
      subscribers.delete(f);
    };
  }, []);
  return currentPlans();
}

/** Bảng so sánh Free / Pro (true = có). */
export const PLAN_ROWS: { feature: MsgKey; free: MsgKey | true; pro: MsgKey | true }[] = [
  { feature: 'Đàn 3D, bàn tay ảo, phát MIDI / MusicXML', free: true, pro: true },
  { feature: 'Chấm điểm qua đàn MIDI và micro', free: true, pro: true },
  { feature: 'Khoá Solo', free: '4 chương đầu', pro: 'Cả 8 chương' },
  { feature: 'Khoá Đệm hát', free: 'Chương 1', pro: 'Cả 6 chương' },
  { feature: 'Luyện kỹ năng', free: 'Tìm phím, luyện ngón', pro: 'Cả 7 nhóm' },
  { feature: 'Tutor & bài hát', free: 'Bài Cơ bản', pro: 'Toàn bộ thư viện' },
  { feature: 'PDF → bản nhạc (OMR)', free: '—', pro: '200 trang / tháng' },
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
