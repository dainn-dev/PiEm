// Dựng bản phát hành từ nguồn: mục lục công khai + các gói thân bài (mỗi chương một gói, mỗi bài hát một gói).
// Thuần (không I/O); hàm băm truyền vào để chạy được cả trong Node (scripts/cms.mjs) lẫn test.
import { songLengthOf } from './songLength';
import { CONTENT_FORMAT, songPackId, unitPackId, type Catalog, type CatSong, type Pack, type PackInfo, type Release, type Source, type SrcSong } from './schema';

/** Bài hát thuộc gói Pro: cờ pro hoặc không ở mức Cơ bản. */
export const songIsPro = (s: Pick<SrcSong, 'pro' | 'level'>): boolean => !!s.pro || s.level !== 'basic';

/** Các hợp âm dùng trong bài, theo thứ tự gặp, không lặp. */
export function chordSymbolsOf(chords: string | undefined): string[] {
  if (!chords) return [];
  return [...new Set(chords.split(/[|\s]+/).filter((c) => c && c !== '-'))];
}

/** JSON ổn định (khoá sắp xếp) để băm. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

export function buildRelease(src: Source, hash: (text: string) => string, built = new Date().toISOString()): Release {
  const packs: Pack[] = [];
  const pro = new Map<string, boolean>();

  const courses = src.courses.map((c) => ({
    id: c.id,
    title: c.title,
    tagline: c.tagline,
    description: c.description,
    sequential: c.sequential,
    units: c.units.map((u) => {
      const packId = unitPackId(c.id, u.id);
      const pack: Pack = { id: packId, lessons: {} };
      for (const ls of u.lessons) {
        pack.lessons![ls.id] = { theory: ls.theory, tip: ls.tip, notes: ls.activities.map((a) => a.note ?? null) };
      }
      packs.push(pack);
      pro.set(packId, !!u.pro);
      return {
        id: u.id,
        title: u.title,
        goal: u.goal,
        outcome: u.outcome,
        ...(u.pro ? { pro: true } : {}),
        lessons: u.lessons.map((ls) => ({
          id: ls.id,
          title: ls.title,
          summary: ls.summary,
          minutes: ls.minutes,
          objectives: ls.objectives,
          skill: ls.skill,
          activities: ls.activities.map((a) => ({ step: a.step, ...(a.mode ? { mode: a.mode } : {}), ...(a.optional ? { optional: true } : {}) })),
          pack: packId,
        })),
      };
    }),
  }));

  const songs: CatSong[] = [...src.songs]
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.id.localeCompare(b.id))
    .map((s, i) => {
      const packId = songPackId(s.id);
      packs.push({ id: packId, songs: { [s.id]: { rh: s.rh, ...(s.lh ? { lh: s.lh } : {}), ...(s.chords ? { chords: s.chords } : {}), ...(s.lyrics ? { lyrics: s.lyrics } : {}) } } });
      const isPro = songIsPro(s);
      pro.set(packId, isPro);
      const len = songLengthOf(s.rh, s.meter, s.tempo);
      return {
        id: s.id,
        sort: s.sort ?? (i + 1) * 10,
        title: s.title,
        origin: s.origin,
        genre: s.genre,
        level: s.level,
        tempo: s.tempo,
        meter: s.meter,
        ...(s.fifths ? { fifths: s.fifths } : {}),
        ...(s.pattern ? { pattern: s.pattern } : {}),
        pro: isPro,
        hasLh: !!s.lh,
        chordSymbols: chordSymbolsOf(s.chords),
        bars: len.bars,
        seconds: len.seconds,
        pack: packId,
      };
    });

  const infos: PackInfo[] = packs.map((p) => {
    const text = stableJson(p);
    return { id: p.id, sha: hash(text).slice(0, 16), size: text.length, pro: pro.get(p.id) ?? false };
  });
  const body = { format: CONTENT_FORMAT, courses, songs, packs: infos };
  const catalog: Catalog = { ...body, version: hash(stableJson(body)).slice(0, 16), built };
  return { catalog, packs };
}

/** Phần đóng vào app: mục lục + gói miễn phí. */
export function freeBundle(rel: Release): Release {
  const free = new Set(rel.catalog.packs.filter((p) => !p.pro).map((p) => p.id));
  return { catalog: rel.catalog, packs: rel.packs.filter((p) => free.has(p.id)) };
}
