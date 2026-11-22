import { useEffect, useState } from 'react';
import type { Player } from '../audio/Player';
import { fmtInt, t } from '../i18n';
import { ROLE_NAMES } from '../learn/session';
import type { SongLesson, SongLessonState, SongStep } from '../learn/SongLesson';
import { stepInfo } from '../learn/steps';
import type { Trainer } from '../learn/Trainer';
import { formatPercent } from './format';
import { say } from '../learn/text';

function useLesson(lesson: SongLesson): SongLessonState {
  const [s, setS] = useState(lesson.state);
  useEffect(() => {
    setS(lesson.state);
    return lesson.onChange(() => setS(lesson.state));
  }, [lesson]);
  return s;
}

function usePlaying(player: Player): boolean {
  const [p, setP] = useState(player.playing);
  useEffect(() => player.onChange(() => setP(player.playing)), [player]);
  return p;
}

function instruction(step: SongStep): string {
  switch (step.kind) {
    case 'listen':
      return t('Nghe và xem bàn tay ảo chơi mẫu');
    case 'wait':
      return t('Bài dừng ở mỗi nốt cho tới khi bạn bấm đúng');
    case 'slow':
      return t('Chơi theo bài ở 60 % tốc độ — cần đúng 80 %');
    default:
      return t('Chơi đúng tốc độ — đúng 80 % để qua bài');
  }
}

const starText = (n: number) => '★'.repeat(n) + '☆'.repeat(3 - n);

interface Props {
  lesson: SongLesson;
  player: Player;
  trainer: Trainer;
  /** Phát bước hiện tại (App mở khoá âm thanh trong sự kiện bấm). */
  onPlay: () => void;
  /** Sang bước sau và phát. */
  onNext: () => void;
  onExit: () => void;
  /** Bắt đầu một bước lộ trình (bài tập hoặc bài hát). */
  onStep: (id: string) => void;
  /** Khối kế tiếp của buổi tập hằng ngày. */
  onNextBlock: () => void;
}

/** Thanh học bài hát (trong dock, trên minimap): các bước, lời dặn, kết quả từng bước, nút điều khiển. */
export function SongLessonBar({ lesson, player, trainer, onPlay, onNext, onExit, onStep, onNextBlock }: Props) {
  const s = useLesson(lesson);
  const playing = usePlaying(player);
  useEffect(() => {
    if (s.status === 'idle') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onExit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [s.status, onExit]);
  if (s.status === 'idle' || !s.def) return null;
  const step = s.steps[s.index];
  const res = s.results[s.index];
  const last = s.index === s.steps.length - 1;

  let line = s.status === 'loading' ? t('Đang mở bài…') : instruction(step);
  let tone = '';
  if (s.status === 'playing' && !playing) line = `${t('Đang tạm dừng')} · ${line}`;
  if (s.status === 'stepDone' && res) {
    line = res.passed
      ? t('Đạt {acc} — sang bước sau', { acc: formatPercent(res.accuracy) })
      : t('Đúng {acc} — cần 80 %, thử lại hoặc bỏ qua', { acc: formatPercent(res.accuracy) });
    tone = res.passed ? 'ok' : 'warn';
  }
  const plan = s.session ? trainer.plan : null;
  const nextBlock = s.status === 'done' && plan && !s.final?.sessionDone ? plan.blocks[plan.index] : null;

  const btn = (label: string, onClick: () => void, primary = false) => (
    <button type="button" className={`btn${primary ? ' active' : ''}`} onClick={(e) => (e.currentTarget.blur(), onClick())}>
      {label}
    </button>
  );

  return (
    <div className="song-lesson" role="group" aria-label={t('Học bài hát')}>
      <div className="song-lesson-head">
        <span className="song-lesson-title">
          <span aria-hidden>♫</span> <b>{say(s.def.title)}</b>
          {s.def.subtitle && <em className="song-lesson-sub">{t(s.def.subtitle)}</em>}
          <small>
            {s.session && `${t('Buổi tập {i}/{n}', { i: s.session.index + 1, n: s.session.total })} · `}
            {say(s.def.origin)} · ♩ = {fmtInt(Math.round(s.def.tempo * step.rate))}
            {s.def.looseLeft && ` · ${t('Tay trái: thế đảo nào cũng được')}`}
          </small>
        </span>
        <button type="button" className="toast-close" title={t('Thoát (Esc)')} aria-label={t('Thoát bài hát')} onClick={onExit}>
          ✕
        </button>
      </div>
      <ol className="song-steps">
        {s.steps.map((st, i) => {
          const r = s.results[i];
          return (
            <li key={i}>
              <button
                type="button"
                className={`${i === s.index ? 'current' : ''} ${r ? (r.passed ? 'ok' : 'bad') : ''}`}
                disabled={s.status === 'loading'}
                onClick={() => lesson.goTo(i)}
                title={r ? formatPercent(r.accuracy) : undefined}
              >
                <span aria-hidden>{r ? (r.passed ? '✓' : '✗') : i + 1}</span> {t(st.name)}
              </button>
            </li>
          );
        })}
      </ol>
      {s.status === 'done' && s.final ? (
        <div className="song-final">
          <span className="path-stars">{starText(s.final.stars)}</span>
          <span>
            {s.final.newlyPassed ? t('Đạt! Đã mở bài tiếp theo') : t('Qua bài')} · {formatPercent(s.final.accuracy)}
          </span>
          {s.final.sessionDone && <b>{t('Hoàn thành buổi tập hôm nay!')}</b>}
        </div>
      ) : (
        <div className={`finder-line ${tone}`} aria-live="polite">
          {line}
        </div>
      )}
      <div className="song-actions">
        {s.status === 'ready' && btn(t('Bắt đầu'), onPlay, true)}
        {s.status === 'playing' && !playing && btn(t('Phát tiếp'), () => lesson.resume(), true)}
        {s.status === 'playing' && btn(t('Chơi lại từ đầu'), onPlay)}
        {s.status === 'stepDone' && res?.passed && !last && btn(t('Bước tiếp: {name}', { name: t(s.steps[s.index + 1].name) }), onNext, true)}
        {s.status === 'stepDone' && btn(t('Chơi lại'), onPlay, !res?.passed)}
        {s.status === 'stepDone' && !res?.passed && !last && btn(t('Bỏ qua bước'), onNext)}
        {s.status === 'done' &&
          (nextBlock && plan
            ? btn(
                t('Tiếp: {role} · {title} ({i}/{n})', {
                  role: t(ROLE_NAMES[nextBlock.role]),
                  title: say(stepInfo(nextBlock.level).title),
                  i: plan.index + 1,
                  n: plan.blocks.length,
                }),
                onNextBlock,
                true,
              )
            : !s.session && s.final?.next
              ? btn(t('Bài tiếp theo: {title}', { title: say(stepInfo(s.final.next).title) }), () => onStep(s.final!.next!), true)
              : null)}
        {s.status === 'done' && btn(t('Chơi lại'), () => (lesson.goTo(s.steps.length - 1), onPlay()))}
        {s.status === 'done' && btn(t('Xong'), onExit)}
      </div>
    </div>
  );
}
