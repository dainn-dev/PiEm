// Thông tin hiển thị của một bước: mức bài tập (levels.ts) hoặc bài hát (id "song:…", kể cả bản đệm "~kiểu" và tầng
// Tutor "#n"). Bài hát lấy từ mục lục nên hiện được cả khi chưa tải gói nốt nhạc.
import type { MsgKey } from '../i18n';
import { PATTERNS, tierName, tierOutline } from './arrange';
import { levelById, LEVELS, type Category } from './levels';
import { isSongStep, parseSongId, songMeta } from './songs';
import type { PatternId } from '../content/schema';
import type { Text } from './text';

export type StepKind = Category | 'song';

export interface StepInfo {
  id: string;
  title: Text;
  /** Bản biến thể của bài hát (kiểu đệm, tầng Tutor). */
  subtitle?: MsgKey;
  hint: Text;
  kind: StepKind;
}

export function stepInfo(id: string): StepInfo {
  if (isSongStep(id)) {
    const meta = songMeta(id);
    if (meta) {
      const { pattern, tier } = parseSongId(id);
      let subtitle: MsgKey | undefined;
      if (pattern && pattern in PATTERNS) subtitle = PATTERNS[pattern as PatternId].name;
      if (tier !== undefined) {
        const t = tierOutline(meta)[tier - 1];
        if (t) subtitle = tierName(t.kind);
      }
      return { id, title: meta.title, subtitle, hint: meta.origin, kind: 'song' };
    }
  }
  const l = LEVELS.find((x) => x.id === id) ?? levelById(id);
  return { id, title: l.title, hint: l.hint, kind: l.category };
}
