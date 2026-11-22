// Lộ trình học: các mức bài (levels.ts) và bài hát ("song:…", songs.ts) xếp thành chương — thứ tự lấy từ khoá Solo
// (courses.ts), để khoá học, buổi tập hằng ngày và "bài đang học" dùng chung một thứ tự.
// Bài tập: đạt 80 % một lượt luyện đầy đủ; bài hát: đạt 80 % ở bước Đúng tốc độ.
// (1 sao) thì mở bài kế tiếp; 90 % = 2 sao, 97 % = 3 sao. Tab Tự chọn vẫn chơi được mọi bài — khoá chỉ để dẫn đường.
import { contentStore } from '../content/store';
import { soloUnits, requiredSteps } from './courses';

export const PASS_ACCURACY = 0.8;

let cache: { version: number; steps: string[] } | null = null;

/** Thứ tự các bước của lộ trình (= hoạt động bắt buộc của khoá Solo); dựng lại khi kho nội dung đổi. */
export function pathSteps(): string[] {
  const v = contentStore.version;
  if (cache?.version !== v) cache = { version: v, steps: [...new Set(soloUnits().flatMap((u) => u.lessons.flatMap(requiredSteps)))] };
  return cache.steps;
}

export type BestFn = (id: string) => { accuracy: number } | null;

/** 0–3 sao theo độ chính xác của lượt luyện đầy đủ tốt nhất. */
export function stars(accuracy: number | null | undefined): number {
  if (accuracy == null || accuracy < PASS_ACCURACY) return 0;
  if (accuracy >= 0.97) return 3;
  return accuracy >= 0.9 ? 2 : 1;
}

export const passed = (best: BestFn, id: string): boolean => (best(id)?.accuracy ?? 0) >= PASS_ACCURACY;

/** Bước đang học: bài đầu tiên của lộ trình chưa đạt (null = xong cả lộ trình). */
export const currentStep = (best: BestFn): string | null => pathSteps().find((id) => !passed(best, id)) ?? null;

/** Đã mở: đã đạt, hoặc nằm trước / tại bước đang học. */
export function unlocked(best: BestFn, id: string): boolean {
  if (passed(best, id)) return true;
  const cur = currentStep(best);
  const steps = pathSteps();
  return cur === null || steps.indexOf(id) <= steps.indexOf(cur);
}

export function nextStep(id: string): string | null {
  const steps = pathSteps();
  const i = steps.indexOf(id);
  return i >= 0 ? (steps[i + 1] ?? null) : null;
}

