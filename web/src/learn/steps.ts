// Thông tin hiển thị của một bước lộ trình: mức bài tập (levels.ts) hoặc bài hát (songs.ts, id "song:…").
import type { MsgKey } from '../i18n';
import { levelById, LEVELS, type Category } from './levels';
import { isSongStep, songById } from './songs';

export type StepKind = Category | 'song';

export interface StepInfo {
  id: string;
  title: MsgKey;
  hint: MsgKey;
  kind: StepKind;
}

export function stepInfo(id: string): StepInfo {
  if (isSongStep(id)) {
    const s = songById(id);
    if (s) return { id, title: s.title, hint: s.origin, kind: 'song' };
  }
  const l = LEVELS.find((x) => x.id === id) ?? levelById(id);
  return { id, title: l.title, hint: l.hint, kind: l.category };
}
