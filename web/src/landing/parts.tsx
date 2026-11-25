// Mảnh giao diện dùng chung của landing page: biểu tượng nền tảng, hình đàn minh hoạ, nút tải app, kệ bài hát.
import type { ReactNode } from 'react';
import { track } from '../analytics';
import type { Genre } from '../content/schema';
import { getLang, t, type MsgKey } from '../i18n';
import { detectOs, MS_STORE_URL, RELEASES_PAGE, useLatestRelease, type DownloadOs } from '../platform/releases';
import { CoverArt } from '../ui/library/CoverArt';
import { IconPlay } from '../ui/library/icons';

// ───────────────────────── biểu tượng hệ điều hành ─────────────────────────

export const WindowsIcon = ({ size = 20 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden fill="currentColor">
    <path d="M3 5.5 10.5 4.4v7.1H3zM11.5 4.3 21 3v8.5h-9.5zM3 12.5h7.5v7.1L3 18.5zM11.5 12.5H21V21l-9.5-1.3z" />
  </svg>
);

export const AppleIcon = ({ size = 20 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden fill="currentColor">
    <path d="M16.4 12.6c0-2.5 2-3.7 2.1-3.8-1.2-1.7-3-1.9-3.6-2-1.5-.2-3 .9-3.8.9s-2-.9-3.3-.9C6.1 6.9 4.5 7.9 3.6 9.5c-1.8 3.2-.5 7.9 1.3 10.5.9 1.3 1.9 2.7 3.2 2.6 1.3 0 1.8-.8 3.3-.8s2 .8 3.3.8c1.4 0 2.3-1.3 3.1-2.6 1-1.5 1.4-2.9 1.4-3-.1 0-2.8-1.1-2.8-4.4zM13.9 5.1c.7-.9 1.2-2 1.1-3.2-1 0-2.3.7-3 1.6-.7.8-1.3 2-1.1 3.1 1.1.1 2.3-.6 3-1.5z" />
  </svg>
);

export const AndroidIcon = ({ size = 20 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden fill="currentColor">
    <path d="M17.6 9.5 19.3 6.6a.4.4 0 0 0-.7-.4l-1.7 3a10.4 10.4 0 0 0-9.8 0l-1.7-3a.4.4 0 1 0-.7.4l1.7 2.9A9.6 9.6 0 0 0 1.5 17h21a9.6 9.6 0 0 0-4.9-7.5zM7 14.4a1 1 0 1 1 0-2 1 1 0 0 1 0 2zm10 0a1 1 0 1 1 0-2 1 1 0 0 1 0 2z" />
  </svg>
);

export const OS_INFO: Record<DownloadOs, { name: string; icon: (p: { size?: number }) => ReactNode; file: MsgKey; req: MsgKey }> = {
  windows: { name: 'Windows', icon: WindowsIcon, file: 'Bộ cài .exe', req: 'Windows 10 / 11, 64-bit' },
  mac: { name: 'macOS', icon: AppleIcon, file: 'Bộ cài .dmg', req: 'macOS 10.13 trở lên (Apple Silicon và Intel)' },
  android: { name: 'Android', icon: AndroidIcon, file: 'Tệp .apk', req: 'Android 7.0 trở lên, 64-bit' },
};

export const OS_ORDER: DownloadOs[] = ['windows', 'mac', 'android'];

// ───────────────────────── nút tải ─────────────────────────

/** Nút tải cho hệ điều hành của khách (hoặc Windows), kèm link sang trang Tải app. */
export function PrimaryDownload({ to = '/download' }: { to?: string }) {
  const os = detectOs() ?? 'windows';
  const { release } = useLatestRelease();
  const info = OS_INFO[os];
  const Icon = info.icon;
  const href = release?.assets[os]?.url ?? to;
  const external = href.startsWith('http');
  return (
    <a className="lp-btn lp-btn-primary lp-btn-lg" href={href} {...(external ? { rel: 'noreferrer' } : {})}>
      <Icon size={18} />
      {t('Tải cho {os}', { os: info.name })}
    </a>
  );
}

/** Ba thẻ tải (Windows, macOS, Android), làm nổi thẻ của hệ điều hành đang dùng. */
export function DownloadCards() {
  const { release, error } = useLatestRelease();
  const mine = detectOs();
  return (
    <div className="lp-dl-grid">
      {OS_ORDER.map((os) => {
        const info = OS_INFO[os];
        const Icon = info.icon;
        const asset = release?.assets[os];
        const href = asset?.url ?? release?.pageUrl ?? RELEASES_PAGE;
        return (
          <div key={os} className={`lp-card lp-dl-card${mine === os ? ' mine' : ''}`}>
            {mine === os && <span className="lp-badge">{t('Máy của bạn')}</span>}
            <span className="lp-dl-icon">
              <Icon size={34} />
            </span>
            <h3>{info.name}</h3>
            <p className="lp-muted lp-small">{t(info.req)}</p>
            {release && !asset ? (
              <span className="lp-btn lp-btn-outline is-disabled" aria-disabled="true">
                {t('Sắp có')}
              </span>
            ) : (
              <a
                className={`lp-btn ${mine === os ? 'lp-btn-primary' : 'lp-btn-outline'}`}
                href={href}
                rel="noreferrer"
                onClick={() => track('download', { os, version: asset?.version ?? 'page' })}
              >
                {t('Tải về')}
              </a>
            )}
            <p className="lp-muted lp-tiny">
              {asset
                ? `${t(info.file)} · ${(asset.size / 1_048_576).toFixed(0)} MB · ${asset.version}`
                : release
                  ? t('Chưa có trong bản phát hành mới nhất')
                  : error
                    ? t('Mở trang phát hành')
                    : t('Đang tìm bản mới nhất…')}
            </p>
            {os === 'windows' && (
              <a
                className="lp-dl-store lp-small"
                href={MS_STORE_URL}
                target="_blank"
                rel="noreferrer"
                onClick={() => track('download', { os, version: 'ms-store' })}
              >
                {t('Hoặc cài từ Microsoft Store')}
              </a>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Dòng phiên bản mới nhất. */
export function ReleaseLine() {
  const { release } = useLatestRelease();
  if (!release?.version) return null;
  const date = release.date ? new Date(release.date).toLocaleDateString(getLang() === 'en' ? 'en-US' : 'vi-VN') : '';
  const android = release.androidVersion && release.androidVersion !== release.version ? ` · Android ${release.androidVersion}` : '';
  return <p className="lp-muted lp-small">{t('Phiên bản {v}', { v: release.version }) + android + (date ? ` · ${date}` : '')}</p>;
}

// ───────────────────────── đàn minh hoạ ─────────────────────────

const WHITE = 15;
const BLACK_AFTER = new Set([0, 1, 3, 4, 5, 7, 8, 10, 11, 12]); // phím đen sau phím trắng thứ i (trong 2 quãng tám + 1)

/** Hình đàn minh hoạ: nốt rơi xuống, vài phím đang sáng (không cần ảnh chụp). */
export function PianoArt() {
  const lit = new Set([2, 4, 7, 9]);
  const notes = [
    { k: 2, y: 34, h: 46 },
    { k: 4, y: 96, h: 28 },
    { k: 7, y: 10, h: 70 },
    { k: 9, y: 120, h: 30 },
    { k: 11, y: 52, h: 40 },
    { k: 5, y: 150, h: 20 },
  ];
  const kw = 400 / WHITE;
  return (
    <svg className="lp-piano-art" viewBox="0 0 400 300" role="img" aria-label={t('Minh hoạ đàn piano với nốt rơi')}>
      <defs>
        <linearGradient id="lp-note" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#7dd3fc" />
          <stop offset="1" stopColor="#38bdf8" />
        </linearGradient>
        <linearGradient id="lp-note-l" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fcd34d" />
          <stop offset="1" stopColor="#f59e0b" />
        </linearGradient>
        <linearGradient id="lp-lit" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e0f2fe" />
          <stop offset="1" stopColor="#38bdf8" />
        </linearGradient>
      </defs>
      {[60, 120, 180].map((y) => (
        <line key={y} x1="0" x2="400" y1={y} y2={y} stroke="rgba(255,255,255,0.05)" />
      ))}
      {notes.map((n, i) => (
        <rect key={i} x={n.k * kw + 4} y={n.y} width={kw - 8} height={n.h} rx="5" fill={n.k < 6 ? 'url(#lp-note-l)' : 'url(#lp-note)'} opacity="0.92" />
      ))}
      <g transform="translate(0 200)">
        {Array.from({ length: WHITE }, (_, i) => (
          <rect key={i} x={i * kw + 1} y="0" width={kw - 2} height="100" rx="3" fill={lit.has(i) ? 'url(#lp-lit)' : '#f4f4f5'} />
        ))}
        {Array.from({ length: WHITE - 1 }, (_, i) =>
          BLACK_AFTER.has(i) ? <rect key={i} x={(i + 1) * kw - kw * 0.3} y="0" width={kw * 0.6} height="62" rx="2" fill="#18181b" /> : null,
        )}
      </g>
    </svg>
  );
}

// ───────────────────────── kệ bài hát ─────────────────────────

interface ShelfSong {
  id: string;
  genre: Genre;
  vi: string;
  en: string;
  level: MsgKey;
}

const SHELF: ShelfSong[] = [
  { id: 'twinkle', genre: 'kids', vi: 'Ngôi sao lấp lánh', en: 'Twinkle, Twinkle, Little Star', level: 'Cơ bản' },
  { id: 'ode-both', genre: 'classical', vi: 'Khúc hoan ca', en: 'Ode to Joy', level: 'Sơ cấp' },
  { id: 'fur-elise', genre: 'classical', vi: 'Für Elise', en: 'Für Elise', level: 'Trung cấp' },
  { id: 'canon', genre: 'classical', vi: 'Canon (Pachelbel)', en: 'Canon (Pachelbel)', level: 'Sơ cấp' },
  { id: 'jingle', genre: 'holiday', vi: 'Jingle Bells', en: 'Jingle Bells', level: 'Sơ cấp' },
  { id: 'au-clair', genre: 'folk', vi: 'Dưới ánh trăng', en: 'Au clair de la lune', level: 'Cơ bản' },
  { id: 'minuet', genre: 'classical', vi: 'Minuet Sol trưởng', en: 'Minuet in G', level: 'Trung cấp' },
  { id: 'silent-night', genre: 'holiday', vi: 'Đêm thánh vô cùng', en: 'Silent Night', level: 'Sơ cấp' },
];

export function SongShelf({ count = 8 }: { count?: number }) {
  const en = getLang() === 'en';
  return (
    <div className="lp-shelf">
      {SHELF.slice(0, count).map((s) => (
        <div key={s.id} className="lp-tile">
          <div className="lp-tile-cover">
            <CoverArt id={s.id} genre={s.genre} />
            <span className="lp-tile-play" aria-hidden>
              <IconPlay size={18} />
            </span>
          </div>
          <b>{en ? s.en : s.vi}</b>
          <small>{t(s.level)}</small>
        </div>
      ))}
    </div>
  );
}

/** Ảnh chụp app trong khung máy (desktop hoặc điện thoại); thiếu ảnh thì dùng hình đàn minh hoạ. */
export function Shot({ src, alt, phone }: { src?: string; alt: string; phone?: boolean }) {
  return (
    <div className={`lp-shot${phone ? ' phone' : ''}`}>
      {src ? <img src={src} alt={alt} loading="lazy" decoding="async" /> : <PianoArt />}
    </div>
  );
}
