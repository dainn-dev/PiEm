// Cài đặt → Thông báo: bật nhắc trên thiết bị này (xin quyền hệ điều hành), nhắc giữ chuỗi ngày, lịch luyện tập (thứ +
// giờ), gửi thử. Lịch / giờ đồng bộ theo tài khoản (notify/prefs.ts); việc hẹn giờ nằm ở notify/local.ts.
import { useEffect, useState } from 'react';
import { useSession } from '../account/session';
import { t, type MsgKey } from '../i18n';
import { DAILY_GOAL_MS } from '../learn/Trainer';
import { sendTestReminder } from '../notify/local';
import { ensureWebPush, disableWebPush } from '../notify/push';
import { canSchedule, osNotifySupported, permission, requestPermission, type Permission } from '../notify/os';
import { setDeviceReminders, setReminderPrefs, useReminderSettings } from '../notify/prefs';
import { isAndroid, isTauri } from '../platform';
import { Toggle } from './MidiPanel';

/** Thứ hai → Chủ nhật (giá trị như Date.getDay()). */
const WEEK: { day: number; label: MsgKey }[] = [
  { day: 1, label: 'T2' },
  { day: 2, label: 'T3' },
  { day: 3, label: 'T4' },
  { day: 4, label: 'T5' },
  { day: 5, label: 'T6' },
  { day: 6, label: 'T7' },
  { day: 0, label: 'CN' },
];
const DEFAULT_PRACTICE_TIME = '19:00';

export function NotificationSettings() {
  const { prefs, device } = useReminderSettings();
  const session = useSession();
  const [perm, setPerm] = useState<Permission | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    void permission().then(setPerm);
  }, []);

  if (!osNotifySupported()) return <p className="settings-note">{t('Thiết bị / trình duyệt này không hỗ trợ thông báo.')}</p>;

  const enable = async (on: boolean) => {
    setMsg(null);
    if (!on) {
      setDeviceReminders(false);
      void disableWebPush();
      return;
    }
    const p = perm === 'granted' ? 'granted' : await requestPermission();
    setPerm(p);
    if (p === 'granted') {
      setDeviceReminders(true);
      // Browser: ngoài nhắc cục bộ còn đăng ký Web Push để nhận tin khi tab đã đóng.
      try { await ensureWebPush(); } catch (err) { setMsg(err instanceof Error ? err.message : String(err)); }
    }
  };

  const toggleDay = (day: number) => {
    const days = prefs.practice?.days ?? [];
    const next = days.includes(day) ? days.filter((d) => d !== day) : [...days, day];
    setReminderPrefs({ practice: next.length ? { days: next, time: prefs.practice?.time ?? DEFAULT_PRACTICE_TIME } : null });
  };

  const test = async () => {
    try {
      await sendTestReminder();
      setMsg(t('Đã gửi — nếu không thấy, kiểm tra chế độ Không làm phiền / tập trung của máy.'));
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const where = canSchedule ? t('Nhắc cả khi đã đóng app.') : isTauri ? t('Chỉ nhắc khi app PiEm đang mở.') : t('Chỉ nhắc khi tab PiEm đang mở.');
  const goalMin = Math.round(DAILY_GOAL_MS / 60_000);

  return (
    <div className="notify-settings">
      <Toggle checked={device && perm === 'granted'} onChange={(on) => void enable(on)} label={t('Nhắc trên thiết bị này')} hint={where} />
      {perm === 'denied' && (
        <p className="settings-note warn">
          {isAndroid
            ? t('PiEm chưa được phép hiện thông báo. Mở Cài đặt của điện thoại → Ứng dụng → PiEm → Thông báo để bật.')
            : isTauri
              ? t('Hệ điều hành đang chặn thông báo của PiEm — bật lại trong cài đặt Thông báo của máy.')
              : t('Trình duyệt đang chặn thông báo của trang này — bật lại trong cài đặt trang (biểu tượng cạnh thanh địa chỉ).')}
        </p>
      )}

      <div className="notify-row">
        <Toggle
          checked={prefs.streak.on}
          onChange={(on) => setReminderPrefs({ streak: { ...prefs.streak, on } })}
          label={t('Nhắc giữ chuỗi ngày')}
          hint={t('Khi tới giờ mà hôm nay chưa tập đủ {m} phút', { m: goalMin })}
        />
        <input
          type="time"
          className="notify-time"
          aria-label={t('Giờ nhắc giữ chuỗi')}
          value={prefs.streak.time}
          disabled={!prefs.streak.on}
          onChange={(e) => e.target.value && setReminderPrefs({ streak: { ...prefs.streak, time: e.target.value } })}
        />
      </div>

      <div className="notify-schedule">
        <span className="notify-label">{t('Lịch luyện tập')}</span>
        <div className="notify-days" role="group" aria-label={t('Ngày luyện tập')}>
          {WEEK.map(({ day, label }) => {
            const on = !!prefs.practice?.days.includes(day);
            return (
              <button key={day} type="button" className={`notify-day${on ? ' on' : ''}`} aria-pressed={on} onClick={() => toggleDay(day)}>
                {t(label)}
              </button>
            );
          })}
          <input
            type="time"
            className="notify-time"
            aria-label={t('Giờ luyện tập')}
            value={prefs.practice?.time ?? DEFAULT_PRACTICE_TIME}
            disabled={!prefs.practice}
            onChange={(e) => e.target.value && prefs.practice && setReminderPrefs({ practice: { ...prefs.practice, time: e.target.value } })}
          />
        </div>
        <p className="settings-note">
          {prefs.practice ? t('Nhắc vào những ngày đã chọn, trừ khi hôm đó bạn đã tập đủ.') : t('Chọn ngày để PiEm nhắc bạn tập đàn đều đặn.')}
        </p>
      </div>

      {session.status === 'signedIn' && (
        <Toggle
          checked={prefs.emailClasses}
          onChange={(on) => setReminderPrefs({ emailClasses: on })}
          label={t('Email về lớp học')}
          hint={t('Bài giao mới, lịch học đổi hoặc nghỉ. Email về tài khoản và bảo mật luôn được gửi.')}
        />
      )}

      <div className="progress-actions">
        <button type="button" className="btn" disabled={!device || perm !== 'granted'} onClick={() => void test()}>
          {t('Gửi thử thông báo')}
        </button>
      </div>
      {msg && <p className="settings-note">{msg}</p>}
      <p className="settings-note">
        {session.status === 'signedIn'
          ? t('Lịch nhắc dùng chung cho tài khoản trên mọi máy; mỗi máy tự chọn có nhắc hay không.')
          : t('Đăng nhập để dùng chung lịch nhắc trên mọi máy.')}
      </p>
    </div>
  );
}
