// Tutor: học trọn một bài từ cơ bản tới hoàn chỉnh. Trang chính giải thích phương pháp và liệt kê bài theo mức; trang
// một bài là các tầng (giai điệu → nốt trầm → hợp âm khối → điệu đệm → hoàn chỉnh) với mục tiêu, điều cần để ý, lỗi hay
// gặp, cách chơi kiểu đệm và các bước của tầng. Tầng sau mở khi tầng trước đạt 80 %.
import { PATTERNS, tierName, tierOutline, type TierOutline } from '../../learn/arrange';
import { stars } from '../../learn/path';
import { songSteps } from '../../learn/SongLesson';
import { librarySongs, songMeta, type SongLevel, type SongMeta } from '../../learn/songs';
import { say, tx } from '../../learn/text';
import { TIER_GUIDES, TUTOR_METHOD } from '../../learn/tutor';
import { t, type MsgKey } from '../../i18n';
import type { LibraryNav, PlayContext } from './Library';
import { Improvement, LevelBadge, ProBadge, Sparkline, Stars, useTrainerVersion } from './common';
import { isProSong } from '../../license/content';
import { CoverArt } from './CoverArt';
import { IconBack, IconCheck, IconChevron, IconLock, IconPlay } from './icons';

const LEVELS: SongLevel[] = ['basic', 'elementary', 'intermediate'];
const LEVEL_KEYS: Record<SongLevel, MsgKey> = { basic: 'Cơ bản', elementary: 'Sơ cấp', intermediate: 'Trung cấp' };

const tierPassed = (nav: LibraryNav, tier: TierOutline) => (nav.trainer.best(tier.step)?.accuracy ?? 0) >= 0.8;

/** Bài có từ 2 tầng trở lên (có hợp âm hoặc có sẵn tay trái). */
const tutorSongs = () => librarySongs().filter((s) => tierOutline(s).length > 1);

function tutorContext(def: SongMeta, tiers: TierOutline[], index: number): PlayContext {
  return {
    label: def.title,
    sub: 'Tutor',
    back: { tab: 'tutor', song: def.id },
    steps: tiers.map((x) => ({ step: x.step })),
    index,
  };
}

// ================================================================= trang chính

export function TutorPage({ nav }: { nav: LibraryNav }) {
  useTrainerVersion(nav.trainer);
  return (
    <div className="lib-tutor">
      <header className="lib-head">
        <h1>{t('Tutor')}</h1>
        <p className="lib-lead">{t('Hướng dẫn chi tiết để chơi trọn một bài hát — từ giai điệu một tay tới bản hoàn chỉnh hai tay có đệm.')}</p>
      </header>
      <div className="lib-method">
        {TUTOR_METHOD.map((m, i) => (
          <article key={i} className="lib-card">
            <span className="lib-method-num">{i + 1}</span>
            <h3>{tx(m.title)}</h3>
            <p>{tx(m.body)}</p>
          </article>
        ))}
      </div>
      {LEVELS.map((lv) => {
        const items = tutorSongs().filter((s) => s.level === lv);
        if (!items.length) return null;
        return (
          <section key={lv}>
            <h2 className="lib-section-title">{t(LEVEL_KEYS[lv])}</h2>
            <ul className="lib-tutor-list">
              {items.map((def) => {
                const tiers = tierOutline(def);
                const done = tiers.filter((x) => tierPassed(nav, x)).length;
                return (
                  <li key={def.id}>
                    <button type="button" className={`lib-tutor-row genre-${def.genre}`} onClick={() => nav.go({ tab: 'tutor', song: def.id })}>
                      <span className="lib-song-cover small" aria-hidden>
                        <CoverArt id={def.id} genre={def.genre} />
                      </span>
                      <span className="lib-lesson-text">
                        <b>
                          {say(def.title)} {isProSong(def) && <ProBadge />}
                        </b>
                        <small>{say(def.origin)}</small>
                      </span>
                      <ol className="lib-tier-dots">
                        {tiers.map((x) => (
                          <li key={x.n} className={tierPassed(nav, x) ? 'done' : ''}>
                            {x.n}
                          </li>
                        ))}
                      </ol>
                      <span className="lib-muted lib-small">
                        {done}/{tiers.length}
                      </span>
                      <IconChevron size={16} />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

// ================================================================= một bài

export function TutorSongPage({ nav, songId }: { nav: LibraryNav; songId: string }) {
  useTrainerVersion(nav.trainer);
  const def = songMeta(songId);
  if (!def) {
    return (
      <div>
        <button type="button" className="lib-back" onClick={() => nav.go({ tab: 'tutor' })}>
          <IconBack size={16} /> {t('Tutor')}
        </button>
        <p className="lib-empty">{t('Không tìm thấy bài hát.')}</p>
      </div>
    );
  }
  const tiers = tierOutline(def);
  const doneCount = tiers.filter((x) => tierPassed(nav, x)).length;
  const current = tiers.findIndex((x) => !tierPassed(nav, x));

  return (
    <div className="lib-tutor-song">
      <button type="button" className="lib-back" onClick={() => nav.go({ tab: 'tutor' })}>
        <IconBack size={16} /> {t('Tutor')}
      </button>
      <header className={`lib-song-hero genre-${def.genre}`}>
        <div className="lib-song-cover big" aria-hidden>
          <CoverArt id={def.id} genre={def.genre} />
        </div>
        <div className="lib-song-hero-text">
          <span className="lib-eyebrow">Tutor</span>
          <h1>{say(def.title)}</h1>
          <p className="lib-lead">{say(def.origin)}</p>
          <div className="lib-song-tags">
            <LevelBadge level={def.level} />
            <span>{t('{d}/{n} tầng', { d: doneCount, n: tiers.length })}</span>
            <button type="button" className="lib-link" onClick={() => nav.go({ tab: 'songs', song: def.id })}>
              {t('Xem bài hát')}
            </button>
          </div>
        </div>
        {current >= 0 && (
          <button type="button" className="lib-btn primary big" onClick={() => nav.actions.play(tutorContext(def, tiers, current))}>
            <IconPlay size={16} /> {t('Tầng {n}', { n: current + 1 })}
          </button>
        )}
      </header>

      <ol className="lib-tiers">
        {tiers.map((tier, i) => {
          const passed = tierPassed(nav, tier);
          const open = i === 0 || tierPassed(nav, tiers[i - 1]);
          const best = nav.trainer.best(tier.step)?.accuracy ?? null;
          const hist = nav.trainer.history(tier.step);
          const guide = TIER_GUIDES[tier.kind];
          const pattern = tier.pattern ? PATTERNS[tier.pattern] : null;
          const steps = songSteps({ lh: tier.twoHands ? 'lh' : undefined, plan: tier.plan });
          return (
            <li key={tier.n} className={`lib-tier${passed ? ' done' : ''}${i === current ? ' current' : ''}${!open ? ' locked' : ''}`}>
              <div className="lib-tier-rail">
                <span className="lib-tier-num">{passed ? <IconCheck size={16} /> : !open ? <IconLock size={14} /> : tier.n}</span>
              </div>
              <article className="lib-card lib-tier-card">
                <header className="lib-row-between">
                  <div>
                    <span className="lib-eyebrow">{t('Tầng {n}', { n: tier.n })}</span>
                    <h3>
                      {t(tierName(tier.kind))}
                      {pattern && tier.kind !== 'bass' && tier.kind !== 'block' && <em> · {t(pattern.name)}</em>}
                    </h3>
                  </div>
                  <div className="lib-tier-score">
                    <Stars n={stars(best)} size={14} />
                    <Improvement first={hist[0]?.a ?? null} best={best} />
                    <Sparkline attempts={hist} />
                  </div>
                </header>
                <p className="lib-tier-goal">{tx(guide.goal)}</p>
                {pattern && (
                  <p className="lib-tier-pattern">
                    <b>{t('Cách chơi')}:</b> {tx(pattern.how)}
                  </p>
                )}
                <div className="lib-tier-cols">
                  <div>
                    <h4>{t('Tập trung vào')}</h4>
                    <ul>
                      {guide.focus.map((f, k) => (
                        <li key={k}>{tx(f)}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h4>{t('Lỗi hay gặp')}</h4>
                    <ul className="warn">
                      {guide.mistakes.map((f, k) => (
                        <li key={k}>{tx(f)}</li>
                      ))}
                    </ul>
                  </div>
                </div>
                <div className="lib-tier-foot">
                  <ol className="lib-step-chips">
                    {steps.map((s, k) => (
                      <li key={k}>{t(s.name)}</li>
                    ))}
                  </ol>
                  <span className="lib-muted lib-small">♩ = {tier.tempo}</span>
                  <button type="button" className={`lib-btn${open && !passed ? ' primary' : ''}`} disabled={!open} onClick={() => nav.actions.play(tutorContext(def, tiers, i))}>
                    {passed ? t('Luyện lại') : open ? t('Bắt đầu') : t('Chưa mở')}
                  </button>
                </div>
              </article>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
