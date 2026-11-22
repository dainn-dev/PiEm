// Kiểm tra nội dung trước khi phát hành (scripts/cms.mjs validate / publish) — bằng chính bộ máy của app, để bài do giáo
// viên soạn trong Strapi không làm hỏng app: bài hát đọc được và đủ phách, hợp âm hợp lệ, sinh được mọi kiểu đệm hợp
// nhịp và mọi tầng Tutor; hoạt động trỏ tới bài tập / bài hát có thật; id không trùng; chữ không bỏ trống.
import { arrangeLeftHand, PATTERNS, tutorTiers, type PatternId } from '../learn/arrange';
import { parseChord } from '../learn/chords';
import { LEVELS } from '../learn/levels';
import { chordBars, isCompound, songXml, type SongDef } from '../learn/songDsl';
import { songIsPro } from './build';
import type { Source, SrcSong } from './schema';
import type { L } from '../learn/text';
import type { Diagram } from '../learn/courses';

export interface Issue {
  level: 'error' | 'warning';
  where: string;
  message: string;
}

const LESSON_ID = /^[a-z0-9][a-z0-9.-]*$/;
const SONG_ID = /^[a-z0-9][a-z0-9-]*$/;
const GENRES = ['kids', 'folk', 'classical', 'holiday', 'exercise'];
const LEVEL_NAMES = ['basic', 'elementary', 'intermediate'];

const songDef = (s: SrcSong): SongDef => ({ ...s, title: s.title, origin: s.origin });

/** Kiểu đệm hợp nhịp của bài. */
export function patternsForMeter(meter: [number, number]): PatternId[] {
  const m = isCompound(meter) ? 'compound' : `${meter[0]}/${meter[1]}`;
  return (Object.keys(PATTERNS) as PatternId[]).filter((p) => (PATTERNS[p].meters as string[]).includes(m));
}

export function validateSource(src: Source): Issue[] {
  const issues: Issue[] = [];
  const err = (where: string, message: string) => issues.push({ level: 'error', where, message });
  const warn = (where: string, message: string) => issues.push({ level: 'warning', where, message });
  const text = (where: string, x: L | undefined, required = true) => {
    if (!x || typeof x !== 'object') {
      if (required) err(where, 'thiếu chữ');
      return;
    }
    if (!x.vi?.trim()) err(where, 'thiếu tiếng Việt');
    if (!x.en?.trim()) warn(where, 'thiếu tiếng Anh (app sẽ hiện tiếng Việt)');
  };

  // ---- bài hát
  const songs = new Map<string, SrcSong>();
  for (const s of src.songs) {
    const w = `bài hát ${s.id}`;
    if (!SONG_ID.test(s.id ?? '')) err(w, 'id chỉ gồm chữ thường, số, dấu gạch ngang');
    if (songs.has(s.id)) err(w, 'id trùng');
    songs.set(s.id, s);
    text(`${w} · tên`, s.title);
    text(`${w} · nguồn gốc`, s.origin);
    if (!GENRES.includes(s.genre)) err(w, `thể loại "${s.genre}" không hợp lệ`);
    if (!LEVEL_NAMES.includes(s.level)) err(w, `mức "${s.level}" không hợp lệ`);
    if (!(s.tempo >= 30 && s.tempo <= 240)) err(w, `tốc độ ${s.tempo} ngoài khoảng 30–240`);
    if (!Array.isArray(s.meter) || s.meter.length !== 2 || ![2, 4, 8].includes(s.meter[1]) || !(s.meter[0] >= 1 && s.meter[0] <= 12)) {
      err(w, 'nhịp không hợp lệ');
      continue;
    }
    if (s.fifths !== undefined && !(Number.isInteger(s.fifths) && Math.abs(s.fifths) <= 7)) err(w, 'hoá biểu phải từ −7 tới 7');
    if (s.pattern && !(s.pattern in PATTERNS)) err(w, `kiểu đệm "${s.pattern}" không có`);
    const def = songDef(s);
    try {
      songXml(def, 'x');
    } catch (e) {
      err(w, `nốt nhạc: ${(e as Error).message}`);
      continue;
    }
    if (s.chords) {
      for (const bar of chordBars(s.chords, s.meter))
        for (const c of bar) {
          try {
            parseChord(c.symbol);
          } catch (e) {
            err(w, (e as Error).message);
          }
        }
      if (!s.lh) {
        for (const p of patternsForMeter(s.meter)) {
          try {
            songXml({ ...def, lh: arrangeLeftHand(def, p) }, 'x');
          } catch (e) {
            err(w, `kiểu đệm ${p}: ${(e as Error).message}`);
          }
        }
      }
    }
    for (const tier of tutorTiers(def)) {
      try {
        songXml(tier.def, 'x');
      } catch (e) {
        err(w, `tầng Tutor ${tier.n}: ${(e as Error).message}`);
      }
    }
  }

  // ---- khoá học
  const levelIds = new Set(LEVELS.map((l) => l.id));
  const lessonIds = new Set<string>();
  const unitIds = new Set<string>();
  const checkStep = (where: string, step: string, freeUnit: boolean) => {
    if (step.startsWith('song:')) {
      const raw = step.slice(5);
      const tier = /^(.+)#(\d)$/.exec(raw);
      const acc = /^(.+)~([a-z0-9-]+)$/.exec(raw);
      const base = tier?.[1] ?? acc?.[1] ?? raw;
      const s = songs.get(base);
      if (!s) return err(where, `bài hát "${base}" không có`);
      if (acc) {
        if (!s.chords) err(where, `bài "${base}" không có hợp âm để đệm`);
        else if (!patternsForMeter(s.meter).includes(acc[2] as PatternId)) err(where, `kiểu đệm "${acc[2]}" không hợp nhịp ${s.meter.join('/')}`);
      }
      if (tier && Number(tier[2]) > tutorTiers(songDef(s)).length) err(where, `bài "${base}" không có tầng ${tier[2]}`);
      if (freeUnit && songIsPro(s)) warn(where, `chương miễn phí dùng bài Pro "${base}" — người dùng miễn phí không học được`);
      return;
    }
    if (!levelIds.has(step)) err(where, `bài tập "${step}" không có`);
  };
  const checkDiagram = (where: string, d: Diagram) => {
    if (d.kind === 'keys') {
      if (!(d.from >= 21 && d.to <= 108 && d.from < d.to)) err(where, 'dải phím phải trong 21–108');
      for (const m of d.marks) if (m.midi < d.from - 2 || m.midi > d.to + 2) warn(where, `phím ${m.midi} nằm ngoài dải vẽ`);
    } else if (d.kind === 'chords') {
      for (const s of d.symbols) {
        try {
          parseChord(s);
        } catch (e) {
          err(where, (e as Error).message);
        }
      }
    } else if (d.kind === 'staff') {
      if (!d.notes.length) err(where, 'khuông không có nốt');
    } else if (d.kind === 'count') {
      if (!d.beats.length) err(where, 'ô đếm phách trống');
    } else {
      err(where, `loại sơ đồ không hỗ trợ`);
    }
  };

  for (const c of src.courses) {
    text(`khoá ${c.id} · tên`, c.title);
    for (const u of c.units) {
      const uw = `khoá ${c.id} › chương ${u.id}`;
      if (!LESSON_ID.test(u.id)) err(uw, 'id không hợp lệ');
      if (unitIds.has(`${c.id}.${u.id}`)) err(uw, 'id chương trùng');
      unitIds.add(`${c.id}.${u.id}`);
      text(`${uw} · tên`, u.title);
      text(`${uw} · mục tiêu`, u.goal);
      text(`${uw} · sau chương`, u.outcome);
      if (!u.lessons.length) warn(uw, 'chương chưa có bài');
      for (const ls of u.lessons) {
        const lw = `${uw} › bài ${ls.id}`;
        if (!LESSON_ID.test(ls.id ?? '')) err(lw, 'id chỉ gồm chữ thường, số, dấu chấm, gạch ngang');
        if (lessonIds.has(ls.id)) err(lw, 'id bài trùng (tiến độ học gắn theo id)');
        lessonIds.add(ls.id);
        text(`${lw} · tên`, ls.title);
        text(`${lw} · tóm tắt`, ls.summary);
        text(`${lw} · kỹ năng`, ls.skill);
        text(`${lw} · mẹo`, ls.tip, false);
        if (!(ls.minutes >= 1 && ls.minutes <= 60)) err(lw, 'thời lượng phải 1–60 phút');
        if (!ls.objectives?.length) err(lw, 'cần ít nhất một mục tiêu');
        ls.objectives?.forEach((o, i) => text(`${lw} · mục tiêu ${i + 1}`, o));
        if (!ls.theory?.length) warn(lw, 'chưa có thẻ lý thuyết');
        ls.theory?.forEach((card, i) => {
          text(`${lw} · lý thuyết ${i + 1} · tiêu đề`, card.title);
          text(`${lw} · lý thuyết ${i + 1} · nội dung`, card.body);
          if (card.diagram) checkDiagram(`${lw} · lý thuyết ${i + 1} · sơ đồ`, card.diagram);
        });
        const required = ls.activities?.filter((a) => !a.optional) ?? [];
        if (!required.length) err(lw, 'cần ít nhất một hoạt động bắt buộc');
        ls.activities?.forEach((a, i) => {
          checkStep(`${lw} · hoạt động ${i + 1}`, a.step, !u.pro);
          if (a.mode && a.mode !== 'practice' && a.mode !== 'challenge') err(`${lw} · hoạt động ${i + 1}`, `chế độ "${a.mode}" không có`);
          if (a.note) text(`${lw} · hoạt động ${i + 1} · lời dặn`, a.note);
        });
      }
    }
  }
  return issues;
}
