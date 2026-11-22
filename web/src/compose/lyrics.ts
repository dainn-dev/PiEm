// Gõ lời cho một bè: chuỗi → âm tiết gán lần lượt vào các nốt (nốt cao nhất của mỗi thời điểm), và chiều ngược
// (lời đã gán → chuỗi để sửa). Quy ước gõ (như MuseScore):
// - dấu cách: sang nốt kế (từ mới, syllabic 'single' hoặc kết thúc từ nhiều âm tiết);
// - '-': tách âm tiết trong một từ ("hap-py" → begin / end; "a-b-c" → begin / middle / end); "a--b" = bỏ trống một nốt
//   giữa hai âm tiết; từ kết thúc bằng '-' thì từ sau là phần tiếp theo ("hap- py");
// - '_': kéo dài (melisma) — mỗi '_' giữ thêm một nốt không lời, âm tiết trước được đánh `extend` ("la__" = la + 2 nốt).
// Tiếng Việt mỗi chữ một âm tiết → chỉ cần dấu cách.

import { setLyrics, type Command } from './commands';
import { findPart } from './model';
import type { CNote, Composition, Lyric, Part, Syllabic } from './types';

export type LyricToken = { kind: 'syl'; text: string; syllabic: Syllabic; extend: boolean } | { kind: 'skip' };

type Syl = Extract<LyricToken, { kind: 'syl' }>;

/** Tách chuỗi lời thành các token, mỗi token ứng với một nốt. */
export function parseLyrics(text: string): LyricToken[] {
  const out: LyricToken[] = [];
  let lastSyl: Syl | null = null;
  /** Từ trước kết thúc bằng '-' → âm tiết đầu của từ này là phần tiếp theo. */
  let continuing = false;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const endsWithHyphen = word.endsWith('-');
    const segs = (endsWithHyphen ? word.slice(0, -1) : word).split('-');
    const syls: Syl[] = [];
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i];
      if (seg === '' && i > 0) {
        // "a--b": bỏ trống một nốt trong từ.
        out.push({ kind: 'skip' });
        continue;
      }
      const m = /^(.*?)(_*)$/.exec(seg)!;
      const under = m[2].length;
      if (m[1]) {
        const tok: Syl = { kind: 'syl', text: m[1], syllabic: 'single', extend: under > 0 };
        syls.push(tok);
        out.push(tok);
        lastSyl = tok;
      } else if (under && lastSyl) lastSyl.extend = true; // "_" đứng riêng: kéo dài âm tiết trước
      for (let k = 0; k < under; k++) out.push({ kind: 'skip' });
    }
    // syllabic theo vị trí trong từ (tính cả phần tiếp của từ trước và việc từ này còn tiếp).
    for (let k = 0; k < syls.length; k++) {
      const first = k === 0 && !continuing;
      const last = k === syls.length - 1 && !endsWithHyphen;
      syls[k].syllabic = first && last ? 'single' : first ? 'begin' : last ? 'end' : 'middle';
    }
    continuing = syls.length ? endsWithHyphen : continuing || endsWithHyphen;
  }
  return out;
}

/**
 * Các nốt nhận lời: nốt cao nhất của mỗi thời điểm bắt đầu trong bè, từ nốt `fromNoteId` (mặc định từ đầu) trở đi.
 * Bè 2 khuông: chỉ các nốt cùng khuông với nốt bắt đầu (hoặc `staff`).
 */
export function lyricTargets(part: Part, fromNoteId?: string | null, staff?: 1 | 2): CNote[] {
  const start = fromNoteId ? part.notes.find((n) => n.id === fromNoteId) : undefined;
  const st = staff ?? (part.staves === 2 ? (start?.staff ?? 1) : undefined);
  const fromTick = start?.tick ?? -Infinity;
  const byTick = new Map<number, CNote>();
  for (const n of part.notes) {
    if (n.tick < fromTick || (st !== undefined && n.staff !== st)) continue;
    const cur = byTick.get(n.tick);
    if (!cur || n.midi > cur.midi) byTick.set(n.tick, n);
  }
  return [...byTick.values()].sort((a, b) => a.tick - b.tick);
}

export interface LyricApply {
  command: Command | null;
  /** Số nốt đã dùng. */
  consumed: number;
  /** Nốt kế tiếp sau phần đã gán (để con trỏ gõ lời nhảy tới), null nếu hết. */
  nextNoteId: string | null;
}

/**
 * Gán chuỗi lời vào bè từ nốt `fromNoteId`, dòng lời `line` (0 = lời 1). `clearRest`: xoá lời dòng đó ở các nốt sau
 * phần đã gán (khi sửa lại cả dòng lấy từ lyricsToText).
 */
export function applyLyrics(
  c: Composition,
  partId: string,
  fromNoteId: string | null,
  text: string,
  opts: { line?: number; clearRest?: boolean; staff?: 1 | 2 } = {},
): LyricApply {
  const part = findPart(c, partId);
  if (!part) return { command: null, consumed: 0, nextNoteId: null };
  const line = opts.line ?? 0;
  const targets = lyricTargets(part, fromNoteId, opts.staff);
  const tokens = parseLyrics(text);
  const entries: { id: string; lyric: Lyric | null }[] = [];
  const count = Math.min(tokens.length, targets.length);
  for (let i = 0; i < count; i++) {
    const tok = tokens[i];
    const lyric: Lyric | null =
      tok.kind === 'syl' ? { text: tok.text, syllabic: tok.syllabic, ...(tok.extend ? { extend: true } : {}) } : null;
    entries.push({ id: targets[i].id, lyric });
  }
  if (opts.clearRest) for (let i = count; i < targets.length; i++) if (targets[i].lyrics?.[line]) entries.push({ id: targets[i].id, lyric: null });
  return {
    command: entries.length ? setLyrics(c, partId, entries, line) : null,
    consumed: count,
    nextNoteId: targets[count]?.id ?? null,
  };
}

/** Chiều ngược: lời dòng `line` của các nốt nhận lời (từ `fromNoteId`) → chuỗi gõ được, parseLyrics(chuỗi) ra lại như cũ. */
export function lyricsToText(part: Part, line = 0, fromNoteId?: string | null, staff?: 1 | 2): string {
  const targets = lyricTargets(part, fromNoteId, staff);
  // Bỏ các nốt không lời ở cuối.
  let last = targets.length - 1;
  while (last >= 0 && !targets[last].lyrics?.[line]) last--;
  let out = '';
  /** Đang trong từ nhiều âm tiết (âm tiết trước là begin / middle). */
  let inWord = false;
  for (let i = 0; i <= last; i++) {
    const l = targets[i].lyrics?.[line] ?? null;
    if (!l) {
      // Trong từ: thêm '-' = bỏ trống một nốt; ngoài từ: '_' dính sau âm tiết = giữ thêm một nốt.
      out += inWord ? '-' : '_';
      continue;
    }
    if (out && !inWord) out += ' ';
    out += l.text;
    inWord = l.syllabic === 'begin' || l.syllabic === 'middle';
    if (inWord) out += '-';
  }
  // '-' cuối do từ chưa kết thúc (dữ liệu dở) giữ nguyên để không mất thông tin.
  return out;
}
