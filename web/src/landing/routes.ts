// Đường dẫn công khai của landing page cho SEO — dùng chung cho trình duyệt (Landing.tsx) và lúc build
// (web/seo-plugin.ts dựng sitemap.xml). Không import gì chạy được trong DOM / React ở đây.
import type { Genre, SongLevel } from '../content/schema';
import type { L } from '../learn/text';

/** Địa chỉ gốc của trang (canonical, sitemap, JSON-LD). */
export const SITE_URL = 'https://piano.dainn.online';

/** Trang danh sách bài hát; mỗi bài ở `/bai-hat/<mã bài>`. */
export const SONGS_PATH = '/bai-hat';

/** Trang chủ đề "học piano" (nội dung viết tay trong pages/learnTopics.ts). */
export const LEARN_PATHS = ['/hoc-piano-cho-nguoi-moi', '/hoc-piano-dan-co', '/hoc-piano-voi-dan-midi', '/hoc-dem-hat-piano'] as const;
export type LearnPath = (typeof LEARN_PATHS)[number];

/** Trang tĩnh đưa vào sitemap.xml (trang bài hát thêm tự động từ mục lục nội dung). Không có /account, /s/… */
export const SITEMAP_PATHS: string[] = [
  '/',
  '/features',
  '/pricing',
  '/download',
  SONGS_PATH,
  ...LEARN_PATHS,
  '/terms',
  '/privacy',
  '/payment',
  '/refund',
  '/eula',
];

/** Bài học (trong khoá) có dùng bài hát — chỉ phần công khai của mục lục. */
export interface SeoSongLesson {
  course: L;
  unit: L;
  lesson: L;
  pro: boolean;
}

/** Thông tin công khai của một bài hát cho trang SEO (không bao giờ có nốt nhạc / lời / thân bài). */
export interface SeoSong {
  id: string;
  title: L;
  origin: L;
  genre: Genre;
  level: SongLevel;
  pro: boolean;
  hasLh: boolean;
  chords: string[];
  tempo: number;
  meter: [number, number];
  seconds: number;
  lessons: SeoSongLesson[];
}

/** Tóm tắt khoá học (tên chương, mục tiêu, số bài, chương Pro). */
export interface SeoCourse {
  id: string;
  title: L;
  tagline: L;
  units: { title: L; goal: L; lessons: number; pro: boolean }[];
}
