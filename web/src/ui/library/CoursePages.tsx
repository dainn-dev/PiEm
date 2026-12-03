// Trang Khoá học: trang chủ (hôm nay, thống kê tiến bộ, các khoá, kỹ năng vừa đạt), trang một khoá (chương → bài),
// trang một bài học (mục tiêu, lý thuyết, hoạt động, kỹ năng; màn chúc mừng khi xong lần đầu).
import { useEffect, useState, type ReactNode } from 'react';
import { allLessons, courseById, courses, findLesson, setLastCourse, type Activity, type Course, type CourseId, type Lesson } from '../../learn/courses';
import { activityProgress, courseProgress, earnedSkills, focusCourse, lessonProgress, nextLesson, type CourseProgress } from '../../learn/progress';
import type { Trainer } from '../../learn/Trainer';
import { track } from '../../analytics';
import { ROLE_NAMES } from '../../learn/session';
import { targetDone } from '../../learn/assignments';
import { AssignmentRow, useMyAssignments } from './ClassesPage';
import { say, tx } from '../../learn/text';
import { ContentError, contentStore } from '../../content/store';
import { fmtInt, locale, t } from '../../i18n';
import type { LibraryNav, PlayContext } from './Library';
import { DiagramView, Improvement, ProBadge, ProgressBar, Ring, Sparkline, Stars, useTrainerVersion } from './common';
import { IconBack, IconBook, IconCheck, IconChevron, IconClock, IconCourses, IconFlame, IconLock, IconPlay, IconSongs, IconSpark, IconStar, IconTarget, IconTrophy } from './icons';

const minutes = (ms: number) => Math.floor(ms / 60_000);
const COURSE_ART: Record<CourseId, string> = { solo: 'solo', accomp: 'accomp', skills: 'skills' };

/** Ghi khoá vừa mở; đổi khoá thì buổi tập hôm nay (chưa bắt đầu) lập lại theo khoá mới. */
function openCourse(trainer: Trainer, id: CourseId): void {
  if (setLastCourse(id)) trainer.refreshPlan();
}

/** Ngữ cảnh chơi cho một bài học, bắt đầu từ hoạt động `index`. */
export function lessonContext(course: Course, lesson: Lesson, index: number): PlayContext {
  return {
    label: lesson.title,
    sub: course.title,
    back: { tab: 'courses', course: course.id, lesson: lesson.id },
    steps: lesson.activities.map((a) => ({ step: a.step, mode: a.mode })),
    index,
    pro: course.units.some((u) => u.pro && u.lessons.includes(lesson)),
  };
}

/** Hoạt động nên làm tiếp trong bài: hoạt động bắt buộc đầu tiên chưa đạt (không có thì hoạt động đầu). */
function firstOpenActivity(nav: LibraryNav, lesson: Lesson): number {
  const i = lesson.activities.findIndex((a) => !a.optional && (nav.trainer.best(a.step)?.accuracy ?? 0) < 0.8);
  return i < 0 ? 0 : i;
}

function greeting(): string {
  const h = new Date().getHours();
  if (h < 11) return t('Chào buổi sáng');
  if (h < 14) return t('Chào buổi trưa');
  if (h < 18) return t('Chào buổi chiều');
  return t('Chào buổi tối');
}

const DAY_LETTERS_VI = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const DAY_LETTERS_EN = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

// ================================================================= trang chủ

export function CourseHome({ nav }: { nav: LibraryNav }) {
  const { trainer } = nav;
  useTrainerVersion(trainer);
  const today = trainer.today();
  const week = trainer.recentDays(7);
  const weekMax = Math.max(DAY_MS_MIN, ...week.map((d) => d.ms));
  const progress = courses().map((c) => ({ course: c, p: courseProgress(trainer, c) }));
  const cont = focusCourse(trainer);
  const totals = progress.reduce((s, x) => ({ done: s.done + x.p.done, stars: s.stars + x.p.stars }), { done: 0, stars: 0 });
  const skills = earnedSkills(trainer);
  const plan = trainer.plan;
  const planCourse = plan.course ? courseById(plan.course) : undefined;
  const en = locale() === 'en-US';

  const resume = () => {
    if (!cont?.p.current) return;
    const lesson = cont.p.current;
    nav.go({ tab: 'courses', course: cont.course.id, lesson: lesson.id });
  };

  return (
    <div className="lib-home">
      <header className="lib-head">
        <p className="lib-eyebrow">{greeting()}</p>
        <h1>{t('Hôm nay học gì?')}</h1>
      </header>

      <section className="lib-today">
        <div className="lib-today-main">
          {cont?.p.current ? (
            <>
              <span className="lib-chip">{tx(cont.course.title)}</span>
              <h2>{say(cont.p.current.title)}</h2>
              <p className="lib-muted">{say(cont.p.current.summary)}</p>
              <div className="lib-row">
                <button type="button" className="lib-btn primary big" onClick={resume}>
                  <IconPlay size={16} /> {cont.p.done ? t('Học tiếp') : t('Bắt đầu học')}
                </button>
                <span className="lib-muted lib-inline">
                  <IconClock size={15} /> {t('{n} phút', { n: cont.p.current.minutes })}
                </span>
              </div>
            </>
          ) : (
            <>
              <h2>{t('Bạn đã xong mọi khoá học!')}</h2>
              <p className="lib-muted">{t('Ôn lại bằng buổi tập hằng ngày hoặc học bài hát mới với Tutor.')}</p>
            </>
          )}
        </div>
        <div className="lib-today-side">
          <Ring value={today.ms / today.goalMs} size={78}>
            <b>{minutes(today.ms)}</b>
            <small>/{minutes(today.goalMs)} {t('phút')}</small>
          </Ring>
          <div className="lib-today-stats">
            <span className={`lib-streak${today.streak ? ' on' : ''}`}>
              <IconFlame size={18} /> {t('{n} ngày liên tiếp', { n: today.streak })}
            </span>
            <button type="button" className="lib-btn" onClick={nav.actions.session}>
              <IconTarget size={16} /> {today.sessionDone ? t('Tập thêm') : plan.index > 0 ? t('Tiếp buổi tập ({i}/{n})', { i: plan.index + 1, n: plan.blocks.length }) : t('Buổi tập 10 phút')}
            </button>
            <span className="lib-muted lib-small">{[...(planCourse ? [tx(planCourse.title)] : []), ...plan.blocks.map((b) => t(ROLE_NAMES[b.role]))].join(' · ')}</span>
          </div>
        </div>
      </section>

      <PendingAssignments nav={nav} />

      <section className="lib-stats">
        <Stat icon={<IconCheck size={18} />} value={fmtInt(totals.done)} label={t('bài học đã xong')} />
        <Stat icon={<IconStar size={18} />} value={fmtInt(totals.stars)} label={t('sao')} />
        <Stat icon={<IconFlame size={18} />} value={fmtInt(today.streak)} label={t('ngày liên tiếp')} />
        <Stat icon={<IconClock size={18} />} value={fmtInt(Math.round(trainer.practiceTotalMs / 3_600_000 * 10) / 10)} label={t('giờ đã tập')} />
        <div className="lib-week" aria-label={t('Phút tập 7 ngày qua')}>
          {week.map((d) => {
            const day = new Date(`${d.date}T12:00:00`).getDay();
            return (
              <div key={d.date} className={`lib-week-day${d.goalMet ? ' met' : ''}`} title={t('{m} phút', { m: minutes(d.ms) })}>
                <span style={{ height: `${Math.max(4, (d.ms / weekMax) * 100)}%` }} />
                <small>{(en ? DAY_LETTERS_EN : DAY_LETTERS_VI)[day]}</small>
              </div>
            );
          })}
        </div>
      </section>

      <h2 className="lib-section-title">{t('Khoá học')}</h2>
      <div className="lib-course-grid">
        {progress.map(({ course, p }) => (
          <CourseCard key={course.id} course={course} p={p} onOpen={() => (openCourse(trainer, course.id), nav.go({ tab: 'courses', course: course.id }))} />
        ))}
      </div>

      <SkillsSection skills={skills} />
    </div>
  );
}

/** Số kỹ năng hiện khi thu gọn (mới nhất trước). */
const SKILLS_COLLAPSED = 6;

/** "Kỹ năng bạn đã có": mặc định 6 kỹ năng mới nhất, "Xem tất cả" mở rộng tại chỗ. */
function SkillsSection({ skills }: { skills: ReturnType<typeof earnedSkills> }) {
  const [all, setAll] = useState(false);
  const shown = all ? skills : skills.slice(0, SKILLS_COLLAPSED);
  return (
    <>
      <h2 className="lib-section-title">
        {t('Kỹ năng bạn đã có')} {skills.length > 0 && <small>{fmtInt(skills.length)}</small>}
      </h2>
      {skills.length ? (
        <>
          <ul className="lib-skills" id="lib-skills-list">
            {shown.map((s) => (
              <li key={s.lesson.id}>
                <IconSpark size={16} />
                <span>
                  <b>{say(s.lesson.skill)}</b>
                  <small>
                    {tx(s.course.title)} · {new Date(s.at).toLocaleDateString(locale(), { day: 'numeric', month: 'short' })}
                  </small>
                </span>
              </li>
            ))}
          </ul>
          {skills.length > SKILLS_COLLAPSED && (
            <button type="button" className="lib-link lib-skills-more" aria-expanded={all} aria-controls="lib-skills-list" onClick={() => setAll(!all)}>
              {all ? t('Thu gọn') : t('Xem tất cả ({n})', { n: skills.length })}
            </button>
          )}
        </>
      ) : (
        <p className="lib-empty">{t('Xong bài học đầu tiên để mở kỹ năng đầu tiên của bạn.')}</p>
      )}
    </>
  );
}

const DAY_MS_MIN = 10 * 60_000;

/** Bài giáo viên giao chưa xong (tối đa 3) — trên trang chủ, dưới thẻ "Hôm nay học gì?". */
function PendingAssignments({ nav }: { nav: LibraryNav }) {
  const { list } = useMyAssignments();
  const pending = (list ?? []).filter((a) => !targetDone(nav.trainer, a.target));
  if (!pending.length) return null;
  return (
    <section className="lib-card lib-home-assign">
      <div className="lib-row lib-home-assign-head">
        <b>{t('Bài giáo viên giao')}</b>
        <button type="button" className="lib-link" onClick={() => nav.go({ tab: 'classes' })}>
          {t('Xem tất cả ({n})', { n: pending.length })}
        </button>
      </div>
      <ul className="lib-class-assigns">
        {pending.slice(0, 3).map((a) => (
          <AssignmentRow key={a.id} nav={nav} a={a} sub={a.className} />
        ))}
      </ul>
    </section>
  );
}

function Stat({ icon, value, label }: { icon: ReactNode; value: string; label: string }) {
  return (
    <div className="lib-stat">
      <span className="lib-stat-icon">{icon}</span>
      <b>{value}</b>
      <small>{label}</small>
    </div>
  );
}

/** Hoạ tiết trừu tượng của dải bìa thẻ khoá (màu chữ của theme, mờ): phím đàn (Solo), nốt tròn (Đệm hát), cột nhịp (Kỹ năng). */
function CourseCoverArt({ kind }: { kind: string }) {
  const ivory = 'var(--ink)'; // qua style (thuộc tính fill của SVG không nhận var())
  const shapes: ReactNode[] = [];
  if (kind === 'solo') {
    for (let i = 0; i < 40; i++) {
      shapes.push(<rect key={`w${i}`} x={i * 14} y={0} width={13} height={104} style={{ fill: ivory }} opacity={0.04 + (i % 7 === 3 ? 0.06 : 0)} />);
      if ([1, 2, 4, 5, 6].includes(i % 7)) shapes.push(<rect key={`b${i}`} x={i * 14 - 4} y={0} width={8} height={62} fill="#0d0d0f" opacity={0.7} />);
    }
  } else if (kind === 'accomp') {
    for (let i = 0; i < 9; i++) shapes.push(<circle key={i} cx={40 + i * 48} cy={52 + Math.sin(i) * 22} r={10 + (i % 3) * 4} style={{ fill: ivory }} opacity={0.05 + (i % 3) * 0.03} />);
  } else {
    for (let i = 0; i < 26; i++) {
      const h = 10 + ((i * 37) % 60);
      shapes.push(<rect key={i} x={i * 18} y={104 - h} width={10} height={h} rx={3} style={{ fill: ivory }} opacity={0.05 + (i % 4) * 0.02} />);
    }
  }
  return (
    <svg className="lib-course-cover-art" viewBox="0 0 440 104" preserveAspectRatio="xMidYMid slice" aria-hidden>
      {shapes}
    </svg>
  );
}

function CourseCard({ course, p, onOpen }: { course: Course; p: CourseProgress; onOpen: () => void }) {
  const CourseIcon = course.id === 'solo' ? IconCourses : course.id === 'accomp' ? IconSongs : IconTarget;
  return (
    <button type="button" className={`lib-course-card art-${COURSE_ART[course.id]}`} onClick={onOpen}>
      <div className="lib-course-cover">
        <CourseCoverArt kind={COURSE_ART[course.id]} />
      </div>
      <span className="lib-course-icon" aria-hidden>
        <CourseIcon size={22} />
      </span>
      <div className="lib-course-body">
        <h3>{tx(course.title)}</h3>
        <p>{tx(course.tagline)}</p>
        <ProgressBar value={p.ratio} />
        <div className="lib-course-meta">
          <span>{t('{d}/{n} bài', { d: p.done, n: p.total })}</span>
          <span className="lib-inline lib-course-stars">
            <IconStar size={13} /> {p.stars}/{p.maxStars}
          </span>
        </div>
        {p.current && (
          <div className="lib-course-next">
            <span>
              <small>{t('Bài tiếp theo')}</small>
              <b>{say(p.current.title)}</b>
            </span>
            <IconChevron size={18} />
          </div>
        )}
      </div>
    </button>
  );
}

// ================================================================= một khoá

export function CoursePage({ nav, courseId }: { nav: LibraryNav; courseId: CourseId }) {
  const { trainer } = nav;
  useTrainerVersion(trainer);
  const found = courseById(courseId);
  useEffect(() => openCourse(trainer, courseId), [trainer, courseId]);
  if (!found) return <p className="lib-empty">{t('Không tìm thấy khoá học.')}</p>;
  const course = found;
  const p = courseProgress(trainer, course);
  let n = 0;
  return (
    <div className="lib-course">
      <button type="button" className="lib-back" onClick={() => nav.go({ tab: 'courses' })}>
        <IconBack size={16} /> {t('Khoá học')}
      </button>
      <header className={`lib-course-hero art-${COURSE_ART[course.id]}`}>
        <div>
          <h1>{tx(course.title)}</h1>
          <p className="lib-lead">{tx(course.description)}</p>
          <div className="lib-hero-progress">
            <ProgressBar value={p.ratio} />
            <span>
              {t('{d}/{n} bài', { d: p.done, n: p.total })} · <IconStar size={13} /> {p.stars}/{p.maxStars}
            </span>
          </div>
        </div>
        {p.current && (
          <button type="button" className="lib-btn primary big" onClick={() => nav.go({ tab: 'courses', course: course.id, lesson: p.current!.id })}>
            <IconPlay size={16} /> {p.done ? t('Học tiếp') : t('Bắt đầu học')}
          </button>
        )}
      </header>

      <ol className="lib-units">
        {course.units.map((unit, ui) => {
          const lps = unit.lessons.map((l) => lessonProgress(trainer, course, l));
          const done = lps.filter((x) => x.done).length;
          const complete = done === unit.lessons.length;
          return (
            <li key={unit.id} className={`lib-unit${complete ? ' complete' : ''}`}>
              <header className="lib-unit-head">
                <span className="lib-unit-num">{complete ? <IconCheck size={18} /> : ui + 1}</span>
                <div>
                  <h2>
                    {course.id === 'skills' ? '' : `${t('Chương {n}', { n: ui + 1 })} · `}
                    {tx(unit.title)} {unit.pro && <ProBadge />}
                  </h2>
                  <p className="lib-muted">{tx(unit.goal)}</p>
                </div>
                <span className="lib-unit-count">
                  {done}/{unit.lessons.length}
                </span>
              </header>
              <ul className="lib-lessons">
                {unit.lessons.map((lesson, li) => {
                  n++;
                  const lp = lps[li];
                  const current = p.current === lesson;
                  return (
                    <li key={lesson.id}>
                      <button
                        type="button"
                        className={`lib-lesson-row${lp.done ? ' done' : ''}${current ? ' current' : ''}${!lp.unlocked ? ' locked' : ''}`}
                        onClick={() => nav.go({ tab: 'courses', course: course.id, lesson: lesson.id })}
                      >
                        <span className="lib-lesson-state">{lp.done ? <IconCheck size={16} /> : !lp.unlocked || nav.locked(!!unit.pro) ? <IconLock size={15} /> : n}</span>
                        <span className="lib-lesson-text">
                          <b>{say(lesson.title)}</b>
                          <small>{say(lesson.summary)}</small>
                        </span>
                        <span className="lib-lesson-meta">
                          {lp.done ? <Stars n={lp.stars} size={13} /> : lp.passed > 0 ? <small>{t('{d}/{n} hoạt động', { d: lp.passed, n: lp.total })}</small> : <small>{t('{n} phút', { n: lesson.minutes })}</small>}
                          <IconChevron size={16} />
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className={`lib-unit-outcome${complete ? ' complete' : ''}`}>
                <IconTrophy size={16} /> <span>{t('Sau chương này')}: {tx(unit.outcome)}</span>
              </p>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// ================================================================= một bài học

export function LessonPage({ nav, lessonId }: { nav: LibraryNav; lessonId: string }) {
  const { trainer, names } = nav;
  useTrainerVersion(trainer);
  const found = findLesson(lessonId);
  const [celebrate, setCelebrate] = useState<{ before: CourseProgress; after: CourseProgress } | null>(null);
  const lp = found ? lessonProgress(trainer, found.course, found.lesson) : null;

  // Xong lần đầu → ghi nhận và chúc mừng (tiến độ khoá trước / sau).
  useEffect(() => {
    if (!found || !lp?.done || lp.doneAt) return;
    const before = courseProgress(trainer, found.course);
    const beforeAdj = { ...before, done: Math.max(0, before.done - 1), ratio: Math.max(0, before.done - 1) / before.total };
    if (trainer.markLesson(found.lesson.id)) track('lesson_complete', { lesson: found.lesson.id, course: found.course.id });
    setCelebrate({ before: beforeAdj, after: courseProgress(trainer, found.course) });
  }, [found, lp?.done, lp?.doneAt, trainer]);

  if (!found || !lp) {
    return (
      <div>
        <button type="button" className="lib-back" onClick={() => nav.go({ tab: 'courses' })}>
          <IconBack size={16} /> {t('Khoá học')}
        </button>
        <p className="lib-empty">{t('Không tìm thấy bài học.')}</p>
      </div>
    );
  }
  const { course, unit, lesson, index } = found;
  const list = allLessons(course);
  const prev = list[index - 1] ?? null;
  const next = nextLesson(course, lesson);
  const unitIndex = course.units.indexOf(unit);
  const objectivesDone = lp.done ? lesson.objectives.length : Math.floor((lp.passed / Math.max(1, lp.total)) * lesson.objectives.length);
  const play = (i: number) => nav.actions.play(lessonContext(course, lesson, i));

  return (
    <div className="lib-lesson">
      <button type="button" className="lib-back" onClick={() => nav.go({ tab: 'courses', course: course.id })}>
        <IconBack size={16} /> {tx(course.title)} · {course.id === 'skills' ? tx(unit.title) : t('Chương {n}', { n: unitIndex + 1 })}
      </button>

      <header className="lib-lesson-hero">
        <div className="lib-lesson-hero-text">
          <span className="lib-eyebrow">
            {t('Bài {n}', { n: index + 1 })} · {tx(unit.title)} {unit.pro && <ProBadge />}
          </span>
          <h1>{say(lesson.title)}</h1>
          <p className="lib-lead">{say(lesson.summary)}</p>
          <div className="lib-row lib-muted">
            <span className="lib-inline">
              <IconClock size={15} /> {t('{n} phút', { n: lesson.minutes })}
            </span>
            <span className="lib-inline">
              <IconTarget size={15} /> {t('{d}/{n} hoạt động', { d: lp.passed, n: lp.total })}
            </span>
          </div>
        </div>
        <div className="lib-lesson-hero-cta">
          {lp.done ? (
            <div className="lib-done-badge">
              <Stars n={lp.stars} size={20} />
              <span>{lp.doneAt ? t('Hoàn thành {d}', { d: new Date(lp.doneAt).toLocaleDateString(locale()) }) : t('Hoàn thành')}</span>
            </div>
          ) : nav.locked(!!unit.pro) ? (
            <p className="lib-locked-note pro">
              <IconLock size={15} /> {t('Bài này thuộc gói Pro.')}{' '}
              <button type="button" className="lib-link" onClick={() => nav.upgrade(null)}>
                {t('Mở khoá')}
              </button>
            </p>
          ) : (
            !lp.unlocked && (
              <p className="lib-locked-note">
                <IconLock size={15} /> {t('Nên học các bài trước — bạn vẫn xem được lý thuyết và thử trước.')}
              </p>
            )
          )}
          <button type="button" className="lib-btn primary big" onClick={() => play(firstOpenActivity(nav, lesson))}>
            <IconPlay size={16} /> {lp.done ? t('Luyện lại') : lp.passed ? t('Học tiếp') : t('Bắt đầu')}
          </button>
        </div>
      </header>

      <div className="lib-lesson-grid">
        <div className="lib-lesson-col">
          <section className="lib-card">
            <h3 className="lib-card-title">
              <IconTarget size={18} /> {t('Sau bài này bạn sẽ')}
            </h3>
            <ul className="lib-objectives">
              {lesson.objectives.map((o, i) => (
                <li key={i} className={i < objectivesDone ? 'done' : ''}>
                  <span className="lib-check">{i < objectivesDone && <IconCheck size={13} />}</span>
                  {say(o)}
                </li>
              ))}
            </ul>
          </section>

          <section className="lib-theory">
            <h3 className="lib-card-title">
              <IconBook size={18} /> {t('Lý thuyết')}
            </h3>
            {lesson.theory === null && <LessonBodyState nav={nav} lessonId={lesson.id} pro={!!unit.pro} />}
            {lesson.theory?.map((card, i) => (
              <article key={i} className="lib-card lib-theory-card">
                <h4>
                  <span className="lib-theory-num">{i + 1}</span> {tx(card.title)}
                </h4>
                <p>{tx(card.body)}</p>
                {card.diagram && (
                  <div className="lib-diagram">
                    <DiagramView diagram={card.diagram} names={names} />
                  </div>
                )}
              </article>
            ))}
          </section>
        </div>

        <div className="lib-lesson-col">
          <section className="lib-card">
            <h3 className="lib-card-title">
              <IconPlay size={16} /> {t('Thực hành')}
            </h3>
            <ol className="lib-activities">
              {lesson.activities.map((a, i) => (
                <ActivityRow key={`${a.step}-${a.mode ?? ''}`} nav={nav} activity={a} index={i} onPlay={() => play(i)} />
              ))}
            </ol>
          </section>

          <section className={`lib-card lib-skill-card${lp.done ? ' earned' : ''}`}>
            <h3 className="lib-card-title">
              <IconSpark size={18} /> {lp.done ? t('Kỹ năng đã đạt') : t('Kỹ năng sẽ đạt')}
            </h3>
            <p className="lib-skill-text">{say(lesson.skill)}</p>
            {lesson.tip && (
              <p className="lib-tip">
                <b>{t('Mẹo')}:</b> {tx(lesson.tip)}
              </p>
            )}
          </section>

          <nav className="lib-lesson-nav">
            {prev ? (
              <button type="button" className="lib-btn ghost" onClick={() => nav.go({ tab: 'courses', course: course.id, lesson: prev.id })}>
                <IconBack size={15} /> <span className="lib-btn-label">{say(prev.title)}</span>
              </button>
            ) : (
              <span />
            )}
            {next && (
              <button type="button" className="lib-btn ghost" onClick={() => nav.go({ tab: 'courses', course: course.id, lesson: next.id })}>
                <span className="lib-btn-label">{say(next.title)}</span> <IconChevron size={15} />
              </button>
            )}
          </nav>
        </div>
      </div>

      {celebrate && (
        <Celebration
          course={course}
          lesson={lesson}
          stars={lp.stars}
          before={celebrate.before}
          after={celebrate.after}
          next={next}
          onNext={() => {
            setCelebrate(null);
            if (next) nav.go({ tab: 'courses', course: course.id, lesson: next.id });
          }}
          onClose={() => setCelebrate(null)}
        />
      )}
    </div>
  );
}

function ActivityRow({ nav, activity, index, onPlay }: { nav: LibraryNav; activity: Activity; index: number; onPlay: () => void }) {
  const ap = activityProgress(nav.trainer, activity);
  const challenge = activity.mode === 'challenge';
  const info = ap.info;
  const kindIcon = info.kind === 'song' ? '♫' : String(index + 1);
  return (
    <li className={`lib-activity${ap.passed && !challenge ? ' passed' : ''}`}>
      <span className="lib-activity-num">{ap.passed && !challenge ? <IconCheck size={15} /> : kindIcon}</span>
      <div className="lib-activity-body">
        <b>
          {challenge ? `${t('Thử thách 60 giây')}: ` : ''}
          {say(info.title)}
          {info.subtitle && <em> · {t(info.subtitle)}</em>}
        </b>
        <small>{activity.note ? tx(activity.note) : say(info.hint)}</small>
        <div className="lib-activity-meta">
          {challenge ? (
            ap.bestScore !== null ? <span className="lib-impr">{t('Kỷ lục {n} điểm', { n: fmtInt(ap.bestScore) })}</span> : <span className="lib-muted">{t('Không bắt buộc')}</span>
          ) : (
            <>
              <Stars n={ap.stars} size={12} />
              <Improvement first={ap.first} best={ap.best} />
              <Sparkline attempts={ap.attempts} />
              {ap.best === null && <span className="lib-muted">{t('Cần đúng 80 % để qua')}</span>}
            </>
          )}
        </div>
      </div>
      <button type="button" className="lib-btn" onClick={onPlay}>
        {ap.best === null && !challenge ? t('Bắt đầu') : t('Chơi')}
      </button>
    </li>
  );
}

function Celebration({
  course,
  lesson,
  stars,
  before,
  after,
  next,
  onNext,
  onClose,
}: {
  course: Course;
  lesson: Lesson;
  stars: number;
  before: CourseProgress;
  after: CourseProgress;
  next: Lesson | null;
  onNext: () => void;
  onClose: () => void;
}) {
  const [grown, setGrown] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setGrown(true), 350);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <div className="lib-modal-back" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="lib-modal lib-celebrate" role="dialog" aria-label={t('Hoàn thành bài học')}>
        <div className="lib-confetti" aria-hidden>
          {Array.from({ length: 18 }, (_, i) => (
            <i key={i} style={{ left: `${(i * 53) % 100}%`, animationDelay: `${(i % 6) * 0.12}s` }} />
          ))}
        </div>
        <Stars n={stars} size={34} />
        <h2>{t('Hoàn thành bài học!')}</h2>
        <p className="lib-muted">{say(lesson.title)}</p>
        <div className="lib-celebrate-skill">
          <IconSpark size={18} />
          <span>
            <small>{t('Kỹ năng mới')}</small>
            <b>{say(lesson.skill)}</b>
          </span>
        </div>
        <div className="lib-celebrate-progress">
          <div className="lib-row-between">
            <span>{tx(course.title)}</span>
            <b>
              {Math.round((grown ? after.ratio : before.ratio) * 100)}%
            </b>
          </div>
          <ProgressBar value={grown ? after.ratio : before.ratio} tone="gold" />
          <small className="lib-muted">{t('{d}/{n} bài của khoá', { d: after.done, n: after.total })}</small>
        </div>
        <div className="lib-modal-actions">
          <button type="button" className="lib-btn" onClick={onClose}>
            {t('Xem lại bài')}
          </button>
          {next && (
            <button type="button" className="lib-btn primary" onClick={onNext}>
              <span>
                {t('Bài tiếp')}: {say(next.title)}
              </span>
              <IconChevron size={15} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Thân bài chưa có trên máy: tự tải nếu được phép; bài Pro chưa có quyền → nút mở khoá; lỗi mạng → thử lại. */
function LessonBodyState({ nav, lessonId, pro }: { nav: LibraryNav; lessonId: string; pro: boolean }) {
  const [state, setState] = useState<{ status: 'loading' | 'error'; message?: string; kind?: string }>({ status: 'loading' });
  const locked = nav.locked(pro);
  const load = () => {
    setState({ status: 'loading' });
    const cat = contentStore.catalog.courses.flatMap((c) => c.units.flatMap((u) => u.lessons)).find((l) => l.id === lessonId);
    if (!cat) return setState({ status: 'error', message: t('Không tìm thấy bài học.') });
    contentStore.ensure([cat.pack]).catch((e: unknown) =>
      setState({ status: 'error', message: e instanceof Error ? e.message : String(e), kind: e instanceof ContentError ? e.kind : undefined }),
    );
  };
  useEffect(() => {
    if (!locked) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lessonId, locked]);
  if (locked || state.kind === 'locked' || state.kind === 'signin') {
    return (
      <div className="lib-card lib-body-state locked">
        <IconLock size={18} />
        <div>
          <b>{t('Lý thuyết của bài này thuộc gói Pro')}</b>
          <p className="lib-muted">{state.kind === 'signin' ? t('Đăng nhập tài khoản có gói Pro để tải.') : t('Mở khoá để xem lý thuyết, sơ đồ và học bài.')}</p>
        </div>
        <button type="button" className="lib-btn pro" onClick={() => (state.kind === 'signin' && nav.signIn ? nav.signIn() : nav.upgrade(null))}>
          {state.kind === 'signin' ? t('Đăng nhập') : t('Mở khoá')}
        </button>
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="lib-card lib-body-state">
        <div>
          <b>{t('Chưa tải được nội dung bài')}</b>
          <p className="lib-muted">{state.message}</p>
        </div>
        <button type="button" className="lib-btn" onClick={load}>
          {t('Thử lại')}
        </button>
      </div>
    );
  }
  return <div className="lib-card lib-body-state">{t('Đang tải nội dung bài…')}</div>;
}
