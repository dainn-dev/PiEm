// SEO lúc build: dữ liệu trang bài hát + sitemap.xml + robots.txt, lấy từ mục lục nội dung đã dựng
// (src/content/bundled.json — `node scripts/cms.mjs build` / `release` ghi lại mỗi khi content/ đổi), nên bài hát mới
// tự có trang /bai-hat/<mã> và nằm trong sitemap ở lần build sau.
//
// - Module ảo `virtual:piem-seo`: chỉ phần CÔNG KHAI của mục lục (tên, nguồn gốc, mức, hợp âm, thời lượng, bài học có
//   dùng bài) — không bao giờ có nốt nhạc / lời / thân bài Pro. Landing nạp module này, không nạp cả bundled.json.
// - `sitemap.xml`, `robots.txt` phát vào thư mục build (dist/).
import type { Plugin } from 'vite';
import bundled from './src/content/bundled.json';
import type { Catalog } from './src/content/schema';
import { SITE_URL, SITEMAP_PATHS, SONGS_PATH, type SeoCourse, type SeoSong, type SeoSongLesson } from './src/landing/routes';

const VIRTUAL = 'virtual:piem-seo';
const RESOLVED = '\0' + VIRTUAL;

const catalog = (bundled as unknown as { catalog: Catalog }).catalog;

/** Bài hát có trang riêng: mọi bài trừ bài tập đệm tự soạn (thể loại "exercise"). */
function seoSongs(): SeoSong[] {
  const lessonsOf = new Map<string, SeoSongLesson[]>();
  for (const c of catalog.courses)
    for (const u of c.units)
      for (const l of u.lessons) {
        const ids = new Set(l.activities.map((a) => /^song:([a-z0-9-]+)/.exec(a.step)?.[1]).filter((x): x is string => !!x));
        for (const id of ids) {
          const list = lessonsOf.get(id) ?? [];
          list.push({ course: c.title, unit: u.title, lesson: l.title, pro: !!u.pro });
          lessonsOf.set(id, list);
        }
      }
  return [...catalog.songs]
    .filter((s) => s.genre !== 'exercise')
    .sort((a, b) => a.sort - b.sort)
    .map((s) => ({
      id: s.id,
      title: s.title,
      origin: s.origin,
      genre: s.genre,
      level: s.level,
      pro: s.pro,
      hasLh: s.hasLh,
      chords: s.chordSymbols,
      tempo: s.tempo,
      meter: s.meter,
      seconds: s.seconds,
      lessons: lessonsOf.get(s.id) ?? [],
    }));
}

function seoCourses(): SeoCourse[] {
  return catalog.courses.map((c) => ({
    id: c.id,
    title: c.title,
    tagline: c.tagline,
    units: c.units.map((u) => ({ title: u.title, goal: u.goal, lessons: u.lessons.length, pro: !!u.pro })),
  }));
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function sitemap(songs: SeoSong[]): string {
  const day = catalog.built.slice(0, 10);
  const urls = [
    ...SITEMAP_PATHS.map((p) => `  <url><loc>${esc(SITE_URL + p)}</loc></url>`),
    ...songs.map((s) => `  <url><loc>${esc(`${SITE_URL}${SONGS_PATH}/${s.id}`)}</loc><lastmod>${day}</lastmod></url>`),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

// /s/<mã> (link chia sẻ) đã có X-Robots-Tag noindex trong nginx — không chặn ở đây để máy tìm kiếm đọc được header đó.
const ROBOTS = `User-agent: *\nAllow: /\nDisallow: /account/reset\n\nSitemap: ${SITE_URL}/sitemap.xml\n`;

export function seoPlugin(): Plugin {
  const songs = seoSongs();
  return {
    name: 'piem-seo',
    resolveId(id) {
      return id === VIRTUAL ? RESOLVED : null;
    },
    load(id) {
      if (id !== RESOLVED) return null;
      return [
        `export const SEO_SONGS = ${JSON.stringify(songs)};`,
        `export const SEO_COURSES = ${JSON.stringify(seoCourses())};`,
      ].join('\n');
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap(songs) });
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: ROBOTS });
    },
  };
}
