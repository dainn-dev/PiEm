// Buổi tập hằng ngày (~10 phút): app tự trộn các khối ngắn từ lộ trình — khởi động ngón, bài mới đang học, ôn bài đã qua
// lâu chưa chơi / điểm thấp, một khối đọc nốt hoặc luyện tai, và một lượt thử thách 60 giây. Kế hoạch lập một lần mỗi ngày.
import type { MsgKey } from '../i18n';
import { levelById } from './levels';
import { currentStep, passed, PATH_STEPS, unlocked, type BestFn } from './path';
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
}

export function planSession({ best, played, now, random = Math.random }: PlanInput): SessionBlock[] {
  const cur = currentStep(best);
  // Bài hát chỉ vào khối Bài mới (học theo các bước riêng); khối ôn / đọc & nghe / thử thách lấy từ bài tập.
  const open = PATH_STEPS.filter((id) => unlocked(best, id) && !isSongStep(id));
  const done = PATH_STEPS.filter((id) => passed(best, id) && !isSongStep(id));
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
  const pickBy = (ids: string[]) => ids.filter((id) => !used.has(id)).sort((a, b) => reviewScore(b) - reviewScore(a))[0];

  // 1. Khởi động: bài luyện ngón đã mở (không theo tiếng tíc — đó là bài chính, không phải khởi động).
  const warm = open.filter((id) => id.startsWith('finger-') && !id.startsWith('finger-even')).at(-1) ?? 'finger-five-right';
  add({ level: warm, mode: 'practice', questions: 4, role: 'warmup' });

  // 2. Bài mới: bước đang học, cả lượt (đạt thì mở bài sau).
  if (cur && !used.has(cur)) add({ level: cur, mode: 'practice', role: 'new' });

  // 3. Ôn: bài đã qua.
  const review = pickBy(done);
  if (review) add({ level: review, mode: 'practice', questions: 6, role: 'review' });

  // 4. Đọc & nghe: bài đọc khuông / đọc tiết tấu / luyện tai đã mở.
  const skill = pickBy(open.filter((id) => ['read', 'rhythm', 'ear'].includes(levelById(id).category)));
  if (skill) add({ level: skill, mode: 'practice', questions: 6, role: 'skill' });

  // 5. Thử thách 60 giây trên một bài đã qua (bỏ bài theo tiếng tíc / luyện tai / nhịp: phần chờ chiếm mất giờ).
  const fast = done.filter((id) => !id.startsWith('finger-even') && !['ear', 'rhythm'].includes(levelById(id).category as string));
  if (fast.length) {
    const ch = fast.filter((id) => !used.has(id));
    const pool = ch.length ? ch : fast;
    blocks.push({ level: pool[Math.floor(random() * pool.length)], mode: 'challenge', role: 'challenge' });
  }
  return blocks;
}
