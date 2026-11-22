// Thư viện bài hát: mục lục từ kho nội dung (content/store.ts), nốt nhạc khi đã có gói; bản đệm / tầng Tutor sinh từ bài gốc.
// Cú pháp bài hát và dựng MusicXML: songDsl.ts.
import { contentStore } from '../content/store';
import type { PatternId } from '../content/schema';
import { arrangeLeftHand, PATTERNS, tutorTiers } from './arrange';
import type { SongDef, SongMeta } from './songDsl';

export * from './songDsl';

// ---------------------------------------------------------------- thư viện (kho nội dung)

export const SONG_PREFIX = 'song:';
export const isSongStep = (id: string): boolean => id.startsWith(SONG_PREFIX);

/** Tách id bước bài hát: "song:twinkle~block" → { base: 'twinkle', pattern: 'block' }, "song:x#3" → { base: 'x', tier: 3 }. */
export function parseSongId(id: string): { base: string; pattern?: string; tier?: number } {
  const raw = id.startsWith(SONG_PREFIX) ? id.slice(SONG_PREFIX.length) : id;
  const tier = /^(.+)#(\d)$/.exec(raw);
  if (tier) return { base: tier[1], tier: Number(tier[2]) };
  const acc = /^(.+)~([a-z0-9-]+)$/.exec(raw);
  if (acc) return { base: acc[1], pattern: acc[2] };
  return { base: raw };
}

/** Mục lục bài hát (thứ tự theo `sort`). */
export const songMetas = (): SongMeta[] => contentStore.catalog.songs;

/** Bài hiện trong thư viện Bài hát (bỏ bài tập đệm). */
export const librarySongs = (): SongMeta[] => songMetas().filter((s) => s.genre !== 'exercise');

/** Thông tin mục lục của một bài (id có / không tiền tố, bản đệm, tầng Tutor → bài gốc). */
export function songMeta(id: string): SongMeta | undefined {
  const { base } = parseSongId(id);
  return songMetas().find((s) => s.id === base);
}

/** Bài gốc đủ nốt nhạc, hoặc undefined nếu chưa có gói của bài. */
function baseSong(id: string): SongDef | undefined {
  const meta = songMetas().find((s) => s.id === id);
  const body = meta && contentStore.songBody(meta);
  if (!meta || !body) return undefined;
  return {
    id: meta.id,
    title: meta.title,
    origin: meta.origin,
    genre: meta.genre,
    level: meta.level,
    tempo: meta.tempo,
    meter: meta.meter,
    fifths: meta.fifths,
    pattern: meta.pattern,
    pro: meta.pro,
    ...body,
  };
}

/**
 * Tìm bài theo id (có hoặc không tiền tố "song:"):
 *   "twinkle"          bài gốc
 *   "twinkle~block"    bản đệm: tay trái sinh từ hợp âm theo kiểu `block` (khoá Đệm hát; học tay trái, app phát giai điệu)
 *   "twinkle#3"        tầng 3 của Tutor
 * Trả undefined khi bài không có hoặc chưa tải gói nốt nhạc (xem contentStore.ensure).
 */
export function songById(id: string): SongDef | undefined {
  const { base: baseId, pattern, tier } = parseSongId(id);
  const base = baseSong(baseId);
  if (!base) return undefined;
  if (tier !== undefined) return tutorTiers(base)[tier - 1]?.def;
  if (pattern !== undefined) {
    if (!base.chords || !(pattern in PATTERNS)) return undefined;
    const p = pattern as PatternId;
    return { ...base, id: `${baseId}~${p}`, subtitle: PATTERNS[p].name, lh: arrangeLeftHand(base, p), plan: 'accomp', looseLeft: true };
  }
  return base;
}
