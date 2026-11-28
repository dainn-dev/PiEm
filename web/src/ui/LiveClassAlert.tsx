// Báo cho học viên khi lớp của mình bắt đầu dạy trực tiếp — ở mọi màn hình (không chỉ trang Lớp học), kèm nút vào lớp.
// Hỏi máy chủ định kỳ (và ngay khi app được mở lại / quay lại cửa sổ) các lớp mình đang học; mỗi lần lớp bắt đầu dạy chỉ
// báo một lần (đóng rồi thì thôi tới lần dạy sau). Đang trong phiên trực tiếp thì không hỏi.

import { useEffect, useRef, useState } from 'react';
import { listClasses, liveStatus } from '../account/api';
import { t } from '../i18n';

/** Hỏi lại sau mỗi chừng này (ms) khi cửa sổ đang hiện. */
const POLL_MS = 15_000;

interface Alert {
  id: string;
  name: string;
  teacher: string;
}

export function LiveClassAlert({ signedIn, inSession, onJoin }: { signedIn: boolean; inSession: boolean; onJoin: (classId: string, className: string) => void }) {
  const [alert, setAlert] = useState<Alert | null>(null);
  /** Lớp đã báo (hoặc đã đóng) trong lần dạy hiện tại — hết dạy thì bỏ khỏi tập này. */
  const seen = useRef(new Set<string>());

  useEffect(() => {
    if (!signedIn || inSession) {
      setAlert(null);
      return;
    }
    let stop = false;
    let busy = false;
    const check = async () => {
      if (busy || stop || document.hidden) return;
      busy = true;
      try {
        const { joined } = await listClasses();
        const open = joined.filter((c) => !c.archived);
        const live = await Promise.all(open.map((c) => liveStatus(c.id).then((s) => s.live, () => false)));
        if (stop) return;
        const nowLive = open.filter((_, i) => live[i]);
        for (const id of [...seen.current]) if (!nowLive.some((c) => c.id === id)) seen.current.delete(id);
        const fresh = nowLive.find((c) => !seen.current.has(c.id));
        if (fresh) {
          seen.current.add(fresh.id);
          setAlert({ id: fresh.id, name: fresh.name, teacher: fresh.teacher.name });
        } else setAlert((a) => (a && nowLive.some((c) => c.id === a.id) ? a : null));
      } catch {
        // mất mạng / máy chủ bận: lần sau hỏi lại
      } finally {
        busy = false;
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), POLL_MS);
    const wake = () => void check();
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    window.addEventListener('online', wake);
    return () => {
      stop = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('focus', wake);
      window.removeEventListener('online', wake);
    };
  }, [signedIn, inSession]);

  if (!alert) return null;
  return (
    <div className="live-alert" role="alert">
      <span className="live-alert-dot" aria-hidden />
      <span className="live-alert-text">
        <b>{alert.name}</b> · {t('{teacher} đang dạy trực tiếp', { teacher: alert.teacher })}
      </span>
      <button
        type="button"
        className="btn tiny primary"
        onClick={(e) => {
          e.currentTarget.blur();
          const a = alert;
          setAlert(null);
          onJoin(a.id, a.name);
        }}
      >
        {t('Vào lớp')}
      </button>
      <button type="button" className="btn tiny" title={t('Đóng')} aria-label={t('Đóng thông báo')} onClick={(e) => (e.currentTarget.blur(), setAlert(null))}>
        ✕
      </button>
    </div>
  );
}
