// Thư viện bài hát (giai điệu phạm vi công cộng + bài tập tự soạn), viết bằng DSL gọn rồi dựng thành MusicXML để mở như
// một bài thường (bản nhạc, bàn tay ảo, Chờ phím, Luyện tập…).
//
// DSL: các token cách nhau bằng khoảng trắng, `|` ngăn ô nhịp (được kiểm tra đủ phách).
//   Nốt    : <chữ A–G><# | b>?<quãng tám><trường độ><.>?<@ngón>?   ví dụ  E4q  F#5e  Bb3h.  C4w@1
//   Hợp âm : các nốt nối bằng `+`, chung trường độ; ngón theo thứ tự nốt   ví dụ  C3+E3+G3h@531
//   Lặng   : r<trường độ><.>?                                    ví dụ  rq  rh.
//   Trường độ: w = tròn, h = trắng, q = đen, e = móc đơn, s = móc kép; `.` = chấm dôi.
//
// Ký hiệu hợp âm (`chords`): một nhóm mỗi ô nhịp, ngăn bằng `|`, trong ô cách nhau bằng khoảng trắng (chia đều ô);
// `-` = ô không có hợp âm. Ví dụ "C | F C | G7 | C". Hợp âm hiện trên bản nhạc và là nguồn để `arrange.ts` sinh
// phần đệm tay trái (Đệm hát, các tầng của Tutor).
//
// Lời (`lyrics`): theo ô nhịp như `chords` (cùng số ô với giai điệu), trong ô mỗi âm tiết gắn vào một nốt tay phải (bỏ qua
// dấu lặng; hợp âm tính một nốt). Âm tiết kết thúc bằng `-` nối với âm tiết sau thành một từ ("Twin- kle"); `_` = nốt này
// không có lời (luyến nhiều nốt một âm tiết). Ô có ít âm tiết hơn nốt thì các nốt cuối ô không có lời; thừa âm tiết là lỗi.
// Chỉ dùng lời nguyên ngữ thuộc phạm vi công cộng (bản dịch lời Việt thường còn bản quyền).
import type { MsgKey } from '../i18n';
import type { CatSong, Genre, PatternId, SongLevel } from '../content/schema';
import type { Text } from './text';
import { parseChord } from './chords';

export type { Genre, SongLevel } from '../content/schema';
/** Cách học một bài: solo (tay phải → hai tay), đệm (tay trái, app phát giai điệu như người hát), tutor (đủ bước hai tay). */
export type SongPlan = 'solo' | 'accomp' | 'tutor';

/** Thông tin bài hát trong mục lục (luôn có, kể cả bài Pro chưa tải). */
export type SongMeta = CatSong;

/** Bài hát đủ để phát / học: thông tin + nốt nhạc (chỉ có khi đã có gói của bài). */
export interface SongDef {
  id: string;
  title: Text;
  /** Bản biến thể (kiểu đệm, tầng Tutor): hiện sau tên bài. */
  subtitle?: MsgKey;
  origin: Text;
  genre: Genre;
  level: SongLevel;
  /** BPM theo nốt đen (cả nhịp x/8). */
  tempo: number;
  meter: [number, number];
  /** Số dấu thăng (+) / giáng (−) của hoá biểu. */
  fifths?: number;
  /** Tay phải (khuông trên). */
  rh: string;
  /** Tay trái (khuông dưới) — có thì bài là hai tay. */
  lh?: string;
  /** Ký hiệu hợp âm theo ô nhịp. */
  chords?: string;
  /** Lời theo ô nhịp. */
  lyrics?: string;
  /** Kiểu đệm chính của bài (tầng 4 của Tutor, khoá Đệm hát). */
  pattern?: PatternId;
  plan?: SongPlan;
  /** Tay trái sinh từ hợp âm: chấm theo tên nốt (thế đảo nào cũng đúng). */
  looseLeft?: boolean;
  /** Thuộc gói Pro. */
  pro?: boolean;
}

const DIV = 4; // divisions mỗi phách đen
const DUR: Record<string, [number, string]> = { w: [16, 'whole'], h: [8, 'half'], q: [4, 'quarter'], e: [2, 'eighth'], s: [1, '16th'] };
const PITCH = '[A-G](?:#|b)?\\d';
const NOTE_RE = new RegExp(`^((?:${PITCH}\\+)*${PITCH})([whqes])(\\.)?(?:@([1-5]+))?$`);
const PITCH_RE = /^([A-G])(#|b)?(\d)$/;
const REST_RE = /^r([whqes])(\.)?$/;
const SHARP_ORDER = 'FCGDAEB';

interface Pitch {
  step: string;
  alter: number;
  octave: number;
  finger?: number;
}

interface Ev {
  rest: boolean;
  pitches: Pitch[];
  dur: number;
  type: string;
  dot: boolean;
  /** Vị trí trong ô (divisions). */
  pos: number;
  beam?: 'begin' | 'continue' | 'end';
}

/** Số divisions của một ô nhịp. */
export const measureDivisions = (meter: [number, number]): number => (meter[0] * DIV * 4) / meter[1];
/** Nhịp kép (6/8, 9/8, 12/8): phách là nốt đen chấm dôi. */
export const isCompound = (meter: [number, number]): boolean => meter[1] === 8 && meter[0] % 3 === 0 && meter[0] > 3;
/** Divisions của một phách (nhóm móc). */
export const beatDivisions = (meter: [number, number]): number => (isCompound(meter) ? 6 : meter[1] === 8 ? 2 : (DIV * 4) / meter[1]);

/** Đọc một bè: mảng ô nhịp, mỗi ô là các sự kiện; báo lỗi nếu token sai / ô không đủ phách. */
export function parseVoice(src: string, meter: [number, number]): Ev[][] {
  const measureDur = measureDivisions(meter);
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
      const [base, type] = DUR[n ? n[2] : r![1]];
      const dot = !!(n ? n[3] : r![2]);
      const dur = dot ? base * 1.5 : base;
      let pitches: Pitch[] = [];
      if (n) {
        const fingers = n[4] ?? '';
        pitches = n[1].split('+').map((p, i) => {
          const m = PITCH_RE.exec(p)!;
          return { step: m[1], alter: m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0, octave: Number(m[3]), finger: fingers[i] ? Number(fingers[i]) : undefined };
        });
      }
      const ev: Ev = { rest: !n, pitches, dur, type, dot, pos };
      pos += dur;
      return ev;
    });
    if (pos !== measureDur) throw new Error(`Ô ${bi + 1} có ${pos / DIV} phách, cần ${measureDur / DIV}`);
    beam(evs, beatDivisions(meter));
    return evs;
  });
}

/** Nối móc các nốt móc đơn / kép liền nhau trong cùng một phách. */
function beam(evs: Ev[], beat: number): void {
  let group: Ev[] = [];
  const flush = () => {
    if (group.length >= 2) group.forEach((e, i) => (e.beam = i === 0 ? 'begin' : i === group.length - 1 ? 'end' : 'continue'));
    group = [];
  };
  for (const e of evs) {
    const short = !e.rest && (e.type === 'eighth' || e.type === '16th');
    if (!short || (group.length && Math.floor(e.pos / beat) !== Math.floor(group[0].pos / beat))) flush();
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

/** Dấu hoá đang có hiệu lực trong ô (theo hoá biểu, rồi dấu hoá bất thường đã gặp). */
type BarAlters = Record<string, number>;

/** Một âm tiết của lời: chữ + vị trí trong từ (MusicXML `syllabic`). */
export interface Syllable {
  text: string;
  syllabic: 'single' | 'begin' | 'middle' | 'end';
}

/** Lời theo ô: `bars[i]` = âm tiết (hoặc null = không lời) cho từng nốt không phải dấu lặng của ô i. Kiểm số ô / số nốt. */
export function parseLyrics(src: string, rh: Ev[][]): (Syllable | null)[][] {
  const bars = src.split('|').map((b) => b.trim());
  while (bars.length && !bars[bars.length - 1]) bars.pop();
  if (bars.length !== rh.length) throw new Error(`Lời có ${bars.length} ô, giai điệu có ${rh.length} ô`);
  let open = false; // âm tiết trước kết thúc bằng "-" (từ chưa hết)
  return bars.map((bar, bi) => {
    const toks = bar.split(/\s+/).filter(Boolean);
    const notes = rh[bi].filter((e) => !e.rest).length;
    if (toks.length > notes) throw new Error(`Ô ${bi + 1}: lời có ${toks.length} âm tiết, chỉ có ${notes} nốt`);
    return toks.map((tok) => {
      if (tok === '_') return null;
      const cont = tok.length > 1 && tok.endsWith('-');
      const text = cont ? tok.slice(0, -1) : tok;
      const syllabic: Syllable['syllabic'] = open ? (cont ? 'middle' : 'end') : cont ? 'begin' : 'single';
      open = cont;
      return { text, syllabic };
    });
  });
}

function lyricXml(s: Syllable): string {
  return `<lyric number="1"><syllabic>${s.syllabic}</syllabic><text>${esc(s.text)}</text></lyric>`;
}

function noteXml(e: Ev, staff: number, voice: number, key: Record<string, number>, bar: BarAlters, lyric?: Syllable | null): string {
  const head = `<duration>${e.dur}</duration><voice>${voice}</voice><type>${e.type}</type>${e.dot ? '<dot/>' : ''}`;
  if (e.rest) return `<note><rest/>${head}<staff>${staff}</staff></note>`;
  return e.pitches
    .map((p, i) => {
      const k = `${p.step}${p.octave}`;
      const current = bar[k] ?? key[p.step] ?? 0;
      const acc = p.alter !== current ? `<accidental>${p.alter === 1 ? 'sharp' : p.alter === -1 ? 'flat' : 'natural'}</accidental>` : '';
      bar[k] = p.alter;
      const alter = p.alter ? `<alter>${p.alter}</alter>` : '';
      const bm = e.beam && i === 0 ? `<beam number="1">${e.beam}</beam>` : '';
      const fing = p.finger ? `<notations><technical><fingering>${p.finger}</fingering></technical></notations>` : '';
      const ly = lyric && i === 0 ? lyricXml(lyric) : '';
      return `<note>${i > 0 ? '<chord/>' : ''}<pitch><step>${p.step}</step>${alter}<octave>${p.octave}</octave></pitch>${head}${acc}<staff>${staff}</staff>${bm}${fing}${ly}</note>`;
    })
    .join('');
}

const KIND_XML: Record<string, [string, string]> = {
  '': ['major', ''],
  m: ['minor', 'm'],
  '7': ['dominant', '7'],
  maj7: ['major-seventh', 'maj7'],
  m7: ['minor-seventh', 'm7'],
  dim: ['diminished', 'dim'],
  aug: ['augmented', 'aug'],
  sus2: ['suspended-second', 'sus2'],
  sus4: ['suspended-fourth', 'sus4'],
  '6': ['major-sixth', '6'],
};

/** <harmony> của một ký hiệu hợp âm. */
function harmonyXml(symbol: string): string {
  const c = parseChord(symbol);
  const [kind, text] = KIND_XML[c.kind] ?? ['major', ''];
  const alter = (a: number) => (a ? `<root-alter>${a}</root-alter>` : '');
  const bass = c.bass ? `<bass><bass-step>${c.bass.step}</bass-step>${c.bass.alter ? `<bass-alter>${c.bass.alter}</bass-alter>` : ''}</bass>` : '';
  return `<harmony print-frame="no"><root><root-step>${c.root.step}</root-step>${alter(c.root.alter)}</root><kind text="${text}">${kind}</kind>${bass}</harmony>`;
}

/** Hợp âm của từng ô: [ký hiệu, vị trí (divisions)][] — chia đều ô. */
export function chordBars(chords: string, meter: [number, number]): { symbol: string; pos: number; dur: number }[][] {
  const total = measureDivisions(meter);
  const beat = beatDivisions(meter);
  return chords
    .split('|')
    .map((b) => b.trim())
    .map((bar) => {
      const syms = bar.split(/\s+/).filter(Boolean);
      if (syms.length === 0 || (syms.length === 1 && syms[0] === '-')) return [];
      // Chia theo phách, phần dư cho hợp âm đầu: 2 hợp âm trong ô 3/4 → 2 + 1 phách.
      const beats = Math.max(1, Math.round(total / beat));
      const n = Math.min(syms.length, beats);
      const base = Math.floor(beats / n);
      const extra = beats % n;
      let at = 0;
      return syms.slice(0, n).map((symbol, i) => {
        const len = (base + (i < extra ? 1 : 0)) * beat;
        const pos = at;
        at += len;
        return { symbol, pos, dur: i === n - 1 ? total - pos : len };
      }).filter((c) => c.symbol !== '-');
    });
}

/** MusicXML của bài: một part piano, 1 khuông (tay phải) hoặc 2 khuông (tay phải / tay trái), kèm ký hiệu hợp âm. */
export function songXml(def: SongDef, title: string): string {
  const rh = parseVoice(def.rh, def.meter);
  const lh = def.lh ? parseVoice(def.lh, def.meter) : null;
  if (lh && lh.length !== rh.length) throw new Error(`Hai tay khác số ô (${rh.length} / ${lh.length})`);
  const harm = def.chords ? chordBars(def.chords, def.meter) : null;
  if (harm && harm.length !== rh.length) throw new Error(`Hợp âm có ${harm.length} ô, giai điệu có ${rh.length} ô`);
  const words = def.lyrics ? parseLyrics(def.lyrics, rh) : null;
  const fifths = def.fifths ?? 0;
  const key = keyAlters(fifths);
  const measureDur = measureDivisions(def.meter);
  // Dấu nhịp độ: x/4 theo nốt đen; nhịp kép theo nốt đen chấm dôi; 3/8 theo móc đơn. `tempo` luôn là BPM nốt đen.
  const compound = isCompound(def.meter);
  const eighthBeat = def.meter[1] === 8 && !compound;
  const metro = compound
    ? `<beat-unit>quarter</beat-unit><beat-unit-dot/><per-minute>${Math.round(def.tempo / 1.5)}</per-minute>`
    : eighthBeat
      ? `<beat-unit>eighth</beat-unit><per-minute>${def.tempo * 2}</per-minute>`
      : `<beat-unit>quarter</beat-unit><per-minute>${def.tempo}</per-minute>`;
  const measures = rh
    .map((bar, i) => {
      let attrs = '';
      if (i === 0) {
        const clefs = `<clef number="1"><sign>G</sign><line>2</line></clef>${lh ? '<clef number="2"><sign>F</sign><line>4</line></clef>' : ''}`;
        attrs =
          `<attributes><divisions>${DIV}</divisions><key><fifths>${fifths}</fifths></key>` +
          `<time><beats>${def.meter[0]}</beats><beat-type>${def.meter[1]}</beat-type></time>${lh ? '<staves>2</staves>' : ''}${clefs}</attributes>` +
          `<direction placement="above"><direction-type><metronome>${metro}</metronome></direction-type><sound tempo="${def.tempo}"/></direction>`;
      }
      // Ký hiệu hợp âm đặt trước nốt tay phải bắt đầu tại (hoặc ngay sau) vị trí đổi hợp âm.
      const pending = [...(harm?.[i] ?? [])];
      const alters: BarAlters = {};
      let syl = 0;
      const right = bar
        .map((e) => {
          let h = '';
          while (pending.length && pending[0].pos <= e.pos) h += harmonyXml(pending.shift()!.symbol);
          return h + noteXml(e, 1, 1, key, alters, e.rest ? null : words?.[i][syl++]);
        })
        .join('');
      const lalters: BarAlters = {};
      const left = lh ? `<backup><duration>${measureDur}</duration></backup>${lh[i].map((e) => noteXml(e, 2, 5, key, lalters)).join('')}` : '';
      const end = i === rh.length - 1 ? '<barline location="right"><bar-style>light-heavy</bar-style></barline>' : '';
      return `<measure number="${i + 1}">${attrs}${right}${left}${end}</measure>`;
    })
    .join('');
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="3.1"><work><work-title>${esc(title)}</work-title></work>` +
    `<part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">${measures}</part></score-partwise>`
  );
}

/** Số ô nhịp và thời lượng (giây) của bài ở đúng tốc độ. */
export function songLength(def: SongDef): { bars: number; seconds: number } {
  const bars = def.rh.split('|').filter((b) => b.trim()).length;
  const quarters = (def.meter[0] * 4) / def.meter[1];
  return { bars, seconds: Math.round((bars * quarters * 60) / def.tempo) };
}

