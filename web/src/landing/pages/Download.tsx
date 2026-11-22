import { t, type MsgKey } from '../../i18n';
import { Link } from '../router';
import { DownloadCards, ReleaseLine } from '../parts';

const STEPS: { title: MsgKey; body: MsgKey }[] = [
  { title: 'Tải và cài app', body: 'Chọn bộ cài cho máy của bạn ở trên. Trên Android, cho phép cài ứng dụng từ trình duyệt khi máy hỏi.' },
  { title: 'Đăng nhập', body: 'Dùng cùng tài khoản trên web và trong app để đồng bộ gói Pro, tiến độ học và bài sáng tác.' },
  { title: 'Cắm đàn hoặc bật micro', body: 'Đàn MIDI qua USB cho chấm điểm chính xác nhất; đàn cơ thì dùng micro của máy. Chưa có đàn vẫn học được bằng bàn phím máy tính.' },
];

export function DownloadPage() {
  return (
    <>
      <section className="lp-page-head">
        <div className="lp-wrap lp-center">
          <p className="lp-eyebrow">{t('Tải app')}</p>
          <h1 className="lp-h1 lp-h1-sm">{t('Tải PiEm miễn phí')}</h1>
          <p className="lp-lead">{t('Học và chơi đàn trong app cho máy tính và điện thoại. Cập nhật tự động khi có bản mới.')}</p>
          <ReleaseLine />
        </div>
      </section>

      <section className="lp-section lp-section-tight">
        <div className="lp-wrap">
          <DownloadCards />
          <p className="lp-muted lp-small lp-center">{t('iPhone và iPad chưa được hỗ trợ.')}</p>
        </div>
      </section>

      <section className="lp-section">
        <div className="lp-wrap">
          <h2 className="lp-h2">{t('Bắt đầu trong 3 bước')}</h2>
          <ol className="lp-steps">
            {STEPS.map((s, i) => (
              <li key={s.title} className="lp-card">
                <span className="lp-step-num">{i + 1}</span>
                <h3>{t(s.title)}</h3>
                <p>{t(s.body)}</p>
              </li>
            ))}
          </ol>
          <div className="lp-actions lp-actions-center">
            <Link to="/account?mode=signup" className="lp-btn lp-btn-outline">
              {t('Tạo tài khoản trước')}
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
