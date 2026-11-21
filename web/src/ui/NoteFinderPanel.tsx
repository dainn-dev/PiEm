import { useEffect, useRef, useState } from 'react';
import { CATEGORIES, levelById, levelsOf, type Category, type Question } from '../learn/levels';
import { CHALLENGE_SECONDS, COUNT_IN, rhythmOnsets, type RhythmLive, type RhythmScore, type Trainer, type TrainerMode, type TrainerState } from '../learn/Trainer';
import { noteLabel, type LabelScope, type NamingStyle, type NoteNameSettings } from '../learn/notes';
import { chordName, chordSymbol, midiOf, spelledName } from '../learn/theory';
import { Toggle } from './MidiPanel';
import { Segmented, type SegOption } from './Segmented';
import { formatPercent } from './format';
import { fmtDec, fmtInt, t } from '../i18n';
import { StaffPrompt, type RhythmMark } from './StaffPrompt';
import { CHAPTERS, chapterIndexOf, currentStep, PASS_ACCURACY, passed, PATH_STEPS, stars, unlocked } from '../learn/path';
import { ROLE_NAMES } from '../learn/session';
import { isSongStep, SONG_PREFIX, SONGS } from '../learn/songs';
import { stepInfo, type StepKind } from '../learn/steps';

export const STYLE_OPTIONS = (): SegOption<NamingStyle>[] => [
  { value: 'solfege', label: t('Đô Rê Mi'), title: t('Gọi tên kiểu Việt Nam: Đô Rê Mi Fa Sol La Si') },
  { value: 'letter', label: 'C D E', title: t('Gọi tên theo chữ cái: C D E F G A B (C4 = Đô giữa)') },
  { value: 'both', label: t('Cả hai'), title: t('Hiện cả hai: Rê · D') },
];

export const LABEL_OPTIONS = (): SegOption<LabelScope>[] => [
  { value: 'off', label: t('Tắt'), title: t('Không hiện tên trên phím') },
  { value: 'c', label: t('Phím Đô'), title: t('Chỉ các phím Đô (C) — mốc để định vị') },
  { value: 'white', label: t('Phím trắng'), title: t('Mọi phím trắng') },
  { value: 'all', label: t('Tất cả'), title: t('Mọi phím, cả phím đen') },
];

const MODE_OPTIONS = (): SegOption<TrainerMode>[] => [
  { value: 'practice', label: t('Luyện'), title: t('Luyện theo số câu, có gợi ý') },
  { value: 'challenge', label: t('Thử thách'), title: t('60 giây · 3 mạng · điểm tốc độ và chuỗi đúng') },
];

const seconds = (ms: number) => `${fmtDec(ms / 1000)} s`;

function useTrainerState(trainer: Trainer): TrainerState {
  const [state, setState] = useState(trainer.state);
  useEffect(() => {
    setState(trainer.state);
    return trainer.onChange(() => setState(trainer.state));
  }, [trainer]);
  return state;
}

/** Cài đặt → Tên nốt: kiểu gọi tên + nhãn trên phím 3D. */
export function NoteNameControls({ value, onChange }: { value: NoteNameSettings; onChange: (patch: Partial<NoteNameSettings>) => void }) {
  return (
    <>
      <Segmented label={t('Gọi tên')} options={STYLE_OPTIONS()} value={value.style} onSelect={(style) => onChange({ style })} />
      <Segmented label={t('Nhãn')} options={LABEL_OPTIONS()} value={value.labels} onSelect={(labels) => onChange({ labels })} />
      <p className="settings-note">{t('Đô giữa = Đô4 (C4), phím Đô thứ tư từ trái — ngay bên trái nhóm 2 phím đen ở giữa đàn.')}</p>
    </>
  );
}

/** App chuẩn bị cảnh học (dừng bài nhạc, camera, ẩn bàn tay…) rồi gọi `run` để bắt đầu lượt. Gọi trong sự kiện bấm. */
export type BeginLesson = (run: (trainer: Trainer) => void) => void;

interface LearnButtonProps {
  trainer: Trainer;
  names: NoteNameSettings;
  onNames: (patch: Partial<NoteNameSettings>) => void;
  onBegin: BeginLesson;
  /** Học một bài hát (id "song:…" hoặc id bài). */
  onSong: (id: string) => void;
}

interface PanelProps {
  trainer: Trainer;
  onBegin: BeginLesson;
  onSong: (id: string) => void;
}

/** Bước lộ trình: bài hát mở màn học bài hát, bài tập chạy một lượt luyện đầy đủ. */
const startStep = ({ onBegin, onSong }: PanelProps, id: string) => (isSongStep(id) ? onSong(id) : onBegin((tr) => tr.start(id, 'practice')));

/** Biểu tượng một bước: bài hát ♫, còn lại theo nhóm bài. */
function StepIcon({ kind }: { kind: StepKind }) {
  return kind === 'song' ? <span aria-hidden>♫</span> : <CategoryIcon category={kind} />;
}

type LearnTab = 'today' | 'path' | 'free';
const TAB_KEY = 'piem.learn.tab';

function loadTab(): LearnTab {
  try {
    const v = localStorage.getItem(TAB_KEY);
    return v === 'path' || v === 'free' ? v : 'today';
  } catch {
    return 'today';
  }
}

/** Nút Học: ba tab — Hôm nay (buổi tập hằng ngày), Lộ trình (chương → bài, sao, khoá), Tự chọn (mọi bài, luyện / thử thách). */
export function LearnButton({ trainer, names, onNames, onBegin, onSong }: LearnButtonProps) {
  const [open, setOpen] = useState(false);
  const [tab, setTabState] = useState<LearnTab>(loadTab);
  const setTab = (next: LearnTab) => {
    setTabState(next);
    try {
      localStorage.setItem(TAB_KEY, next);
    } catch {
      // không lưu được thì thôi
    }
  };
  const wrapRef = useRef<HTMLDivElement>(null);
  const state = useTrainerState(trainer);
  const begin: BeginLesson = (run) => {
    setOpen(false);
    onBegin(run);
  };
  const song = (id: string) => {
    setOpen(false);
    onSong(id);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="learn" ref={wrapRef}>
      <button
        type="button"
        className={`btn learn-btn${state.status !== 'idle' ? ' active' : ''}`}
        title={t('Bài học: đọc nốt, hợp âm, gam và luyện tai')}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={(e) => {
          e.currentTarget.blur();
          setOpen((o) => !o);
        }}
      >
        <IconLearn />
        {t('Học')}
      </button>
      {open && (
        <div className="learn-pop" role="dialog" aria-label={t('Chọn bài học')}>
          <div className="learn-tabs" role="tablist">
            {(
              [
                ['today', t('Hôm nay')],
                ['path', t('Lộ trình')],
                ['free', t('Tự chọn')],
              ] as const
            ).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>
                {label}
              </button>
            ))}
          </div>
          {tab === 'today' && <TodayPanel trainer={trainer} onBegin={begin} onSong={song} />}
          {tab === 'path' && <PathPanel trainer={trainer} onBegin={begin} onSong={song} />}
          {tab === 'free' && <FreePanel trainer={trainer} onBegin={begin} onSong={song} />}
          <Segmented label={t('Gọi tên')}options={STYLE_OPTIONS()} value={names.style} onSelect={(style) => onNames({ style })} />
          <Toggle
            checked={trainer.showLabels}
            onChange={(on) => trainer.setShowLabels(on)}
            label={t('Hiện tên trên phím khi chơi')}
            hint={t('Dễ hơn — tắt khi đã nhớ vị trí')}
          />
        </div>
      )}
    </div>
  );
}

const minutes = (ms: number) => Math.floor(ms / 60_000);
const starText = (n: number) => '★'.repeat(n) + '☆'.repeat(3 - n);

/** Tab Hôm nay: chuỗi ngày, phút tập so với mục tiêu, các khối của buổi tập, bài kế tiếp trong lộ trình. */
function TodayPanel(props: PanelProps) {
  const { trainer, onBegin } = props;
  const today = trainer.today();
  const plan = trainer.plan;
  const done = plan.index >= plan.blocks.length;
  const best = (id: string) => trainer.best(id);
  const cur = currentStep(best);
  const goal = Math.min(1, today.ms / today.goalMs);
  return (
    <div className="today">
      <div className="today-stats">
        <div className={`today-streak${today.goalMet ? ' met' : ''}`}>
          <b>{today.streak}</b>
          <span>{t('ngày liên tiếp')}</span>
        </div>
        <div className="today-goal">
          <span>{t('Hôm nay {m}/{g} phút', { m: minutes(today.ms), g: minutes(today.goalMs) })}</span>
          <div className="today-bar" aria-hidden>
            <div style={{ width: `${(today.sessionDone ? 1 : goal) * 100}%` }} />
          </div>
          <small>{today.goalMet ? t('✓ Đã đạt mục tiêu hôm nay') : t('Mục tiêu: 10 phút hoặc xong buổi tập')}</small>
        </div>
      </div>
      <div className="learn-head">
        <span className="learn-title">{plan.extra ? t('Buổi tập thêm') : t('Buổi tập hôm nay')}</span>
        <span className="learn-sub">{t('Khoảng 10 phút, app tự chọn bài theo lộ trình và chỗ bạn hay sai')}</span>
      </div>
      <ol className="today-blocks">
        {plan.blocks.map((b, i) => {
          const l = stepInfo(b.level);
          return (
            <li key={i} className={i < plan.index ? 'done' : i === plan.index ? 'current' : ''}>
              <span className="today-check" aria-hidden>{i < plan.index ? '✓' : i + 1}</span>
              <span className="today-block-text">
                <b>{t(ROLE_NAMES[b.role])}</b>
                <span>
                  {t(l.title)}
                  {b.mode === 'challenge' ? ` · ${t('60 giây')}` : b.questions ? ` · ${t('{n} câu', { n: b.questions })}` : l.kind === 'song' ? ` · ${t('bài hát')}` : ''}
                </span>
              </span>
              <StepIcon kind={l.kind} />
            </li>
          );
        })}
      </ol>
      <button type="button" className="btn active today-start" onClick={() => onBegin((tr) => tr.startSession())}>
        {done ? t('Tập thêm một buổi') : plan.index === 0 ? t('Bắt đầu buổi tập') : t('Tiếp tục ({i}/{n})', { i: plan.index + 1, n: plan.blocks.length })}
      </button>
      {cur ? (
        <button type="button" className="learn-level last" onClick={() => startStep(props, cur)}>
          <span className="learn-level-num">→</span>
          <span className="learn-level-text">
            <b>{t('Bài tiếp theo: {title}', { title: t(stepInfo(cur).title) })}</b>
            <span>{t(CHAPTERS[chapterIndexOf(cur)].title)}</span>
          </span>
        </button>
      ) : (
        <p className="settings-note">{t('Bạn đã qua hết lộ trình — luyện thử thách để lên 3 sao!')}</p>
      )}
    </div>
  );
}

/** Tab Lộ trình: chương (mở / đóng), bài có sao; bài sau bước đang học bị khoá. */
function PathPanel(props: PanelProps) {
  const { trainer } = props;
  const best = (id: string) => trainer.best(id);
  const cur = currentStep(best);
  const [openCh, setOpenCh] = useState(() => (cur ? chapterIndexOf(cur) : CHAPTERS.length - 1));
  const total = PATH_STEPS.length;
  const passedCount = PATH_STEPS.filter((id) => passed(best, id)).length;
  return (
    <div className="path">
      <div className="learn-head">
        <span className="learn-title">{t('Lộ trình học')}</span>
        <span className="learn-sub">{t('Đã qua {a}/{b} bài · đúng 80 % để mở bài sau', { a: passedCount, b: total })}</span>
      </div>
      {CHAPTERS.map((c, ci) => {
        const doneN = c.steps.filter((id) => passed(best, id)).length;
        const locked = !unlocked(best, c.steps[0]);
        const isOpen = openCh === ci;
        return (
          <section key={c.id} className={`path-chapter${locked ? ' locked' : ''}${doneN === c.steps.length ? ' complete' : ''}`}>
            <button type="button" className="path-chapter-head" aria-expanded={isOpen} onClick={() => setOpenCh(isOpen ? -1 : ci)}>
              <span className="learn-level-num">{doneN === c.steps.length ? '✓' : ci + 1}</span>
              <span className="learn-level-text">
                <b>{t(c.title)}</b>
                <span>{t(c.goal)}</span>
              </span>
              <span className="path-count">{locked ? <IconLock /> : `${doneN}/${c.steps.length}`}</span>
            </button>
            {isOpen && (
              <div className="path-steps">
                {c.steps.map((id) => {
                  const l = stepInfo(id);
                  const open = unlocked(best, id);
                  const st = stars(best(id)?.accuracy);
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`path-step${id === cur ? ' current' : ''}${l.kind === 'song' ? ' song' : ''}`}
                      disabled={!open}
                      title={open ? t(l.hint) : t('Qua bài trước để mở')}
                      onClick={() => startStep(props, id)}
                    >
                      <StepIcon kind={l.kind} />
                      <span className="learn-level-text">
                        <b>{t(l.title)}</b>
                        <span>{t(l.hint)}</span>
                      </span>
                      <span className="path-stars">{open ? starText(st) : <IconLock />}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

/** Tab Tự chọn: mọi bài theo nhóm, Luyện hoặc Thử thách. */
function FreePanel({ trainer, onBegin, onSong }: PanelProps) {
  const [category, setCategory] = useState<Category | 'songs'>(() => levelById(trainer.lastLevel).category);
  const [mode, setMode] = useState<TrainerMode>(() => trainer.lastMode);
  const songs = category === 'songs';
  const hint = songs ? t('Học theo bước: nghe mẫu → chờ phím → chậm 60 % → đúng tốc độ') : t(CATEGORIES.find((c) => c.id === category)!.hint);
  return (
    <>
      <div className="learn-head">
        <span className="learn-sub">{hint}</span>
      </div>
      <div className="learn-categories" role="tablist">
        {CATEGORIES.map((c) => (
          <button key={c.id} type="button" role="tab" aria-selected={category === c.id} className={category === c.id ? 'active' : ''} title={t(c.hint)} onClick={() => setCategory(c.id)}>
            <CategoryIcon category={c.id} />
            <span>{t(c.name)}</span>
          </button>
        ))}
        <button type="button" role="tab" aria-selected={songs} className={songs ? 'active' : ''} onClick={() => setCategory('songs')}>
          <span aria-hidden>♫</span>
          <span>{t('Bài hát')}</span>
        </button>
      </div>
      {songs ? (
        <div className="learn-levels">
          {SONGS.map((s, i) => {
            const best = trainer.best(SONG_PREFIX + s.id);
            return (
              <button key={s.id} type="button" className="learn-level" onClick={() => onSong(SONG_PREFIX + s.id)}>
                <span className="learn-level-num">{i + 1}</span>
                <span className="learn-level-text">
                  <b>{t(s.title)}</b>
                  <span>
                    {t(s.origin)} · {s.lh ? t('hai tay') : t('tay phải')}
                  </span>
                </span>
                <span className="learn-level-best path-stars">{best ? starText(stars(best.accuracy)) : ''}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <FreeLevels trainer={trainer} onBegin={onBegin} category={category as Category} mode={mode} setMode={setMode} />
      )}
    </>
  );
}

function FreeLevels({ trainer, onBegin, category, mode, setMode }: { trainer: Trainer; onBegin: BeginLesson; category: Category; mode: TrainerMode; setMode: (m: TrainerMode) => void }) {
  return (
    <>
      <Segmented label={t('Chế độ')} options={MODE_OPTIONS()} value={mode} onSelect={setMode} />
      <div className="learn-levels">
        {levelsOf(category).map((l, i) => {
          const best = mode === 'challenge' ? trainer.bestScore(l.id) : trainer.best(l.id);
          return (
            <button key={l.id} type="button" className={`learn-level${l.id === trainer.lastLevel ? ' last' : ''}`} onClick={() => onBegin((tr) => tr.start(l.id, mode))}>
              <span className="learn-level-num">{i + 1}</span>
              <span className="learn-level-text">
                <b>{t(l.title)}</b>
                <span>{t(l.hint)}</span>
              </span>
              <span className="learn-level-best">{typeof best === 'number' ? fmtInt(best) : best ? formatPercent(best.accuracy) : ''}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}

interface TrainerCardProps {
  trainer: Trainer;
  names: NoteNameSettings;
  onBegin: BeginLesson;
  onSong: (id: string) => void;
  onExit: () => void;
}

/** Thẻ câu hỏi chung cho đọc khuông, quãng/hợp âm, chuỗi/gam, luyện tai và Tìm phím. */
export function TrainerCard({ trainer, names, onBegin, onSong, onExit }: TrainerCardProps) {
  const s = useTrainerState(trainer);
  const [now, setNow] = useState(performance.now());

  useEffect(() => {
    if (!s.challenge || s.status !== 'asking') return;
    setNow(performance.now());
    const id = window.setInterval(() => setNow(performance.now()), 100);
    return () => window.clearInterval(id);
  }, [s.challenge?.endsAt, s.status]);

  useEffect(() => {
    if (s.status === 'idle') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onExit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [s.status, onExit]);

  if (s.status === 'idle') return null;
  const category = CATEGORIES.find((c) => c.id === s.level.category)!;
  const close = (
    <button type="button" className="toast-close" title={t('Thoát (Esc)')} aria-label={t('Thoát bài học')} onClick={onExit}>
      ✕
    </button>
  );

  if (s.status === 'done' && s.result) {
    const r = s.result;
    const challenge = r.mode === 'challenge';
    const levels = levelsOf(s.level.category);
    // Bài kế tiếp: theo lộ trình khi vừa đạt, không thì mức sau trong cùng nhóm (đúng ≥ 80 %).
    const nextId = r.passed && r.next ? r.next : r.accuracy >= PASS_ACCURACY || challenge ? levels[levels.findIndex((l) => l.id === r.level) + 1]?.id : undefined;
    const next = nextId ? stepInfo(nextId) : null;
    const record = challenge
      ? r.previousScore == null || (r.score ?? 0) > r.previousScore
      : r.full && !!r.previousBest && (r.accuracy > r.previousBest.accuracy || (r.accuracy === r.previousBest.accuracy && r.avgMs < r.previousBest.avgMs));
    const session = s.session;
    const plan = session ? trainer.plan : null;
    const nextBlock = plan && !r.sessionDone ? plan.blocks[plan.index] : null;
    const today = r.sessionDone ? trainer.today() : null;
    return (
      <div className="finder trainer-card done" role="dialog" aria-label={t('Kết quả bài học')}>
        <div className="finder-head">
          <span className="finder-level">
            {session && `${t('Buổi tập {i}/{n}', { i: session.index + 1, n: session.total })} · `}
            {t(category.name)} · {t(s.level.title)}
          </span>
          {close}
        </div>
        {today && (
          <div className="session-done">
            <b>{t('Hoàn thành buổi tập hôm nay!')}</b>
            <span>{t('{m} phút hôm nay · chuỗi {d} ngày', { m: minutes(today.ms), d: today.streak })}</span>
          </div>
        )}
        {r.full && r.stars !== undefined && (
          <div className={`path-result${r.passed ? ' ok' : ''}`}>
            <span className="path-stars">{starText(r.stars)}</span>
            <span>{r.newlyPassed ? t('Đạt! Đã mở bài tiếp theo') : r.passed ? t('Đạt') : t('Cần đúng 80 % để qua bài')}</span>
          </div>
        )}
        <div className="results-main">
          <div className="results-acc">{challenge ? fmtInt(r.score ?? 0) : formatPercent(r.accuracy)}</div>
          <div className="results-grade">
            <div>{challenge ? t('Điểm') : grade(r.accuracy)}</div>
            <div className="results-sub">
              {challenge
                ? t('{correct} câu đúng · chuỗi cao nhất {streak}', { correct: r.total, streak: r.bestStreak })
                : t('Đúng ngay {a}/{b} · trung bình {time} · chuỗi {s}', { a: r.firstTry, b: r.total, time: seconds(r.avgMs), s: r.bestStreak })}
            </div>
            {r.steadiness !== undefined && (
              <div className="results-sub">
                {s.level.category === 'rhythm' ? t('Độ chính xác nhịp trung bình {n}', { n: formatPercent(r.steadiness) }) : t('Độ đều trung bình {n}', { n: formatPercent(r.steadiness) })}
              </div>
            )}
            {record && <div className="finder-record">{challenge ? t('Điểm cao mới!') : t('Kỷ lục mới!')}</div>}
          </div>
        </div>
        {r.weak.length > 0 && (
          <div className="finder-weak">{t('Cần ôn: {notes}', { notes: r.weak.map((m) => noteLabel(m, names.style, true)).join(', ') })}</div>
        )}
        <div className="results-actions">
          {nextBlock && plan ? (
            <button type="button" className="btn active" onClick={() => onBegin((tr) => tr.nextBlock())}>
              {t('Tiếp: {role} · {title} ({i}/{n})', {
                role: t(ROLE_NAMES[nextBlock.role]),
                title: t(stepInfo(nextBlock.level).title),
                i: plan.index + 1,
                n: plan.blocks.length,
              })}
            </button>
          ) : (
            !session && (
              <>
                <button type="button" className="btn active" onClick={() => onBegin((tr) => tr.start(r.level, r.mode))}>
                  {challenge ? t('Chơi thử thách lại') : t('Chơi lại')}
                </button>
                {next && (
                  <button type="button" className="btn" onClick={() => (next.kind === 'song' ? onSong(next.id) : onBegin((tr) => tr.start(next.id, r.mode)))}>
                    {t('Mức tiếp: {title}', { title: t(next.title) })}
                  </button>
                )}
              </>
            )
          )}
          <button type="button" className="btn" onClick={onExit}>{session && !r.sessionDone ? t('Nghỉ, tập tiếp sau') : t('Xong')}</button>
        </div>
      </div>
    );
  }

  const q = s.question!;
  const fb = s.feedback;
  const expected = trainer.expected();
  let line = defaultInstruction(q);
  let tone = '';
  if (s.listening) line = t('Nghe kỹ…');
  else if (fb?.kind === 'right') {
    line = fb.points ? t('Đúng! +{points} điểm', { points: fmtInt(fb.points) }) : t('Đúng!');
    tone = 'ok';
  } else if (fb?.kind === 'step') {
    line = t('Đã bấm {done}/{total} nốt', { done: s.progress.length, total: q.answer.length });
    tone = 'ok';
  } else if (fb?.kind === 'octave') {
    line = t('Đúng tên, sai quãng tám ({note}) — {dir}', {
      note: noteLabel(fb.midi, names.style, true),
      dir: expected !== null && fb.midi > expected ? t('thấp hơn') : t('cao hơn'),
    });
    tone = 'warn';
  } else if (fb?.kind === 'wrong') {
    line = t('Đó là {note} — thử lại', { note: noteLabel(fb.midi, names.style, q.withOctave) });
    tone = 'bad';
  } else if (fb?.kind === 'uneven') {
    line = t('Chưa đều: đều {even} · {tempo} — chơi lại', { even: formatPercent(fb.steadiness), tempo: tempoText(fb.tempo) });
    tone = 'warn';
  } else if (s.hinted) line = t('Nốt đúng tiếp theo đang sáng');
  if (fb?.kind === 'right' && fb.timing) line += ` · ${t('Đều {even}', { even: formatPercent(fb.timing.steadiness) })}`;
  if (s.demo !== null) line = q.rhythm ? t('Nghe mẫu: app gõ tiết tấu theo tiếng tíc') : t('Xem mẫu: nghe và nhìn số ngón');
  else if (s.listening && q.tempo) line = t('Đếm vào… bắt đầu sau 4 tiếng tíc');
  else if (q.rhythm) [line, tone] = rhythmLine(q, s);

  const leftMs = s.challenge ? Math.max(0, s.challenge.endsAt - now) : 0;
  const timer = leftMs >= 10_000 ? `${Math.ceil(leftMs / 1000)} s` : `${fmtDec(leftMs / 1000, 1)} s`;
  const questionProgress = s.total ? (100 * s.index) / s.total : s.challenge ? (100 * leftMs) / (CHALLENGE_SECONDS * 1000) : 0;

  return (
    <div className={`finder trainer-card kind-${q.kind}`} role="group" aria-label={t(category.name)}>
      <div className="finder-head">
        <span className="finder-level">
          {s.session && `${t('Buổi tập {i}/{n}', { i: s.session.index + 1, n: s.session.total })} · ${t(ROLE_NAMES[s.session.role])} · `}
          {t(category.name)} · {t(s.level.title)}
        </span>
        {s.challenge && <span className="trainer-timer">{t('Còn {time}', { time: timer })}</span>}
        {s.challenge && <span className="trainer-lives" title={t('{n} mạng', { n: s.challenge.lives })}>{'♥'.repeat(s.challenge.lives)}{'♡'.repeat(3 - s.challenge.lives)}</span>}
        {s.challenge && <span className="trainer-score">{fmtInt(s.challenge.score)}</span>}
        {!s.challenge && <span className="finder-count">{s.index + 1}/{s.total}</span>}
        {close}
      </div>
      {s.streak >= 3 && <div className="trainer-streak">{t('Chuỗi {n}', { n: s.streak })}</div>}
      <QuestionPrompt question={q} progress={s.progress} names={names} listening={s.listening} demo={s.demo} levelTitle={t(s.level.title)} rhythm={s.rhythm} />
      <div className={`finder-line ${tone}`} aria-live="polite">{line}</div>
      <div className={`finder-progress${s.challenge ? ' challenge' : ''}`} aria-hidden>
        <div style={{ width: `${Math.max(0, Math.min(100, questionProgress))}%` }} />
      </div>
      <div className="finder-actions">
        {q.play && <button type="button" className="btn" disabled={s.listening || fb?.kind === 'right'} onClick={() => trainer.replay()}>{t('Nghe lại')}</button>}
        {q.kind === 'finger' && !s.challenge && (
          <button type="button" className="btn" disabled={s.listening || fb?.kind === 'right' || fb?.kind === 'uneven'} onClick={() => trainer.demo()}>{t('Xem mẫu')}</button>
        )}
        {q.kind === 'rhythm' && !s.challenge && (
          <button type="button" className="btn" title={t('App đếm vào rồi gõ tiết tấu này một lần')} disabled={s.listening || fb?.kind === 'right' || fb?.kind === 'uneven' || (!!s.rhythm && !s.rhythm.done && s.progress.length > 0)} onClick={() => trainer.demo()}>{t('Nghe mẫu')}</button>
        )}
        {!s.challenge && q.kind !== 'rhythm' && <button type="button" className="btn" disabled={s.hinted || fb?.kind === 'right' || fb?.kind === 'uneven' || s.listening} onClick={() => trainer.hint()}>{t('Gợi ý')}</button>}
        <button type="button" className="btn" disabled={fb?.kind === 'right' || fb?.kind === 'uneven' || s.listening} onClick={() => trainer.skip()}>{t('Bỏ qua')}</button>
      </div>
    </div>
  );
}

interface PromptProps {
  question: Question;
  progress: number[];
  names: NoteNameSettings;
  listening: boolean;
  demo: number | null;
  levelTitle: string;
  rhythm: RhythmLive | null;
}

function QuestionPrompt({ question: q, progress, names, listening, demo, levelTitle, rhythm }: PromptProps) {
  if (q.kind === 'staff') return <StaffPrompt notes={q.notes} clef={q.clef!} done={progress.length} />;
  if (q.kind === 'rhythm' && q.rhythm) {
    const marks: RhythmMark[] = q.answer.map((_, k) => {
      if (demo !== null) return k === demo ? 'demo' : null;
      const off = rhythm?.offsets[k];
      if (off === undefined) return null;
      if (off === null) return rhythm!.done ? 'miss' : null;
      return Math.abs(off) > rhythm!.tolMs ? 'off' : 'hit';
    });
    return (
      <div className="trainer-rhythm-prompt">
        <div className="rhythm-meta">
          <b className="rhythm-tempo">♩ = {q.tempo}</b>
          <BeatDots durations={q.rhythm.durations} beatsPerBar={q.rhythm.beats} live={rhythm} />
        </div>
        <StaffPrompt rhythm={q.rhythm} marks={marks} />
      </div>
    );
  }
  if (q.kind === 'finger' && q.fingers) {
    const parts = [fingerTitle(q, names.style, levelTitle), q.hand === 'left' ? t('Tay trái') : t('Tay phải')];
    if (q.tempo) parts.push(`♩ = ${q.tempo}`);
    const current = demo ?? progress.length;
    return (
      <div className="trainer-sequence-prompt">
        <b>{parts.join(' · ')}</b>
        <div className="trainer-notes fingers">
          {q.notes.map((n, i) => (
            <span key={i} className={demo !== null ? (i === demo ? 'next' : '') : i < progress.length ? 'done' : i === current ? 'next' : ''}>
              <small>{spelledName(n, names.style)}</small>
              <b>{q.fingers![i]}</b>
            </span>
          ))}
        </div>
      </div>
    );
  }
  if (q.kind === 'name') return <div className="finder-prompt"><span className="finder-name">{spelledName(q.notes[0], names.style, q.withOctave)}</span></div>;
  if (q.kind === 'interval' && q.base && q.interval) {
    return (
      <div className="trainer-theory-prompt">
        <b>{t('Từ {note}, tìm {interval} {direction}', {
          note: spelledName(q.base, names.style, true),
          interval: t(q.interval.iv.name),
          direction: q.interval.dir > 0 ? t('đi lên') : t('đi xuống'),
        })}</b>
        <span className="trainer-reference">{spelledName(q.base, names.style, true)}</span>
      </div>
    );
  }
  if (q.kind === 'chord' && q.chord) {
    return (
      <div className="trainer-theory-prompt">
        <b>{t('Bấm hợp âm {name}', { name: chordName(q.chord.root, q.chord.quality, names.style) })}</b>
        <span className="trainer-symbol">{chordSymbol(q.chord.root, q.chord.quality)}</span>
        <NoteProgress progress={progress} total={q.answer.length} style={names.style} />
      </div>
    );
  }
  if (q.kind === 'ear') {
    return (
      <div className={`trainer-ear-prompt${listening ? ' listening' : ''}`}>
        <span className="trainer-ear-icon" aria-hidden>♪</span>
        <b>{q.match === 'chord' ? t('Bấm lại đủ các nốt bạn vừa nghe') : t('Bấm nốt bạn vừa nghe')}</b>
        {q.match === 'chord' && <NoteProgress progress={progress} total={q.answer.length} style={names.style} />}
      </div>
    );
  }
  if (q.scale) {
    const name = `${spelledName(q.scale.root, names.style)} ${t(q.scale.type.name)}`;
    return (
      <div className="trainer-sequence-prompt">
        <b>{t('Chơi gam {name}', { name })}</b>
        <NoteSequence notes={q.notes.map(midiOf)} done={progress.length} style={names.style} withOctave={false} />
      </div>
    );
  }
  return (
    <div className="trainer-sequence-prompt">
      <b>{t('Chơi chuỗi nốt theo thứ tự')}</b>
      <NoteSequence notes={q.answer} done={progress.length} style={names.style} withOctave={q.withOctave} />
    </div>
  );
}

function NoteSequence({ notes, done, style, withOctave }: { notes: number[]; done: number; style: NamingStyle; withOctave: boolean }) {
  return <div className="trainer-notes">{notes.map((m, i) => <span key={`${i}-${m}`} className={i < done ? 'done' : i === done ? 'next' : ''}>{noteLabel(m, style, withOctave)}</span>)}</div>;
}

function NoteProgress({ progress, total, style }: { progress: number[]; total: number; style: NamingStyle }) {
  return (
    <div className="trainer-note-progress" aria-label={t('Đã bấm {done}/{total} nốt', { done: progress.length, total })}>
      {Array.from({ length: total }, (_, i) => <span key={i} className={i < progress.length ? 'done' : ''}>{i < progress.length ? noteLabel(progress[i], style) : '·'}</span>)}
    </div>
  );
}

/** Tên câu luyện ngón: gam / hợp âm rải / thế 5 ngón; còn lại (Hanon) dùng tên mức. */
function fingerTitle(q: Question, style: NamingStyle, levelTitle: string): string {
  if (q.scale) return t('Gam {name}', { name: `${spelledName(q.scale.root, style)} ${t(q.scale.type.name)}` });
  if (q.chord) return t('Hợp âm rải {name}', { name: chordName(q.chord.root, q.chord.quality, style) });
  if (q.base) return t('Thế 5 ngón {note}', { note: spelledName(q.base, style) });
  return levelTitle;
}

/** Chấm đếm phách: các tiếng đếm vào rồi từng phách của câu (theo ô nhịp); phách đang kêu sáng lên. */
function BeatDots({ durations, beatsPerBar, live }: { durations: number[]; beatsPerBar: number; live: RhythmLive | null }) {
  const [cur, setCur] = useState(-1);
  const t0 = live?.t0;
  const beatMs = live?.beatMs;
  const done = live?.done ?? false;
  useEffect(() => {
    if (t0 === undefined || beatMs === undefined || done) return setCur(-1);
    let raf = 0;
    const tick = () => {
      setCur(Math.floor((performance.now() - t0) / beatMs));
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [t0, beatMs, done]);
  const total = Math.ceil(rhythmOnsets(durations).total);
  const bars = Math.ceil(total / beatsPerBar);
  const countIn = live?.countIn ?? COUNT_IN;
  return (
    <div className="rhythm-beats" aria-hidden>
      <span className="rhythm-bar count-in">
        {Array.from({ length: countIn }, (_, i) => (
          <i key={i} className={cur === i ? 'on' : ''}>{i + 1}</i>
        ))}
      </span>
      {Array.from({ length: bars }, (_, b) => (
        <span key={b} className="rhythm-bar">
          {Array.from({ length: Math.min(beatsPerBar, total - b * beatsPerBar) }, (_, i) => (
            <i key={i} className={cur === countIn + b * beatsPerBar + i ? 'on' : ''}>{i + 1}</i>
          ))}
        </span>
      ))}
    </div>
  );
}

/** Lời nhắc / kết quả của câu tiết tấu. */
function rhythmLine(q: Question, s: TrainerState): [string, string] {
  const fb = s.feedback;
  if (fb?.kind === 'right' && fb.rhythm) {
    const ms = fb.rhythm.meanMs;
    return [fb.points ? t('Đúng nhịp! +{points} điểm · lệch trung bình {ms} ms', { points: fmtInt(fb.points), ms }) : t('Đúng nhịp! Lệch trung bình {ms} ms', { ms }), 'ok'];
  }
  if (fb?.kind === 'uneven' && fb.rhythm) {
    const text = rhythmProblems(fb.rhythm);
    return [s.challenge ? text : t('{problems} — chơi lại', { problems: text }), 'warn'];
  }
  if (fb?.kind === 'step') return [t('Đã gõ {done}/{total} nốt', { done: s.progress.length, total: q.answer.length }), 'ok'];
  return [t('Gõ phím bất kỳ đúng lúc theo tiếng tíc'), ''];
}

/** "Thiếu nốt 2, sớm ở nốt 3, muộn ở nốt 5, gõ thừa 1 lần" (nốt đánh số từ 1). */
function rhythmProblems(r: RhythmScore): string {
  const list = (pred: (o: number | null) => boolean) =>
    r.offsets
      .map((o, i) => (pred(o) ? i + 1 : 0))
      .filter((n) => n > 0)
      .join(', ');
  const parts: string[] = [];
  const missed = list((o) => o === null);
  const early = list((o) => o !== null && o < -r.tolMs);
  const late = list((o) => o !== null && o > r.tolMs);
  if (missed) parts.push(t('thiếu nốt {list}', { list: missed }));
  if (early) parts.push(t('sớm ở nốt {list}', { list: early }));
  if (late) parts.push(t('muộn ở nốt {list}', { list: late }));
  if (r.extra) parts.push(t('gõ thừa {n} lần', { n: r.extra }));
  if (!parts.length) {
    const ms = Math.abs(r.biasMs);
    if (ms >= r.meanMs * 0.7) parts.push(r.biasMs > 0 ? t('muộn hơn tiếng tíc {ms} ms', { ms }) : t('sớm hơn tiếng tíc {ms} ms', { ms }));
    else parts.push(t('chưa đều tay: lệch trung bình {ms} ms', { ms: r.meanMs }));
  }
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function tempoText(dev: number): string {
  if (Math.abs(dev) < 0.05) return t('đúng tốc độ');
  const n = formatPercent(Math.abs(dev));
  return dev > 0 ? t('nhanh hơn {n}', { n }) : t('chậm hơn {n}', { n });
}

function defaultInstruction(q: Question): string {
  if (q.kind === 'rhythm') return t('Gõ phím bất kỳ đúng lúc theo tiếng tíc');
  if (q.kind === 'finger') return t('Chơi theo số ngón: 1 = ngón cái … 5 = ngón út');
  if (q.kind === 'ear') return q.match === 'chord' ? t('Bấm lại đủ các nốt bạn vừa nghe') : t('Bấm nốt bạn vừa nghe');
  if (q.match === 'ordered') return t('Đã bấm {done}/{total} nốt', { done: 0, total: q.answer.length });
  if (q.match === 'chord') return t('Đã bấm {done}/{total} nốt', { done: 0, total: q.answer.length });
  return t('Bấm phím này trên đàn');
}

function grade(acc: number): string {
  if (acc >= 0.95) return t('Xuất sắc');
  if (acc >= 0.85) return t('Rất tốt');
  if (acc >= 0.7) return t('Khá');
  return t('Luyện thêm nhé');
}

function CategoryIcon({ category }: { category: Category }) {
  const glyph: Record<Category, string> = { find: '⌨', finger: '☝︎', read: '𝄞', rhythm: '♩', chord: '♬', sequence: '↗', ear: '◖' };
  return <span aria-hidden>{glyph[category]}</span>;
}

const IconLock = () => (
  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-label={t('Đang khoá')}>
    <rect x="5" y="11" width="14" height="9" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </svg>
);

const IconLearn = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
    <path d="M2.5 9 12 4.5 21.5 9 12 13.5z" />
    <path d="M6.5 11v4.5c1.5 1.6 3.4 2.4 5.5 2.4s4-.8 5.5-2.4V11" />
    <path d="M21.5 9v5" />
  </svg>
);
