// Mã ưu đãi và flash sale dùng chung cho bảng Nâng cấp trong app (UpgradeSheet) và khối mua gói của landing (Checkout).
// Ô mã: bấm Áp dụng → hỏi giá (`POST /api/billing/quote`). Mã giảm giá / tặng thêm ngày → hiện giá mới và gửi kèm khi tạo
// đơn; mã tặng ngày Pro (`days`, máy chủ báo `promo_redeem_only`) → đổi mã ngay như trước (`/api/license/redeem`).
// Mã giảm giá không cộng dồn với flash sale: máy chủ chọn giá tốt hơn cho khách (`code.applied = false` khi sale thắng).
import { useCallback, useEffect, useRef, useState } from 'react';
import { quotePrice, redeemPromo, type PriceQuote, type SaleInfo } from '../account/api';
import { getLang, t } from '../i18n';
import { formatVnd, type PlanOption } from './plans';
import { useCountdown } from './orderTimer';
import { serverErrorCode } from './upgrade';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface PromoState {
  input: string;
  setInput: (v: string) => void;
  /** Báo giá có mã (đúng gói đang chọn); null = chưa áp mã. */
  quote: PriceQuote | null;
  busy: boolean;
  error: string | null;
  /** Câu báo đổi mã tặng ngày thành công. */
  success: string | null;
  apply: () => Promise<void>;
  clear: () => void;
  /** Mã gửi kèm khi tạo đơn (null = không có). */
  checkoutCode: string | null;
}

interface Options {
  plan: PlanOption;
  signedIn: boolean;
  /** Mã điền sẵn (chiến dịch, link) — tự hỏi giá khi đã đăng nhập; mã tặng ngày thì chỉ điền, chờ người dùng bấm. */
  initialCode?: string | null;
  /** Chỉ đổi mã (vd tài khoản đang Pro, không có bước mua). */
  redeemOnly?: boolean;
  /** Sau khi đổi mã tặng ngày thành công. */
  onRedeemed?: () => void | Promise<void>;
  /** Chưa đăng nhập mà bấm Áp dụng. */
  onNeedSignIn?: () => void;
}

export function usePromoCode({ plan, signedIn, initialCode, redeemOnly, onRedeemed, onNeedSignIn }: Options): PromoState {
  const [input, setRawInput] = useState((initialCode ?? '').toUpperCase());
  const [quote, setQuote] = useState<PriceQuote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  // Giá trị mới nhất cho các hàm bất đồng bộ (callback của trang cha thường là hàm mới mỗi lần vẽ).
  const latest = useRef({ plan, onRedeemed, onNeedSignIn });
  latest.current = { plan, onRedeemed, onNeedSignIn };

  const redeem = useCallback(async (code: string) => {
    const res = await redeemPromo(code);
    setSuccess(res.message);
    setRawInput('');
    setQuote(null);
    await latest.current.onRedeemed?.();
  }, []);

  /** Hỏi giá với `code`; `quiet` = tự chạy (điền sẵn / đổi gói): mã tặng ngày không tự đổi. */
  const run = useCallback(
    async (code: string, quiet: boolean) => {
      const c = code.trim().toUpperCase();
      if (!c) return;
      if (!signedIn) {
        if (!quiet) latest.current.onNeedSignIn?.();
        return;
      }
      setBusy(true);
      setError(null);
      setSuccess(null);
      try {
        if (redeemOnly) {
          if (!quiet) await redeem(c);
          return;
        }
        const q = await quotePrice(latest.current.plan, c);
        setQuote(q.code ? q : null);
      } catch (e) {
        setQuote(null);
        if (serverErrorCode(e) === 'promo_redeem_only') {
          if (quiet) return;
          try {
            await redeem(c);
          } catch (e2) {
            setError(errText(e2));
          }
          return;
        }
        setError(errText(e));
      } finally {
        setBusy(false);
      }
    },
    [signedIn, redeemOnly, redeem],
  );

  // Mã điền sẵn từ chiến dịch / link: hỏi giá một lần khi đã đăng nhập.
  const autoRan = useRef(false);
  useEffect(() => {
    if (autoRan.current || !initialCode || !signedIn || redeemOnly) return;
    autoRan.current = true;
    void run(initialCode, true);
  }, [initialCode, signedIn, redeemOnly, run]);

  // Đổi gói khi đã áp mã → hỏi lại giá (mã có thể không áp cho gói mới).
  const appliedCode = quote?.code?.code ?? null;
  const quotedPlan = quote?.plan ?? null;
  const requoted = useRef<string | null>(null);
  useEffect(() => {
    if (!appliedCode || quotedPlan === plan) return;
    const key = `${appliedCode}:${plan}`;
    if (requoted.current === key) return; // đang hỏi / đã hỏi cho cặp này
    requoted.current = key;
    void run(appliedCode, true);
  }, [plan, appliedCode, quotedPlan, run]);

  const setInput = (v: string) => {
    const up = v.toUpperCase();
    setRawInput(up);
    if (quote?.code && up.trim() !== quote.code.code) setQuote(null);
    setError(null);
  };

  return {
    input,
    setInput,
    quote: quote && quote.plan === plan ? quote : null,
    busy,
    error,
    success,
    apply: () => run(input, false),
    clear: () => {
      setQuote(null);
      setRawInput('');
      setError(null);
    },
    checkoutCode: quote && quote.plan === plan && quote.code ? quote.code.code : null,
  };
}

/** 37h05m12s → "37:05:12". */
const formatHms = (ms: number): string => {
  const s = Math.ceil(ms / 1000);
  const hh = Math.floor(s / 3600);
  return `${hh}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

/** Nhãn sale + hạn: còn dưới 48 giờ thì đếm ngược, xa hơn thì "đến hết ngày …". Hết giờ → không hiện. */
export function SaleNote({ sale, className }: { sale: SaleInfo; className?: string }) {
  const left = useCountdown(sale.endsAt);
  if (left === 0) return null;
  const label = sale.label || t('Khuyến mãi');
  let text = label;
  if (sale.endsAt && left !== null) {
    text =
      left < 48 * 3_600_000
        ? t('{label} · kết thúc sau {time}', { label, time: formatHms(left) })
        : t('{label} · đến hết {date}', {
            label,
            // Kết thúc không gồm thời điểm `endsAt` (vd 1/12 00:00 → "đến hết 30/11").
            date: new Date(sale.endsAt - 1).toLocaleDateString(getLang() === 'en' ? 'en-GB' : 'vi-VN', { day: 'numeric', month: 'numeric' }),
          });
  }
  return <span className={className ?? 'promo-sale-note'}>{text}</span>;
}

/** Giá gạch ngang (nếu có giá thường cao hơn) + giá phải trả. */
export function PriceTag({ price, original }: { price: number; original?: number | null }) {
  return (
    <>
      {original != null && original > price && <s className="promo-was">{formatVnd(original)}</s>} {formatVnd(price)}
    </>
  );
}

/** Tóm tắt mã đã áp: giá mới, số tiền giảm, ngày tặng thêm; hoặc báo sale đang tốt hơn mã. */
export function PromoSummary({ quote, className }: { quote: PriceQuote; className?: string }) {
  const c = quote.code;
  if (!c) return null;
  if (!c.applied)
    return (
      <p className={className ?? 'promo-sum'}>
        {t('Giá khuyến mãi {label} đang tốt hơn mã {code} nên bạn được áp giá khuyến mãi (không cộng dồn).', {
          label: quote.sale?.label ?? '',
          code: c.code,
        })}
      </p>
    );
  return (
    <p className={className ?? 'promo-sum'}>
      <span>✓ {t('Mã {code}', { code: c.code })}:</span>{' '}
      <b>
        <PriceTag price={quote.amount} original={quote.discount > 0 ? quote.original : null} />
      </b>
      {quote.discount > 0 && <span className="promo-off"> −{formatVnd(quote.discount)}</span>}
      {quote.bonusDays > 0 && <span className="promo-off"> {t('+{n} ngày Pro tặng thêm', { n: quote.bonusDays })}</span>}
    </p>
  );
}
