// Trang SEO bài hát: /bai-hat (danh sách) và /bai-hat/<mã> ("Cách đánh … trên piano"). Dữ liệu là phần công khai của
// mục lục nội dung, dựng lúc build (web/seo-plugin.ts → virtual:piem-seo) — không có nốt nhạc hay thân bài Pro.
import { SEO_SONGS } from 'virtual:piem-seo';
import type { Genre, SongLevel } from '../../content/schema';
import { t, type MsgKey } from '../../i18n';
import { tx } from '../../learn/text';
import { CoverArt } from '../../ui/library/CoverArt';
import { Link } from '../router';
import { PrimaryDownload } from '../parts';
import { SONGS_PATH, type SeoSong } from '../routes';

const LEVELS: { id: SongLevel; name: MsgKey; about: MsgKey }[] = [
  { id: 'basic', name: 'Cơ bản', about: 'Một tay, giai điệu nằm gọn trong tầm năm ngón — hợp với người mới bắt đầu.' },
  { id: 'elementary', name: 'Sơ cấp', about: 'Đổi thế tay, có dấu hoá hoặc chơi hai tay — sau khi đã quen các bài Cơ bản.' },
  { id: 'intermediate', name: 'Trung cấp', about: 'Hợp âm rải, nốt móc kép, tác phẩm cổ điển — cần đọc nốt và chơi hai tay vững.' },
];

const GENRE_NAME: Record<Genre, MsgKey> = { kids: 'Thiếu nhi', folk: 'Dân ca', classical: 'Cổ điển', holiday: 'Lễ hội', exercise: 'Bài tập' };

const levelName = (lv: SongLevel): MsgKey => LEVELS.find((l) => l.id === lv)!.name;

/** Tên bài theo ngôn ngữ đang chọn. */
const songTitle = (s: SeoSong) => tx(s.title);

export function findSeoSong(path: string): SeoSong | undefined {
  if (!path.startsWith(SONGS_PATH + '/')) return undefined;
  const id = path.slice(SONGS_PATH.length + 1).replace(/\/$/, '');
  return SEO_SONGS.find((s) => s.id === id);
}

/** Title + description cho trang một bài (Landing.tsx đặt vào <head>). */
export function songPageMeta(s: SeoSong): { title: string; description: string } {
  const vars = { song: songTitle(s), level: t(levelName(s.level)).toLowerCase(), origin: tx(s.origin) };
  return {
    title: t('Cách đánh {song} trên piano — PiEm', vars),
    description: s.pro
      ? t('Hướng dẫn cách đánh {song} ({origin}) trên piano, mức {level}: tập từng tay với Tutor, chấm điểm qua đàn MIDI hoặc micro. Bài thuộc gói PiEm Pro.', vars)
      : t('Hướng dẫn cách đánh {song} ({origin}) trên piano, mức {level}: tập từng tay với Tutor, chấm điểm qua đàn MIDI hoặc micro. Miễn phí trong app PiEm.', vars),
  };
}

function SongTile({ s }: { s: SeoSong }) {
  return (
    <Link to={`${SONGS_PATH}/${s.id}`} className="lp-tile">
      <div className="lp-tile-cover">
        <CoverArt id={s.id} genre={s.genre} />
      </div>
      <b>{songTitle(s)}</b>
      <small>
        {t(GENRE_NAME[s.genre])} · {s.pro ? 'Pro' : t('Miễn phí')}
      </small>
    </Link>
  );
}

// ───────────────────────── /bai-hat ─────────────────────────

export function SongIndexPage() {
  return (
    <>
      <section className="lp-page-head">
        <div className="lp-wrap lp-center">
          <p className="lp-eyebrow">{t('Bài hát')}</p>
          <h1 className="lp-h1 lp-h1-sm">{t('Cách đánh piano những bài quen thuộc')}</h1>
          <p className="lp-lead">
            {t('{n} bài từ thiếu nhi, dân ca tới cổ điển — giai điệu thuộc phạm vi công cộng, chia theo mức. Mỗi bài có hướng dẫn tập từng tay và chấm điểm trong app PiEm.', { n: SEO_SONGS.length })}
          </p>
          <nav className="lp-chips" aria-label={t('Mức')}>
            {LEVELS.map((lv) => (
              <Link key={lv.id} to={`${SONGS_PATH}#${lv.id}`}>
                {t(lv.name)}
              </Link>
            ))}
          </nav>
        </div>
      </section>

      {LEVELS.map((lv) => {
        const songs = SEO_SONGS.filter((s) => s.level === lv.id);
        if (!songs.length) return null;
        return (
          <section key={lv.id} id={lv.id} className="lp-section lp-section-tight lp-feature-row-wrap">
            <div className="lp-wrap">
              <h2 className="lp-h2">{t(lv.name)}</h2>
              <p className="lp-muted">{t(lv.about)}</p>
              <div className="lp-shelf lp-song-shelf">
                {songs.map((s) => (
                  <SongTile key={s.id} s={s} />
                ))}
              </div>
            </div>
          </section>
        );
      })}

      <section className="lp-section">
        <div className="lp-wrap lp-narrow">
          <p className="lp-muted">
            {t('Bài Cơ bản miễn phí; bài Sơ cấp và Trung cấp thuộc gói PiEm Pro (mỗi tài khoản được dùng thử Pro 14 ngày). Mới bắt đầu? Đọc')}{' '}
            <Link to="/hoc-piano-cho-nguoi-moi" className="lp-link">
              {t('lộ trình học piano cho người mới')}
            </Link>
            .
          </p>
        </div>
      </section>

      <DownloadBand />
    </>
  );
}

// ───────────────────────── /bai-hat/<mã> ─────────────────────────

const TIERS_CHORDS: MsgKey[] = ['Giai điệu tay phải', 'Thêm nốt trầm', 'Hợp âm khối', 'Điệu đệm', 'Bản hoàn chỉnh'];
const TIERS_LH: MsgKey[] = ['Giai điệu tay phải', 'Tay trái', 'Hai tay'];

export function SongPage({ song: s }: { song: SeoSong }) {
  const title = songTitle(s);
  const tiers = s.hasLh ? TIERS_LH : s.chords.length ? TIERS_CHORDS : [];
  const related = SEO_SONGS.filter((x) => x.level === s.level && x.id !== s.id).slice(0, 4);
  const hands = s.hasLh
    ? t('Hai tay: tay phải chơi giai điệu, tay trái theo bản nhạc viết sẵn.')
    : s.chords.length
      ? t('Tay phải chơi giai điệu. Khi đã quen, app tự soạn phần đệm tay trái theo hợp âm của bài để bạn tập hai tay.')
      : t('Tay phải chơi giai điệu.');

  return (
    <>
      <section className="lp-page-head lp-page-head-left">
        <div className="lp-wrap">
          <nav className="lp-crumbs lp-small" aria-label={t('Bạn đang ở')}>
            <Link to={SONGS_PATH}>{t('Bài hát')}</Link> <span aria-hidden>/</span> <span>{title}</span>
          </nav>
          <div className="lp-song-head">
            <div className="lp-song-cover">
              <CoverArt id={s.id} genre={s.genre} />
            </div>
            <div>
              <p className="lp-eyebrow">
                {t(levelName(s.level))} · {t(GENRE_NAME[s.genre])}
              </p>
              <h1 className="lp-h1 lp-h1-sm">{t('Cách đánh {song} trên piano', { song: title })}</h1>
              <p className="lp-lead lp-lead-sm">
                {t('{song} — {origin}. Giai điệu thuộc phạm vi công cộng, được PiEm soạn lại cho người học piano ở mức {level}.', {
                  song: title,
                  origin: tx(s.origin),
                  level: t(levelName(s.level)).toLowerCase(),
                })}
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="lp-section lp-section-tight">
        <div className="lp-wrap lp-song-grid">
          <div className="lp-prose">
            <h2>{t('Bài này có gì')}</h2>
            <p>{hands}</p>
            <p>{t(LEVELS.find((l) => l.id === s.level)!.about)}</p>

            {tiers.length > 1 && (
              <>
                <h2>{t('Tập từng tầng với Tutor')}</h2>
                <p>{t('Tutor chia bài thành {n} tầng; tầng sau mở khi tầng trước đạt 80 %. Mỗi tầng có mục tiêu, điểm cần tập trung và lỗi hay gặp.', { n: tiers.length })}</p>
                <ol>
                  {tiers.map((k) => (
                    <li key={k}>{t(k)}</li>
                  ))}
                </ol>
              </>
            )}

            <h2>{t('Cách tập trong app')}</h2>
            <ul>
              <li>{t('Nghe bài một lượt, xem nốt rơi xuống đúng phím trên đàn 3D và bàn tay ảo chỉ ngón.')}</li>
              <li>{t('Chế độ Chờ phím: bấm đúng nốt mới đi tiếp — không lo theo kịp tốc độ.')}</li>
              <li>{t('Tăng dần tốc độ: 60 % rồi đúng tốc độ, chấm độ chính xác sau mỗi lượt.')}</li>
              <li>
                {t('Đàn bằng đàn điện cắm USB, đàn cơ qua micro, hoặc bàn phím máy tính khi chưa có đàn —')}{' '}
                <Link to="/hoc-piano-voi-dan-midi" className="lp-link">
                  {t('đàn MIDI')}
                </Link>{' '}
                ·{' '}
                <Link to="/hoc-piano-dan-co" className="lp-link">
                  {t('đàn cơ')}
                </Link>
                .
              </li>
            </ul>

            {s.lessons.length > 0 && (
              <>
                <h2>{t('Có trong khoá học')}</h2>
                <ul>
                  {s.lessons.map((l, i) => (
                    <li key={i}>
                      {tx(l.course)} · {tx(l.unit)} — <b>{tx(l.lesson)}</b>
                      {l.pro ? ' (Pro)' : ''}
                    </li>
                  ))}
                </ul>
              </>
            )}

            <p>
              <Link to={SONGS_PATH} className="lp-link">
                ← {t('Tất cả bài hát')}
              </Link>
            </p>
          </div>

          <aside className="lp-card lp-song-facts">
            <dl>
              <dt>{t('Mức')}</dt>
              <dd>{t(levelName(s.level))}</dd>
              <dt>{t('Tay')}</dt>
              <dd>{s.hasLh ? t('Hai tay') : t('Tay phải (+ đệm tay trái)')}</dd>
              <dt>{t('Nhịp')}</dt>
              <dd>
                {s.meter[0]}/{s.meter[1]} · {s.tempo} BPM
              </dd>
              <dt>{t('Độ dài')}</dt>
              <dd>{t('khoảng {n} giây', { n: s.seconds })}</dd>
              {s.chords.length > 0 && (
                <>
                  <dt>{t('Hợp âm trong bài')}</dt>
                  <dd>{s.chords.join(' · ')}</dd>
                </>
              )}
              <dt>{t('Nguồn gốc')}</dt>
              <dd>{tx(s.origin)}</dd>
              <dt>{t('Gói')}</dt>
              <dd>{s.pro ? t('PiEm Pro (dùng thử 14 ngày miễn phí)') : t('Miễn phí')}</dd>
            </dl>
            <Link to="/download" className="lp-btn lp-btn-primary">
              {t('Tải app để tập bài này')}
            </Link>
          </aside>
        </div>
      </section>

      {related.length > 0 && (
        <section className="lp-section">
          <div className="lp-wrap">
            <h2 className="lp-h2">{t('Bài cùng mức')}</h2>
            <div className="lp-shelf lp-song-shelf">
              {related.map((x) => (
                <SongTile key={x.id} s={x} />
              ))}
            </div>
          </div>
        </section>
      )}

      <DownloadBand />
    </>
  );
}

function DownloadBand() {
  return (
    <section className="lp-section">
      <div className="lp-wrap">
        <div className="lp-cta-band">
          <div>
            <h2 className="lp-h2">{t('Tập ngay trong app PiEm')}</h2>
            <p className="lp-muted">{t('Miễn phí cho Windows, macOS và Android. Các bài Cơ bản và những chương đầu của khoá học không cần trả phí.')}</p>
          </div>
          <div className="lp-actions">
            <PrimaryDownload />
          </div>
        </div>
      </div>
    </section>
  );
}
