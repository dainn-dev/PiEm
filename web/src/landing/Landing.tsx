// Landing page của bản web: giới thiệu PiEm, tải app, đăng nhập / đăng ký, mua gói Pro. Học và chơi đàn chỉ có trong
// app (Windows, macOS, Android) — main.tsx chỉ dựng component này khi chạy trong trình duyệt.
import { useEffect, useState, type ReactNode } from 'react';
import { initSession, useSession } from '../account/session';
import { getLang, setLang, t, type MsgKey } from '../i18n';
import { shareCodeFromLocation } from '../account/api';
import { IconArrowUp, IconClose, IconMenu, IconUser } from '../ui/library/icons';
import { Link, navigate, usePath } from './router';
import { HomePage } from './pages/Home';
import { FeaturesPage } from './pages/Features';
import { PricingPage } from './pages/Pricing';
import { DownloadPage } from './pages/Download';
import { AccountPage, ResetPasswordPage } from './pages/Account';
import { SharePage } from './pages/Share';
import { LEGAL_PAGES, LegalPage, LICENSES_PATH } from './pages/Legal';
import { LicensesPage } from './pages/Licenses';
import '../fonts.css';
import './landing.css';

interface PageMeta {
  title: MsgKey;
  description: MsgKey;
}

const META: Record<string, PageMeta> = {
  '/': { title: 'PiEm — Học piano mỗi ngày với đàn 3D', description: 'Ứng dụng học piano có đàn 3D, khoá học từng bước, chấm điểm qua đàn MIDI hoặc micro. Có cho Windows, macOS và Android.' },
  '/features': { title: 'Tính năng — PiEm', description: 'Đàn 3D thấy rõ từng ngón, khoá học có lộ trình, Tutor cho từng bài hát, sáng tác nhiều bè và lớp học cho giáo viên.' },
  '/pricing': { title: 'Bảng giá — PiEm', description: 'Bắt đầu miễn phí. PiEm Pro mở toàn bộ khoá học, thư viện bài hát, sáng tác và đồng bộ đám mây.' },
  '/download': { title: 'Tải PiEm cho Windows, macOS, Android', description: 'Tải ứng dụng PiEm miễn phí cho máy tính Windows, Mac và điện thoại Android.' },
  '/account': { title: 'Tài khoản — PiEm', description: 'Đăng nhập, đăng ký tài khoản PiEm và quản lý gói Pro.' },
  '/account/reset': { title: 'Đặt lại mật khẩu — PiEm', description: 'Đặt mật khẩu mới cho tài khoản PiEm.' },
  '/terms': { title: 'Điều khoản sử dụng — PiEm', description: 'Điều khoản sử dụng ứng dụng và dịch vụ PiEm.' },
  '/privacy': { title: 'Chính sách quyền riêng tư — PiEm', description: 'PiEm thu thập, sử dụng và bảo vệ dữ liệu cá nhân của bạn như thế nào.' },
  '/payment': { title: 'Chính sách thanh toán — PiEm', description: 'Giá, phương thức thanh toán VietQR và cách kích hoạt gói PiEm Pro.' },
  '/refund': { title: 'Chính sách hoàn tiền — PiEm', description: 'Khi nào và cách được hoàn tiền gói PiEm Pro.' },
  '/eula': { title: 'Thoả thuận cấp phép người dùng cuối — PiEm', description: 'Thoả thuận cấp phép người dùng cuối (EULA) của ứng dụng PiEm.' },
};

const NAV: { to: string; label: MsgKey }[] = [
  { to: '/features', label: 'Tính năng' },
  { to: '/pricing', label: 'Bảng giá' },
  { to: '/download', label: 'Tải app' },
];

function setMeta(title: string, description: string): void {
  document.title = title;
  let el = document.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (!el) {
    el = document.createElement('meta');
    el.name = 'description';
    document.head.appendChild(el);
  }
  el.content = description;
}

export function Landing() {
  const path = usePath();
  const session = useSession();
  const [menuOpen, setMenuOpen] = useState(false);
  const shareCode = shareCodeFromLocation({ pathname: path });

  useEffect(() => {
    void initSession();
    document.body.classList.add('lp-body');
    return () => document.body.classList.remove('lp-body');
  }, []);

  // Link đăng nhập trong email đưa về /?login=ok → chuyển sang trang Tài khoản.
  useEffect(() => {
    if (session.linkResult) navigate('/account', { replace: true });
  }, [session.linkResult]);

  useEffect(() => {
    setMenuOpen(false);
    const m = META[path];
    if (m) setMeta(t(m.title), t(m.description));
    else if (shareCode) setMeta(t('Bài chia sẻ — PiEm'), t('Mở bài nhạc được chia sẻ bằng ứng dụng PiEm.'));
  }, [path, shareCode]);

  let page: ReactNode;
  if (shareCode) page = <SharePage code={shareCode} />;
  else if (path === '/') page = <HomePage />;
  else if (path === '/features') page = <FeaturesPage />;
  else if (path === '/pricing') page = <PricingPage />;
  else if (path === '/download') page = <DownloadPage />;
  else if (path === '/account') page = <AccountPage />;
  else if (path === '/account/reset') page = <ResetPasswordPage />;
  else if (path === LICENSES_PATH) page = <LicensesPage />;
  else if (LEGAL_PAGES.some((l) => l.path === path)) page = <LegalPage doc={LEGAL_PAGES.find((l) => l.path === path)!.doc} />;
  else page = <NotFound />;

  const user = session.status === 'signedIn' ? session.user : null;

  return (
    <div className="lp">
      <header className="lp-nav">
        <div className="lp-wrap lp-nav-inner">
          <Link to="/" className="lp-logo" aria-label="PiEm">
            <img className="lp-logo-mark" src="/icons/icon-256.png" alt="" width={40} height={40} />
            PiEm
          </Link>
          <nav className={`lp-nav-links${menuOpen ? ' open' : ''}`} aria-label={t('Điều hướng')}>
            {NAV.map((n) => (
              <Link key={n.to} to={n.to} className={path === n.to ? 'active' : ''}>
                {t(n.label)}
              </Link>
            ))}
            <Link to="/account" className={`lp-nav-account${path === '/account' ? ' active' : ''}`}>
              <IconUser size={16} />
              {user ? (user.name ?? user.email) : t('Đăng nhập')}
            </Link>
          </nav>
          <div className="lp-nav-actions">
            <div className="lp-lang lp-lang-nav" role="group" aria-label={t('Ngôn ngữ')}>
              <button type="button" className={getLang() === 'vi' ? 'on' : ''} aria-pressed={getLang() === 'vi'} title="Tiếng Việt" onClick={() => setLang('vi')}>
                VI
              </button>
              <button type="button" className={getLang() === 'en' ? 'on' : ''} aria-pressed={getLang() === 'en'} title="English" onClick={() => setLang('en')}>
                EN
              </button>
            </div>
            <Link to="/download" className="lp-btn lp-btn-primary lp-btn-sm">
              {t('Tải miễn phí')}
            </Link>
            <button type="button" className="lp-icon-btn lp-menu-btn" aria-label={menuOpen ? t('Đóng menu') : t('Mở menu')} aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>
              {menuOpen ? <IconClose size={20} /> : <IconMenu size={20} />}
            </button>
          </div>
        </div>
      </header>

      <main className="lp-main">{page}</main>

      <footer className="lp-footer">
        <div className="lp-wrap lp-footer-grid">
          <div>
            <div className="lp-logo">
              <img className="lp-logo-mark" src="/icons/icon-256.png" alt="" width={40} height={40} />
              PiEm
            </div>
            <p className="lp-muted lp-small">{t('Học piano mỗi ngày với đàn 3D, khoá học từng bước và chấm điểm theo thời gian thực.')}</p>
            <address className="lp-seller lp-muted lp-tiny">
              {t('Người bán: Nguyễn Hoàng Anh')}
              <br />
              {t('173/20 Bình Lợi Trung, Bình Thạnh, TP. Hồ Chí Minh')}
              <br />
              <a href="tel:+84961645096">0961 645 096</a> · <a href="mailto:dainndev@gmail.com">dainndev@gmail.com</a>
            </address>
          </div>
          <div>
            <h4>{t('Sản phẩm')}</h4>
            <Link to="/features">{t('Tính năng')}</Link>
            <Link to="/pricing">{t('Bảng giá')}</Link>
            <Link to="/download">{t('Tải app')}</Link>
          </div>
          <div>
            <h4>{t('Tài khoản')}</h4>
            <Link to="/account">{user ? t('Tài khoản của tôi') : t('Đăng nhập')}</Link>
            {!user && <Link to="/account?mode=signup">{t('Đăng ký')}</Link>}
          </div>
          <div>
            <h4>{t('Pháp lý')}</h4>
            {LEGAL_PAGES.map((l) => (
              <Link key={l.path} to={l.path}>
                {t(l.label)}
              </Link>
            ))}
            <Link to={LICENSES_PATH}>{t('Giấy phép phần mềm')}</Link>
            <a href="https://github.com/Audiveris/audiveris" target="_blank" rel="noreferrer">
              {t('Mã nguồn Audiveris (AGPL)')}
            </a>
          </div>
        </div>
        <div className="lp-wrap lp-footer-bottom">
          <span className="lp-muted lp-small">© {new Date().getFullYear()} PiEm</span>
          <div className="lp-lang" role="group" aria-label={t('Ngôn ngữ')}>
            <button type="button" className={getLang() === 'vi' ? 'on' : ''} onClick={() => setLang('vi')}>
              Tiếng Việt
            </button>
            <button type="button" className={getLang() === 'en' ? 'on' : ''} onClick={() => setLang('en')}>
              English
            </button>
          </div>
        </div>
      </footer>
      <BackToTop />
    </div>
  );
}

/** Nút "lên đầu trang": chỉ hiện khi đã cuộn gần cuối trang (trang đủ dài để cần). */
function BackToTop() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const update = () => {
      const doc = document.documentElement;
      const fromBottom = doc.scrollHeight - (window.scrollY + window.innerHeight);
      setShow(window.scrollY > window.innerHeight * 0.6 && fromBottom < 400);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);
  return (
    <button
      type="button"
      className={`lp-to-top${show ? ' show' : ''}`}
      aria-label={t('Lên đầu trang')}
      title={t('Lên đầu trang')}
      tabIndex={show ? 0 : -1}
      onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
    >
      <IconArrowUp size={20} />
    </button>
  );
}

function NotFound() {
  return (
    <section className="lp-section">
      <div className="lp-wrap lp-center">
        <p className="lp-eyebrow">404</p>
        <h1 className="lp-h2">{t('Không tìm thấy trang này')}</h1>
        <p className="lp-muted">{t('Trang bạn mở không tồn tại hoặc đã được chuyển đi.')}</p>
        <div className="lp-actions lp-actions-center">
          <Link to="/" className="lp-btn lp-btn-primary">
            {t('Về trang chủ')}
          </Link>
        </div>
      </div>
    </section>
  );
}
