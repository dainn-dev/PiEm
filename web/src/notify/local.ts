// Nhắc luyện tập / giữ chuỗi do máy tự hẹn giờ (bước N2 của "Kế hoạch: thông báo", PLAN.md).
//
// `planReminders` (thuần) lập danh sách nhắc 7 ngày tới từ cài đặt (notify/prefs.ts) + tiến độ hôm nay (Trainer.today()):
// - Lịch luyện tập: mỗi ngày đã chọn, đúng giờ đã chọn; hôm nay đã đạt mục tiêu thì thôi.
// - Giữ chuỗi: hôm nay chưa đạt mà đang có chuỗi → nhắc lúc giờ đã chọn; hôm nay đã đạt → nhắc ngày mai (chuỗi còn).
//   Không hẹn xa hơn ngày mai: bỏ tập một ngày là chuỗi đã đứt, nhắc "giữ chuỗi" lúc đó vô nghĩa.
// - Buổi học (lớp mình dạy / học, `/api/me/schedule`): nhắc trước 30 phút.
// `startLocalReminders` áp danh sách đó mỗi khi tiến độ / cài đặt / ngôn ngữ đổi, khi mở lại app và qua nửa đêm:
// - Android: huỷ rồi hẹn lại (AlarmManager — hiện cả khi app đã tắt).
// - Máy tính / trình duyệt: hẹn giờ trong app tới lần nhắc kế tiếp; tới giờ thì lập lại danh sách theo tiến độ lúc đó
//   (vừa tập xong thì không nhắc nữa). Chỉ nhắc khi app / tab đang mở.
import { mySchedule, type ScheduleOccurrence } from '../account/api';
import { getSession, onSessionChange } from '../account/session';
import { onLangChange, t } from '../i18n';
import type { Trainer } from '../learn/Trainer';
import { canSchedule, cancelScheduled, permission, schedule, show } from './os';
import { ALL_IDS, at, LATE_OK_MS, planReminders, TEST_ID, type PlannedReminder } from './plan';
import { getReminderSettings, onReminderSettings } from './prefs';

/** Hiện thử một thông báo ngay (nút "Thử" trong Cài đặt). */
export async function sendTestReminder(): Promise<void> {
  await show({ id: TEST_ID, title: t('PiEm sẽ nhắc bạn như thế này 🎹'), body: t('Thông báo nhắc luyện tập đang hoạt động.') });
}

let started = false;
const SCHEDULE_TTL_MS = 15 * 60_000;
let invalidate: () => void = () => {};

/** Lịch học vừa đổi (giáo viên sửa lịch, hộp thư có tin lịch học mới) → tải lại và hẹn lại nhắc buổi học. */
export function refreshClassReminders(): void {
  invalidate();
}

export function startLocalReminders(trainer: Trainer): void {
  if (started) return;
  started = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let midnight: ReturnType<typeof setTimeout> | undefined;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  /** Android: chữ ký danh sách đã hẹn (không đổi thì khỏi huỷ / hẹn lại). */
  let lastSig: string | null = null;
  let running: Promise<void> = Promise.resolve();
  /** Buổi học 8 ngày tới (đã đăng nhập), tải lại sau SCHEDULE_TTL_MS hoặc khi đổi tài khoản. */
  let classes: { at: number; list: ScheduleOccurrence[] } | null = null;

  const loadClasses = async (): Promise<ScheduleOccurrence[]> => {
    if (getSession().status !== 'signedIn') return [];
    if (classes && Date.now() - classes.at < SCHEDULE_TTL_MS) return classes.list;
    try {
      const list = await mySchedule(Date.now(), Date.now() + 8 * 86_400_000);
      classes = { at: Date.now(), list };
    } catch {
      // mất mạng: dùng bản cũ (nếu có)
    }
    return classes?.list ?? [];
  };

  const plan = async (now: Date): Promise<PlannedReminder[]> => {
    const s = getReminderSettings();
    if (!s.device || (await permission()) !== 'granted') return [];
    return planReminders(now, s.prefs, trainer.today(), await loadClasses());
  };

  const fire = async () => {
    const now = new Date();
    // Lập lại theo tiến độ lúc này, tính cả lần nhắc vừa tới giờ (trễ tối đa LATE_OK_MS).
    const due = (await plan(new Date(now.getTime() - LATE_OK_MS))).filter((r) => r.at <= now);
    for (const r of due) await show(r).catch((err) => console.warn('Không hiện được thông báo nhắc', err));
    void apply();
  };

  const applyNow = async () => {
    const now = new Date();
    const list = await plan(now);
    if (canSchedule) {
      const sig = JSON.stringify(list.map((r) => [r.id, r.at.getTime(), r.title, r.body]));
      if (sig === lastSig) return;
      await cancelScheduled(ALL_IDS);
      for (const r of list) await schedule(r, r.at);
      lastSig = sig;
    } else {
      clearTimeout(timer);
      const next = list[0];
      if (next) timer = setTimeout(() => void fire(), Math.min(next.at.getTime() - now.getTime(), 2 ** 31 - 1));
    }
    // Qua nửa đêm: "hôm nay" đổi → lập lại.
    clearTimeout(midnight);
    midnight = setTimeout(() => void apply(), at(now, 1, '00:00').getTime() - now.getTime() + 5_000);
  };

  // Chạy lần lượt (Android: huỷ / hẹn không chồng lên nhau).
  const apply = (): Promise<void> => {
    running = running.then(applyNow).catch((err) => {
      lastSig = null;
      console.warn('Không hẹn được nhắc luyện tập', err);
    });
    return running;
  };

  // Tiến độ đổi rất dày khi đang tập → gom lại.
  trainer.onChange(() => {
    clearTimeout(debounce);
    debounce = setTimeout(() => void apply(), 2_000);
  });
  onReminderSettings(() => void apply());
  invalidate = () => {
    classes = null;
    void apply();
  };
  onSessionChange(() => invalidate());
  onLangChange(() => void apply());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void apply();
  });
  void apply();
}
