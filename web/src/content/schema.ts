// Định dạng nội dung học (khoá học, bài học, bài hát) — dùng chung cho:
//   - nguồn: thư mục `content/` trong repo (ảnh chụp của Strapi, xem scripts/cms.mjs) và collection của Strapi;
//   - bản phát hành: `Catalog` (mục lục công khai) + các `Pack` (thân bài). Máy chủ chỉ phát gói Pro cho tài khoản có quyền;
//     app đóng sẵn mục lục + gói miễn phí (bundled.json) để học được khi chưa có mạng.
// Mục lục đủ để liệt kê, tính tiến độ, khoá / mở (tên, mục tiêu, mã hoạt động, thời lượng, hợp âm dùng trong bài);
// thân bài là phần có giá trị: lý thuyết, mẹo, lời dặn từng hoạt động, nốt nhạc của bài hát.
import type { Activity, TheoryCard } from '../learn/courses';
import type { L } from '../learn/text';

export const CONTENT_FORMAT = 1;

export type Genre = 'kids' | 'folk' | 'classical' | 'holiday' | 'exercise';
export type SongLevel = 'basic' | 'elementary' | 'intermediate';
export type PatternId = 'root' | 'block' | 'bass-chord' | 'waltz' | 'waltz-arp' | 'broken' | 'arp' | 'alberti' | 'pop' | 'slowrock';

// ---------------------------------------------------------------- nguồn

export interface SrcSong {
  id: string;
  sort?: number;
  title: L;
  origin: L;
  genre: Genre;
  level: SongLevel;
  tempo: number;
  meter: [number, number];
  fifths?: number;
  rh: string;
  lh?: string;
  chords?: string;
  /** Lời (nguyên ngữ, phạm vi công cộng) theo ô nhịp — cú pháp ở songDsl.ts. */
  lyrics?: string;
  pattern?: PatternId;
  pro?: boolean;
}

export interface SrcLesson {
  id: string;
  title: L;
  summary: L;
  minutes: number;
  objectives: L[];
  skill: L;
  tip?: L;
  theory: TheoryCard[];
  activities: Activity[];
}

export interface SrcUnit {
  id: string;
  title: L;
  goal: L;
  outcome: L;
  pro?: boolean;
  lessons: SrcLesson[];
}

export interface SrcCourse {
  id: 'solo' | 'accomp';
  title: L;
  tagline: L;
  description: L;
  sequential: boolean;
  units: SrcUnit[];
}

export interface Source {
  courses: SrcCourse[];
  songs: SrcSong[];
}

// ---------------------------------------------------------------- mục lục (công khai)

export interface CatActivity {
  step: string;
  mode?: 'practice' | 'challenge';
  optional?: boolean;
}

export interface CatLesson {
  id: string;
  title: L;
  summary: L;
  minutes: number;
  objectives: L[];
  skill: L;
  activities: CatActivity[];
  /** Gói chứa thân bài. */
  pack: string;
}

export interface CatUnit {
  id: string;
  title: L;
  goal: L;
  outcome: L;
  pro?: boolean;
  lessons: CatLesson[];
}

export interface CatCourse {
  id: 'solo' | 'accomp';
  title: L;
  tagline: L;
  description: L;
  sequential: boolean;
  units: CatUnit[];
}

export interface CatSong {
  id: string;
  sort: number;
  title: L;
  origin: L;
  genre: Genre;
  level: SongLevel;
  tempo: number;
  meter: [number, number];
  fifths?: number;
  pattern?: PatternId;
  /** Thuộc gói Pro (cờ pro hoặc không ở mức Cơ bản). */
  pro: boolean;
  hasLh: boolean;
  /** Các hợp âm dùng trong bài (theo thứ tự gặp), rỗng nếu bài không có hợp âm. */
  chordSymbols: string[];
  bars: number;
  seconds: number;
  pack: string;
}

export interface PackInfo {
  id: string;
  /** sha-256 (hex, 16 ký tự đầu) của nội dung gói — đổi là có bản mới. */
  sha: string;
  size: number;
  pro: boolean;
}

export interface Catalog {
  format: number;
  /** sha của cả bản phát hành. */
  version: string;
  built: string;
  courses: CatCourse[];
  songs: CatSong[];
  packs: PackInfo[];
}

// ---------------------------------------------------------------- gói (thân bài)

export interface LessonBody {
  theory: TheoryCard[];
  tip?: L;
  /** Lời dặn của từng hoạt động (song song với activities; null = không có). */
  notes: (L | null)[];
}

export interface SongBody {
  rh: string;
  lh?: string;
  chords?: string;
  lyrics?: string;
}

export interface Pack {
  id: string;
  lessons?: Record<string, LessonBody>;
  songs?: Record<string, SongBody>;
}

export interface Release {
  catalog: Catalog;
  packs: Pack[];
}

export const unitPackId = (course: string, unit: string): string => `unit.${course}.${unit}`;
export const songPackId = (song: string): string => `song.${song}`;
