// Nhập từng bước (kiểu MuseScore): con trỏ tick + trường độ đang chọn; bấm phím (đàn MIDI, bàn phím máy tính, phím 3D)
// → nốt đặt tại con trỏ, con trỏ tiến một trường độ. Các phím bấm gần nhau (≤ 60 ms) hoặc bấm khi phím trước của cùng
// nhóm còn giữ → cùng một hợp âm (thêm vào cùng tick, con trỏ không tiến thêm). `0` / rest() = dấu lặng (chỉ tiến con
// trỏ — mô hình không lưu dấu lặng, khuông tự điền). Backspace / back() = xoá bước vừa nhập, lùi con trỏ.
//
// Mỗi thao tác trả lệnh + coalesceKey để đẩy vào History (nốt thứ 2, 3… của một hợp âm gộp vào cùng một bước hoàn tác).

import type { MsgKey } from '../i18n';
import { addNotes, deleteNotes, sequence, type Command } from './commands';
import { findPart } from './model';
import { PPQ, type Composition } from './types';

/** Hình nốt: 1 = tròn, 2 = trắng, 4 = đen, 8 = móc đơn, 16 = móc kép, 32 = móc ba, 64 = móc bốn. */
export type NoteValue = 1 | 2 | 4 | 8 | 16 | 32 | 64;

export interface StepDuration {
  value: NoteValue;
  dots: 0 | 1 | 2;
  triplet: boolean;
}

/** Độ dài (tick) của trường độ: chấm dôi ×1,5 (hai chấm ×1,75), liên ba ×2/3. */
export function durationTicks(d: StepDuration, ppq = PPQ): number {
  let t = (ppq * 4) / d.value;
  t *= d.dots === 1 ? 1.5 : d.dots === 2 ? 1.75 : 1;
  if (d.triplet) t = (t * 2) / 3;
  return Math.round(t);
}

/** Phím số (như MuseScore): 1 = móc bốn, 2 = móc ba, 3 = móc kép, 4 = móc đơn, 5 = đen, 6 = trắng, 7 = tròn. */
export function valueFromDigit(digit: number): NoteValue | null {
  const map: Record<number, NoteValue> = { 1: 64, 2: 32, 3: 16, 4: 8, 5: 4, 6: 2, 7: 1 };
  return map[digit] ?? null;
}

export interface StepResult {
  command: Command | null;
  /** Truyền cho history.push(cmd, { coalesceKey }) — các nốt của một hợp âm có cùng khoá. */
  coalesceKey?: string;
  /** Con trỏ sau thao tác (đã cập nhật trong StepInput). */
  cursor: number;
  /** ID nốt vừa thêm (để chọn / nghe lại). */
  created?: readonly string[];
}

export interface StepInputOptions {
  partId: string;
  cursor?: number;
  duration?: StepDuration;
  /** Cửa sổ gom hợp âm (ms), mặc định 60. */
  chordWindowMs?: number;
  /** Bè 2 khuông: 'auto' tách theo `splitPoint` (≥ → khuông 1), hoặc ép khuông. */
  staff?: 'auto' | 1 | 2;
  splitPoint?: number;
  /** Cường độ mặc định khi nguồn không có (bàn phím máy tính). 1..127 */
  velocity?: number;
  /** Đè nốt cũ: xoá nốt cùng khuông bắt đầu trong [con trỏ, con trỏ + trường độ) trước khi đặt (mặc định bật). */
  replace?: boolean;
}

interface Group {
  tick: number;
  dur: number;
  ids: string[];
  /** con trỏ trước khi nhập nhóm này */
  prevCursor: number;
  /** thời điểm (ms) phím đầu tiên */
  t0: number;
  key: string;
}

let groupSeq = 0;

export class StepInput {
  partId: string;
  cursor: number;
  duration: StepDuration;
  staff: 'auto' | 1 | 2;
  splitPoint: number;
  velocity: number;
  replace: boolean;
  private readonly windowMs: number;
  private readonly held = new Set<number>();
  private group: Group | null = null;
  /** Các bước đã nhập (cho back()). */
  private readonly steps: Group[] = [];

  constructor(o: StepInputOptions) {
    this.partId = o.partId;
    this.cursor = Math.max(0, Math.round(o.cursor ?? 0));
    this.duration = o.duration ?? { value: 4, dots: 0, triplet: false };
    this.windowMs = o.chordWindowMs ?? 60;
    this.staff = o.staff ?? 'auto';
    this.splitPoint = o.splitPoint ?? 60;
    this.velocity = o.velocity ?? 80;
    this.replace = o.replace ?? true;
  }

  get ticks(): number {
    return durationTicks(this.duration);
  }

  setCursor(tick: number): void {
    this.cursor = Math.max(0, Math.round(tick));
    this.group = null;
    this.steps.length = 0;
  }

  setValue(value: NoteValue): void {
    this.duration = { ...this.duration, value };
  }
  /** Chấm dôi: 0 → 1 → 0 (hai chấm đặt bằng setDots). */
  toggleDot(): void {
    this.duration = { ...this.duration, dots: this.duration.dots ? 0 : 1 };
  }
  setDots(dots: 0 | 1 | 2): void {
    this.duration = { ...this.duration, dots };
  }
  toggleTriplet(): void {
    this.duration = { ...this.duration, triplet: !this.duration.triplet };
  }

  /**
   * Phím xuống. `timeMs` = performance.now() (hoặc thời điểm sự kiện MIDI). velocity 0..1 (bỏ trống → mặc định).
   * Nốt đầu của nhóm đặt tại con trỏ rồi con trỏ tiến; nốt tiếp theo trong cửa sổ / khi còn giữ phím → thêm vào hợp âm.
   */
  keyDown(c: Composition, midi: number, timeMs: number, velocity?: number): StepResult {
    const part = findPart(c, this.partId);
    if (!part) return { command: null, cursor: this.cursor };
    const vel = velocity !== undefined ? Math.max(1, Math.min(127, Math.round(velocity * 127))) : this.velocity;
    const staff: 1 | 2 = part.staves === 2 ? (this.staff === 'auto' ? (midi >= this.splitPoint ? 1 : 2) : this.staff) : 1;
    const g = this.group;
    const joins = g && (this.held.size > 0 || timeMs - g.t0 <= this.windowMs);
    this.held.add(midi);

    if (g && joins) {
      // Đã có phím này trong hợp âm → bỏ qua.
      if (part.notes.some((n) => g.ids.includes(n.id) && n.midi === midi)) return { command: null, cursor: this.cursor };
      const cmd = addNotes(c, this.partId, [{ tick: g.tick, dur: g.dur, midi, vel, staff }], 'Nhập nốt');
      if (cmd?.created) g.ids.push(...cmd.created);
      return { command: cmd, coalesceKey: g.key, cursor: this.cursor, created: cmd?.created };
    }

    const tick = this.cursor;
    const dur = this.ticks;
    const label: MsgKey = 'Nhập nốt';
    const cmd = sequence(c, label, [
      (cur) => {
        if (!this.replace) return null;
        const p = findPart(cur, this.partId)!;
        const ids = p.notes.filter((n) => n.tick >= tick && n.tick < tick + dur && n.staff === staff).map((n) => n.id);
        return deleteNotes(cur, this.partId, ids, label);
      },
      (cur) => addNotes(cur, this.partId, [{ tick, dur, midi, vel, staff }], label),
    ]);
    const group: Group = { tick, dur, ids: [...(cmd?.created ?? [])], prevCursor: tick, t0: timeMs, key: `step:${++groupSeq}` };
    this.group = group;
    this.steps.push(group);
    this.cursor = tick + dur;
    return { command: cmd, coalesceKey: group.key, cursor: this.cursor, created: cmd?.created };
  }

  keyUp(midi: number): void {
    this.held.delete(midi);
  }

  /** Dấu lặng: con trỏ tiến một trường độ. */
  rest(): StepResult {
    const prev = this.cursor;
    this.group = null;
    this.cursor += this.ticks;
    this.steps.push({ tick: prev, dur: this.ticks, ids: [], prevCursor: prev, t0: 0, key: '' });
    return { command: null, cursor: this.cursor };
  }

  /** Lùi: xoá nốt của bước vừa nhập (nếu còn) và đưa con trỏ về đó; không còn bước nào → lùi một trường độ. */
  back(c: Composition): StepResult {
    this.group = null;
    const step = this.steps.pop();
    if (!step) {
      this.cursor = Math.max(0, this.cursor - this.ticks);
      return { command: null, cursor: this.cursor };
    }
    this.cursor = step.prevCursor;
    const cmd = step.ids.length ? deleteNotes(c, this.partId, step.ids) : null;
    return { command: cmd, cursor: this.cursor };
  }

  /** Nhả mọi phím đang giữ (đổi bè, mất tiêu điểm). */
  releaseAll(): void {
    this.held.clear();
    this.group = null;
  }
}
