// Lộ trình học: các mức bài (levels.ts) và bài hát ("song:…", songs.ts) xếp thành chương theo giáo trình trong PLAN.md.
// Bài tập: đạt 80 % một lượt luyện đầy đủ; bài hát: đạt 80 % ở bước Đúng tốc độ.
// (1 sao) thì mở bài kế tiếp; 90 % = 2 sao, 97 % = 3 sao. Tab Tự chọn vẫn chơi được mọi bài — khoá chỉ để dẫn đường.
import type { MsgKey } from '../i18n';

export interface Chapter {
  id: string;
  title: MsgKey;
  goal: MsgKey;
  /** Id mức bài, theo thứ tự học. */
  steps: string[];
}

export const PASS_ACCURACY = 0.8;

export const CHAPTERS: Chapter[] = [
  {
    id: 'keyboard',
    title: 'Làm quen bàn phím',
    goal: 'Tìm Đô giữa, số ngón 1–5 của hai tay',
    steps: ['c-position', 'finger-five-right', 'octave', 'finger-five-left'],
  },
  {
    id: 'c-position',
    title: 'Thế Đô giữa',
    goal: 'Năm nốt Đô → Sol: đọc trên khuông, chơi chuỗi, giữ nhịp, nghe ra',
    steps: ['read-treble-c', 'seq-3', 'finger-even-five', 'ear-c-position', 'song:mary', 'song:ode-rh'],
  },
  {
    id: 'rhythm',
    title: 'Tiết tấu',
    goal: 'Phách và nhịp 4/4: nốt tròn, trắng, đen, móc đơn, dấu lặng — gõ đúng theo tiếng tíc',
    steps: ['rhythm-quarter', 'rhythm-whole', 'rhythm-rest', 'rhythm-eighth'],
  },
  {
    id: 'reading',
    title: 'Đọc khuông nhạc',
    goal: 'Khoá Sol và khoá Fa, các dòng và khe, đọc liền nhiều nốt',
    steps: ['read-treble', 'read-bass', 'two-octaves', 'read-run-treble', 'read-run-bass', 'song:frere'],
  },
  {
    id: 'black-keys',
    title: 'Phím đen & quãng',
    goal: 'Thăng / giáng, quãng cơ bản, ngón độc lập',
    steps: ['octave-black', 'interval-basic', 'finger-independent', 'seq-5', 'ear-octave', 'song:au-clair', 'song:twinkle', 'song:jingle'],
  },
  {
    id: 'scales',
    title: 'Gam & hợp âm',
    goal: 'Gam Đô có luồn ngón, hợp âm trưởng / thứ, hợp âm rải',
    steps: ['finger-scale-c', 'scale-easy', 'chord-major', 'finger-arpeggio', 'chord-major-minor', 'ear-interval', 'song:ode-both', 'song:twinkle-both'],
  },
  {
    id: 'full-keyboard',
    title: 'Toàn bàn phím',
    goal: 'Mọi quãng tám, dòng kẻ phụ, Hanon và các gam trưởng',
    steps: ['keyboard-white', 'read-treble-ledger', 'read-bass-ledger', 'finger-hanon', 'finger-scales', 'finger-even-scale', 'scale-major', 'rhythm-waltz', 'rhythm-dotted'],
  },
  {
    id: 'advanced',
    title: 'Nâng cao',
    goal: 'Hai khoá có dấu hoá, mọi quãng, hợp âm bảy, gam thứ, luyện tai khó',
    steps: ['keyboard-all', 'read-grand', 'interval-all', 'chord-triads', 'chord-sevenths', 'scale-minor', 'seq-8', 'rhythm-sync', 'ear-chromatic', 'ear-chord', 'song:minuet'],
  },
];

export const PATH_STEPS: string[] = CHAPTERS.flatMap((c) => c.steps);

export type BestFn = (id: string) => { accuracy: number } | null;

/** 0–3 sao theo độ chính xác của lượt luyện đầy đủ tốt nhất. */
export function stars(accuracy: number | null | undefined): number {
  if (accuracy == null || accuracy < PASS_ACCURACY) return 0;
  if (accuracy >= 0.97) return 3;
  return accuracy >= 0.9 ? 2 : 1;
}

export const passed = (best: BestFn, id: string): boolean => (best(id)?.accuracy ?? 0) >= PASS_ACCURACY;

/** Bước đang học: bài đầu tiên của lộ trình chưa đạt (null = xong cả lộ trình). */
export const currentStep = (best: BestFn): string | null => PATH_STEPS.find((id) => !passed(best, id)) ?? null;

/** Đã mở: đã đạt, hoặc nằm trước / tại bước đang học. */
export function unlocked(best: BestFn, id: string): boolean {
  if (passed(best, id)) return true;
  const cur = currentStep(best);
  return cur === null || PATH_STEPS.indexOf(id) <= PATH_STEPS.indexOf(cur);
}

export function nextStep(id: string): string | null {
  const i = PATH_STEPS.indexOf(id);
  return i >= 0 ? (PATH_STEPS[i + 1] ?? null) : null;
}

export const chapterIndexOf = (id: string): number => CHAPTERS.findIndex((c) => c.steps.includes(id));
