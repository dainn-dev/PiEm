// Thanh trạng thái dạy trực tiếp (mặc định giữa trên màn đàn; kéo đi được, thu gọn được — nhớ trong localStorage).
// - Giáo viên: ● Trực tiếp · tên lớp · số người xem · Dừng; thu gọn: ● 👁 số người xem. Học trò đang chia sẻ phím đàn:
//   đang xem ai · hợp âm · Dừng chia sẻ · bật/tắt tiếng.
// - Học trò: đang xem ai (giáo viên / bạn đang chia sẻ) · hợp âm đang bấm · bật/tắt tiếng · Thoát; tự mình đang chia sẻ:
//   "Bạn đang chia sẻ" · Dừng chia sẻ. Thu gọn: ● hợp âm.
// Danh sách người trong lớp, giơ tay, xin chia sẻ, chat: LivePanel (bên phải).
// Kéo ở bất kỳ chỗ nào trừ nút; bản thu gọn bấm (không kéo) để mở lại.

import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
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

// ───────────────────────── vị trí + thu gọn (nhớ giữa các lần) ─────────────────────────

const PREF_KEY = 'piem.liveBar';
/** Kéo quá ngần này (px) mới tính là kéo — ít hơn là bấm. */
const DRAG_SLOP = 4;

interface Placement {
  collapsed: boolean;
  /** Góc trên trái (px, trong khung màn đàn); null = vị trí mặc định (giữa trên). */
  pos: { x: number; y: number } | null;
}

function loadPlacement(): Placement {
  try {
    const v = JSON.parse(localStorage.getItem(PREF_KEY) ?? '{}') as Partial<Placement>;
    const pos = v.pos && Number.isFinite(v.pos.x) && Number.isFinite(v.pos.y) ? { x: v.pos.x, y: v.pos.y } : null;
    return { collapsed: v.collapsed === true, pos };
  } catch {
    return { collapsed: false, pos: null };
  }
}

function savePlacement(p: Placement): void {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(p));
  } catch {
    // không lưu được thì thôi
  }
}

/** Giữ thanh nằm trọn trong khung cha. */
function clampTo(el: HTMLElement, x: number, y: number): { x: number; y: number } {
  const parent = el.offsetParent as HTMLElement | null;
  const w = parent?.clientWidth ?? window.innerWidth;
  const h = parent?.clientHeight ?? window.innerHeight;
  return {
    x: Math.round(Math.min(Math.max(0, x), Math.max(0, w - el.offsetWidth))),
    y: Math.round(Math.min(Math.max(0, y), Math.max(0, h - el.offsetHeight))),
  };
}

function usePlacement() {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Placement>(loadPlacement);
  const drag = useRef<{ id: number; sx: number; sy: number; x: number; y: number; moved: boolean } | null>(null);

  const update = useCallback((p: Placement) => {
    setPlace(p);
    savePlacement(p);
  }, []);

  // Đổi cỡ cửa sổ / thu gọn – mở rộng (bề rộng đổi): kéo thanh vào lại trong khung.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !place.pos) return;
    const fix = () => {
      if (!place.pos) return;
      const c = clampTo(el, place.pos.x, place.pos.y);
      if (c.x !== place.pos.x || c.y !== place.pos.y) setPlace((p) => ({ ...p, pos: c }));
    };
    fix();
    window.addEventListener('resize', fix);
    return () => window.removeEventListener('resize', fix);
  }, [place.pos, place.collapsed]);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el || e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    el.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, x: el.offsetLeft, y: el.offsetTop, moved: false };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const el = ref.current;
    if (!d || !el || d.id !== e.pointerId) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < DRAG_SLOP) return;
    d.moved = true;
    setPlace((p) => ({ ...p, pos: clampTo(el, d.x + dx, d.y + dy) }));
  };

  /** Trả true nếu đây là một lần bấm (không kéo). */
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>): boolean => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return false;
    drag.current = null;
    ref.current?.releasePointerCapture(e.pointerId);
    if (d.moved) {
      setPlace((p) => (savePlacement(p), p));
      return false;
    }
    return true;
  };

  const style = place.pos ? { left: place.pos.x, top: place.pos.y, transform: 'none' } : undefined;
  return { ref, place, update, style, onPointerDown, onPointerMove, onPointerUp };
}

// ───────────────────────── biểu tượng ─────────────────────────

const IconEye = () => (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

const IconMinimize = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
    <path d="M6 12h12" />
  </svg>
);

// ───────────────────────── thanh ─────────────────────────

export function LiveBar({ session, onStop }: { session: LiveSession; onStop: () => void }) {
  useSessionVersion(session);
  const bar = usePlacement();
  const problem = statusText(session);
  const ended = session.status === 'replaced' || session.status === 'denied';
  const open = session.status === 'open';
  const teacher = session.role === 'teacher';
  const on = teacher ? open : open && session.live;
  // Đang xem người khác phát (giáo viên xem học trò chia sẻ; học trò xem giáo viên / bạn chia sẻ).
  const watching = open && session.live && session.watching;
  const label = watching ? heldLabel([...session.keys.keys()]) : null;
  const sharer = session.src !== null ? session.presenter : null;
  // Phiên đã kết thúc (máy khác thay chỗ / bị từ chối): luôn mở rộng để thấy lý do.
  const collapsed = bar.place.collapsed && !ended;
  const setCollapsed = (c: boolean) => bar.update({ ...bar.place, collapsed: c });

  const common = {
    ref: bar.ref,
    style: bar.style,
    onPointerDown: bar.onPointerDown,
    onPointerMove: bar.onPointerMove,
  };
  const cls = `live-bar ${session.role}${on ? ' on' : ''}${collapsed ? ' collapsed' : ''}`;

  if (collapsed) {
    const text = teacher
      ? t('Trực tiếp · {n} người đang xem — bấm để mở, kéo để di chuyển', { n: session.viewers })
      : t('Đang xem trực tiếp — bấm để mở, kéo để di chuyển');
    return (
      <div
        {...common}
        className={cls}
        role="button"
        tabIndex={0}
        title={problem ?? text}
        aria-label={problem ?? text}
        onPointerUp={(e) => bar.onPointerUp(e) && setCollapsed(false)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setCollapsed(false);
          }
        }}
      >
        <span className="live-dot" aria-hidden />
        {teacher && !watching ? (
          <span className="live-eye">
            <IconEye />
            {open ? session.viewers : '…'}
          </span>
        ) : (
          watching && <span className={`live-chord${label ? '' : ' empty'}`}>{label?.main ?? '—'}</span>
        )}
      </div>
    );
  }

  const minimize = (
    <button
      type="button"
      className="btn live-min"
      title={t('Thu gọn (kéo thanh để di chuyển)')}
      aria-label={t('Thu gọn')}
      onClick={(e) => (e.currentTarget.blur(), setCollapsed(true))}
    >
      <IconMinimize />
    </button>
  );

  if (teacher) {
    return (
      <div {...common} onPointerUp={bar.onPointerUp} className={cls} role="status">
        <span className="live-dot" aria-hidden />
        <span className="live-main">
          <b>{t('Trực tiếp')}</b>
          {open && <span className="live-sub"> · {t('{n} người đang xem', { n: session.viewers })}</span>}
          {open && sharer && <span className="live-sub"> · {t('{name} đang chia sẻ phím đàn', { name: sharer })}</span>}
        </span>
        {watching && <span className={`live-chord${label ? '' : ' empty'}`}>{label?.main ?? '—'}</span>}
        {problem && <span className="live-problem">{problem}</span>}
        {open && sharer && (
          <button type="button" className="btn" onClick={(e) => (e.currentTarget.blur(), session.revoke())}>
            {t('Dừng chia sẻ')}
          </button>
        )}
      {!ended && watching && (
        <button
          type="button"
          className={`btn${session.sound ? ' active' : ''}`}
          title={teacher ? t('Phát tiếng đàn của học viên đang chia sẻ trên máy này') : t('Phát tiếng đàn của giáo viên trên máy này (tắt nếu đã nghe qua Zoom)')}
          aria-pressed={session.sound}
          onClick={(e) => (e.currentTarget.blur(), session.setSound(!session.sound))}
        >
          {session.sound ? t('Tiếng: bật') : t('Tiếng: tắt')}
        </button>
      )}
        <button type="button" className="btn" onClick={(e) => (e.currentTarget.blur(), onStop())}>
          {ended ? t('Đóng') : t('Dừng')}
        </button>
        {!ended && minimize}
      </div>
    );
  }

  const waiting = open && !session.live;
  const presenting = open && session.broadcasting;
  return (
    <div {...common} onPointerUp={bar.onPointerUp} className={cls} role="status">
      <span className="live-dot" aria-hidden />
      <span className="live-main">
        {presenting ? (
          <>
            <b>{t('Bạn đang chia sẻ phím đàn')}</b>
          </>
        ) : session.live ? (
          <>
            {t('Đang xem')} <b>{sharer ?? session.teacher}</b>
          </>
        ) : (
          <>
            {waiting ? <span className="live-sub">{t('Giáo viên chưa dạy trực tiếp — màn hình sẽ tự hiện khi bắt đầu.')}</span> : <b>{session.className}</b>}
          </>
        )}
      </span>
      {watching && <span className={`live-chord${label ? '' : ' empty'}`}>{label?.main ?? '—'}</span>}
      {problem && <span className="live-problem">{problem}</span>}
      {presenting && (
        <button type="button" className="btn" onClick={(e) => (e.currentTarget.blur(), session.requestShare(false))}>
          {t('Dừng chia sẻ')}
        </button>
      )}
      {!ended && session.live && !presenting && (
        <button
          type="button"
          className={`btn${session.follow ? ' active' : ''}`}
          aria-pressed={session.follow}
          title={
            session.follow
              ? t('Đang xem theo giáo viên: bài, bản nhạc, nốt rơi, vị trí phát — bấm để tự xem')
              : t('Xem theo giáo viên: bài, bản nhạc, nốt rơi, vị trí phát')
          }
          onClick={(e) => (e.currentTarget.blur(), session.setFollow(!session.follow))}
        >
          {t('Theo giáo viên')}
        </button>
      )}
      {!ended && watching && (
        <button
          type="button"
          className={`btn${session.sound ? ' active' : ''}`}
          title={teacher ? t('Phát tiếng đàn của học viên đang chia sẻ trên máy này') : t('Phát tiếng đàn của giáo viên trên máy này (tắt nếu đã nghe qua Zoom)')}
          aria-pressed={session.sound}
          onClick={(e) => (e.currentTarget.blur(), session.setSound(!session.sound))}
        >
          {session.sound ? t('Tiếng: bật') : t('Tiếng: tắt')}
        </button>
      )}
      <button type="button" className="btn" onClick={(e) => (e.currentTarget.blur(), onStop())}>
        {t('Thoát')}
      </button>
      {!ended && minimize}
    </div>
  );
}
