// Tiến độ theo khoá học / bài học / hoạt động, tính từ kỷ lục của Trainer (best ≥ 80 % = đạt). Thuần: không lưu gì —
// riêng thời điểm hoàn thành bài học do Trainer.markLesson ghi (để biết lần đầu xong → màn chúc mừng).
import { allLessons, courses, findLesson, lastCourse, requiredSteps, type Activity, type Course, type Lesson } from './courses';
import { PASS_ACCURACY, stars, unlocked as pathUnlocked } from './path';
import type { Track } from './session';
import { stepInfo, type StepInfo } from './steps';
import type { Attempt, Trainer } from './Trainer';

export interface ActivityProgress {
  info: StepInfo;
  best: number | null;
  /** Độ chính xác lượt đầy đủ đầu tiên (mốc "lúc mới học"). */
  first: number | null;
  attempts: Attempt[];
  passed: boolean;
  stars: number;
  /** Thử thách: điểm cao nhất. */
  bestScore: number | null;
}

export function activityProgress(trainer: Trainer, a: Activity): ActivityProgress {
  const best = trainer.best(a.step)?.accuracy ?? null;
  const attempts = trainer.history(a.step);
  return {
    info: stepInfo(a.step),
    best,
    first: attempts[0]?.a ?? null,
    attempts,
    passed: (best ?? 0) >= PASS_ACCURACY,
    stars: stars(best),
    bestScore: a.mode === 'challenge' ? trainer.bestScore(a.step) : null,
  };
}

export interface LessonProgress {
  done: boolean;
  /** Số hoạt động bắt buộc đã đạt / tổng. */
  passed: number;
  total: number;
  /** Sao của bài = sao thấp nhất trong các hoạt động bắt buộc (0 nếu chưa xong). */
  stars: number;
  unlocked: boolean;
  /** Thời điểm lần đầu xong (đã ghi). */
  doneAt: number | null;
}

export function lessonProgress(trainer: Trainer, course: Course, lesson: Lesson): LessonProgress {
  const steps = requiredSteps(lesson);
  const best = (id: string) => trainer.best(id);
  const st = steps.map((id) => stars(best(id)?.accuracy));
  const passed = st.filter((x) => x > 0).length;
  const done = steps.length > 0 && passed === steps.length;
  return {
    done,
    passed,
    total: steps.length,
    stars: done ? Math.min(...st) : 0,
    unlocked: done || lessonUnlocked(trainer, course, lesson),
    doneAt: trainer.lessonDone(lesson.id),
  };
}

function lessonUnlocked(trainer: Trainer, course: Course, lesson: Lesson): boolean {
  if (!course.sequential) return true;
  const best = (id: string) => trainer.best(id);
  if (course.id === 'solo') {
    const first = requiredSteps(lesson)[0];
    return !first || pathUnlocked(best, first);
  }
  const list = allLessons(course);
  const i = list.indexOf(lesson);
  if (i <= 0) return true;
  const prev = list[i - 1];
  return requiredSteps(prev).every((id) => (best(id)?.accuracy ?? 0) >= PASS_ACCURACY);
}

export interface CourseProgress {
  done: number;
  total: number;
  stars: number;
  maxStars: number;
  ratio: number;
  /** Bài nên học tiếp (bài đầu tiên chưa xong đã mở); null = xong cả khoá. */
  current: Lesson | null;
}

export function courseProgress(trainer: Trainer, course: Course): CourseProgress {
  const lessons = allLessons(course);
  let done = 0;
  let starSum = 0;
  let current: Lesson | null = null;
  for (const lesson of lessons) {
    const p = lessonProgress(trainer, course, lesson);
    if (p.done) {
      done++;
      starSum += p.stars;
    } else if (!current && p.unlocked) current = lesson;
  }
  return { done, total: lessons.length, stars: starSum, maxStars: lessons.length * 3, ratio: lessons.length ? done / lessons.length : 0, current };
}

export interface FocusCourse {
  course: Course;
  p: CourseProgress;
}

/** Khoá đang học: khoá mở gần nhất nếu còn bài, không thì khoá đầu tiên còn bài (null = xong mọi khoá).
 *  Thẻ "Hôm nay học gì?" và buổi tập hằng ngày cùng dùng. */
export function focusCourse(trainer: Trainer): FocusCourse | null {
  const all = courses().map((course) => ({ course, p: courseProgress(trainer, course) }));
  const last = lastCourse();
  return all.find((x) => x.course.id === last && x.p.current) ?? all.find((x) => x.p.current) ?? null;
}

/** Các bước bắt buộc của khoá theo thứ tự + bước đang học (bước đầu tiên chưa đạt của bài đang học). */
export function courseTrack(trainer: Trainer, f: FocusCourse): Track {
  const steps = [...new Set(allLessons(f.course).flatMap(requiredSteps))];
  const current = f.p.current ? (requiredSteps(f.p.current).find((id) => (trainer.best(id)?.accuracy ?? 0) < PASS_ACCURACY) ?? null) : null;
  return { steps, current };
}

export interface EarnedSkill {
  lesson: Lesson;
  course: Course;
  at: number;
}

/** Kỹ năng đã đạt (bài học đã hoàn thành), mới nhất trước. */
export function earnedSkills(trainer: Trainer): EarnedSkill[] {
  const out: EarnedSkill[] = [];
  for (const [id, at] of Object.entries(trainer.lessonsDone)) {
    const f = findLesson(id);
    if (f) out.push({ lesson: f.lesson, course: f.course, at });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Bài học kế tiếp trong khoá (theo thứ tự), bất kể đã mở hay chưa. */
export function nextLesson(course: Course, lesson: Lesson): Lesson | null {
  const list = allLessons(course);
  return list[list.indexOf(lesson) + 1] ?? null;
}

/** Ghi các bài học đã xong mà chưa ghi (vd. đạt qua tab Tự chọn / buổi tập); trả về id bài vừa ghi lần đầu. */
export function syncLessonCompletion(trainer: Trainer, courses: Course[]): string[] {
  const fresh: string[] = [];
  for (const course of courses) {
    for (const lesson of allLessons(course)) {
      if (trainer.lessonDone(lesson.id)) continue;
      const steps = requiredSteps(lesson);
      if (steps.length && steps.every((id) => (trainer.best(id)?.accuracy ?? 0) >= PASS_ACCURACY)) fresh.push(lesson.id);
    }
  }
  return fresh;
}
