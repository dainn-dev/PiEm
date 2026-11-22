import type { ReactNode } from 'react';
import { t, type MsgKey } from '../../i18n';
import { IconCheck, IconCourses, IconFlame, IconSongs, IconTarget, IconTutor } from '../../ui/library/icons';
import { Link } from '../router';
import { AndroidIcon, AppleIcon, PianoArt, PrimaryDownload, SongShelf, WindowsIcon } from '../parts';

const STATS: { value: string; label: MsgKey }[] = [
  { value: '64', label: 'bài học có lộ trình' },
  { value: '25', label: 'bài hát từ dễ tới khó' },
  { value: '88', label: 'phím đàn 3D' },
  { value: '10′', label: 'mỗi ngày là đủ' },
];

const WHY: { icon: ReactNode; title: MsgKey; body: MsgKey }[] = [
  { icon: <IconTarget size={22} />, title: 'Thấy rõ từng ngón tay', body: 'Đàn 3D với bàn tay ảo chỉ đúng ngón, đúng phím. Nốt rơi xuống phím như trong game — không cần đọc bản nhạc ngay từ đầu.' },
  { icon: <IconCheck size={22} />, title: 'Chấm điểm khi bạn đàn', body: 'Cắm đàn MIDI qua USB hoặc dùng micro của máy: PiEm nghe từng nốt, báo đúng / sai và chờ bạn bấm đúng mới đi tiếp.' },
  { icon: <IconFlame size={22} />, title: 'Mỗi ngày 10 phút', body: 'Buổi tập hằng ngày tự trộn khởi động, bài mới, ôn tập và thử thách theo khoá bạn đang học. Giữ chuỗi ngày để tiến bộ đều.' },
];

const STEPS: { title: MsgKey; body: MsgKey }[] = [
  { title: 'Tải app và chọn khoá', body: 'Solo (chơi giai điệu) hoặc Đệm hát (hợp âm tay trái). Bắt đầu từ chương 1, không cần biết nhạc lý.' },
  { title: 'Học theo bài, có chấm điểm', body: 'Mỗi bài có lý thuyết ngắn, sơ đồ phím và các hoạt động luyện. Đạt 80% là qua bài.' },
  { title: 'Chơi trọn bài hát', body: 'Tutor dẫn bạn từ giai điệu một tay tới bản hoàn chỉnh hai tay có đệm, từng tầng một.' },
];

export function HomePage() {
  return (
    <>
      <section className="lp-hero">
        <div className="lp-wrap lp-hero-grid">
          <div className="lp-hero-copy">
            <p className="lp-eyebrow">{t('Ứng dụng học piano cho người mới bắt đầu')}</p>
            <h1 className="lp-h1">{t('Học piano mỗi ngày, như chơi game.')}</h1>
            <p className="lp-lead">
              {t('Đàn 3D chỉ từng ngón tay, khoá học từng bước và chấm điểm ngay khi bạn đàn — qua đàn MIDI hoặc micro của máy.')}
            </p>
            <div className="lp-actions">
              <PrimaryDownload />
              <Link to="/pricing" className="lp-btn lp-btn-ghost lp-btn-lg">
                {t('Xem bảng giá')}
              </Link>
            </div>
            <div className="lp-platforms">
              <span>
                <WindowsIcon size={16} /> Windows
              </span>
              <span>
                <AppleIcon size={16} /> macOS
              </span>
              <span>
                <AndroidIcon size={16} /> Android
              </span>
              <span className="lp-muted">· {t('Miễn phí để bắt đầu')}</span>
            </div>
          </div>
          <div className="lp-hero-art">
            <div className="lp-glow" aria-hidden />
            <div className="lp-art-card">
              <div className="lp-art-head">
                <span className="lp-dot" />
                <span className="lp-dot" />
                <span className="lp-dot" />
                <span className="lp-art-title">{t('Ngôi sao lấp lánh · Tay phải')}</span>
              </div>
              <PianoArt />
              <div className="lp-art-foot">
                <span className="lp-pill-ok">✓ {t('Đúng 12/12 nốt')}</span>
                <span className="lp-muted lp-small">♩ = 90</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="lp-stats">
        <div className="lp-wrap lp-stats-grid">
          {STATS.map((s) => (
            <div key={s.label}>
              <b>{s.value}</b>
              <span>{t(s.label)}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="lp-section">
        <div className="lp-wrap">
          <p className="lp-eyebrow">{t('Vì sao chọn PiEm')}</p>
          <h2 className="lp-h2">{t('Học đàn mà không thấy nản')}</h2>
          <div className="lp-grid-3">
            {WHY.map((w) => (
              <article key={w.title} className="lp-card lp-feature">
                <span className="lp-feature-icon">{w.icon}</span>
                <h3>{t(w.title)}</h3>
                <p>{t(w.body)}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="lp-section">
        <div className="lp-wrap">
          <div className="lp-section-head">
            <div>
              <p className="lp-eyebrow">{t('Thư viện bài hát')}</p>
              <h2 className="lp-h2">{t('Từ "Ngôi sao lấp lánh" tới "Für Elise"')}</h2>
            </div>
            <Link to="/features#songs" className="lp-link">
              {t('Xem tất cả tính năng')} →
            </Link>
          </div>
          <SongShelf />
        </div>
      </section>

      <section className="lp-section">
        <div className="lp-wrap">
          <p className="lp-eyebrow">{t('Cách học')}</p>
          <h2 className="lp-h2">{t('Ba bước để chơi được bài đầu tiên')}</h2>
          <ol className="lp-steps">
            {STEPS.map((s, i) => (
              <li key={s.title} className="lp-card">
                <span className="lp-step-num">{i + 1}</span>
                <h3>{t(s.title)}</h3>
                <p>{t(s.body)}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="lp-section">
        <div className="lp-wrap lp-grid-2">
          <article className="lp-card lp-split-card">
            <span className="lp-feature-icon">
              <IconCourses size={22} />
            </span>
            <h3>{t('Hai khoá học, một lộ trình rõ ràng')}</h3>
            <p>{t('Khoá Solo dạy đọc nốt và chơi giai điệu; khoá Đệm hát dạy hợp âm tay trái để vừa đàn vừa hát.')}</p>
          </article>
          <article className="lp-card lp-split-card">
            <span className="lp-feature-icon">
              <IconTutor size={22} />
            </span>
            <h3>{t('Tutor cho từng bài hát')}</h3>
            <p>{t('Mỗi bài hát chia thành nhiều tầng có hướng dẫn: tập trung vào đâu, lỗi hay gặp, tốc độ phù hợp.')}</p>
          </article>
        </div>
      </section>

      <section className="lp-section">
        <div className="lp-wrap">
          <div className="lp-cta-band">
            <div>
              <h2 className="lp-h2">{t('Bắt đầu miễn phí ngay hôm nay')}</h2>
              <p className="lp-muted">{t('4 chương đầu khoá Solo, chương 1 khoá Đệm hát và các bài hát Cơ bản đều miễn phí. Nâng cấp Pro khi bạn sẵn sàng.')}</p>
            </div>
            <div className="lp-actions">
              <PrimaryDownload />
              <Link to="/pricing" className="lp-btn lp-btn-outline lp-btn-lg">
                <IconSongs size={18} /> {t('So sánh Free và Pro')}
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
