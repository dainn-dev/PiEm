import { useState } from 'react';
import { useSession } from '../../account/session';
import { t, type MsgKey } from '../../i18n';
import { formatVnd, PLAN_ROWS, usePlans, type PlanOption } from '../../license/plans';
import { PriceTag, SaleNote } from '../../license/promo';
import { IconCheck, IconCrown } from '../../ui/library/icons';
import { goBuy } from '../Checkout';
import { Link, useQuery } from '../router';

const FAQ: { q: MsgKey; a: MsgKey }[] = [
  { q: 'Tôi có thể học trên trình duyệt không?', a: 'Không. Học và chơi đàn chỉ có trong app PiEm cho Windows, macOS và Android. Trang web dùng để tải app, đăng nhập và mua gói Pro.' },
  { q: 'Gói Pro dùng được trên bao nhiêu máy?', a: 'Đăng nhập cùng một tài khoản trên tối đa 3 thiết bị. Gói Pro, tiến độ học và bài sáng tác được đồng bộ giữa các máy.' },
  { q: 'Thanh toán bằng cách nào?', a: 'Chuyển khoản ngân hàng hoặc quét mã VietQR qua PayOS. Gói được mở ngay sau khi thanh toán xác nhận.' },
  { q: 'Dùng thử có mất phí không?', a: 'Không. Mỗi tài khoản được dùng thử Pro miễn phí một lần, không cần thẻ. Hết hạn sẽ tự về gói miễn phí, không trừ tiền.' },
  { q: 'Gói tháng / năm có tự gia hạn không?', a: 'Không. Mỗi lần thanh toán mở Pro trong một khoảng thời gian; bạn tự gia hạn khi muốn. Gói trọn đời chỉ trả một lần.' },
  { q: 'Tôi có được hoàn tiền không?', a: 'Có. Hoàn 100% nếu có lỗi (đã trừ tiền mà không kích hoạt được, thanh toán trùng, lỗi kéo dài từ phía PiEm) và hoàn 100% trong 7 ngày với lần mua đầu tiên, không cần lý do. Xem Chính sách hoàn tiền.' },
];

export function PricingPage() {
  const session = useSession();
  const plans = usePlans();
  const signedIn = session.status === 'signedIn';
  // `?promo=MÃ` (link chiến dịch) → giữ sang trang Tài khoản để điền sẵn ở bước thanh toán.
  const promo = useQuery().get('promo');
  const [plan, setPlan] = useState<PlanOption>('pro_year');

  return (
    <>
      <section className="lp-page-head">
        <div className="lp-wrap lp-center">
          <p className="lp-eyebrow">{t('Bảng giá')}</p>
          <h1 className="lp-h1 lp-h1-sm">{t('Bắt đầu miễn phí, nâng cấp khi sẵn sàng')}</h1>
          <p className="lp-lead">{t('PiEm Pro mở toàn bộ khoá học, thư viện bài hát, sáng tác và đồng bộ đám mây trên mọi thiết bị của bạn.')}</p>
        </div>
      </section>

      <section className="lp-section lp-section-tight">
        <div className="lp-wrap lp-price-grid">
          <article className="lp-card lp-price-card">
            <h3>{t('Miễn phí')}</h3>
            <div className="lp-plan-price lp-plan-price-lg">0 đ</div>
            <p className="lp-muted">{t('Đủ để học những bài đầu tiên và biết mình có hợp với piano không.')}</p>
            <ul className="lp-ticks">
              <li>{t('4 chương đầu khoá Solo')}</li>
              <li>{t('Chương 1 khoá Đệm hát')}</li>
              <li>{t('Bài hát Cơ bản với Tutor')}</li>
              <li>{t('Chấm điểm qua MIDI và micro')}</li>
            </ul>
            <Link to="/download" className="lp-btn lp-btn-outline">
              {t('Tải miễn phí')}
            </Link>
          </article>

          {plans.map((p) => (
            <article key={p.id} className={`lp-card lp-price-card${p.id === 'pro_year' ? ' featured' : ''}${plan === p.id ? ' on' : ''}`} onClick={() => setPlan(p.id)}>
              {p.badge && <span className="lp-badge">{p.badge}</span>}
              <h3>
                <IconCrown size={18} /> {t(p.name)}
              </h3>
              <div className="lp-plan-price lp-plan-price-lg">
                <PriceTag price={p.price} original={p.original} />
                {p.per && <small> {t(p.per)}</small>}
              </div>
              {p.sale && <SaleNote sale={p.sale} className="lp-sale-note" />}
              <p className="lp-muted">
                {p.id === 'pro_month' ? t('Linh hoạt, trả theo tháng.') : p.id === 'pro_year' ? t('Khoảng {price} mỗi tháng — lựa chọn phổ biến nhất.', { price: formatVnd(Math.round(p.price / 12 / 1000) * 1000) }) : t('Trả một lần, dùng mãi mãi.')}
              </p>
              <ul className="lp-ticks">
                <li>{t('Toàn bộ khoá học và bài hát')}</li>
                <li>{t('Sáng tác, chia sẻ, mời sửa chung')}</li>
                <li>{t('200 trang PDF → bản nhạc mỗi tháng')}</li>
              </ul>
              <button type="button" className={`lp-btn ${p.id === 'pro_year' ? 'lp-btn-primary' : 'lp-btn-outline'}`} onClick={() => goBuy(p.id, signedIn, promo)}>
                {signedIn ? t('Mua gói này') : t('Đăng ký để mua')}
              </button>
            </article>
          ))}
        </div>
        <p className="lp-wrap lp-muted lp-small lp-center">{t('Chưa chắc? Mỗi tài khoản được dùng thử Pro miễn phí 14 ngày, không cần thẻ.')}</p>
      </section>

      <section className="lp-section">
        <div className="lp-wrap">
          <h2 className="lp-h2">{t('So sánh chi tiết')}</h2>
          <div className="lp-table-wrap">
            <table className="lp-table">
              <thead>
                <tr>
                  <th />
                  <th>{t('Miễn phí')}</th>
                  <th className="pro">Pro</th>
                </tr>
              </thead>
              <tbody>
                {PLAN_ROWS.map((r) => (
                  <tr key={r.feature}>
                    <td>{t(r.feature)}</td>
                    <td>{r.free === true ? <IconCheck size={18} /> : t(r.free)}</td>
                    <td className="pro">{r.pro === true ? <IconCheck size={18} /> : t(r.pro)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="lp-section">
        <div className="lp-wrap lp-narrow">
          <h2 className="lp-h2">{t('Câu hỏi thường gặp')}</h2>
          <div className="lp-faq">
            {FAQ.map((f) => (
              <details key={f.q}>
                <summary>{t(f.q)}</summary>
                <p>{t(f.a)}</p>
              </details>
            ))}
          </div>
          <p className="lp-muted lp-small">
            {t('Chi tiết:')} <Link to="/payment">{t('Chính sách thanh toán')}</Link> · <Link to="/refund">{t('Chính sách hoàn tiền')}</Link>
          </p>
        </div>
      </section>
    </>
  );
}
