// Trang Bài hát: thư viện theo thể loại × mức (Cơ bản / Sơ cấp / Trung cấp), tìm kiếm; trang chi tiết một bài với
// Học bài (Nghe → Chờ phím → Luyện), Học với Tutor (theo tầng) và Đệm hát theo từng kiểu đệm.
import { useMemo, useState } from 'react';
import { PATTERNS, tierName, tierOutline, type PatternId } from '../../learn/arrange';
import { stars } from '../../learn/path';
import { librarySongs, isCompound, songMeta, type Genre, type SongLevel, type SongMeta } from '../../learn/songs';
import { songSteps } from '../../learn/SongLesson';
import { say, tx } from '../../learn/text';
import { t, type MsgKey } from '../../i18n';
import { formatTime } from '../format';
import type { LibraryNav, PlayContext } from './Library';
import { DiagramView, Improvement, LevelBadge, ProBadge, Sparkline, Stars, useTrainerVersion } from './common';
import { CoverArt } from './CoverArt';
import { IconBack, IconLayers, IconLock, IconPlay, IconSearch } from './icons';
import { isProSong } from '../../license/content';

export const GENRES: { id: Genre; name: MsgKey }[] = [
  { id: 'kids', name: 'Thiếu nhi' },
  { id: 'folk', name: 'Dân ca' },
  { id: 'classical', name: 'Cổ điển' },
  { id: 'holiday', name: 'Lễ hội' },
];
const LEVELS: SongLevel[] = ['basic', 'elementary', 'intermediate'];
const LEVEL_KEYS: Record<SongLevel, MsgKey> = { basic: 'Cơ bản', elementary: 'Sơ cấp', intermediate: 'Trung cấp' };
const LEVEL_HINTS: Record<SongLevel, MsgKey> = {
  basic: 'Một tay, thế 5 ngón, phím trắng',
  elementary: 'Hai tay, đổi thế tay, có dấu hoá',
  intermediate: 'Hợp âm rải, móc kép, tác phẩm cổ điển',
};

const meterText = (d: SongMeta) => `${d.meter[0]}/${d.meter[1]}`;
const keyText = (d: SongMeta) => {
  const f = d.fifths ?? 0;
  if (f === 0) return 'C';
  return f === 1 ? 'G' : f === -1 ? 'F' : f > 0 ? `${f}♯` : `${-f}♭`;
};

/** Kiểu đệm dùng được cho nhịp của bài. */
export function patternsFor(def: Pick<SongMeta, 'meter'>): PatternId[] {
  const m = isCompound(def.meter) ? 'compound' : `${def.meter[0]}/${def.meter[1]}`;
  return (Object.keys(PATTERNS) as PatternId[]).filter((p) => (PATTERNS[p].meters as string[]).includes(m));
}

export function songContext(def: SongMeta, stepId: string, back: PlayContext['back']): PlayContext {
  return { label: def.title, back, steps: [{ step: stepId }], index: 0 };
}

function useSongStars(nav: LibraryNav, id: string): number {
  return stars(nav.trainer.best(`song:${id}`)?.accuracy);
}

// ================================================================= danh sách

export function SongsPage({ nav }: { nav: LibraryNav }) {
  useTrainerVersion(nav.trainer);
  const [genre, setGenre] = useState<Genre | 'all'>('all');
  const [level, setLevel] = useState<SongLevel | 'all'>('all');
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return librarySongs().filter(
      (s) =>
        (genre === 'all' || s.genre === genre) &&
        (level === 'all' || s.level === level) &&
        (!needle || `${say(s.title)} ${say(s.origin)}`.toLowerCase().includes(needle)),
    );
  }, [genre, level, q]);
  const grouped = level === 'all' && !q.trim();

  return (
    <div className="lib-songs">
      <header className="lib-head lib-head-row">
        <div>
          <h1>{t('Bài hát')}</h1>
          <p className="lib-lead">{t('{n} bài phạm vi công cộng, chia theo mức. Học từng bước, hoặc để Tutor dẫn từ giai điệu tới bản hoàn chỉnh.', { n: librarySongs().length })}</p>
        </div>
        <label className="lib-search">
          <IconSearch size={17} />
          <input type="search" value={q} placeholder={t('Tìm bài…')} onChange={(e) => setQ(e.target.value)} />
        </label>
      </header>

      <div className="lib-filters">
        <div className="lib-chips" role="group" aria-label={t('Thể loại')}>
          <button type="button" className={genre === 'all' ? 'on' : ''} onClick={() => setGenre('all')}>
            {t('Tất cả')}
          </button>
          {GENRES.map((g) => (
            <button key={g.id} type="button" className={genre === g.id ? 'on' : ''} onClick={() => setGenre(g.id)}>
              {t(g.name)}
            </button>
          ))}
        </div>
        <div className="lib-seg" role="group" aria-label={t('Mức')}>
          <button type="button" className={level === 'all' ? 'on' : ''} onClick={() => setLevel('all')}>
            {t('Mọi mức')}
          </button>
          {LEVELS.map((lv) => (
            <button key={lv} type="button" className={level === lv ? 'on' : ''} onClick={() => setLevel(lv)}>
              {t(LEVEL_KEYS[lv])}
            </button>
          ))}
        </div>
      </div>

      {list.length === 0 && <p className="lib-empty">{t('Không có bài nào khớp.')}</p>}
      {grouped
        ? LEVELS.map((lv) => {
            const items = list.filter((s) => s.level === lv);
            if (!items.length) return null;
            return (
              <section key={lv} className="lib-song-section">
                <h2 className="lib-section-title">
                  {t(LEVEL_KEYS[lv])} <small>{t(LEVEL_HINTS[lv])}</small>
                </h2>
                <div className="lib-song-grid">
                  {items.map((s) => (
                    <SongCard key={s.id} nav={nav} def={s} />
                  ))}
                </div>
              </section>
            );
          })
        : list.length > 0 && (
            <div className="lib-song-grid">
              {list.map((s) => (
                <SongCard key={s.id} nav={nav} def={s} />
              ))}
            </div>
          )}
    </div>
  );
}

function SongCard({ nav, def }: { nav: LibraryNav; def: SongMeta }) {
  const st = useSongStars(nav, def.id);
  const tiers = tierOutline(def);
  const tierDone = tiers.filter((x) => (nav.trainer.best(x.step)?.accuracy ?? 0) >= 0.8).length;
  return (
    <button type="button" className={`lib-song-card genre-${def.genre}`} onClick={() => nav.go({ tab: 'songs', song: def.id })}>
      <div className="lib-song-cover" aria-hidden>
        <CoverArt id={def.id} genre={def.genre} />
        <span className="lib-song-meter">{meterText(def)}</span>
      </div>
      <div className="lib-song-info">
        <b>{say(def.title)}</b>
        <small>{say(def.origin)}</small>
        <div className="lib-song-tags">
          <LevelBadge level={def.level} />
          <span>{def.hasLh ? t('hai tay') : t('tay phải')}</span>
          <span>{formatTime(def.seconds)}</span>
          {isProSong(def) && (nav.locked(true) ? <IconLock size={13} /> : <ProBadge />)}
        </div>
        <div className="lib-song-foot">
          <Stars n={st} size={12} />
          {tiers.length > 1 && (
            <span className="lib-muted lib-small">
              Tutor {tierDone}/{tiers.length}
            </span>
          )}
        </div>
      </div>
    </button>
  );
}

// ================================================================= chi tiết

export function SongPage({ nav, songId }: { nav: LibraryNav; songId: string }) {
  const { trainer, names } = nav;
  useTrainerVersion(trainer);
  const def = songMeta(songId);
  if (!def) {
    return (
      <div>
        <button type="button" className="lib-back" onClick={() => nav.go({ tab: 'songs' })}>
          <IconBack size={16} /> {t('Bài hát')}
        </button>
        <p className="lib-empty">{t('Không tìm thấy bài hát.')}</p>
      </div>
    );
  }
  const back = { tab: 'songs' as const, song: def.id };
  const best = trainer.best(`song:${def.id}`)?.accuracy ?? null;
  const hist = trainer.history(`song:${def.id}`);
  const tiers = tierOutline(def);
  const chordsUsed = def.chordSymbols;
  const patterns = chordsUsed.length && !def.hasLh ? patternsFor(def) : [];
  const steps = songSteps({ lh: def.hasLh ? 'lh' : undefined });

  return (
    <div className="lib-song-page">
      <button type="button" className="lib-back" onClick={() => nav.go({ tab: 'songs' })}>
        <IconBack size={16} /> {t('Bài hát')}
      </button>
      <header className={`lib-song-hero genre-${def.genre}`}>
        <div className="lib-song-cover big" aria-hidden>
          <CoverArt id={def.id} genre={def.genre} />
        </div>
        <div className="lib-song-hero-text">
          <h1>
            {say(def.title)} {isProSong(def) && <ProBadge />}
          </h1>
          <p className="lib-lead">{say(def.origin)}</p>
          <div className="lib-song-tags">
            <LevelBadge level={def.level} />
            <span>{def.hasLh ? t('hai tay') : t('tay phải')}</span>
            <span>
              {t('Nhịp')} {meterText(def)}
            </span>
            <span>
              {t('Giọng')} {keyText(def)}
            </span>
            <span>♩ = {def.tempo}</span>
            <span>
              {def.bars} {t('ô nhịp')} · {formatTime(def.seconds)}
            </span>
          </div>
          <div className="lib-row">
            <Stars n={stars(best)} size={18} />
            <Improvement first={hist[0]?.a ?? null} best={best} />
            <Sparkline attempts={hist} />
          </div>
        </div>
      </header>

      <div className="lib-song-actions">
        <section className="lib-card lib-action-card">
          <h3 className="lib-card-title">
            <IconPlay size={16} /> {t('Học bài')}
          </h3>
          <p className="lib-muted">{t('Học nhanh theo các bước, chấm điểm ở bước cuối.')}</p>
          <ol className="lib-step-list">
            {steps.map((s, i) => (
              <li key={i}>{t(s.name)}</li>
            ))}
          </ol>
          <button type="button" className="lib-btn primary" onClick={() => nav.actions.play(songContext(def, `song:${def.id}`, back))}>
            <IconPlay size={15} /> {best === null ? t('Bắt đầu') : t('Chơi lại')}
          </button>
        </section>

        {tiers.length > 1 && (
          <section className="lib-card lib-action-card tutor">
            <h3 className="lib-card-title">
              <IconLayers size={18} /> {t('Học với Tutor')}
            </h3>
            <p className="lib-muted">{t('{n} tầng từ giai điệu tới bản hoàn chỉnh, có hướng dẫn chi tiết từng tầng.', { n: tiers.length })}</p>
            <ol className="lib-tier-dots">
              {tiers.map((x) => {
                const ok = (trainer.best(x.step)?.accuracy ?? 0) >= 0.8;
                return (
                  <li key={x.n} className={ok ? 'done' : ''} title={t(tierName(x.kind))}>
                    {x.n}
                  </li>
                );
              })}
            </ol>
            <button type="button" className="lib-btn" onClick={() => nav.go({ tab: 'tutor', song: def.id })}>
              {t('Mở Tutor')}
            </button>
          </section>
        )}
      </div>

      {chordsUsed.length > 0 && (
        <section className="lib-card">
          <h3 className="lib-card-title">{t('Hợp âm trong bài')}</h3>
          <DiagramView diagram={{ kind: 'chords', symbols: chordsUsed }} names={names} />
        </section>
      )}

      {patterns.length > 0 && (
        <section className="lib-card">
          <h3 className="lib-card-title">{t('Đệm hát')}</h3>
          <p className="lib-muted">{t('Bạn chơi tay trái theo hợp âm, app phát giai điệu như người hát. Chọn một kiểu đệm:')}</p>
          <ul className="lib-patterns">
            {patterns.map((p) => {
              const id = `song:${def.id}~${p}`;
              const b = trainer.best(id)?.accuracy ?? null;
              return (
                <li key={p}>
                  <div>
                    <b>{t(PATTERNS[p].name)}</b>
                    <small>{tx(PATTERNS[p].how)}</small>
                  </div>
                  <Stars n={stars(b)} size={12} />
                  <button type="button" className="lib-btn small" onClick={() => nav.actions.play({ ...songContext(def, id, back), sub: PATTERNS[p].name })}>
                    {t('Đệm')}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

