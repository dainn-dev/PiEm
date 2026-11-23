// Lập danh sách nhắc luyện tập / giữ chuỗi (thuần — không đụng hệ điều hành, dễ thử riêng). Quy tắc: xem local.ts.
import type { NotificationPrefs, ScheduleOccurrence } from '../account/api';
import { t } from '../i18n';
import type { TodayStats } from '../learn/Trainer';
import type { OsNotification } from './os';

export interface PlannedReminder extends OsNotification {
  kind: 'practice' | 'streak' | 'class';
  at: Date;
}

export const PRACTICE_ID = 1000;
export const STREAK_ID = 2000;
export const TEST_ID = 3000;
export const CLASS_ID = 4000;
const DAYS_AHEAD = 7;
/** Số buổi học tối đa được hẹn nhắc cùng lúc. */
const MAX_CLASSES = 20;
/** Nhắc buổi học trước giờ bắt đầu. */
export const CLASS_BEFORE_MS = 30 * 60_000;
/** Mọi mã có thể đã hẹn (huỷ hết trước khi hẹn lại). */
export const ALL_IDS = [
  ...Array.from({ length: DAYS_AHEAD }, (_, d) => PRACTICE_ID + d),
  STREAK_ID,
  STREAK_ID + 1,
  ...Array.from({ length: MAX_CLASSES }, (_, i) => CLASS_ID + i),
];
/** Máy tính ngủ / tab bị treo làm timer trễ: vẫn nhắc nếu trễ không quá chừng này. */
export const LATE_OK_MS = 10 * 60_000;

export function at(now: Date, dayOffset: number, hhmm: string): Date {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, h, m, 0, 0);
}

const minutes = (ms: number) => Math.max(1, Math.ceil(ms / 60_000));

const hhmm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** Danh sách nhắc sau `now` (cũ → mới). `classes`: buổi học sắp tới (`/api/me/schedule`) → nhắc trước 30 phút. */
export function planReminders(now: Date, prefs: NotificationPrefs, today: TodayStats, classes: ScheduleOccurrence[] = []): PlannedReminder[] {
  const out: PlannedReminder[] = [];
  const goalMin = minutes(today.goalMs);
  const left = minutes(today.goalMs - today.ms);

  if (prefs.practice) {
    for (let d = 0; d < DAYS_AHEAD; d++) {
      const when = at(now, d, prefs.practice.time);
      if (when <= now || !prefs.practice.days.includes(when.getDay())) continue;
      if (d === 0 && today.goalMet) continue;
      out.push({
        id: PRACTICE_ID + d,
        kind: 'practice',
        at: when,
        title: t('Đến giờ tập đàn 🎹'),
        body:
          d === 0 && today.ms >= 60_000
            ? t('Hôm nay bạn đã tập {m} phút — thêm {r} phút nữa là đủ mục tiêu.', { m: Math.floor(today.ms / 60_000), r: left })
            : t('Dành {m} phút cho buổi tập hôm nay nhé.', { m: goalMin }),
      });
    }
  }

  if (prefs.streak.on && today.streak > 0) {
    if (!today.goalMet) {
      const when = at(now, 0, prefs.streak.time);
      if (when > now) {
        out.push({
          id: STREAK_ID,
          kind: 'streak',
          at: when,
          title: t('Đừng để đứt chuỗi {n} ngày 🔥', { n: today.streak }),
          body: t('Còn {r} phút nữa là đạt mục tiêu hôm nay.', { r: left }),
        });
      }
    } else {
      out.push({
        id: STREAK_ID + 1,
        kind: 'streak',
        at: at(now, 1, prefs.streak.time),
        title: t('Đừng để đứt chuỗi {n} ngày 🔥', { n: today.streak }),
        body: t('Tập {m} phút hôm nay để giữ chuỗi.', { m: goalMin }),
      });
    }
  }
  const horizon = now.getTime() + DAYS_AHEAD * 86_400_000;
  const upcoming = classes.filter((o) => o.startsAt - CLASS_BEFORE_MS > now.getTime() && o.startsAt <= horizon);
  upcoming.sort((a, b) => a.startsAt - b.startsAt);
  upcoming.slice(0, MAX_CLASSES).forEach((o, i) => {
    out.push({
      id: CLASS_ID + i,
      kind: 'class',
      at: new Date(o.startsAt - CLASS_BEFORE_MS),
      title: t('Còn 30 phút nữa là tới giờ học 🎓'),
      body: `${o.className}${o.title ? ` · ${o.title}` : ''} — ${hhmm(o.startsAt)}`,
    });
  });
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}
