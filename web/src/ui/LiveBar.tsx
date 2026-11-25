// Thanh trạng thái dạy trực tiếp (giữa trên màn đàn).
// - Giáo viên: ● Trực tiếp · tên lớp · số người xem · Dừng.
// - Học trò: đang xem ai · hợp âm giáo viên đang bấm · bật/tắt tiếng · Thoát; giáo viên chưa phát / đã dừng thì báo.

import { useEffect, useReducer } from 'react';
import { t } from '../i18n';
import type { LiveSession } from '../live/LiveSession';
import { heldLabel } from './StreamMode';

function useSessionVersion(session: LiveSession): void {
  const [, bump] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    const off = session.subscribe(bump);
    // Kết nối có thể đã mở (vài ms) trước khi thanh kịp đăng ký → đồng bộ lại một lần.
    bump();
    return off;
  }, [session]);
}

function statusText(session: LiveSession): string | null {
  switch (session.status) {
    case 'connecting':
      return t('Đang kết nối…');
    case 'reconnecting':
      return t('Mất kết nối, đang thử lại…');
    case 'replaced':
      return t('Bạn đã bắt đầu dạy trực tiếp ở máy khác — máy này đã dừng phát.');
    case 'denied':
      return session.error ?? t('Không vào được phòng học trực tiếp của lớp này.');
    default:
      return null;
  }
}

export function LiveBar({ session, onStop }: { session: LiveSession; onStop: () => void }) {
  useSessionVersion(session);
  const problem = statusText(session);
  const ended = session.status === 'replaced' || session.status === 'denied';

  if (session.role === 'teacher') {
    return (
      <div className={`live-bar teacher${session.status === 'open' ? ' on' : ''}`} role="status">
        <span className="live-dot" aria-hidden />
        <span className="live-main">
          <b>{t('Trực tiếp')}</b> · {session.className}
          {session.status === 'open' && <span className="live-sub"> · {t('{n} người đang xem', { n: session.viewers })}</span>}
        </span>
        {problem && <span className="live-problem">{problem}</span>}
        <button type="button" className="btn" onClick={(e) => (e.currentTarget.blur(), onStop())}>
          {ended ? t('Đóng') : t('Dừng')}
        </button>
      </div>
    );
  }

  const label = heldLabel([...session.keys.keys()]);
  const waiting = session.status === 'open' && !session.live;
  return (
    <div className={`live-bar student${session.live && session.status === 'open' ? ' on' : ''}`} role="status">
      <span className="live-dot" aria-hidden />
      <span className="live-main">
        {session.live ? (
          <>
            {t('Đang xem')} <b>{session.teacher}</b> · {session.className}
          </>
        ) : (
          <>
            <b>{session.className}</b>
            {waiting && <span className="live-sub"> · {t('Giáo viên chưa dạy trực tiếp — màn hình sẽ tự hiện khi bắt đầu.')}</span>}
          </>
        )}
      </span>
      {session.live && <span className={`live-chord${label ? '' : ' empty'}`}>{label?.main ?? '—'}</span>}
      {problem && <span className="live-problem">{problem}</span>}
      {!ended && (
        <button
          type="button"
          className={`btn${session.sound ? ' active' : ''}`}
          title={t('Phát tiếng đàn của giáo viên trên máy này (tắt nếu đã nghe qua Zoom)')}
          aria-pressed={session.sound}
          onClick={(e) => (e.currentTarget.blur(), session.setSound(!session.sound))}
        >
          {session.sound ? t('Tiếng: bật') : t('Tiếng: tắt')}
        </button>
      )}
      <button type="button" className="btn" onClick={(e) => (e.currentTarget.blur(), onStop())}>
        {t('Thoát')}
      </button>
    </div>
  );
}
