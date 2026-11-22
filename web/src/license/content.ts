// Nội dung nào thuộc gói Pro (bảng Free / Pro trong PLAN.md) — tính từ mục lục, cùng quy tắc với bản phát hành
// (content/build.ts): máy chủ chỉ phát gói thân bài Pro cho tài khoản có quyền; ở app, các hàm này quyết định hiện ổ
// khoá / bảng nâng cấp trước khi thử tải.
//   - Bài học: thuộc chương có cờ `pro`.
//   - Bài hát (kể cả bản đệm "x~kiểu", tầng Tutor "x#n"): cờ pro trong mục lục (pro hoặc không ở mức Cơ bản).
//   - Mức bài tập: miễn phí nếu nằm trong ít nhất một chương miễn phí của bất kỳ khoá nào.
import { contentStore } from '../content/store';
import { courses, findLesson, type Lesson } from '../learn/courses';
import { isSongStep, songMeta, type SongMeta } from '../learn/songs';

let cache: { version: number; free: Set<string> } | null = null;

function freeLevels(): Set<string> {
  const v = contentStore.version;
  if (cache?.version === v) return cache.free;
  const free = new Set<string>();
  for (const course of courses())
    for (const unit of course.units) {
      if (unit.pro) continue;
      for (const lesson of unit.lessons) for (const a of lesson.activities) if (!isSongStep(a.step)) free.add(a.step);
    }
  cache = { version: v, free };
  return free;
}

export const isProSong = (meta: Pick<SongMeta, 'pro'> | undefined): boolean => !!meta?.pro;

export function isProStep(step: string): boolean {
  if (isSongStep(step)) return isProSong(songMeta(step));
  return !freeLevels().has(step);
}

export function isProLesson(lesson: Lesson | string): boolean {
  const id = typeof lesson === 'string' ? lesson : lesson.id;
  return !!findLesson(id)?.unit.pro;
}
