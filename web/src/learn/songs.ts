// Thư viện bài hát cho người mới (giai điệu phạm vi công cộng), viết bằng DSL gọn rồi dựng thành MusicXML để mở như một
// bài thường (bản nhạc, bàn tay ảo, Chờ phím, Luyện tập…).
//
// DSL: các token cách nhau bằng khoảng trắng, `|` ngăn ô nhịp (được kiểm tra đủ phách).
//   Nốt  : <chữ A–G><# | b>?<quãng tám><trường độ><.>?<@ngón>?   ví dụ  E4q  F#5e  Bb3h.  C4w@1
//   Lặng : r<trường độ><.>?                                    ví dụ  rq  rh.
//   Trường độ: w = tròn, h = trắng, q = đen, e = móc đơn, s = móc kép; `.` = chấm dôi.
import type { MsgKey } from '../i18n';

export interface SongDef {
  id: string;
  title: MsgKey;
  origin: MsgKey;
  /** BPM (phách đen). */
  tempo: number;
  meter: [number, number];
  /** Số dấu thăng (+) / giáng (−) của hoá biểu. */
  fifths?: number;
  /** Tay phải (khuông trên). */
  rh: string;
  /** Tay trái (khuông dưới) — có thì bài là hai tay. */
  lh?: string;
}

const DIV = 4; // divisions mỗi phách đen
const DUR: Record<string, [number, string]> = { w: [16, 'whole'], h: [8, 'half'], q: [4, 'quarter'], e: [2, 'eighth'], s: [1, '16th'] };
const NOTE_RE = /^([A-G])(#|b)?(\d)([whqes])(\.)?(?:@([1-5]))?$/;
const REST_RE = /^r([whqes])(\.)?$/;
const SHARP_ORDER = 'FCGDAEB';

interface Ev {
  rest: boolean;
  step?: string;
  alter?: number;
  octave?: number;
  dur: number;
  type: string;
  dot: boolean;
  finger?: number;
  /** Vị trí trong ô (divisions). */
  pos: number;
  beam?: 'begin' | 'continue' | 'end';
}

/** Đọc một bè: mảng ô nhịp, mỗi ô là các sự kiện; báo lỗi nếu token sai / ô không đủ phách. */
export function parseVoice(src: string, meter: [number, number]): Ev[][] {
  const measureDur = (meter[0] * DIV * 4) / meter[1];
  const bars = src
    .split('|')
    .map((b) => b.trim())
    .filter(Boolean);
  return bars.map((bar, bi) => {
    let pos = 0;
    const evs: Ev[] = bar.split(/\s+/).map((tok) => {
      const n = NOTE_RE.exec(tok);
      const r = n ? null : REST_RE.exec(tok);
      if (!n && !r) throw new Error(`Token sai "${tok}" ở ô ${bi + 1}`);
      const [base, type] = DUR[(n ? n[4] : r![1])];
      const dot = !!(n ? n[5] : r![2]);
      const dur = dot ? base * 1.5 : base;
      const ev: Ev = n
        ? { rest: false, step: n[1], alter: n[2] === '#' ? 1 : n[2] === 'b' ? -1 : 0, octave: Number(n[3]), dur, type, dot, finger: n[6] ? Number(n[6]) : undefined, pos }
        : { rest: true, dur, type, dot, pos };
      pos += dur;
      return ev;
    });
    if (pos !== measureDur) throw new Error(`Ô ${bi + 1} có ${pos / DIV} phách, cần ${measureDur / DIV}`);
    beam(evs);
    return evs;
  });
}

/** Nối móc các nốt móc đơn / kép liền nhau trong cùng một phách đen. */
function beam(evs: Ev[]): void {
  let group: Ev[] = [];
  const flush = () => {
    if (group.length >= 2) group.forEach((e, i) => (e.beam = i === 0 ? 'begin' : i === group.length - 1 ? 'end' : 'continue'));
    group = [];
  };
  for (const e of evs) {
    const short = !e.rest && !e.dot && (e.type === 'eighth' || e.type === '16th');
    if (!short || (group.length && Math.floor(e.pos / DIV) !== Math.floor(group[0].pos / DIV))) flush();
    if (short) group.push(e);
  }
  flush();
}

/** Dấu hoá của hoá biểu cho từng chữ (F → +1 khi có 1 thăng…). */
function keyAlters(fifths: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (let i = 0; i < Math.abs(fifths); i++) {
    const letter = fifths > 0 ? SHARP_ORDER[i] : SHARP_ORDER[6 - i];
    out[letter] = fifths > 0 ? 1 : -1;
  }
  return out;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function noteXml(e: Ev, staff: number, voice: number, key: Record<string, number>): string {
  const head = `<duration>${e.dur}</duration><voice>${voice}</voice><type>${e.type}</type>${e.dot ? '<dot/>' : ''}`;
  if (e.rest) return `<note><rest/>${head}<staff>${staff}</staff></note>`;
  const alter = e.alter ? `<alter>${e.alter}</alter>` : '';
  const acc = (e.alter ?? 0) !== (key[e.step!] ?? 0) ? `<accidental>${e.alter === 1 ? 'sharp' : e.alter === -1 ? 'flat' : 'natural'}</accidental>` : '';
  const bm = e.beam ? `<beam number="1">${e.beam}</beam>` : '';
  const fing = e.finger ? `<notations><technical><fingering>${e.finger}</fingering></technical></notations>` : '';
  return `<note><pitch><step>${e.step}</step>${alter}<octave>${e.octave}</octave></pitch>${head}${acc}<staff>${staff}</staff>${bm}${fing}</note>`;
}

/** MusicXML của bài: một part piano, 1 khuông (tay phải) hoặc 2 khuông (tay phải / tay trái). */
export function songXml(def: SongDef, title: string): string {
  const rh = parseVoice(def.rh, def.meter);
  const lh = def.lh ? parseVoice(def.lh, def.meter) : null;
  if (lh && lh.length !== rh.length) throw new Error(`Hai tay khác số ô (${rh.length} / ${lh.length})`);
  const fifths = def.fifths ?? 0;
  const key = keyAlters(fifths);
  const measureDur = (def.meter[0] * DIV * 4) / def.meter[1];
  const measures = rh
    .map((bar, i) => {
      let attrs = '';
      if (i === 0) {
        const clefs = `<clef number="1"><sign>G</sign><line>2</line></clef>${lh ? '<clef number="2"><sign>F</sign><line>4</line></clef>' : ''}`;
        attrs =
          `<attributes><divisions>${DIV}</divisions><key><fifths>${fifths}</fifths></key>` +
          `<time><beats>${def.meter[0]}</beats><beat-type>${def.meter[1]}</beat-type></time>${lh ? '<staves>2</staves>' : ''}${clefs}</attributes>` +
          `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${def.tempo}</per-minute></metronome></direction-type><sound tempo="${def.tempo}"/></direction>`;
      }
      const right = bar.map((e) => noteXml(e, 1, 1, key)).join('');
      const left = lh ? `<backup><duration>${measureDur}</duration></backup>${lh[i].map((e) => noteXml(e, 2, 5, key)).join('')}` : '';
      const end = i === rh.length - 1 ? '<barline location="right"><bar-style>light-heavy</bar-style></barline>' : '';
      return `<measure number="${i + 1}">${attrs}${right}${left}${end}</measure>`;
    })
    .join('');
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="3.1"><work><work-title>${esc(title)}</work-title></work>` +
    `<part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">${measures}</part></score-partwise>`
  );
}

// ---------------------------------------------------------------- thư viện

const ODE_RH =
  'E4q@3 E4q F4q@4 G4q@5 | G4q F4q@4 E4q@3 D4q@2 | C4q@1 C4q D4q@2 E4q@3 | E4q.@3 D4e@2 D4h | ' +
  'E4q@3 E4q F4q@4 G4q@5 | G4q F4q@4 E4q@3 D4q@2 | C4q@1 C4q D4q@2 E4q@3 | D4q.@2 C4e@1 C4h';
const TWINKLE_RH =
  'C4q C4q G4q G4q | A4q A4q G4h | F4q F4q E4q E4q | D4q D4q C4h | G4q G4q F4q F4q | E4q E4q D4h | ' +
  'G4q G4q F4q F4q | E4q E4q D4h | C4q C4q G4q G4q | A4q A4q G4h | F4q F4q E4q E4q | D4q D4q C4h';

export const SONGS: SongDef[] = [
  {
    id: 'mary',
    title: 'Chú cừu của Mary',
    origin: 'Dân ca Mỹ',
    tempo: 96,
    meter: [4, 4],
    rh:
      'E4q@3 D4q@2 C4q@1 D4q@2 | E4q@3 E4q E4h | D4q@2 D4q D4h | E4q@3 G4q@5 G4h | ' +
      'E4q@3 D4q@2 C4q@1 D4q@2 | E4q@3 E4q E4q E4q | D4q@2 D4q E4q@3 D4q@2 | C4w@1',
  },
  { id: 'ode-rh', title: 'Khúc hoan ca (tay phải)', origin: 'Beethoven, Giao hưởng số 9', tempo: 96, meter: [4, 4], rh: ODE_RH },
  {
    id: 'frere',
    title: 'Kìa con bướm vàng',
    origin: 'Dân ca Pháp (Frère Jacques)',
    tempo: 100,
    meter: [4, 4],
    // Giọng Sol trưởng: mọi nốt từ Rê4 trở lên (giọng Đô xuống Sol3, piano-core tách nốt thấp sang tay trái).
    fifths: 1,
    rh:
      'G4q A4q B4q G4q | G4q A4q B4q G4q | B4q C5q D5h | B4q C5q D5h | ' +
      'D5e E5e D5e C5e B4q G4q | D5e E5e D5e C5e B4q G4q | G4q D4q G4h | G4q D4q G4h',
  },
  {
    id: 'au-clair',
    title: 'Dưới ánh trăng',
    origin: 'Dân ca Pháp (Au clair de la lune)',
    tempo: 92,
    meter: [4, 4],
    rh:
      'C4q C4q C4q D4q | E4h D4h | C4q E4q D4q D4q | C4w | C4q C4q C4q D4q | E4h D4h | C4q E4q D4q D4q | C4w | ' +
      'D4q D4q D4q D4q | A3h A3h | D4q C4q B3q A3q | G3w | C4q C4q C4q D4q | E4h D4h | C4q E4q D4q D4q | C4w',
  },
  { id: 'twinkle', title: 'Ngôi sao lấp lánh', origin: 'Dân ca Pháp (Ah! vous dirai-je, maman)', tempo: 100, meter: [4, 4], rh: TWINKLE_RH },
  {
    id: 'jingle',
    title: 'Jingle Bells (điệp khúc)',
    origin: 'James Lord Pierpont, 1857',
    tempo: 112,
    meter: [4, 4],
    rh:
      'E4q E4q E4h | E4q E4q E4h | E4q G4q C4q. D4e | E4w | F4q F4q F4q. F4e | F4q E4q E4q E4e E4e | E4q D4q D4q E4q | D4h G4h | ' +
      'E4q E4q E4h | E4q E4q E4h | E4q G4q C4q. D4e | E4w | F4q F4q F4q F4q | F4q E4q E4q E4e E4e | G4q G4q F4q D4q | C4w',
  },
  {
    id: 'ode-both',
    title: 'Khúc hoan ca (hai tay)',
    origin: 'Beethoven, Giao hưởng số 9',
    tempo: 88,
    meter: [4, 4],
    rh: ODE_RH,
    lh: 'C3w@5 | G3w@1 | C3w@5 | G3w@1 | C3w@5 | G3w@1 | C3w@5 | G3h@1 C3h@5',
  },
  {
    id: 'twinkle-both',
    title: 'Ngôi sao lấp lánh (hai tay)',
    origin: 'Dân ca Pháp (Ah! vous dirai-je, maman)',
    tempo: 92,
    meter: [4, 4],
    rh: TWINKLE_RH,
    lh: 'C3w | F3h C3h | F3h C3h | G3h C3h | C3h G3h | C3h G3h | C3h G3h | C3h G3h | C3w | F3h C3h | F3h C3h | G3h C3h',
  },
  {
    id: 'minuet',
    title: 'Minuet Sol trưởng',
    origin: 'Christian Petzold (sổ tay Anna Magdalena Bach)',
    tempo: 100,
    meter: [3, 4],
    fifths: 1,
    rh:
      'D5q G4e A4e B4e C5e | D5q G4q G4q | E5q C5e D5e E5e F#5e | G5q G4q G4q | ' +
      'C5q D5e C5e B4e A4e | B4q C5e B4e A4e G4e | F#4q G4e A4e B4e G4e | A4h.',
  },
];

export const SONG_PREFIX = 'song:';
export const isSongStep = (id: string): boolean => id.startsWith(SONG_PREFIX);
export const songById = (id: string): SongDef | undefined => SONGS.find((s) => s.id === id || SONG_PREFIX + s.id === id);
