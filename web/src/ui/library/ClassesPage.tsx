// Trang Lớp học: học sinh vào lớp bằng mã, xem / học bài được giao; giáo viên (Pro) mở lớp, giao bài, xem tóm tắt tiến
// độ của học sinh (máy chủ tính từ bản tiến độ đồng bộ — giáo viên không thấy dữ liệu thô). Gọi API trong account/api.ts.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  addAssignment,
  classAssignments,
  classMembers,
  classSessions,
  createClass,
  createClassSession,
  deleteAssignment,
  deleteClass,
  deleteClassSession,
  isApiError,
  joinClass,
  leaveClass,
  listClasses,
  liveStatus,
  myAssignments,
  mySchedule,
  regenerateClassCode,
  removeClassMember,
  updateClass,
  updateClassSession,
  type Assignment,
  type ClassInfo,
  type ClassMember,
  type ClassSession,
  type ClassSessionInput,
  type JoinedClass,
  type MyAssignment,
  type ScheduleOccurrence,
} from '../../account/api';
import { refreshClassReminders } from '../../notify/local';
import { useSession } from '../../account/session';
import { describeTarget, targetDone, targetGroups } from '../../learn/assignments';
import { findLesson } from '../../learn/courses';
import { say } from '../../learn/text';
import { locale, t } from '../../i18n';
import { upgradeFromError } from '../../license/upgrade';
import type { LibraryNav } from './Library';
import { useTrainerVersion } from './common';
import { IconBack, IconCheck, IconPlay } from './icons';

const DAY = 86_400_000;

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const fmtDate = (ms: number) => new Date(ms).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
const fmtTime = (ms: number) => new Date(ms).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
/** "T5, 27 thg 11 · 18:00". */
const fmtWhen = (ms: number) =>
  `${new Date(ms).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' })} · ${fmtTime(ms)}`;
const WEEK = 7 * DAY;

/** Các buổi của một lịch trong [from, to) (như `Session::occurrences` của máy chủ). */
function occurrences(s: ClassSession, from: number, to: number): number[] {
  if (!s.weekly) return s.startsAt >= from && s.startsAt < to && !s.skipped.includes(s.startsAt) ? [s.startsAt] : [];
  const out: number[] = [];
  for (let k = from > s.startsAt ? Math.ceil((from - s.startsAt) / WEEK) : 0; ; k++) {
    const at = s.startsAt + k * WEEK;
    if (at >= to || (s.until !== null && at > s.until)) break;
    if (!s.skipped.includes(at)) out.push(at);
  }
  return out;
}

/** Buổi học 14 ngày tới của mọi lớp mình dạy / học; null khi chưa đăng nhập / chưa tải. */
function useUpcoming(n: number): ScheduleOccurrence[] | null {
  const session = useSession();
  const signedIn = session.status === 'signedIn';
  const [list, setList] = useState<ScheduleOccurrence[] | null>(null);
  useEffect(() => {
    if (!signedIn) return;
    const ctrl = new AbortController();
    mySchedule(undefined, undefined, { signal: ctrl.signal })
      .then(setList)
      .catch(() => setList(null));
    return () => ctrl.abort();
  }, [signedIn, n]);
  return list;
}

function UpcomingClasses({ nav, list }: { nav: LibraryNav; list: ScheduleOccurrence[] }) {
  return (
    <ul className="lib-class-assigns lib-class-upcoming">
      {list.slice(0, 6).map((o) => (
        <li key={`${o.sessionId}-${o.startsAt}`} className="lib-class-assign">
          <span className="lib-class-when">{fmtWhen(o.startsAt)}</span>
          <span className="lib-class-assign-text">
            <b>{o.className}</b>
            <small>{[o.title, t('{m} phút', { m: o.durationMin }), o.note].filter(Boolean).join(' · ')}</small>
          </span>
          {o.role === 'teacher' && (
            <button type="button" className="lib-btn tiny" onClick={() => nav.go({ tab: 'classes', classId: o.classId })}>
              {t('Quản lý')}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Mở mục được giao: bài học → trang bài; bài hát / bài tập → chơi luôn, xong về trang Lớp học. */
/** Hỏi lại trạng thái dạy trực tiếp của các lớp đang học sau mỗi khoảng này (khi trang Lớp học đang mở). */
const LIVE_POLL_MS = 20_000;

/** Lớp nào (trong `ids`) đang được giáo viên dạy trực tiếp. */
function useLiveClasses(ids: string[]): Set<string> {
  const [live, setLive] = useState<Set<string>>(() => new Set());
  const key = ids.join(',');
  useEffect(() => {
    if (!key) return;
    const list = key.split(',');
    let stop = false;
    const check = () =>
      Promise.all(list.map((id) => liveStatus(id).then((s) => (s.live ? id : null), () => null))).then((r) => {
        if (!stop) setLive(new Set(r.filter((x): x is string => !!x)));
      });
    void check();
    const timer = window.setInterval(() => void check(), LIVE_POLL_MS);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [key]);
  return live;
}

export function openTarget(nav: LibraryNav, target: string): void {
  const f = findLesson(target);
  if (f) {
    nav.go({ tab: 'courses', course: f.course.id, lesson: target });
    return;
  }
  nav.actions.play({ label: describeTarget(target).title, steps: [{ step: target }], index: 0, back: { tab: 'classes' } });
}

/** Bài được giao của tài khoản (mọi lớp đang học); null khi chưa đăng nhập / chưa tải. */
export function useMyAssignments(): { list: MyAssignment[] | null; reload: () => void } {
  const session = useSession();
  const signedIn = session.status === 'signedIn';
  const [list, setList] = useState<MyAssignment[] | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!signedIn) {
      setList(null);
      return;
    }
    const ctrl = new AbortController();
    myAssignments({ signal: ctrl.signal })
      .then(setList)
      .catch(() => setList(null));
    return () => ctrl.abort();
  }, [signedIn, n]);
  return { list, reload: useCallback(() => setN((x) => x + 1), []) };
}

function DueChip({ due, done }: { due: number | null; done: boolean }) {
  if (done) {
    return (
      <span className="lib-class-chip ok">
        <IconCheck size={13} /> {t('Đã xong')}
      </span>
    );
  }
  if (due === null) return null;
  const left = Math.ceil((due - Date.now()) / DAY);
  if (left < 0) return <span className="lib-class-chip late">{t('Quá hạn {d}', { d: fmtDate(due) })}</span>;
  return <span className="lib-class-chip">{left === 0 ? t('Hạn hôm nay') : t('Còn {n} ngày', { n: left })}</span>;
}

/** Một dòng bài được giao (học sinh). */
export function AssignmentRow({ nav, a, sub }: { nav: LibraryNav; a: Assignment; sub?: string }) {
  const info = describeTarget(a.target);
  const done = targetDone(nav.trainer, a.target);
  return (
    <li className={`lib-class-assign${done ? ' done' : ''}`}>
      <span className="lib-class-assign-text">
        <b>{a.title || say(info.title)}</b>
        <small>
          {[sub, a.title ? say(info.title) : info.sub ? say(info.sub) : null, a.note].filter(Boolean).join(' · ')}
        </small>
      </span>
      <DueChip due={a.due} done={done} />
      {info.known && (
        <button type="button" className="lib-btn tiny" onClick={() => openTarget(nav, a.target)}>
          <IconPlay size={13} /> {done ? t('Tập lại') : t('Học')}
        </button>
      )}
    </li>
  );
}

// ================================================================= trang chính

export function ClassesPage({ nav }: { nav: LibraryNav }) {
  useTrainerVersion(nav.trainer);
  const session = useSession();
  const signedIn = session.status === 'signedIn';
  const [data, setData] = useState<{ teaching: ClassInfo[]; joined: JoinedClass[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  const reload = () => setN((x) => x + 1);
  const mine = useMyAssignments();
  const upcoming = useUpcoming(n);
  const liveNow = useLiveClasses((data?.joined ?? []).filter((c) => !c.archived).map((c) => c.id));

  useEffect(() => {
    if (!signedIn) return;
    const ctrl = new AbortController();
    listClasses({ signal: ctrl.signal })
      .then((d) => (setData(d), setError(null)))
      .catch((e) => !ctrl.signal.aborted && setError(errText(e)));
    return () => ctrl.abort();
  }, [signedIn, n]);

  if (!signedIn) {
    return (
      <div className="lib-classes">
        <Head />
        <section className="lib-card">
          <p>{t('Đăng nhập để vào lớp bằng mã giáo viên đưa, hoặc mở lớp của riêng bạn.')}</p>
          <button type="button" className="lib-btn primary" onClick={() => nav.signIn?.()}>
            {t('Đăng nhập')}
          </button>
        </section>
      </div>
    );
  }

  const byClass = new Map<string, MyAssignment[]>();
  for (const a of mine.list ?? []) byClass.set(a.classId, [...(byClass.get(a.classId) ?? []), a]);

  return (
    <div className="lib-classes">
      <Head />
      {error && <p className="lib-class-error">{error}</p>}

      {upcoming && upcoming.length > 0 && (
        <>
          <h2 className="lib-section-title">{t('Buổi học tới')}</h2>
          <UpcomingClasses nav={nav} list={upcoming} />
        </>
      )}

      <h2 className="lib-section-title">{t('Bài được giao')}</h2>
      {mine.list && mine.list.length ? (
        <ul className="lib-class-assigns">
          {mine.list.map((a) => (
            <AssignmentRow key={a.id} nav={nav} a={a} sub={a.className} />
          ))}
        </ul>
      ) : (
        <p className="lib-empty">{t('Chưa có bài nào được giao.')}</p>
      )}

      <h2 className="lib-section-title">{t('Lớp đang học')}</h2>
      <JoinForm
        onJoined={(c) => {
          // Đang trong giờ học theo lịch: vào thẳng phòng học trực tiếp.
          if (inSession(c)) nav.actions.live(c.id, c.name, 'student');
          else {
            reload();
            mine.reload();
          }
        }}
      />
      {data?.joined.length ? (
        <ul className="lib-class-list">
          {data.joined.map((c) => (
            <li key={c.id} className={`lib-card lib-class-item${liveNow.has(c.id) || inSession(c) ? ' live' : ''}`}>
              <span>
                <b>{c.name}</b>
                <small>
                  {t('Giáo viên: {name}', { name: c.teacher.name })} · {t('{n} bài được giao', { n: byClass.get(c.id)?.length ?? 0 })}
                  {c.archived ? ` · ${t('đã lưu trữ')}` : ''}
                </small>
                {liveNow.has(c.id) ? (
                  <span className="lib-live-badge">{t('Đang dạy trực tiếp')}</span>
                ) : (
                  inSession(c) && <span className="lib-live-badge">{t('Đang trong giờ học (tới {time})', { time: clock(c.sessionEnds!) })}</span>
                )}
              </span>
              {(liveNow.has(c.id) || inSession(c)) && (
                <button type="button" className="lib-btn primary tiny" onClick={() => nav.actions.live(c.id, c.name, 'student')}>
                  {liveNow.has(c.id) ? t('Xem trên đàn') : t('Vào lớp học')}
                </button>
              )}
              <ConfirmButton
                label={t('Rời lớp')}
                confirm={t('Rời lớp "{c}"? Giáo viên sẽ không xem được tiến độ của bạn nữa.', { c: c.name })}
                onConfirm={async () => {
                  await leaveClass(c.id);
                  reload();
                  mine.reload();
                }}
              />
            </li>
          ))}
        </ul>
      ) : null}

      <h2 className="lib-section-title">{t('Lớp tôi dạy')}</h2>
      <CreateForm nav={nav} onCreated={reload} />
      {data?.teaching.length ? (
        <ul className="lib-class-list">
          {data.teaching.map((c) => (
            <li key={c.id} className={`lib-card lib-class-item${c.archived ? ' archived' : ''}`}>
              <span>
                <b>{c.name}</b>
                <small>
                  {t('{n} học sinh', { n: c.members })}
                  {c.archived ? ` · ${t('đã lưu trữ')}` : ''}
                </small>
              </span>
              {!c.archived && <ClassCode code={c.code} />}
              {!c.archived && (
                <button type="button" className="lib-btn primary tiny" onClick={() => nav.actions.live(c.id, c.name, 'teacher')}>
                  {t('Dạy trực tiếp')}
                </button>
              )}
              <button type="button" className="lib-btn tiny" onClick={() => nav.go({ tab: 'classes', classId: c.id })}>
                {t('Quản lý')}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="lib-empty">{t('Giáo viên dạy đàn: mở lớp (gói Pro), đưa mã cho học sinh, giao bài và theo dõi ai đã tập.')}</p>
      )}
    </div>
  );
}

function Head() {
  return (
    <header className="lib-head">
      <h1>{t('Lớp học')}</h1>
      <p className="lib-lead">{t('Học theo lớp: giáo viên giao bài, bạn học trong app, giáo viên thấy bạn đã tập tới đâu.')}</p>
    </header>
  );
}

function ClassCode({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="lib-class-code"
      title={t('Chép mã lớp')}
      onClick={() => {
        void navigator.clipboard?.writeText(code).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? t('Đã chép') : code}
    </button>
  );
}

/** Lớp đang trong giờ học theo lịch (máy chủ tính lúc tải; hết giờ thì thôi). */
function inSession(c: JoinedClass): boolean {
  return !c.archived && c.sessionEnds !== undefined && c.sessionEnds > Date.now();
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function JoinForm({ onJoined }: { onJoined: (c: JoinedClass) => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const submit = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const c = await joinClass(code.trim());
      setCode('');
      setMsg({ text: t('Đã vào lớp "{c}".', { c: c.name }), ok: true });
      onJoined(c);
    } catch (e) {
      setMsg({ text: errText(e), ok: false });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="lib-card lib-class-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label className="lib-search">
        <input value={code} maxLength={12} placeholder={t('Mã lớp (6 ký tự)')} onChange={(e) => setCode(e.target.value.toUpperCase())} />
      </label>
      <button type="submit" className="lib-btn primary" disabled={busy || code.trim().length < 4}>
        {t('Vào lớp')}
      </button>
      <small className="lib-muted">
        {t('Khi vào lớp, giáo viên xem được tóm tắt tiến độ của bạn: ngày tập, phút tập, bài đã xong và bài được giao.')}{' '}
        {t('Nhập mã trong giờ học theo lịch (được vào sớm 10 phút) là vào thẳng lớp học trực tiếp.')}
      </small>
      {msg && <small className={msg.ok ? 'lib-class-ok' : 'lib-class-error'}>{msg.text}</small>}
    </form>
  );
}

function CreateForm({ nav, onCreated }: { nav: LibraryNav; onCreated: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const c = await createClass(name.trim());
      setName('');
      onCreated();
      nav.go({ tab: 'classes', classId: c.id });
    } catch (e) {
      if (!upgradeFromError(e, () => void submit())) setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="lib-card lib-class-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label className="lib-search">
        <input value={name} maxLength={80} placeholder={t('Tên lớp mới (vd: Piano thiếu nhi T7)')} onChange={(e) => setName(e.target.value)} />
      </label>
      <button type="submit" className="lib-btn" disabled={busy || !name.trim()}>
        {t('Mở lớp')}
      </button>
      {error && <small className="lib-class-error">{error}</small>}
    </form>
  );
}

function ConfirmButton({ label, confirm, onConfirm }: { label: string; confirm: string; onConfirm: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!asking) {
    return (
      <button type="button" className="lib-btn tiny" onClick={() => setAsking(true)}>
        {label}
      </button>
    );
  }
  return (
    <span className="lib-class-confirm">
      <small>{error ?? confirm}</small>
      <button
        type="button"
        className="lib-btn tiny danger"
        onClick={() => {
          onConfirm().catch((e) => setError(errText(e)));
        }}
      >
        {label}
      </button>
      <button type="button" className="lib-btn tiny" onClick={() => (setAsking(false), setError(null))}>
        {t('Huỷ')}
      </button>
    </span>
  );
}

// ================================================================= một lớp (giáo viên)

export function ClassDetailPage({ nav, classId }: { nav: LibraryNav; classId: string }) {
  const [info, setInfo] = useState<ClassInfo | null>(null);
  const [members, setMembers] = useState<ClassMember[] | null>(null);
  const [assigns, setAssigns] = useState<Assignment[] | null>(null);
  const [sessions, setSessions] = useState<ClassSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  const reload = () => setN((x) => x + 1);
  // Mở thẳng trang này lúc khởi động (route đã lưu, bấm thông báo): chờ phiên đăng nhập nạp xong rồi mới gọi máy chủ.
  const signedIn = useSession().status === 'signedIn';

  useEffect(() => {
    if (!signedIn) return;
    const ctrl = new AbortController();
    const o = { signal: ctrl.signal };
    listClasses(o)
      .then(async (list) => {
        const mine = list.teaching.find((c) => c.id === classId);
        if (!mine) {
          // Học trò mở từ thông báo: trang lớp của học trò là trang Lớp học.
          if (list.joined.some((c) => c.id === classId)) nav.go({ tab: 'classes' });
          else setError(t('Không tìm thấy lớp.'));
          return;
        }
        const [m, a, s] = await Promise.all([classMembers(classId, o), classAssignments(classId, o), classSessions(classId, o)]);
        setInfo(mine);
        setMembers(m);
        setAssigns(a);
        setSessions(s);
        setError(null);
      })
      .catch((e) => {
        if (ctrl.signal.aborted) return;
        setError(isApiError(e) && e.status === 404 ? t('Không tìm thấy lớp.') : errText(e));
      });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [classId, n, signedIn]);

  const act = (fn: () => Promise<unknown>) => () => {
    fn()
      .then(reload)
      .catch((e) => setError(errText(e)));
  };

  return (
    <div className="lib-classes">
      <button type="button" className="lib-back" onClick={() => nav.go({ tab: 'classes' })}>
        <IconBack size={16} /> {t('Lớp học')}
      </button>
      {error && <p className="lib-class-error">{error}</p>}
      {info && (
        <header className="lib-head lib-head-row">
          <div>
            <h1>{info.name}</h1>
            <p className="lib-lead">
              {t('{n} học sinh', { n: info.members })}
              {info.archived ? ` · ${t('đã lưu trữ')}` : ''}
            </p>
          </div>
          <div className="lib-row">
            {!info.archived && (
              <button
                type="button"
                className="lib-btn primary tiny"
                title={t('Học sinh của lớp thấy phím bạn bấm, bàn tay và hợp âm ngay trên đàn 3D của họ')}
                onClick={() => nav.actions.live(classId, info.name, 'teacher')}
              >
                {t('Dạy trực tiếp')}
              </button>
            )}
            {!info.archived && <ClassCode code={info.code} />}
            {!info.archived && (
              <button type="button" className="lib-btn tiny" title={t('Mã cũ hết dùng được')} onClick={act(() => regenerateClassCode(classId))}>
                {t('Đổi mã')}
              </button>
            )}
            <button type="button" className="lib-btn tiny" onClick={act(() => updateClass(classId, { archived: !info.archived }))}>
              {info.archived ? t('Mở lại lớp') : t('Lưu trữ')}
            </button>
            <ConfirmButton
              label={t('Xoá lớp')}
              confirm={t('Xoá hẳn lớp, danh sách học sinh và bài đã giao?')}
              onConfirm={async () => {
                await deleteClass(classId);
                nav.go({ tab: 'classes' });
              }}
            />
          </div>
        </header>
      )}

      {info && !info.archived && (
        <SessionsSection
          classId={classId}
          sessions={sessions}
          onChanged={() => {
            reload();
            refreshClassReminders();
          }}
        />
      )}

      <h2 className="lib-section-title">{t('Bài đã giao')}</h2>
      <AssignForm classId={classId} onAdded={reload} />
      {assigns?.length ? (
        <ul className="lib-class-assigns">
          {assigns.map((a) => {
            const doneCount = members?.filter((m) => m.assignments[a.id]?.done).length ?? 0;
            const info2 = describeTarget(a.target);
            return (
              <li key={a.id} className="lib-class-assign">
                <span className="lib-class-assign-text">
                  <b>{a.title || say(info2.title)}</b>
                  <small>
                    {[a.title ? say(info2.title) : info2.sub ? say(info2.sub) : null, a.due ? t('hạn {d}', { d: fmtDate(a.due) }) : null, a.note]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </span>
                <span className="lib-class-chip">{t('{d}/{n} đã xong', { d: doneCount, n: members?.length ?? 0 })}</span>
                <ConfirmButton label={t('Xoá')} confirm={t('Xoá bài đã giao?')} onConfirm={async () => (await deleteAssignment(classId, a.id), reload())} />
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="lib-empty">{t('Chưa giao bài nào.')}</p>
      )}

      <h2 className="lib-section-title">{t('Học sinh')}</h2>
      {members?.length ? (
        <div className="lib-class-table-wrap">
          <table className="lib-class-table">
            <thead>
              <tr>
                <th>{t('Học sinh')}</th>
                <th>{t('Tập gần nhất')}</th>
                <th>{t('Chuỗi ngày')}</th>
                <th>{t('Phút / 7 ngày')}</th>
                <th>{t('Bài đã xong')}</th>
                {assigns?.map((a) => (
                  <th key={a.id} title={a.title || say(describeTarget(a.target).title)}>
                    {short(a.title || say(describeTarget(a.target).title))}
                  </th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.userId}>
                  <td>{m.name}</td>
                  <td>{m.lastActive ?? '—'}</td>
                  <td>{m.streak}</td>
                  <td>{m.minutes7d}</td>
                  <td>{m.lessonsDone}</td>
                  {assigns?.map((a) => (
                    <td key={a.id}>{cell(m.assignments[a.id])}</td>
                  ))}
                  <td>
                    <ConfirmButton
                      label={t('Bỏ khỏi lớp')}
                      confirm={t('Bỏ {name} khỏi lớp?', { name: m.name })}
                      onConfirm={async () => (await removeClassMember(classId, m.userId), reload())}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="lib-empty">{t('Chưa có học sinh. Đưa mã lớp cho học sinh để vào lớp trong trang Lớp học.')}</p>
      )}
    </div>
  );
}

const short = (s: string) => (s.length > 14 ? `${s.slice(0, 13)}…` : s);

function cell(x: { done: boolean; best: number | null } | undefined): ReactNode {
  if (!x) return '—';
  if (x.done) return <IconCheck size={15} />;
  return x.best !== null ? `${Math.round(x.best * 100)}%` : '—';
}

function AssignForm({ classId, onAdded }: { classId: string; onAdded: () => void }) {
  const groups = useMemo(() => targetGroups(), []);
  const [target, setTarget] = useState('');
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      // Hạn = cuối ngày đã chọn (giờ máy).
      const dueMs = due ? new Date(`${due}T23:59:59`).getTime() : null;
      await addAssignment(classId, { target, title: title.trim() || undefined, note: note.trim() || undefined, due: dueMs });
      setTarget('');
      setTitle('');
      setDue('');
      setNote('');
      onAdded();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="lib-card lib-class-form assign"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label={t('Bài cần giao')}>
        <option value="">{t('Chọn bài học hoặc bài hát…')}</option>
        {groups.map((g) => (
          <optgroup key={say(g.label)} label={say(g.label)}>
            {g.options.map((o) => (
              <option key={o.value} value={o.value}>
                {say(o.label)}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <input value={title} maxLength={80} placeholder={t('Tên hiển thị (tuỳ chọn)')} onChange={(e) => setTitle(e.target.value)} />
      <div className="lib-class-date-wrap">
        <span className="lib-class-date-label">{t('Hạn')}:</span>
        <input type="date" value={due} aria-label={t('Hạn')} onChange={(e) => setDue(e.target.value)} />
      </div>
      <input value={note} maxLength={200} placeholder={t('Lời dặn (tuỳ chọn)')} onChange={(e) => setNote(e.target.value)} />
      <button type="submit" className="lib-btn primary" disabled={busy || !target}>
        {t('Giao bài')}
      </button>
      {error && <small className="lib-class-error">{error}</small>}
    </form>
  );
}


// ================================================================= lịch học (giáo viên)

function SessionsSection({ classId, sessions, onChanged }: { classId: string; sessions: ClassSession[] | null; onChanged: () => void }) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const now = Date.now();
  return (
    <>
      <h2 className="lib-section-title">{t('Lịch học')}</h2>
      <p className="lib-muted">{t('Trong giờ học (từ 10 phút trước giờ bắt đầu), học trò nhập mã lớp là vào thẳng lớp học trực tiếp.')}</p>
      {sessions?.length ? (
        <ul className="lib-class-assigns">
          {sessions.map((s) => {
            const next = occurrences(s, now, now + 60 * DAY).slice(0, 3);
            if (editing === s.id) {
              return (
                <li key={s.id} className="lib-class-assign">
                  <SessionForm
                    classId={classId}
                    initial={s}
                    onDone={() => {
                      setEditing(null);
                      onChanged();
                    }}
                    onCancel={() => setEditing(null)}
                  />
                </li>
              );
            }
            return (
              <li key={s.id} className="lib-class-assign lib-class-session">
                <span className="lib-class-assign-text">
                  <b>{s.title || t('Buổi học')}</b>
                  <small>
                    {s.weekly
                      ? s.until
                        ? t('Hằng tuần từ {d}, tới {u} · {m} phút', { d: fmtWhen(s.startsAt), u: fmtDate(s.until), m: s.durationMin })
                        : t('Hằng tuần từ {d} · {m} phút', { d: fmtWhen(s.startsAt), m: s.durationMin })
                      : t('{d} · {m} phút', { d: fmtWhen(s.startsAt), m: s.durationMin })}
                    {s.note ? ` · ${s.note}` : ''}
                  </small>
                  {s.weekly && next.length > 0 && (
                    <span className="lib-class-next">
                      {next.map((at) => (
                        <ConfirmButton
                          key={at}
                          label={t('Nghỉ {d}', { d: fmtDate(at) })}
                          confirm={t('Cho lớp nghỉ buổi {d}? Học sinh sẽ được báo.', { d: fmtWhen(at) })}
                          onConfirm={async () => {
                            await deleteClassSession(classId, s.id, at);
                            onChanged();
                          }}
                        />
                      ))}
                    </span>
                  )}
                  {!s.weekly && next.length === 0 && <small>{t('Đã qua')}</small>}
                </span>
                <button type="button" className="lib-btn tiny" onClick={() => setEditing(s.id)}>
                  {t('Sửa')}
                </button>
                <ConfirmButton
                  label={t('Bỏ lịch')}
                  confirm={s.weekly ? t('Bỏ cả lịch hằng tuần này? Học sinh sẽ được báo.') : t('Bỏ buổi học này? Học sinh sẽ được báo.')}
                  onConfirm={async () => {
                    await deleteClassSession(classId, s.id);
                    onChanged();
                  }}
                />
              </li>
            );
          })}
        </ul>
      ) : (
        sessions && <p className="lib-empty">{t('Chưa có lịch học. Đặt lịch để học sinh được nhắc trước giờ học.')}</p>
      )}
      {adding ? (
        <SessionForm
          classId={classId}
          onDone={() => {
            setAdding(false);
            onChanged();
          }}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <button type="button" className="lib-btn" onClick={() => setAdding(true)}>
          {t('Thêm lịch học')}
        </button>
      )}
    </>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
const dateInput = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const timeInput = (ms: number) => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const DURATIONS = [30, 45, 60, 90, 120];

function SessionForm({ classId, initial, onDone, onCancel }: { classId: string; initial?: ClassSession; onDone: () => void; onCancel: () => void }) {
  const tomorrow = Date.now() + DAY;
  const [date, setDate] = useState(dateInput(initial?.startsAt ?? tomorrow));
  const [time, setTime] = useState(initial ? timeInput(initial.startsAt) : '18:00');
  const [duration, setDuration] = useState(initial?.durationMin ?? 60);
  const [weekly, setWeekly] = useState(initial?.weekly ?? true);
  const [until, setUntil] = useState(initial?.until ? dateInput(initial.until) : '');
  const [title, setTitle] = useState(initial?.title ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const startsAt = new Date(`${date}T${time}:00`).getTime();
      const body: ClassSessionInput = {
        startsAt,
        durationMin: duration,
        title: title.trim() || undefined,
        weekly,
        // Lặp tới hết ngày đã chọn (giờ máy).
        until: weekly && until ? new Date(`${until}T23:59:59`).getTime() : null,
      };
      if (initial) await updateClassSession(classId, initial.id, body);
      else await createClassSession(classId, body);
      onDone();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="lib-card lib-class-form session"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <input type="date" value={date} required aria-label={t('Ngày học')} onChange={(e) => setDate(e.target.value)} />
      <input type="time" value={time} required aria-label={t('Giờ học')} onChange={(e) => setTime(e.target.value)} />
      <select value={duration} aria-label={t('Thời lượng')} onChange={(e) => setDuration(Number(e.target.value))}>
        {DURATIONS.map((m) => (
          <option key={m} value={m}>
            {t('{m} phút', { m })}
          </option>
        ))}
      </select>
      <label className="lib-class-check">
        <input type="checkbox" checked={weekly} onChange={(e) => setWeekly(e.target.checked)} /> {t('Lặp hằng tuần')}
      </label>
      {weekly && <input type="date" value={until} aria-label={t('Lặp tới ngày (tuỳ chọn)')} title={t('Lặp tới ngày (tuỳ chọn)')} onChange={(e) => setUntil(e.target.value)} />}
      <input value={title} maxLength={80} placeholder={t('Tên buổi học (tuỳ chọn)')} onChange={(e) => setTitle(e.target.value)} />
      <button type="submit" className="lib-btn primary" disabled={busy || !date || !time}>
        {initial ? t('Lưu lịch') : t('Thêm lịch')}
      </button>
      <button type="button" className="lib-btn" onClick={onCancel}>
        {t('Huỷ')}
      </button>
      {error && <small className="lib-class-error">{error}</small>}
    </form>
  );
}
