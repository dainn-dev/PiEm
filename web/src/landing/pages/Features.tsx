import type { ReactNode } from 'react';
import { t, type MsgKey } from '../../i18n';
import { IconClass, IconCompose, IconCourses, IconPiano, IconSongs, IconTarget } from '../../ui/library/icons';
import { Link } from '../router';
import { PianoArt, PrimaryDownload, SongShelf } from '../parts';

interface Feature {
  id: string;
  icon: ReactNode;
  eyebrow: MsgKey;
  title: MsgKey;
  body: MsgKey;
  points: MsgKey[];
  art: ReactNode;
}

const FEATURES: Feature[] = [
  {
    id: 'piano',
    icon: <IconPiano size={22} />,
    eyebrow: 'Đàn 3D',
    title: 'Nhìn là biết bấm phím nào, bằng ngón nào',
    body: 'Đàn 88 phím dựng 3D với bàn tay ảo. Nốt rơi xuống đúng phím, màu khác nhau cho tay trái và tay phải; xem kèm bản nhạc khi bạn muốn tập đọc nốt.',
    points: ['Nốt rơi hoặc bản nhạc chạy theo khi phát', 'Chỉnh tốc độ, lặp đoạn khó, tập từng tay', 'Mở file MIDI và MusicXML của bạn'],
    art: <PianoArt />,
  },
  {
    id: 'courses',
    icon: <IconCourses size={22} />,
    eyebrow: 'Khoá học',
    title: 'Lộ trình từng bước, không cần biết nhạc lý',
    body: 'Hai khoá Solo và Đệm hát với 64 bài học. Mỗi bài có lý thuyết ngắn, sơ đồ phím và các hoạt động luyện có chấm điểm; buổi tập 10 phút mỗi ngày giúp bạn ôn đều.',
    points: ['Buổi tập hằng ngày tự trộn bài mới và ôn tập', 'Chuỗi ngày, mục tiêu phút tập, kỹ năng đã mở', 'Đạt 80% là qua bài — không ép thuộc lòng'],
    art: <FeatureVisual kind="courses" />,
  },
  {
    id: 'scoring',
    icon: <IconTarget size={22} />,
    eyebrow: 'Chấm điểm',
    title: 'Đàn thật, chấm điểm thật',
    body: 'Cắm đàn MIDI qua USB hoặc bật micro: PiEm nhận từng nốt bạn đàn, báo đúng / sai ngay lập tức và có chế độ chờ — bấm đúng mới đi tiếp.',
    points: ['Đàn điện / đàn MIDI qua USB', 'Micro của máy cho đàn cơ', 'Bàn phím máy tính khi chưa có đàn'],
    art: <FeatureVisual kind="scoring" />,
  },
  {
    id: 'songs',
    icon: <IconSongs size={22} />,
    eyebrow: 'Bài hát & Tutor',
    title: 'Chơi trọn bài hát bạn thích',
    body: '25 bài từ thiếu nhi, dân ca tới cổ điển. Tutor chia mỗi bài thành nhiều tầng — giai điệu, bè trầm, hợp âm, hai tay — kèm hướng dẫn chi tiết cho từng tầng.',
    points: ['Ba mức: Cơ bản, Sơ cấp, Trung cấp', 'Đệm hát với nhiều kiểu đệm', 'Lời bài hát hiện trên bản nhạc'],
    art: <SongShelf count={4} />,
  },
  {
    id: 'compose',
    icon: <IconCompose size={22} />,
    eyebrow: 'Sáng tác',
    title: 'Viết nhạc của riêng bạn',
    body: 'Thu bằng đàn MIDI hoặc thu tự do theo tempo bạn chơi, sửa nốt trên khuông, thêm bè, hợp âm và lời. Xuất WAV, PDF, MIDI, MusicXML; chia sẻ bằng link hoặc mời bạn bè sửa chung.',
    points: ['Nhiều bè, nhiều nhạc cụ', 'Đồng bộ bài giữa các máy', 'PDF bản nhạc → bài để luyện (OMR)'],
    art: <FeatureVisual kind="compose" />,
  },
  {
    id: 'classes',
    icon: <IconClass size={22} />,
    eyebrow: 'Lớp học',
    title: 'Cho giáo viên và học trò',
    body: 'Giáo viên mở lớp, đưa mã cho học trò, giao bài học hoặc bài hát kèm hạn nộp và xem tóm tắt tiến độ từng em — số phút tập, chuỗi ngày, bài đã xong.',
    points: ['Mã lớp 6 ký tự, tối đa 60 học trò', 'Giao bài có hạn nộp', 'Không lộ dữ liệu riêng của học trò'],
    art: <FeatureVisual kind="classes" />,
  },
];

export function FeaturesPage() {
  return (
    <>
      <section className="lp-page-head">
        <div className="lp-wrap lp-center">
          <p className="lp-eyebrow">{t('Tính năng')}</p>
          <h1 className="lp-h1 lp-h1-sm">{t('Mọi thứ bạn cần để học piano tại nhà')}</h1>
          <p className="lp-lead">{t('Học và chơi trong app PiEm cho Windows, macOS và Android. Trang web dùng để tải app, quản lý tài khoản và gói Pro.')}</p>
          <nav className="lp-chips" aria-label={t('Tính năng')}>
            {FEATURES.map((f) => (
              <Link key={f.id} to={`/features#${f.id}`}>
                {t(f.eyebrow)}
              </Link>
            ))}
          </nav>
        </div>
      </section>

      {FEATURES.map((f, i) => (
        <section key={f.id} id={f.id} className="lp-section lp-feature-row-wrap">
          <div className={`lp-wrap lp-feature-row${i % 2 ? ' flip' : ''}`}>
            <div className="lp-feature-copy">
              <span className="lp-feature-icon">{f.icon}</span>
              <p className="lp-eyebrow">{t(f.eyebrow)}</p>
              <h2 className="lp-h2">{t(f.title)}</h2>
              <p className="lp-lead lp-lead-sm">{t(f.body)}</p>
              <ul className="lp-ticks">
                {f.points.map((p) => (
                  <li key={p}>{t(p)}</li>
                ))}
              </ul>
            </div>
            <div className="lp-feature-art">{f.art}</div>
          </div>
        </section>
      ))}

      <section className="lp-section">
        <div className="lp-wrap">
          <div className="lp-cta-band">
            <div>
              <h2 className="lp-h2">{t('Sẵn sàng thử chưa?')}</h2>
              <p className="lp-muted">{t('Tải app miễn phí, học thử các chương đầu rồi quyết định nâng cấp sau.')}</p>
            </div>
            <div className="lp-actions">
              <PrimaryDownload />
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

/** Minh hoạ nhỏ bằng CSS cho từng tính năng (không cần ảnh chụp). */
function FeatureVisual({ kind }: { kind: 'courses' | 'scoring' | 'compose' | 'classes' }) {
  if (kind === 'courses')
    return (
      <div className="lp-mock">
        <div className="lp-mock-row strong">
          <span className="lp-mock-num done">✓</span>
          <span>{t('Nốt Đô và vị trí tay')}</span>
          <small>★★★</small>
        </div>
        <div className="lp-mock-row strong">
          <span className="lp-mock-num done">✓</span>
          <span>{t('Đô – Rê – Mi')}</span>
          <small>★★☆</small>
        </div>
        <div className="lp-mock-row current">
          <span className="lp-mock-num">3</span>
          <span>{t('Năm ngón tay phải')}</span>
          <small>{t('Đang học')}</small>
        </div>
        <div className="lp-mock-row">
          <span className="lp-mock-num">4</span>
          <span>{t('Nhịp 4/4 và nốt đen')}</span>
          <small />
        </div>
        <div className="lp-mock-progress">
          <span style={{ width: '38%' }} />
        </div>
      </div>
    );
  if (kind === 'scoring')
    return (
      <div className="lp-mock lp-mock-score">
        <div className="lp-score-ring">
          <b>94%</b>
          <small>{t('độ chính xác')}</small>
        </div>
        <div className="lp-score-list">
          <span className="ok">✓ Mi</span>
          <span className="ok">✓ Mi</span>
          <span className="ok">✓ Fa</span>
          <span className="bad">✕ Sol</span>
          <span className="ok">✓ Sol</span>
          <span className="ok">✓ Fa</span>
        </div>
      </div>
    );
  if (kind === 'compose')
    return (
      <div className="lp-mock lp-mock-roll">
        {Array.from({ length: 6 }, (_, r) => (
          <div key={r} className="lp-roll-lane">
            {[0, 1, 2].map((c) => {
              const left = ((r * 37 + c * 29) % 70) + 4;
              const width = 10 + ((r + c) % 3) * 8;
              return <span key={c} style={{ left: `${left}%`, width: `${width}%` }} className={r < 3 ? 'rh' : 'lh'} />;
            })}
          </div>
        ))}
      </div>
    );
  return (
    <div className="lp-mock">
      {[
        ['Minh Anh', '42′', '7🔥', '9/12'],
        ['Bảo Ngọc', '35′', '5🔥', '8/12'],
        ['Gia Huy', '18′', '2🔥', '4/12'],
      ].map(([n, m, s, d]) => (
        <div key={n} className="lp-mock-row strong">
          <span className="lp-mock-avatar">{n[0]}</span>
          <span>{n}</span>
          <small>
            {m} · {s} · {d}
          </small>
        </div>
      ))}
      <p className="lp-muted lp-tiny">{t('Phút tập 7 ngày · chuỗi ngày · bài đã xong')}</p>
    </div>
  );
}
