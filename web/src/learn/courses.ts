// Khoá học: Solo (đọc nốt → hai tay → nâng cao), Đệm hát (hợp âm → thế đảo → các điệu đệm), Luyện kỹ năng (từng nhóm bài
// tập, tự chọn). Mỗi bài học = mục tiêu đo được + vài thẻ lý thuyết (có hình phím / khuông) + 1–3 hoạt động có chấm điểm
// (mức bài tập của levels.ts hoặc bài hát "song:…") + kỹ năng đạt được. Xong bài khi mọi hoạt động bắt buộc đạt ≥ 80 %.
//
// Nội dung Solo / Đệm hát là dữ liệu (thư mục content/, soạn trong Strapi — xem scripts/cms.mjs), app đọc qua kho nội
// dung: mục lục luôn có, thân bài (lý thuyết, mẹo, lời dặn) chỉ có khi đã có gói (`lesson.theory === null` = chưa tải).
// Khoá Luyện kỹ năng sinh từ các mức bài tập của levels.ts (phần "máy" của app) nên vẫn nằm trong code.
//
// Thứ tự hoạt động của khoá Solo chính là lộ trình (path.ts lấy từ đây) — buổi tập hằng ngày, "bài đang học" và khoá / mở
// dùng chung một thứ tự.
import { contentStore } from '../content/store';
import type { CatCourse } from '../content/schema';
import { CATEGORIES, LEVELS, type Category } from './levels';
import { l, type L, type Text } from './text';
export type CourseId = 'solo' | 'accomp' | 'skills';

export type Tone = 'accent' | 'ok' | 'warn' | 'left' | 'right' | 'muted';

export interface KeyMark {
  midi: number;
  /** Chữ trên phím (số ngón, ký hiệu); bỏ trống + `name` = tên nốt theo cài đặt của người học. */
  label?: string;
  name?: boolean;
  tone?: Tone;
}

export type Diagram =
  | { kind: 'keys'; from: number; to: number; marks: KeyMark[] }
  | { kind: 'staff'; clef: 'treble' | 'bass'; notes: number[] }
  | { kind: 'chords'; symbols: string[] }
  | { kind: 'count'; beats: string[]; accents?: number[] };

export interface TheoryCard {
  title: L;
  body: L;
  diagram?: Diagram;
}

export interface Activity {
  /** Id mức bài tập (levels.ts) hoặc bài hát ("song:…", kể cả bản đệm "song:x~kiểu"). */
  step: string;
  mode?: 'practice' | 'challenge';
  /** Không bắt buộc để xong bài (thử thách thêm). */
  optional?: boolean;
  /** Lời dặn riêng cho hoạt động này. */
  note?: L;
}

export interface Lesson {
  id: string;
  title: Text;
  summary: Text;
  minutes: number;
  /** "Sau bài này bạn sẽ…" — mỗi dòng một việc làm được, kiểm chứng bằng hoạt động. */
  objectives: Text[];
  /** null = thân bài chưa tải (bài Pro chưa có quyền / chưa có mạng). */
  theory: TheoryCard[] | null;
  activities: Activity[];
  /** Kỹ năng mới (hiện khi xong bài, gom thành danh sách "Bạn đã làm được"). */
  skill: Text;
  tip?: L;
}

export interface Unit {
  id: string;
  title: L;
  goal: L;
  /** Sau chương này bạn có thể… */
  outcome: L;
  lessons: Lesson[];
  /** Thuộc gói Pro: máy chủ chỉ phát thân bài cho tài khoản có quyền. */
  pro?: boolean;
}

export interface Course {
  id: CourseId;
  title: L;
  tagline: L;
  description: L;
  /** Học theo thứ tự (bài sau mở khi xong bài trước). */
  sequential: boolean;
  units: Unit[];
}

const act = (step: string, note?: L): Activity => ({ step, note });

// ================================================================= LUYỆN KỸ NĂNG

const CATEGORY_THEORY: Record<Category, { body: L; why: L }> = {
  find: {
    body: l('Nhìn tên nốt → tìm phím. Dùng nhóm 2 và 3 phím đen làm mốc, đừng đếm từ đầu đàn.', 'See the note name → find the key. Use the groups of 2 and 3 black keys as landmarks instead of counting from the end.'),
    why: l('Tìm phím nhanh là nền của đọc nốt và chơi theo bản nhạc.', 'Finding keys fast is the foundation for reading and playing from sheet music.'),
  },
  finger: {
    body: l('Chơi theo số ngón hiện trên phím và trên bàn tay ảo. Giữ bàn tay khum, mỗi ngón nhấc rõ.', 'Follow the finger numbers on the keys and the virtual hand. Keep the hand curved; lift each finger clearly.'),
    why: l('Ngón đúng giúp chơi liền mạch và nhanh hơn mà không mỏi.', 'Correct fingering lets you play smoothly and faster without tiring.'),
  },
  read: {
    body: l('Nhìn nốt trên khuông → bấm phím. Sau khi đúng, app hiện tên và vị trí để nối hình ↔ phím.', 'See a note on the staff → press the key. After a correct answer the app shows the name and position to link picture ↔ key.'),
    why: l('Đọc nốt nhanh là chìa khoá để tự học bài mới.', 'Fast reading is the key to learning new pieces on your own.'),
  },
  rhythm: {
    body: l('App đếm vào 4 tiếng rồi bạn gõ phím bất kỳ đúng theo tiết tấu. Chấm lệch từng nốt theo mili-giây.', 'The app counts in four clicks, then you tap any key in rhythm. Each note is scored by how many milliseconds it’s off.'),
    why: l('Nhịp đúng quan trọng hơn nốt đúng — người nghe nhận ra sai nhịp ngay.', 'Good rhythm matters more than right notes — listeners notice a wrong rhythm instantly.'),
  },
  chord: {
    body: l('Bấm đủ các nốt của hợp âm (thế đảo, quãng tám nào cũng được) hoặc nốt cách nốt xanh một quãng.', 'Press all notes of a chord (any inversion or octave) or the note an interval away from the blue key.'),
    why: l('Hợp âm là nền của đệm hát và hiểu hoà âm.', 'Chords are the basis of accompaniment and understanding harmony.'),
  },
  sequence: {
    body: l('Chơi lần lượt nhiều nốt đúng thứ tự: chuỗi, gam đi lên / xuống.', 'Play several notes in order: runs, scales up and down.'),
    why: l('Gam và chuỗi xây dựng tốc độ và trí nhớ ngón tay.', 'Scales and runs build speed and finger memory.'),
  },
  ear: {
    body: l('Nghe app phát rồi tìm phím bằng tai. Phím xanh là nốt mốc.', 'Listen to the app, then find the key by ear. The blue key is the reference.'),
    why: l('Tai tốt giúp chơi theo nghe, tự sửa sai và đệm hát không cần bản nhạc.', 'A good ear lets you play by ear, catch your own mistakes and accompany without sheet music.'),
  },
};

const CATEGORY_TITLES: Record<Category, L> = {
  find: l('Tìm phím', 'Find the key'),
  finger: l('Luyện ngón', 'Finger work'),
  read: l('Đọc nốt', 'Note reading'),
  rhythm: l('Tiết tấu', 'Rhythm'),
  chord: l('Hợp âm & quãng', 'Chords & intervals'),
  sequence: l('Chuỗi & gam', 'Runs & scales'),
  ear: l('Luyện tai', 'Ear training'),
};

const SKILL_FREE: Category[] = ['find', 'finger'];

const SKILL_UNITS: Unit[] = CATEGORIES.map((c) => {
  const th = CATEGORY_THEORY[c.id];
  return {
    id: `skill-${c.id}`,
    title: CATEGORY_TITLES[c.id],
    goal: th.why,
    outcome: th.why,
    pro: !SKILL_FREE.includes(c.id),
    lessons: LEVELS.filter((lv) => lv.category === c.id).map(
      (lv): Lesson => ({
        id: `skill.${lv.id}`,
        title: lv.title,
        summary: lv.hint,
        minutes: Math.max(3, Math.round(lv.questions / 3)),
        objectives: [lv.hint],
        theory: [{ title: CATEGORY_TITLES[c.id], body: th.body }],
        activities: [act(lv.id), ...(c.id === 'rhythm' || c.id === 'ear' || lv.id.startsWith('finger-even') ? [] : [{ step: lv.id, mode: 'challenge' as const, optional: true }])],
        skill: lv.title,
      }),
    ),
  };
});

// ================================================================= danh mục

const SKILLS: Course = {
  id: 'skills',
  title: l('Luyện kỹ năng', 'Skill drills'),
  tagline: l('Bài tập ngắn, chọn tự do', 'Short drills, free choice'),
  description: l(
    'Bảy nhóm kỹ năng với độ khó tăng dần: tìm phím, luyện ngón, đọc nốt, tiết tấu, hợp âm, gam, luyện tai. Có thử thách 60 giây để phá kỷ lục.',
    'Seven skill groups of rising difficulty: finding keys, finger work, reading, rhythm, chords, scales and ear training — plus 60-second challenges to beat your record.',
  ),
  sequential: false,
  units: SKILL_UNITS,
};

/** Khoá học dựng từ mục lục + thân bài đã có. */
function fromCatalog(c: CatCourse): Course {
  return {
    id: c.id,
    title: c.title,
    tagline: c.tagline,
    description: c.description,
    sequential: c.sequential,
    units: c.units.map((u) => ({
      id: u.id,
      title: u.title,
      goal: u.goal,
      outcome: u.outcome,
      pro: u.pro,
      lessons: u.lessons.map((ls): Lesson => {
        const body = contentStore.lessonBody(ls);
        return {
          id: ls.id,
          title: ls.title,
          summary: ls.summary,
          minutes: ls.minutes,
          objectives: ls.objectives,
          skill: ls.skill,
          tip: body?.tip,
          theory: body ? body.theory : null,
          activities: ls.activities.map((a, i) => ({ ...a, note: body?.notes[i] ?? undefined })),
        };
      }),
    })),
  };
}

let cache: { version: number; courses: Course[] } | null = null;

/** Mọi khoá học (Solo, Đệm hát từ kho nội dung + Luyện kỹ năng); dựng lại khi kho đổi. */
export function courses(): Course[] {
  const v = contentStore.version;
  if (cache?.version !== v) cache = { version: v, courses: [...contentStore.catalog.courses.map(fromCatalog), SKILLS] };
  return cache.courses;
}

export const courseById = (id: CourseId): Course | undefined => courses().find((c) => c.id === id);

const LAST_COURSE_KEY = 'piem.library.course';

/** Khoá mở gần nhất trên máy này (mặc định Solo). */
export function lastCourse(): CourseId {
  try {
    const v = localStorage.getItem(LAST_COURSE_KEY);
    if (v === 'solo' || v === 'accomp' || v === 'skills') return v;
  } catch {
    // bỏ qua
  }
  return 'solo';
}

/** Ghi khoá vừa mở; trả về true nếu khác khoá trước (để lập lại buổi tập hôm nay). */
export function setLastCourse(id: CourseId): boolean {
  const changed = lastCourse() !== id;
  try {
    localStorage.setItem(LAST_COURSE_KEY, id);
  } catch {
    // bỏ qua
  }
  return changed;
}

export function findLesson(id: string): { course: Course; unit: Unit; lesson: Lesson; index: number } | null {
  for (const course of courses()) {
    let index = 0;
    for (const unit of course.units) {
      for (const lesson of unit.lessons) {
        if (lesson.id === id) return { course, unit, lesson, index };
        index++;
      }
    }
  }
  return null;
}

export const allLessons = (c: Course): Lesson[] => c.units.flatMap((u) => u.lessons);

export const requiredSteps = (lesson: Lesson): string[] => lesson.activities.filter((a) => !a.optional).map((a) => a.step);

/** Hoạt động bắt buộc của một chương Solo theo thứ tự (path.ts dựng lộ trình từ đây). */
export function soloUnitSteps(unitId: string): string[] {
  const unit = courseById('solo')?.units.find((u) => u.id === unitId);
  return [...new Set((unit?.lessons ?? []).flatMap(requiredSteps))];
}

/** Các chương của khoá Solo. */
export const soloUnits = (): Unit[] => courseById('solo')?.units ?? [];
