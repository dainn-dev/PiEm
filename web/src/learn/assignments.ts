// Bài giáo viên giao (Lớp học): `target` là mã bài học của khoá ("solo.rhythm-quarter") hoặc một bước — bài hát
// ("song:twinkle", bản đệm "song:twinkle~block") / mức bài tập ("finger-five-right"). Ở đây: tên hiển thị, đã xong chưa
// (theo tiến độ trên máy — máy chủ tính lại từ bản đồng bộ cho giáo viên), và danh sách mục giao được (bộ chọn của
// giáo viên).
import { allLessons, courses, findLesson, requiredSteps } from './courses';
import { PASS_ACCURACY } from './path';
import { librarySongs, isSongStep, songMeta } from './songs';
import { stepInfo } from './steps';
import { l, type Text } from './text';
import type { Trainer } from './Trainer';
import { LEVELS } from './levels';

export type TargetKind = 'lesson' | 'song' | 'drill';

export interface TargetInfo {
  kind: TargetKind;
  title: Text;
  /** Tên khoá (bài học) / thể loại — dòng phụ. */
  sub?: Text;
  /** Mục còn tồn tại trong nội dung hiện có (bài bị gỡ khỏi khoá → false). */
  known: boolean;
}

export function describeTarget(target: string): TargetInfo {
  const found = findLesson(target);
  if (found) return { kind: 'lesson', title: found.lesson.title, sub: found.course.title, known: true };
  if (isSongStep(target)) {
    const meta = songMeta(target);
    return { kind: 'song', title: meta ? stepInfo(target).title : l(target, target), known: !!meta };
  }
  const level = LEVELS.find((l) => l.id === target);
  return level ? { kind: 'drill', title: level.title, known: true } : { kind: 'drill', title: l(target, target), known: false };
}

/** Đã xong theo tiến độ trên máy: bài học → mọi hoạt động bắt buộc ≥ 80 % (hoặc đã ghi xong); bước → ≥ 80 %. */
export function targetDone(trainer: Trainer, target: string): boolean {
  const found = findLesson(target);
  if (found) {
    if (trainer.lessonDone(target)) return true;
    const steps = requiredSteps(found.lesson);
    return steps.length > 0 && steps.every((id) => (trainer.best(id)?.accuracy ?? 0) >= PASS_ACCURACY);
  }
  return (trainer.best(target)?.accuracy ?? 0) >= PASS_ACCURACY;
}

export interface TargetOption {
  value: string;
  label: Text;
}

/** Mục giáo viên chọn để giao: bài học theo khoá, rồi bài hát trong thư viện. */
export function targetGroups(): { label: Text; options: TargetOption[] }[] {
  const groups = courses().map((c) => ({ label: c.title, options: allLessons(c).map((l) => ({ value: l.id, label: l.title })) }));
  groups.push({
    label: { vi: 'Bài hát', en: 'Songs' },
    options: librarySongs().map((s) => ({ value: `song:${s.id}`, label: s.title })),
  });
  return groups;
}
