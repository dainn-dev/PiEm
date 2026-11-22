// Buổi tập hằng ngày (~10 phút): app tự trộn các khối ngắn theo khoá đang học — khởi động ngón, bài mới đang học, ôn bài
// đã qua lâu chưa chơi / điểm thấp, một khối đọc nốt hoặc luyện tai, và một lượt thử thách 60 giây. Kế hoạch lập một lần
// mỗi ngày. Mỗi khối lấy bài của khoá đang học trước; khoá không có loại bài đó (vd. Đệm hát gần như toàn bài hát, không có
// bài luyện ngón) thì lấy từ lộ trình Solo.
import type { MsgKey } from '../i18n';
import type { CourseId } from './courses';
import { levelById } from './levels';
import { currentStep, passed, pathSteps, type BestFn } from './path';
import { isSongStep } from './songs';
import type { TrainerMode } from './Trainer';

export type BlockRole = 'warmup' | 'new' | 'review' | 'skill' | 'challenge';

export interface SessionBlock {
  level: string;
  mode: TrainerMode;
  /** Số câu (khối ngắn); không có = cả lượt (bài mới — tính cho lộ trình). */
  questions?: number;
  role: BlockRole;
}

export interface SessionPlan {
  /** Ngày (YYYY-MM-DD, giờ máy). */
  date: string;
  blocks: SessionBlock[];
  /** Khối kế tiếp; = blocks.length là xong. */
  index: number;
  /** Buổi tập thêm thứ mấy trong ngày (0 = buổi chính). */
  extra: number;
  /** Khoá học buổi tập bám theo (không có = lộ trình Solo; kế hoạch cũ chưa ghi). */
  course?: CourseId;
}

/** Các bước của một khoá theo thứ tự + bước đang học (null = xong khoá). */
export interface Track {
  steps: string[];
  current: string | null;
}

export const ROLE_NAMES: Record<BlockRole, MsgKey> = {
  warmup: 'Khởi động',
  new: 'Bài mới',
  review: 'Ôn tập',
  skill: 'Đọc & nghe',
  challenge: 'Thử thách',
};

const DAY_MS = 86_400_000;

/** Ngày theo giờ máy, dạng YYYY-MM-DD. */
export function dayKey(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export interface PlanInput {
  best: BestFn;
  /** Lần chơi gần nhất của từng mức (ms epoch). */
  played: Record<string, number>;
  now: number;
  random?: () => number;
  /** Được học bài này không (giấy phép: tài khoản miễn phí không xếp bài Pro). Mặc định: mọi bài. */
  allow?: (id: string) => boolean;
  /** Khoá đang học. Mặc định: lộ trình Solo. */
  track?: Track;
}

export function planSession({ best, played, now, random = Math.random, allow = () => true, track }: PlanInput): SessionBlock[] {
  const solo: Track = { steps: pathSteps(), current: currentStep(best) };
  const focus = track ?? solo;
  const cur = focus.current && allow(focus.current) ? focus.current : null;
  // Bài hát chỉ vào khối Bài mới (học theo các bước riêng); khối ôn / đọc & nghe / thử thách lấy từ bài tập.
  const drill = (id: string) => !isSongStep(id) && allow(id);
  // Đã mở = đã đạt hoặc là bước đang học (với lộ trình Solo: trùng với `unlocked`, vì mọi bước trước bước đang học đã đạt).
  const openIn = (t: Track) => t.steps.filter((id) => (passed(best, id) || id === t.current) && drill(id));
  const doneIn = (t: Track) => t.steps.filter((id) => passed(best, id) && drill(id));
  // Ứng viên trong khoá đang học; không có thì lấy từ lộ trình Solo.
  const from = (pick: (t: Track) => string[]): string[] => {
    const own = pick(focus);
    return own.length || focus === solo ? own : pick(solo);
  };
  const used = new Set<string>();
  const blocks: SessionBlock[] = [];
  const add = (b: SessionBlock) => {
    used.add(b.level);
    blocks.push(b);
  };
  // Ôn ưu tiên bài điểm thấp và bài lâu chưa chơi; thêm chút ngẫu nhiên để không lặp mãi một bài.
  const reviewScore = (id: string) => {
    const acc = best(id)?.accuracy ?? 0;
    const days = played[id] ? (now - played[id]) / DAY_MS : 30;
    return 3 * (1 - acc) + Math.min(3, days / 3) + random() * 0.6;
  };
  const unused = (ids: string[]) => ids.filter((id) => !used.has(id));
  const pickBy = (ids: string[]) => [...ids].sort((a, b) => reviewScore(b) - reviewScore(a))[0];

  // 1. Khởi động: bài luyện ngón đã mở (không theo tiếng tíc — đó là bài chính, không phải khởi động).
  const warm = from((t) => openIn(t).filter((id) => id.startsWith('finger-') && !id.startsWith('finger-even'))).at(-1) ?? 'finger-five-right';
  add({ level: warm, mode: 'practice', questions: 4, role: 'warmup' });

  // 2. Bài mới: bước đang học của khoá, cả lượt (đạt thì mở bài sau).
  if (cur && !used.has(cur)) add({ level: cur, mode: 'practice', role: 'new' });

  // 3. Ôn: bài đã qua.
  const review = pickBy(from((t) => unused(doneIn(t))));
  if (review) add({ level: review, mode: 'practice', questions: 6, role: 'review' });

  // 4. Đọc & nghe: bài đọc khuông / đọc tiết tấu / luyện tai đã mở.
  const skill = pickBy(from((t) => unused(openIn(t).filter((id) => ['read', 'rhythm', 'ear'].includes(levelById(id).category)))));
  if (skill) add({ level: skill, mode: 'practice', questions: 6, role: 'skill' });

  // 5. Thử thách 60 giây trên một bài đã qua (bỏ bài theo tiếng tíc / luyện tai / nhịp: phần chờ chiếm mất giờ).
  const fast = from((t) => doneIn(t).filter((id) => !id.startsWith('finger-even') && !['ear', 'rhythm'].includes(levelById(id).category as string)));
  if (fast.length) {
    const ch = fast.filter((id) => !used.has(id));
    const pool = ch.length ? ch : fast;
    blocks.push({ level: pool[Math.floor(random() * pool.length)], mode: 'challenge', role: 'challenge' });
  }
  return blocks;
}
