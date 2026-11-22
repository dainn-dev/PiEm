// Lệnh sửa bài sáng tác. Mỗi lệnh là một DIFF (giá trị trước / sau của từng nốt, bè, mốc, trường đầu bài) chứ không
// chụp cả bài → hoàn tác = áp diff đảo (đổi chỗ trước / sau), gộp các bước kéo = gộp diff theo id.
//
// Cách dùng: hàm dựng `xxx(c, …)` đọc bài hiện tại `c`, trả Command (hoặc null nếu không đổi gì); history.push(cmd)
// gọi cmd.apply(c) → Composition mới (bất biến: bè / mảng không đổi giữ nguyên tham chiếu) và cập nhật `modified`.

import type { MsgKey } from '../i18n';
import { diatonicShift } from './harmony';
import { barId, markId, noteId } from './ids';
import {
  BAR_FIELDS,
  barAt,
  cleanBarPatch,
  compareNotes,
  findPart,
  isEmptyBar,
  keyAt,
  measureIndexAt,
  measureList,
  measureTicks,
  snapBars,
  snapTick,
  type BarPatch,
  type MeasureInfo,
} from './model';
import type {
  BarMarks,
  CNote,
  Composition,
  DynamicChange,
  DynamicMark,
  InstrumentId,
  KeyChange,
  Lyric,
  Mark,
  MarkKind,
  MeterChange,
  Part,
  PedalMark,
  TempoChange,
} from './types';

// ───────────────────────── Diff ─────────────────────────

export interface NoteChange {
  partId: string;
  id: string;
  /** null = nốt chưa có (thêm) */
  before: CNote | null;
  /** null = nốt bị xoá */
  after: CNote | null;
}

/** Thuộc tính bè trừ danh sách nốt (nốt đổi qua NoteChange). */
export type PartMeta = Omit<Part, 'notes'>;

export interface PartChange {
  id: string;
  before: PartMeta | null;
  after: PartMeta | null;
  /** Vị trí trong parts trước / sau (−1 nếu không có). */
  beforeIndex: number;
  afterIndex: number;
}

export interface MarkChange {
  id: string;
  before: Mark | null;
  after: Mark | null;
}

/** Trường đầu bài có thể đổi; khoá có mặt với giá trị undefined = xoá trường (composer). */
export interface TopFields {
  title?: string;
  composer?: string;
  meters?: MeterChange[];
  tempos?: TempoChange[];
  keys?: KeyChange[];
  /** Dấu lặp (cả danh sách; undefined = bài không còn dấu lặp). */
  bars?: BarMarks[];
}

export interface Diff {
  notes: NoteChange[];
  parts: PartChange[];
  marks: MarkChange[];
  top: { before: TopFields; after: TopFields } | null;
}

export interface Command {
  /** Tên thao tác (khoá dịch) cho "Hoàn tác: …". */
  readonly label: MsgKey;
  readonly diff: Diff;
  /** ID nốt / mốc vừa tạo (để chọn sau khi dán, nhân bản, thu…). */
  readonly created?: readonly string[];
  /** Áp lệnh lên bài (bài phải là trạng thái lệnh được dựng từ đó, hoặc trạng thái sau khi đã hoàn tác về đó). */
  apply(c: Composition): Composition;
  /** Lệnh ngược (diff đảo); không cần bài `before` vì diff đã giữ giá trị cũ. */
  invert(before?: Composition): Command;
}

const emptyDiff = (): Diff => ({ notes: [], parts: [], marks: [], top: null });

export function isEmptyDiff(d: Diff): boolean {
  return !d.notes.length && !d.parts.length && !d.marks.length && !d.top;
}

export function invertDiff(d: Diff): Diff {
  return {
    notes: d.notes.map((n) => ({ partId: n.partId, id: n.id, before: n.after, after: n.before })),
    parts: d.parts.map((p) => ({ id: p.id, before: p.after, after: p.before, beforeIndex: p.afterIndex, afterIndex: p.beforeIndex })),
    marks: d.marks.map((m) => ({ id: m.id, before: m.after, after: m.before })),
    top: d.top ? { before: d.top.after, after: d.top.before } : null,
  };
}

/** Gộp diff `a` rồi `b` (b dựng trên kết quả của a) thành một diff: trước = trước của a, sau = sau của b. */
export function mergeDiffs(a: Diff, b: Diff): Diff {
  const notes = new Map<string, NoteChange>();
  for (const n of a.notes) notes.set(n.partId + '\u0000' + n.id, n);
  for (const n of b.notes) {
    const k = n.partId + '\u0000' + n.id;
    const prev = notes.get(k);
    notes.set(k, prev ? { partId: n.partId, id: n.id, before: prev.before, after: n.after } : n);
  }
  const parts = new Map<string, PartChange>();
  for (const p of a.parts) parts.set(p.id, p);
  for (const p of b.parts) {
    const prev = parts.get(p.id);
    parts.set(p.id, prev ? { id: p.id, before: prev.before, after: p.after, beforeIndex: prev.beforeIndex, afterIndex: p.afterIndex } : p);
  }
  const marks = new Map<string, MarkChange>();
  for (const m of a.marks) marks.set(m.id, m);
  for (const m of b.marks) {
    const prev = marks.get(m.id);
    marks.set(m.id, prev ? { id: m.id, before: prev.before, after: m.after } : m);
  }
  let top = a.top;
  if (b.top) top = top ? { before: { ...b.top.before, ...top.before }, after: { ...top.after, ...b.top.after } } : b.top;
  return {
    notes: [...notes.values()].filter((n) => n.before || n.after),
    parts: [...parts.values()].filter((p) => p.before || p.after),
    marks: [...marks.values()].filter((m) => m.before || m.after),
    top,
  };
}

/** Áp diff lên bài → bài mới (giữ tham chiếu bè / mảng không đổi), cập nhật `modified`. */
export function applyDiff(c: Composition, d: Diff, now = Date.now()): Composition {
  let parts = c.parts;
  const copyParts = () => {
    if (parts === c.parts) parts = [...parts];
  };

  // 1) Thêm bè / sửa thuộc tính bè (giữ nốt hiện có), đặt đúng vị trí.
  for (const pc of d.parts) {
    if (!pc.after) continue;
    copyParts();
    const i = parts.findIndex((p) => p.id === pc.id);
    if (i >= 0) {
      const updated: Part = { ...pc.after, notes: parts[i].notes };
      parts.splice(i, 1);
      const to = pc.afterIndex >= 0 ? Math.min(pc.afterIndex, parts.length) : i;
      parts.splice(to, 0, updated);
    } else {
      const to = pc.afterIndex >= 0 ? Math.min(pc.afterIndex, parts.length) : parts.length;
      parts.splice(to, 0, { ...pc.after, notes: [] });
    }
  }

  // 2) Nốt, gom theo bè.
  if (d.notes.length) {
    const byPart = new Map<string, NoteChange[]>();
    for (const n of d.notes) {
      let l = byPart.get(n.partId);
      if (!l) byPart.set(n.partId, (l = []));
      l.push(n);
    }
    for (const [pid, changes] of byPart) {
      const i = parts.findIndex((p) => p.id === pid);
      if (i < 0) continue;
      const ids = new Set(changes.map((x) => x.id));
      const notes = parts[i].notes.filter((n) => !ids.has(n.id));
      for (const ch of changes) if (ch.after) notes.push(ch.after);
      notes.sort(compareNotes);
      copyParts();
      parts[i] = { ...parts[i], notes };
    }
  }

  // 3) Xoá bè.
  for (const pc of d.parts) {
    if (pc.after) continue;
    const i = parts.findIndex((p) => p.id === pc.id);
    if (i < 0) continue;
    copyParts();
    parts.splice(i, 1);
  }

  // 4) Mốc.
  let marks = c.marks;
  if (d.marks.length) {
    const ids = new Set(d.marks.map((m) => m.id));
    marks = c.marks.filter((m) => !ids.has(m.id));
    for (const m of d.marks) if (m.after) marks.push(m.after);
    marks.sort((a, b) => a.tick - b.tick);
  }

  const out: Composition = { ...c, parts, marks, modified: now };
  // 5) Trường đầu bài.
  if (d.top) {
    const a = d.top.after;
    if ('title' in a) out.title = a.title ?? '';
    if ('composer' in a) {
      if (a.composer === undefined) delete out.composer;
      else out.composer = a.composer;
    }
    if (a.meters) out.meters = a.meters;
    if (a.tempos) out.tempos = a.tempos;
    if (a.keys) out.keys = a.keys;
    if ('bars' in a) {
      if (a.bars?.length) out.bars = a.bars;
      else delete out.bars;
    }
  }
  return out;
}

class DiffCommand implements Command {
  readonly label: MsgKey;
  readonly diff: Diff;
  readonly created?: readonly string[];
  constructor(label: MsgKey, diff: Diff, created?: readonly string[]) {
    this.label = label;
    this.diff = diff;
    if (created?.length) this.created = created;
  }
  apply(c: Composition): Composition {
    return applyDiff(c, this.diff);
  }
  invert(): Command {
    return new DiffCommand(this.label, invertDiff(this.diff));
  }
}

/** Lệnh từ một diff dựng sẵn (null nếu diff rỗng). */
export function makeCommand(label: MsgKey, diff: Diff, created?: readonly string[]): Command | null {
  return isEmptyDiff(diff) ? null : new DiffCommand(label, diff, created);
}

/** Gộp hai lệnh liên tiếp (b dựng trên kết quả của a) thành một bước hoàn tác; nhãn lấy của a. */
export function mergeCommands(a: Command, b: Command, label: MsgKey = a.label): Command {
  const created = [...(a.created ?? []), ...(b.created ?? [])];
  return new DiffCommand(label, mergeDiffs(a.diff, b.diff), created);
}

/**
 * Chuỗi lệnh thành một bước: mỗi bước nhận bài sau bước trước. Bước trả null bị bỏ qua.
 * Vd. `sequence(c, 'Chèn hợp âm', [(c) => deleteNotes(c, …), (c) => addNotes(c, …)])`.
 */
export function sequence(c: Composition, label: MsgKey, steps: ((c: Composition) => Command | null)[]): Command | null {
  let acc: Command | null = null;
  let cur = c;
  for (const step of steps) {
    const cmd = step(cur);
    if (!cmd) continue;
    cur = cmd.apply(cur);
    acc = acc ? mergeCommands(acc, cmd, label) : cmd;
  }
  return acc ? new DiffCommand(label, acc.diff, acc.created) : null;
}

// ───────────────────────── Tiện ích ─────────────────────────

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const meta = (p: Part): PartMeta => {
  const { notes: _notes, ...m } = p;
  void _notes;
  return m;
};

function sameNote(a: CNote, b: CNote): boolean {
  if (a.tick !== b.tick || a.dur !== b.dur || a.midi !== b.midi || a.vel !== b.vel || a.staff !== b.staff) return false;
  if (a.voice !== b.voice || a.finger !== b.finger || a.spell !== b.spell) return false;
  return JSON.stringify(a.lyrics ?? null) === JSON.stringify(b.lyrics ?? null);
}

/** Kẹp một nốt về giá trị hợp lệ trong bè. */
function sanitize(n: CNote, part: Part): CNote {
  const out: CNote = {
    ...n,
    tick: Math.max(0, Math.round(n.tick)),
    dur: Math.max(1, Math.round(n.dur)),
    midi: clamp(Math.round(n.midi), 0, 127),
    vel: clamp(Math.round(n.vel), 1, 127),
    staff: part.staves === 2 && n.staff === 2 ? 2 : 1,
  };
  return out;
}

function selected(part: Part, ids: Iterable<string>): CNote[] {
  const set = ids instanceof Set ? (ids as Set<string>) : new Set(ids);
  return part.notes.filter((n) => set.has(n.id));
}

/**
 * Lệnh tổng quát: biến đổi từng nốt được chọn bằng `fn` (trả nốt mới, null = xoá, cùng tham chiếu = không đổi).
 * Mọi lệnh sửa nốt dựng trên hàm này.
 */
export function updateNotes(
  c: Composition,
  partId: string,
  ids: Iterable<string>,
  fn: (n: CNote, part: Part) => CNote | null,
  label: MsgKey,
): Command | null {
  const part = findPart(c, partId);
  if (!part) return null;
  const diff = emptyDiff();
  for (const n of selected(part, ids)) {
    const r = fn(n, part);
    if (r === n) continue;
    if (r === null) {
      diff.notes.push({ partId, id: n.id, before: n, after: null });
      continue;
    }
    const after = sanitize({ ...r, id: n.id }, part);
    if (!sameNote(after, n)) diff.notes.push({ partId, id: n.id, before: n, after });
  }
  return makeCommand(label, diff);
}

/** Nốt mới (chưa có id hoặc có sẵn id). */
export type NewNote = Omit<CNote, 'id'> & { id?: string };

// ───────────────────────── Nốt ─────────────────────────

export function addNotes(c: Composition, partId: string, notes: readonly NewNote[], label: MsgKey = 'Thêm nốt'): Command | null {
  const part = findPart(c, partId);
  if (!part || !notes.length) return null;
  const existing = new Set(part.notes.map((n) => n.id));
  const diff = emptyDiff();
  const created: string[] = [];
  for (const nn of notes) {
    let id = nn.id;
    if (!id || existing.has(id)) id = noteId();
    existing.add(id);
    const after = sanitize({ ...nn, id } as CNote, part);
    diff.notes.push({ partId, id, before: null, after });
    created.push(id);
  }
  return makeCommand(label, diff, created);
}

export function deleteNotes(c: Composition, partId: string, ids: Iterable<string>, label: MsgKey = 'Xoá nốt'): Command | null {
  return updateNotes(c, partId, ids, () => null, label);
}

/** Dời nốt Δtick, Δmidi (cả nhóm giữ hình: Δ bị kẹp để không nốt nào ra ngoài tick ≥ 0, midi 0..127). */
export function moveNotes(c: Composition, partId: string, ids: Iterable<string>, dTick: number, dMidi: number): Command | null {
  const part = findPart(c, partId);
  if (!part) return null;
  const sel = selected(part, ids);
  if (!sel.length) return null;
  let minTick = Infinity;
  let lo = 127;
  let hi = 0;
  for (const n of sel) {
    minTick = Math.min(minTick, n.tick);
    lo = Math.min(lo, n.midi);
    hi = Math.max(hi, n.midi);
  }
  const dt = Math.max(Math.round(dTick), -minTick);
  const dm = clamp(Math.round(dMidi), -lo, 127 - hi);
  if (!dt && !dm) return null;
  const set = new Set(sel.map((n) => n.id));
  return updateNotes(
    c,
    partId,
    set,
    (n) => {
      const out = { ...n, tick: n.tick + dt, midi: n.midi + dm };
      if (dm) delete out.spell;
      return out;
    },
    'Dời nốt',
  );
}

/** Đổi độ dài Δdur (kéo mép phải) hoặc kéo mép trái (`fromStart`: đầu nốt dời, cuối nốt giữ nguyên). */
export function resizeNotes(
  c: Composition,
  partId: string,
  ids: Iterable<string>,
  dDur: number,
  opts: { fromStart?: boolean; minDur?: number } = {},
): Command | null {
  const minDur = Math.max(1, opts.minDur ?? 1);
  const d = Math.round(dDur);
  return updateNotes(
    c,
    partId,
    ids,
    (n) => {
      if (opts.fromStart) {
        const end = n.tick + n.dur;
        const tick = clamp(n.tick + d, 0, end - minDur);
        return { ...n, tick, dur: end - tick };
      }
      return { ...n, dur: Math.max(minDur, n.dur + d) };
    },
    'Đổi độ dài nốt',
  );
}

export function setDuration(c: Composition, partId: string, ids: Iterable<string>, dur: number): Command | null {
  return updateNotes(c, partId, ids, (n) => ({ ...n, dur }), 'Đổi độ dài nốt');
}

/** Cường độ 1..127: số cố định hoặc hàm theo nốt (vd. tăng 10 %, dốc dần). */
export function setVelocity(
  c: Composition,
  partId: string,
  ids: Iterable<string>,
  vel: number | ((n: CNote) => number),
): Command | null {
  return updateNotes(c, partId, ids, (n) => ({ ...n, vel: typeof vel === 'number' ? vel : vel(n) }), 'Đổi cường độ');
}

export function setStaff(c: Composition, partId: string, ids: Iterable<string>, staff: 1 | 2): Command | null {
  return updateNotes(c, partId, ids, (n) => ({ ...n, staff }), 'Đổi khuông');
}

/** Gán ngón (undefined = bỏ ngón) theo id — dùng cho gán ngón tự động. */
export function setFingers(c: Composition, partId: string, fingers: ReadonlyMap<string, CNote['finger']>): Command | null {
  return updateNotes(
    c,
    partId,
    fingers.keys(),
    (n) => {
      const f = fingers.get(n.id);
      if (f === n.finger) return n;
      const out = { ...n };
      if (f) out.finger = f;
      else delete out.finger;
      return out;
    },
    'Đổi ngón',
  );
}

/** Ép cách viết dấu hoá (undefined = theo hoá biểu). */
export function setSpell(c: Composition, partId: string, ids: Iterable<string>, spell: CNote['spell']): Command | null {
  return updateNotes(
    c,
    partId,
    ids,
    (n) => {
      const out = { ...n };
      if (spell === undefined) delete out.spell;
      else out.spell = spell;
      return out;
    },
    'Đổi cách viết dấu hoá',
  );
}

/** Dịch giọng theo nửa cung (12 = quãng 8). Bỏ cách viết ép. Nốt vượt 0..127 thì cả nhóm bị kẹp. */
export function transposeNotes(c: Composition, partId: string, ids: Iterable<string>, semitones: number): Command | null {
  const part = findPart(c, partId);
  if (!part) return null;
  const sel = selected(part, ids);
  if (!sel.length) return null;
  const lo = Math.min(...sel.map((n) => n.midi));
  const hi = Math.max(...sel.map((n) => n.midi));
  const d = clamp(Math.round(semitones), -lo, 127 - hi);
  if (!d) return null;
  return updateNotes(
    c,
    partId,
    sel.map((n) => n.id),
    (n) => {
      const out = { ...n, midi: n.midi + d };
      delete out.spell;
      return out;
    },
    'Dịch giọng',
  );
}

/** Dịch giọng theo bậc trong gam của hoá biểu tại từng nốt (vd. +2 bậc: Đô → Mi, Rê → Fa trong Đô trưởng). */
export function transposeDiatonic(c: Composition, partId: string, ids: Iterable<string>, steps: number): Command | null {
  if (!steps) return null;
  return updateNotes(
    c,
    partId,
    ids,
    (n) => {
      const out = { ...n, midi: diatonicShift(n.midi, steps, keyAt(c, n.tick)) };
      delete out.spell;
      return out;
    },
    'Dịch giọng',
  );
}

export interface QuantizeOptions {
  /** Ô lưới (tick), vd. gridTicks(16). */
  grid: number;
  /** 0..1 (1 = bám hẳn vào lưới). */
  strength?: number;
  /** Lượng tử hoá cả cuối nốt (mặc định chỉ đầu nốt, giữ độ dài). */
  ends?: boolean;
  /** Nối liền (bản thu): cuối nốt cách đầu nốt kế (trong nhóm, đã lượng tử hoá) không quá một ô lưới (hoặc 25 % quãng tới
   *  nốt kế, tối đa một phách) → kéo / cắt đúng tới
   *  đầu nốt kế, để khuông không đầy dấu lặng ngắn vì người chơi nhấc tay sớm / giữ chồng. Nốt khác theo `ends`. */
  legato?: boolean;
  /** Vị trí gốc theo id (tick thực, chưa làm tròn) — dùng để lượng tử hoá lại bản thu từ bản thô. */
  source?: ReadonlyMap<string, { tick: number; end: number }>;
}

/** Lượng tử hoá: lưới tính từ đầu ô nhịp chứa nốt. */
export function quantizeNotes(c: Composition, partId: string, ids: Iterable<string>, opts: QuantizeOptions): Command | null {
  if (!(opts.grid > 0)) return null;
  const s = clamp(opts.strength ?? 1, 0, 1);
  const measures = measureList(c, { endTick: maxEnd(c) + opts.grid * 4 });
  const idSet = new Set(ids);
  // Nối liền: các đầu nốt (đã lượng tử hoá) của nhóm, tăng dần — tìm đầu nốt kế của từng nốt.
  let onsets: number[] = [];
  if (opts.legato) {
    const part = c.parts.find((p) => p.id === partId);
    const set = new Set<number>();
    for (const n of part?.notes ?? []) {
      if (!idSet.has(n.id)) continue;
      const src = opts.source?.get(n.id);
      const start = src ? src.tick : n.tick;
      set.add(Math.round(start + (snapTick(start, opts.grid, { measures }) - start) * s));
    }
    onsets = [...set].sort((a, b) => a - b);
  }
  return updateNotes(
    c,
    partId,
    idSet,
    (n) => {
      const src = opts.source?.get(n.id);
      const start = src ? src.tick : n.tick;
      const end = src ? src.end : n.tick + n.dur;
      const qs = snapTick(start, opts.grid, { measures });
      const tick = Math.round(start + (qs - start) * s);
      const next = opts.legato ? onsets.find((o) => o > tick) : undefined;
      let newEnd: number;
      // Ngưỡng nối: một ô lưới, hoặc 25 % quãng tới nốt kế nếu dài hơn (nốt trắng nhấc tay sớm) — tối đa một phách.
      const reach = next === undefined ? 0 : Math.max(opts.grid, Math.min((next - tick) * 0.25, c.ppq));
      if (next !== undefined && Math.abs(next - end) <= reach) newEnd = next;
      else if (opts.ends) {
        let qe = snapTick(end, opts.grid, { measures });
        if (qe <= qs) qe = qs + opts.grid;
        newEnd = Math.round(end + (qe - end) * s);
      } else newEnd = tick + Math.round(end - start);
      return { ...n, tick, dur: Math.max(1, newEnd - tick) };
    },
    'Lượng tử hoá',
  );
}

function maxEnd(c: Composition): number {
  let e = 0;
  for (const p of c.parts) for (const n of p.notes) e = Math.max(e, n.tick + n.dur);
  return e;
}

/** Kéo giãn (×2, ×½…) quanh `origin` (mặc định đầu nốt sớm nhất trong nhóm). */
export function stretchNotes(
  c: Composition,
  partId: string,
  ids: Iterable<string>,
  factor: number,
  origin?: number,
): Command | null {
  const part = findPart(c, partId);
  if (!part || !(factor > 0) || factor === 1) return null;
  const sel = selected(part, ids);
  if (!sel.length) return null;
  const o = origin ?? Math.min(...sel.map((n) => n.tick));
  const end = Math.max(...sel.map((n) => n.tick + n.dur));
  const notes = updateNotes(
    c,
    partId,
    sel.map((n) => n.id),
    (n) => ({ ...n, tick: Math.round(o + (n.tick - o) * factor), dur: Math.max(1, Math.round(n.dur * factor)) }),
    'Kéo giãn',
  );
  // Dấu lặp của các ô bắt đầu hẳn bên trong vùng kéo giãn (o, cuối nhóm) đổi tick theo, rồi bám lại vạch nhịp.
  const inside = (b: BarMarks) => b.tick > o && b.tick < end;
  if (!notes || !c.bars?.some(inside)) return notes;
  return sequence(c, 'Kéo giãn', [
    () => notes,
    (cur) =>
      topCommand(cur, 'Kéo giãn', {
        bars: snapBars(cur, (cur.bars ?? []).map((b) => (inside(b) ? { ...b, tick: Math.round(o + (b.tick - o) * factor) } : b))),
      }),
  ]);
}

// ───────────────────────── Chép / dán / nhân bản ─────────────────────────

/** Nốt trong clipboard: tick tính từ đầu vùng chép, không có id. */
export type ClipNote = Omit<CNote, 'id'>;

export interface Clipboard {
  /** Độ dài vùng chép (tick) — nhân bản đặt bản sao ngay sau. */
  span: number;
  parts: { partId: string; instrument: InstrumentId; notes: ClipNote[] }[];
  /** Dấu lặp của các ô đã chép (copyRange với `withBars`): `offset` = tick đầu ô tính từ đầu vùng chép. */
  bars?: { offset: number; marks: BarPatch }[];
}

const toClip = (n: CNote, origin: number): ClipNote => {
  const { id: _id, ...rest } = n;
  void _id;
  return { ...rest, tick: n.tick - origin };
};

/** Chép các nốt được chọn của một bè (gốc = đầu nốt sớm nhất). */
export function copyNotes(c: Composition, partId: string, ids: Iterable<string>): Clipboard | null {
  const part = findPart(c, partId);
  if (!part) return null;
  const sel = selected(part, ids);
  if (!sel.length) return null;
  const origin = Math.min(...sel.map((n) => n.tick));
  const end = Math.max(...sel.map((n) => n.tick + n.dur));
  return { span: end - origin, parts: [{ partId, instrument: part.instrument, notes: sel.map((n) => toClip(n, origin)) }] };
}

/**
 * Chép theo vùng tick [start, end) (vd. theo ô nhịp): nốt BẮT ĐẦU trong vùng, của các bè `partIds` (mặc định mọi bè).
 * `withBars`: chép cả dấu lặp của các ô bắt đầu trong vùng (mặc định không).
 */
export function copyRange(
  c: Composition,
  start: number,
  end: number,
  partIds?: readonly string[],
  opts: { withBars?: boolean } = {},
): Clipboard {
  const parts = c.parts
    .filter((p) => !partIds || partIds.includes(p.id))
    .map((p) => ({
      partId: p.id,
      instrument: p.instrument,
      notes: p.notes.filter((n) => n.tick >= start && n.tick < end).map((n) => toClip(n, start)),
    }));
  const clip: Clipboard = { span: end - start, parts };
  if (opts.withBars) {
    const bars = (c.bars ?? [])
      .filter((b) => b.tick >= start && b.tick < end)
      .map((b) => ({ offset: b.tick - start, marks: cleanBarPatch({ ...b }) }));
    if (bars.length) clip.bars = bars;
  }
  return clip;
}

/**
 * Dán tại `atTick`. Clipboard một bè + `targetPartId` → dán vào bè đó; còn lại dán vào đúng bè đã chép (bè không còn thì bỏ).
 * `replace`: xoá trước các nốt (cùng bè) bắt đầu trong [atTick, atTick + span).
 * `withBars`: dán cả dấu lặp đã chép (clip.bars), thay dấu của các ô đích (mặc định không).
 */
export function pasteClipboard(
  c: Composition,
  clip: Clipboard,
  atTick: number,
  opts: { targetPartId?: string; replace?: boolean; label?: MsgKey; withBars?: boolean } = {},
): Command | null {
  const at = Math.max(0, Math.round(atTick));
  const label = opts.label ?? 'Dán';
  const steps: ((c: Composition) => Command | null)[] = [];
  for (const cp of clip.parts) {
    const target = opts.targetPartId && clip.parts.length === 1 ? opts.targetPartId : cp.partId;
    if (!cp.notes.length) continue;
    if (opts.replace)
      steps.push((cur) => {
        const p = findPart(cur, target);
        if (!p) return null;
        const ids = p.notes.filter((n) => n.tick >= at && n.tick < at + clip.span).map((n) => n.id);
        return deleteNotes(cur, target, ids, label);
      });
    steps.push((cur) => addNotes(cur, target, cp.notes.map((n) => ({ ...n, tick: n.tick + at })), label));
  }
  if (opts.withBars && clip.bars?.length) {
    const pasted = clip.bars;
    steps.push((cur) => {
      const added = snapBars(cur, pasted.map((b) => ({ ...b.marks, id: barId(), tick: at + b.offset }))) ?? [];
      const ticks = new Set(added.map((b) => b.tick));
      const kept = (cur.bars ?? []).filter((b) => !ticks.has(b.tick));
      return topCommand(cur, label, { bars: snapBars(cur, [...kept, ...added]) });
    });
  }
  return sequence(c, label, steps);
}

/** Nhân bản nốt được chọn, đặt bản sao sau `offset` tick (mặc định ngay sau nhóm). `created` = id bản sao. */
export function duplicateNotes(c: Composition, partId: string, ids: Iterable<string>, offset?: number): Command | null {
  const set = new Set(ids);
  const clip = copyNotes(c, partId, set);
  if (!clip) return null;
  const origin = Math.min(...selected(findPart(c, partId)!, set).map((n) => n.tick));
  return pasteClipboard(c, clip, origin + (offset ?? clip.span), { targetPartId: partId, label: 'Nhân bản' });
}

/** Chép nốt sang bè khác cùng thời điểm (vd. tay phải piano → bè sáo), dịch `semitones` nếu cần. */
export function copyNotesToPart(
  c: Composition,
  fromPartId: string,
  ids: Iterable<string>,
  toPartId: string,
  semitones = 0,
): Command | null {
  const from = findPart(c, fromPartId);
  if (!from || !findPart(c, toPartId)) return null;
  const sel = selected(from, ids);
  if (!sel.length) return null;
  const notes = sel.map((n) => {
    const { id: _id, finger: _f, ...rest } = n;
    void _id;
    void _f;
    return { ...rest, midi: clamp(n.midi + semitones, 0, 127), staff: 1 as const };
  });
  return addNotes(c, toPartId, notes, 'Chép sang bè khác');
}

// ───────────────────────── Lời ─────────────────────────

function withLyric(n: CNote, line: number, lyric: Lyric | null): CNote {
  const lyrics = [...(n.lyrics ?? [])];
  while (lyrics.length <= line) lyrics.push(null);
  lyrics[line] = lyric;
  while (lyrics.length && lyrics[lyrics.length - 1] == null) lyrics.pop();
  const out = { ...n };
  if (lyrics.length) out.lyrics = lyrics;
  else delete out.lyrics;
  return out;
}

/** Đặt lời dòng `line` (0 = lời 1) cho nhiều nốt cùng lúc (null = xoá lời ở dòng đó). */
export function setLyrics(
  c: Composition,
  partId: string,
  entries: readonly { id: string; lyric: Lyric | null }[],
  line = 0,
): Command | null {
  const map = new Map(entries.map((e) => [e.id, e.lyric]));
  return updateNotes(c, partId, map.keys(), (n) => withLyric(n, line, map.get(n.id) ?? null), 'Sửa lời');
}

export function setLyric(c: Composition, partId: string, id: string, line: number, lyric: Lyric | null): Command | null {
  return setLyrics(c, partId, [{ id, lyric }], line);
}

// ───────────────────────── Bè ─────────────────────────

/** Thêm bè (có thể kèm nốt) tại `index` (mặc định cuối). */
export function addPart(c: Composition, part: Part, index = c.parts.length): Command | null {
  if (findPart(c, part.id)) return null;
  const at = clamp(index, 0, c.parts.length);
  const diff = emptyDiff();
  diff.parts.push({ id: part.id, before: null, after: meta(part), beforeIndex: -1, afterIndex: at });
  for (const n of part.notes) diff.notes.push({ partId: part.id, id: n.id, before: null, after: sanitize(n, part) });
  return makeCommand('Thêm bè', diff, [part.id]);
}

export function removePart(c: Composition, partId: string): Command | null {
  const i = c.parts.findIndex((p) => p.id === partId);
  if (i < 0) return null;
  const part = c.parts[i];
  const diff = emptyDiff();
  diff.parts.push({ id: partId, before: meta(part), after: null, beforeIndex: i, afterIndex: -1 });
  for (const n of part.notes) diff.notes.push({ partId, id: n.id, before: n, after: null });
  return makeCommand('Xoá bè', diff);
}

/** Sửa thuộc tính bè (tên, nhạc cụ, program, âm lượng, pan, tắt / solo, khoá, dịch giọng, pedal, dynamics…). */
export function updatePart(
  c: Composition,
  partId: string,
  patch: Partial<PartMeta>,
  label: MsgKey = 'Sửa bè',
): Command | null {
  const i = c.parts.findIndex((p) => p.id === partId);
  if (i < 0) return null;
  const before = meta(c.parts[i]);
  const after: PartMeta = { ...before, ...patch, id: partId };
  for (const k of Object.keys(patch) as (keyof PartMeta)[]) if (patch[k] === undefined) delete after[k];
  if (JSON.stringify(before) === JSON.stringify(after)) return null;
  const diff = emptyDiff();
  diff.parts.push({ id: partId, before, after, beforeIndex: i, afterIndex: i });
  // Bè 2 khuông → 1 khuông: dồn nốt khuông 2 về khuông 1.
  if (after.staves === 1 && before.staves === 2)
    for (const n of c.parts[i].notes) if (n.staff === 2) diff.notes.push({ partId, id: n.id, before: n, after: { ...n, staff: 1 } });
  return makeCommand(label, diff);
}

export function movePart(c: Composition, partId: string, toIndex: number): Command | null {
  const i = c.parts.findIndex((p) => p.id === partId);
  const to = clamp(toIndex, 0, c.parts.length - 1);
  if (i < 0 || i === to) return null;
  const m = meta(c.parts[i]);
  return makeCommand('Đổi thứ tự bè', { ...emptyDiff(), parts: [{ id: partId, before: m, after: m, beforeIndex: i, afterIndex: to }] });
}

/** Thay toàn bộ pedal của bè (đã sắp theo tick). */
export function setPedal(c: Composition, partId: string, pedal: readonly PedalMark[]): Command | null {
  const sorted = [...pedal].sort((a, b) => a.tick - b.tick || Number(a.down) - Number(b.down));
  return updatePart(c, partId, { pedal: sorted }, 'Pedal');
}

/** Một lần đạp pedal [start, end): xoá các sự kiện pedal trong khoảng rồi thêm đạp / nhả. */
export function addPedalSpan(c: Composition, partId: string, start: number, end: number): Command | null {
  const part = findPart(c, partId);
  if (!part || end <= start) return null;
  const kept = (part.pedal ?? []).filter((e) => e.tick < start || e.tick > end);
  return setPedal(c, partId, [...kept, { tick: Math.round(start), down: true }, { tick: Math.round(end), down: false }]);
}

/** Xoá mọi sự kiện pedal trong [start, end]. */
export function clearPedal(c: Composition, partId: string, start: number, end: number): Command | null {
  const part = findPart(c, partId);
  if (!part) return null;
  return setPedal(c, partId, (part.pedal ?? []).filter((e) => e.tick < start || e.tick > end));
}

/** Đặt (hoặc xoá với mark = null) ký hiệu cường độ tại tick trên khuông. */
export function setDynamic(c: Composition, partId: string, tick: number, staff: 1 | 2, mark: DynamicMark | null): Command | null {
  const part = findPart(c, partId);
  if (!part) return null;
  const t = Math.max(0, Math.round(tick));
  const list: DynamicChange[] = (part.dynamics ?? []).filter((d) => !(d.tick === t && d.staff === staff));
  if (mark) list.push({ tick: t, mark, staff });
  list.sort((a, b) => a.tick - b.tick || a.staff - b.staff);
  return updatePart(c, partId, { dynamics: list }, 'Đổi ký hiệu cường độ');
}

// ───────────────────────── Tempo / nhịp / giọng / mốc / tên ─────────────────────────

function topCommand(c: Composition, label: MsgKey, after: TopFields): Command | null {
  const before: TopFields = {};
  for (const k of Object.keys(after) as (keyof TopFields)[]) (before as Record<string, unknown>)[k] = c[k];
  if (JSON.stringify(before) === JSON.stringify(after)) return null;
  return makeCommand(label, { ...emptyDiff(), top: { before, after } });
}

/** Chèn / thay một phần tử trong danh sách đổi (meters / tempos / keys) tại `tick`; bỏ phần tử trùng giá trị liền trước. */
function upsertChange<T extends { tick: number }>(list: readonly T[], item: T, same: (a: T, b: T) => boolean): T[] {
  const out = list.filter((x) => x.tick !== item.tick);
  out.push(item);
  out.sort((a, b) => a.tick - b.tick);
  return dedupeChanges(out, same);
}

function dedupeChanges<T extends { tick: number }>(list: T[], same: (a: T, b: T) => boolean): T[] {
  return list.filter((x, i) => i === 0 || !same(x, list[i - 1]));
}

const sameMeter = (a: MeterChange, b: MeterChange) => a.beats === b.beats && a.beatType === b.beatType;
const sameTempo = (a: TempoChange, b: TempoChange) => a.bpm === b.bpm;
const sameKey = (a: KeyChange, b: KeyChange) => a.fifths === b.fifths && a.mode === b.mode;

export function setTempo(c: Composition, tick: number, bpm: number): Command | null {
  const t = Math.max(0, Math.round(tick));
  return topCommand(c, 'Đổi tempo', { tempos: upsertChange(c.tempos, { tick: t, bpm: clamp(bpm, 10, 400) }, sameTempo) });
}

export function removeTempo(c: Composition, tick: number): Command | null {
  if (tick <= 0) return null;
  return topCommand(c, 'Đổi tempo', { tempos: dedupeChanges(c.tempos.filter((x) => x.tick !== tick), sameTempo) });
}

/**
 * Bám lại các mốc nhịp về đầu ô theo lưới của mốc trước (bất biến của types.ts: `MeterChange.tick` luôn ở đầu ô).
 * Đổi nhịp ở đầu bài làm đổi độ dài ô → mọi mốc phía sau phải dịch về đầu ô gần nhất của lưới mới; mốc dồn vào cùng
 * tick thì chỉ giữ mốc đầu tiên. Danh sách vào đã sắp theo tick và có phần tử ở tick 0.
 */
function snapMeters(list: readonly MeterChange[]): MeterChange[] {
  const out: MeterChange[] = [];
  for (const m of list) {
    const p = out[out.length - 1];
    if (!p) {
      out.push(m);
      continue;
    }
    const len = Math.max(1, Math.round(measureTicks(p.beats, p.beatType)));
    let tick = m.tick;
    if ((tick - p.tick) % len !== 0) {
      tick = p.tick + Math.max(1, Math.round((tick - p.tick) / len)) * len;
    }
    if (tick === p.tick) continue;
    out.push(tick === m.tick ? m : { ...m, tick });
  }
  return dedupeChanges(out, sameMeter);
}

/** Đổi nhịp từ ô nhịp chứa `tick` (bám về đầu ô). */
export function setMeter(c: Composition, tick: number, beats: number, beatType: number): Command | null {
  const ms = measureList(c, { endTick: tick + 1 });
  const at = ms[measureIndexAt(ms, Math.max(0, tick))].start;
  const item = { tick: at, beats: clamp(Math.round(beats), 1, 64), beatType };
  return topCommand(c, 'Đổi nhịp', withRebarred(c, snapMeters(upsertChange(c.meters, item, sameMeter))));
}

export function removeMeter(c: Composition, tick: number): Command | null {
  if (tick <= 0) return null;
  return topCommand(c, 'Đổi nhịp', withRebarred(c, snapMeters(dedupeChanges(c.meters.filter((x) => x.tick !== tick), sameMeter))));
}

/** Nhịp mới + dấu lặp bám lại vạch nhịp của lưới mới (dấu rơi vào cùng ô thì gộp). */
function withRebarred(c: Composition, meters: MeterChange[]): TopFields {
  return c.bars?.length ? { meters, bars: snapBars({ ...c, meters }, c.bars) } : { meters };
}

export function setKey(c: Composition, tick: number, fifths: number, mode: 'major' | 'minor'): Command | null {
  const t = Math.max(0, Math.round(tick));
  return topCommand(c, 'Đổi giọng', { keys: upsertChange(c.keys, { tick: t, fifths: clamp(Math.round(fifths), -7, 7), mode }, sameKey) });
}

export function removeKey(c: Composition, tick: number): Command | null {
  if (tick <= 0) return null;
  return topCommand(c, 'Đổi giọng', { keys: dedupeChanges(c.keys.filter((x) => x.tick !== tick), sameKey) });
}

export function setTitle(c: Composition, title: string): Command | null {
  return topCommand(c, 'Đổi tên bài', { title });
}

export function setComposer(c: Composition, composer: string | undefined): Command | null {
  return topCommand(c, 'Đổi tác giả', { composer: composer || undefined });
}

export function addMark(_c: Composition, mark: { tick: number; text: string; kind: MarkKind }): Command | null {
  const id = markId();
  const after: Mark = { id, tick: Math.max(0, Math.round(mark.tick)), text: mark.text, kind: mark.kind };
  return makeCommand('Thêm mốc', { ...emptyDiff(), marks: [{ id, before: null, after }] }, [id]);
}

export function removeMark(c: Composition, id: string): Command | null {
  const m = c.marks.find((x) => x.id === id);
  return m ? makeCommand('Xoá mốc', { ...emptyDiff(), marks: [{ id, before: m, after: null }] }) : null;
}

export function updateMark(c: Composition, id: string, patch: Partial<Omit<Mark, 'id'>>): Command | null {
  const m = c.marks.find((x) => x.id === id);
  if (!m) return null;
  const after = { ...m, ...patch, id };
  if (JSON.stringify(after) === JSON.stringify(m)) return null;
  return makeCommand('Sửa mốc', { ...emptyDiff(), marks: [{ id, before: m, after }] });
}

// ───────────────────────── Dấu lặp ─────────────────────────

/**
 * Đặt dấu lặp của ô nhịp chứa `tick`: `patch` gộp vào dấu đang có (trường = undefined / false → bỏ dấu đó, vd.
 * `{ repeatEnd: undefined }` bỏ `:|`); `null` = xoá mọi dấu của ô. Ô hết dấu thì bỏ khỏi danh sách.
 */
export function setBarMarks(c: Composition, tick: number, patch: BarPatch | null): Command | null {
  const t = Math.max(0, Math.round(tick));
  const ms = measureList(c, { endTick: t + 1, minMeasures: 1 });
  const at = ms[measureIndexAt(ms, t)].start;
  const prev = barAt(c, at);
  const list = (c.bars ?? []).filter((b) => b.tick !== at);
  if (patch) {
    const merged: Record<string, unknown> = { ...prev };
    for (const k of BAR_FIELDS) if (k in patch) merged[k] = patch[k];
    const marks = cleanBarPatch(merged);
    if (!isEmptyBar(marks)) list.push({ id: prev?.id ?? barId(), tick: at, ...marks });
  }
  list.sort((a, b) => a.tick - b.tick);
  return topCommand(c, patch ? 'Đổi dấu lặp' : 'Xoá dấu lặp', { bars: list.length ? list : undefined });
}

// ───────────────────────── Chèn / xoá ô nhịp ─────────────────────────

function measuresFor(c: Composition, index: number): MeasureInfo[] {
  return measureList(c, { minMeasures: index + 2 });
}

/**
 * Chèn `count` ô nhịp trống trước ô `atIndex` (theo nhịp đang có hiệu lực tại đó). Mọi thứ từ đầu ô đó trở đi
 * (nốt mọi bè, mốc, pedal, cường độ) dời ra sau; đổi nhịp / tempo / giọng ĐÚNG tại vị trí chèn giữ nguyên (áp cho cả
 * các ô mới), sau đó thì dời theo.
 */
export function insertMeasures(c: Composition, atIndex: number, count = 1): Command | null {
  if (count <= 0) return null;
  const ms = measuresFor(c, atIndex);
  const m = ms[clamp(atIndex, 0, ms.length - 1)];
  const at = atIndex >= ms.length ? ms[ms.length - 1].end : m.start;
  const len = Math.round(measureTicks(m.beats, m.beatType, c.ppq)) * count;
  const diff = emptyDiff();
  for (const p of c.parts) {
    for (const n of p.notes) if (n.tick >= at) diff.notes.push({ partId: p.id, id: n.id, before: n, after: { ...n, tick: n.tick + len } });
    const pedal = p.pedal?.some((e) => e.tick >= at);
    const dyn = p.dynamics?.some((e) => e.tick >= at);
    if (pedal || dyn) {
      const before = meta(p);
      const after: PartMeta = { ...before };
      if (pedal) after.pedal = p.pedal!.map((e) => (e.tick >= at ? { ...e, tick: e.tick + len } : e));
      if (dyn) after.dynamics = p.dynamics!.map((e) => (e.tick >= at ? { ...e, tick: e.tick + len } : e));
      const i = c.parts.indexOf(p);
      diff.parts.push({ id: p.id, before, after, beforeIndex: i, afterIndex: i });
    }
  }
  for (const mk of c.marks) if (mk.tick >= at) diff.marks.push({ id: mk.id, before: mk, after: { ...mk, tick: mk.tick + len } });
  const shift = <T extends { tick: number }>(l: readonly T[]) => l.map((x) => (x.tick > at ? { ...x, tick: x.tick + len } : x));
  if ([c.meters, c.tempos, c.keys].some((l) => l.some((x) => x.tick > at)))
    diff.top = {
      before: { meters: c.meters, tempos: c.tempos, keys: c.keys },
      after: { meters: shift(c.meters), tempos: shift(c.tempos), keys: shift(c.keys) },
    };
  // Dấu lặp của các ô từ vị trí chèn trở đi đi theo ô của nó.
  if (c.bars?.some((b) => b.tick >= at)) {
    const bars = c.bars.map((b) => (b.tick >= at ? { ...b, tick: b.tick + len } : b));
    diff.top = { before: { ...diff.top?.before, bars: c.bars }, after: { ...diff.top?.after, bars } };
  }
  // Không có gì phía sau vị trí chèn → diff rỗng → null (ô trống ở cuối sinh tự động; UI tăng minMeasures nếu cần).
  return makeCommand('Chèn ô nhịp', diff);
}

/** Xoá `count` ô nhịp từ ô `fromIndex`: bỏ mọi thứ bắt đầu trong vùng, kéo phần sau lên; nốt vắt qua đầu vùng bị cắt. */
export function deleteMeasures(c: Composition, fromIndex: number, count = 1): Command | null {
  if (count <= 0) return null;
  const ms = measuresFor(c, fromIndex + count);
  if (fromIndex < 0 || fromIndex >= ms.length) return null;
  const t0 = ms[fromIndex].start;
  const t1 = ms[Math.min(fromIndex + count, ms.length) - 1].end;
  const span = t1 - t0;
  const diff = emptyDiff();
  for (const p of c.parts) {
    for (const n of p.notes) {
      const end = n.tick + n.dur;
      if (n.tick >= t0 && n.tick < t1) diff.notes.push({ partId: p.id, id: n.id, before: n, after: null });
      else if (n.tick >= t1) diff.notes.push({ partId: p.id, id: n.id, before: n, after: { ...n, tick: n.tick - span } });
      else if (end > t0) {
        const newEnd = end <= t1 ? t0 : end - span;
        diff.notes.push({ partId: p.id, id: n.id, before: n, after: { ...n, dur: Math.max(1, newEnd - n.tick) } });
      }
    }
    const touches = (l?: { tick: number }[]) => l?.some((e) => e.tick >= t0);
    if (touches(p.pedal) || touches(p.dynamics)) {
      const before = meta(p);
      const after: PartMeta = { ...before };
      if (p.pedal) after.pedal = cutChanges(p.pedal, t0, t1, (a, b) => a.down === b.down, false);
      if (p.dynamics) after.dynamics = p.dynamics.filter((e) => e.tick < t0 || e.tick >= t1).map((e) => (e.tick >= t1 ? { ...e, tick: e.tick - span } : e));
      const i = c.parts.indexOf(p);
      diff.parts.push({ id: p.id, before, after, beforeIndex: i, afterIndex: i });
    }
  }
  for (const mk of c.marks) {
    if (mk.tick >= t0 && mk.tick < t1) diff.marks.push({ id: mk.id, before: mk, after: null });
    else if (mk.tick >= t1) diff.marks.push({ id: mk.id, before: mk, after: { ...mk, tick: mk.tick - span } });
  }
  const meters = cutChanges(c.meters, t0, t1, sameMeter, true);
  const tempos = cutChanges(c.tempos, t0, t1, sameTempo, true);
  const keys = cutChanges(c.keys, t0, t1, sameKey, true);
  diff.top = { before: { meters: c.meters, tempos: c.tempos, keys: c.keys }, after: { meters, tempos, keys } };
  if (JSON.stringify(diff.top.before) === JSON.stringify(diff.top.after)) diff.top = null;
  // Dấu lặp: ô bị xoá mang dấu → bỏ dấu đó; ô phía sau kéo lên.
  if (c.bars?.some((b) => b.tick >= t0)) {
    const kept = c.bars.filter((b) => b.tick < t0 || b.tick >= t1).map((b) => (b.tick >= t1 ? { ...b, tick: b.tick - span } : b));
    diff.top = { before: { ...diff.top?.before, bars: c.bars }, after: { ...diff.top?.after, bars: kept.length ? kept : undefined } };
  }
  return makeCommand('Xoá ô nhịp', diff);
}

/**
 * Bỏ phần tử trong [t0, t1) của một danh sách đổi, kéo phần sau lên `t1 − t0`; trạng thái có hiệu lực tại t1 được giữ
 * lại tại t0 (để phần sau vẫn đúng nhịp / tempo / giọng / pedal). `keepFirst`: danh sách luôn có phần tử tick 0.
 */
function cutChanges<T extends { tick: number }>(list: readonly T[], t0: number, t1: number, same: (a: T, b: T) => boolean, keepFirst: boolean): T[] {
  const span = t1 - t0;
  const before = list.filter((x) => x.tick < t0);
  const inside = list.filter((x) => x.tick >= t0 && x.tick < t1);
  const after = list.filter((x) => x.tick >= t1).map((x) => ({ ...x, tick: x.tick - span }));
  const out = [...before];
  if (inside.length && !(after.length && after[0].tick === t0)) out.push({ ...inside[inside.length - 1], tick: t0 });
  out.push(...after);
  if (keepFirst && out.length && out[0].tick !== 0) out[0] = { ...out[0], tick: 0 };
  return dedupeChanges(out, same);
}
