// Thanh ngữ cảnh ở màn đàn khi đang học từ thư viện: bài học / Tutor nào, hoạt động thứ mấy, đạt chưa; nút Tiếp sang
// hoạt động sau và nút quay về đúng trang thư viện (bài học hiện màn chúc mừng nếu vừa xong).
import { useEffect, useReducer } from 'react';
import type { SongLesson } from '../../learn/SongLesson';
import { stepInfo } from '../../learn/steps';
import { say } from '../../learn/text';
import type { Trainer } from '../../learn/Trainer';
import { t } from '../../i18n';
import type { PlayContext } from './Library';
import { IconBack, IconCheck, IconChevron } from './icons';

interface Props {
  ctx: PlayContext;
  trainer: Trainer;
  songLesson: SongLesson;
  onBack: () => void;
  onStep: (index: number) => void;
}

export function PlayRibbon({ ctx, trainer, songLesson, onBack, onStep }: Props) {
  const [, bump] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    const a = trainer.onChange(bump);
    const b = songLesson.onChange(bump);
    return () => {
      a();
      b();
    };
  }, [trainer, songLesson]);

  const passed = (i: number) => {
    const s = ctx.steps[i];
    if (s.mode === 'challenge') {
      const r = trainer.state.result;
      return i === ctx.index && trainer.state.status === 'done' && r?.level === s.step && r.mode === 'challenge';
    }
    return (trainer.best(s.step)?.accuracy ?? 0) >= 0.8;
  };
  const cur = ctx.steps[ctx.index];
  const info = stepInfo(cur.step);
  const ok = passed(ctx.index);
  const last = ctx.index === ctx.steps.length - 1;
  const allDone = ctx.steps.every((_, i) => passed(i) || ctx.steps[i].mode === 'challenge');

  return (
    <div className={`play-ribbon${ok ? ' ok' : ''}`} role="group" aria-label={t('Đang học')}>
      <button type="button" className="btn play-ribbon-back" onClick={(e) => (e.currentTarget.blur(), onBack())} title={t('Quay lại thư viện')}>
        <IconBack size={15} />
        <span>{t('Quay lại')}</span>
      </button>
      <div className="play-ribbon-text">
        <b>
          {say(ctx.label)}
          {ctx.sub && <small> · {say(ctx.sub)}</small>}
        </b>
        <span>
          {ctx.steps.length > 1 && `${t('Hoạt động {i}/{n}', { i: ctx.index + 1, n: ctx.steps.length })} · `}
          {say(info.title)}
          {info.subtitle && ` · ${t(info.subtitle)}`}
        </span>
      </div>
      {ctx.steps.length > 1 && (
        <ol className="play-ribbon-dots" aria-hidden>
          {ctx.steps.map((_, i) => (
            <li key={i} className={`${passed(i) ? 'done' : ''}${i === ctx.index ? ' cur' : ''}`}>
              <button type="button" tabIndex={-1} onClick={() => onStep(i)} />
            </li>
          ))}
        </ol>
      )}
      {ok && !last && (
        <button type="button" className="btn primary" onClick={(e) => (e.currentTarget.blur(), onStep(ctx.index + 1))}>
          {t('Tiếp')} <IconChevron size={14} />
        </button>
      )}
      {(last ? ok || allDone : false) && (
        <button type="button" className="btn primary" onClick={(e) => (e.currentTarget.blur(), onBack())}>
          <IconCheck size={14} /> {t('Hoàn thành')}
        </button>
      )}
    </div>
  );
}
