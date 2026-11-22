// Bộ phát bản nhạc.
//
// Mô hình đồng hồ
// ---------------
// Đồng hồ chính là giờ AudioContext (`ctx`, giây). Vị trí trong bài được suy ra từ một chuỗi "mốc"
// (Anchor): từ mốc {ctx, pos, rate, loop}, tại giờ t ≥ ctx thì vị trí "ảo" v = pos + (t − ctx)·rate.
// Vị trí ảo tăng mãi; khi có loop [a, b] thì vị trí thật là wrapTime(v): qua b thì quay về a. Nhờ vậy
// ánh xạ giữa vị trí và giờ AudioContext luôn tuyến tính trong một mốc → lên lịch chính xác qua biên loop.
//
// - Bộ lập lịch (setInterval ~25 ms) lên lịch mọi nốt trong khoảng [scheduledUntil, v(now + lookahead))
//   tại đúng giờ AudioContext. Hình ảnh không dùng timer: UI đọc `player.time` mỗi frame.
// - `time` = vị trí đang được NGHE: tiếng lên lịch tại t ra loa ở t + độ trễ, nên time = wrap(v(now − latency)).
// - Đổi tốc độ/loop khi đang phát: các nốt đã lên lịch (đến giờ H ứng với scheduledUntil) giữ nguyên,
//   thêm mốc mới bắt đầu tại H với tốc độ/loop mới. Không nốt nào bị phát hai lần hay bị mất; tiếng
//   đổi tốc độ sau tối đa một lookahead, còn `time` liên tục vì đọc theo mốc có hiệu lực ở từng thời điểm.
// - seek/pause/load/kết thúc: dừng nhanh mọi tiếng của bài (không đụng tiếng người chơi), mốc mới.
//
// Đầu ra (VoiceSink): PianoSampler (Web Audio) hoặc MidiOutSink (MIDI ra đàn). Player chỉ dùng đồng hồ
// `sink.now()` nên mỗi sink có thể có đồng hồ riêng; đổi sink bằng setOutput(). Pedal của bài luôn được
// tính vào thời điểm nhả (prepareNotes), kể cả khi ra MIDI: không gửi CC64, chỉ trì hoãn note-off.
//
// Gõ nhịp "theo bài": tíc ở từng phách (lưới beatGrid từ Song.measures) được lên lịch trong cùng vòng lập lịch,
// qua cùng các đoạn [from, to) như nốt nhạc → khớp tốc độ / lặp A–B / tua. Đếm vào (play({countIn})): mốc đầu tiên
// lùi thêm một ô nhịp, các tíc đếm vào kêu trong khoảng chờ đó; `time` đứng yên ở vị trí bắt đầu cho tới khi bài chạy.
//
// Bè đệm (chế độ Sáng tác): setAccompaniment(parts, rack) — nốt của các bè (giây, đã đổi từ tick) được lên lịch trong
// CÙNG vòng lập lịch, cùng các đoạn [from, to) với nốt piano → đúng tốc độ / lặp A–B / tua / tạm dừng. Mỗi bè phát qua
// một VoiceSink riêng: InstrumentRack.sinkFor() (Web Audio, có âm lượng / pan từng bè), hoặc khi đầu ra là đàn MIDI
// thì output.forChannel(kênh, program) (kênh + program change riêng). Mỗi tiếng nhớ sink đã phát nó nên nhả đúng chỗ.
// Thời điểm được quy đổi theo đồng hồ của từng sink (sink.now() − output.now()), phòng khi hai sink khác đồng hồ.

import type { AccompanimentPart } from '../compose/types';
import type { Hand, Song } from '../core/song';
import type { InstrumentRack } from './InstrumentRack';
import type { PartMix, PlaybackEngine, PlayOptions, Voice, VoiceSink } from './types';
import { beatGrid, beatIndexAt, beatKind, EMPTY_GRID, type BeatGrid, type BeatState, type ClickSink } from './metronome';

export const MIN_RATE = 0.25;
export const MAX_RATE = 1.5;
/** Chu kỳ bộ lập lịch (ms). */
const TICK_MS = 25;
/** Lên lịch trước bao xa (giây giờ AudioContext). Tự nới ra nếu timer bị trình duyệt làm chậm (tab ẩn). */
const LOOKAHEAD = 0.15;
const MAX_LOOKAHEAD = 2;
/** Khoảng đệm khi bắt đầu phát/seek để kịp lên lịch nốt đầu tiên. */
const START_DELAY = 0.05;
/** Nốt trễ quá mức này (timer bị nghẽn) thì bỏ, không phát dồn. */
const LATE_DROP = 0.25;
/** Loop ngắn hơn mức này bị coi là không hợp lệ. */
const MIN_LOOP = 0.05;

// ───────────────────────── Hàm thuần: thời gian & lập lịch ─────────────────────────

export type Loop = [number, number] | null;

export interface Anchor {
  ctx: number; // giờ AudioContext
  pos: number; // vị trí ảo tại ctx
  rate: number;
  loop: Loop;
}

/** Vị trí ảo → vị trí thật trong bài (quay vòng trong loop sau khi chạm b). */
export function wrapTime(v: number, loop: Loop): number {
  if (!loop || v < loop[1]) return v;
  const [a, b] = loop;
  return a + ((v - b) % (b - a));
}

/** Vị trí ảo tại giờ t theo một mốc. */
export function virtualAt(anchor: Anchor, t: number): number {
  return anchor.pos + (t - anchor.ctx) * anchor.rate;
}

/** Giờ AudioContext ứng với vị trí ảo v theo một mốc. */
export function ctxAt(anchor: Anchor, v: number): number {
  return anchor.ctx + (v - anchor.pos) / anchor.rate;
}

/** Mốc có hiệu lực tại giờ t (mốc cuối cùng có ctx ≤ t; trước mốc đầu thì lấy mốc đầu). */
export function anchorAt(anchors: readonly Anchor[], t: number): Anchor {
  let found = anchors[0];
  for (const a of anchors) {
    if (a.ctx <= t) found = a;
    else break;
  }
  return found;
}

/**
 * Vị trí thật trong bài tại giờ t. Trước mốc đầu tiên (đang chờ tiếng ra loa sau khi bấm phát/seek)
 * thì đứng yên ở vị trí của mốc đó.
 */
export function songTimeAt(anchors: readonly Anchor[], t: number): number {
  const a = anchorAt(anchors, t);
  return wrapTime(t <= a.ctx ? a.pos : virtualAt(a, t), a.loop);
}

/** Một đoạn liên tục của bài: vị trí thật [from, to), vị trí ảo = vị trí thật + offset. */
export interface Segment {
  from: number;
  to: number;
  offset: number;
}

/**
 * Cắt khoảng ảo [v0, v1) thành các đoạn thật. Không loop: dừng ở `end`. Có loop [a, b]:
 * vòng 0 là [v0, b) (có thể bắt đầu trước a), vòng k ≥ 1 là [a, b) với offset = b + (k−1)·len − a.
 */
export function segments(v0: number, v1: number, loop: Loop, end: number): Segment[] {
  const out: Segment[] = [];
  if (!(v1 > v0)) return out;
  if (!loop) {
    const to = Math.min(v1, end);
    if (to > v0) out.push({ from: v0, to, offset: 0 });
    return out;
  }
  const [a, b] = loop;
  const len = b - a;
  let v = v0;
  if (v < b) {
    const to = Math.min(v1, b);
    out.push({ from: v, to, offset: 0 });
    v = to;
  }
  // Mỗi vòng k ≥ 1 bắt đầu ở vị trí ảo b + (k−1)·len.
  let k = Math.max(1, Math.floor((v - b) / len) + 1);
  while (v < v1 && out.length < 10000) {
    const base = b + (k - 1) * len;
    const offset = base - a;
    // Mép vòng gán thẳng a / b: tính bằng phép trừ (base − offset) lệch số thực (vd. 7.2 − 4.8 = 2.4000000000000004)
    // → nốt / phách nằm đúng tại a bị bỏ ở một số vòng.
    const from = v <= base ? a : v - offset;
    const to = v1 >= base + len ? b : v1 - offset;
    if (to > from) out.push({ from, to, offset });
    v = Math.max(v, Math.min(v1, base + len));
    k++;
  }
  return out;
}

/** Chỉ số đầu tiên có starts[i] ≥ x (mảng tăng dần). */
export function lowerBound(starts: ArrayLike<number>, x: number): number {
  let lo = 0;
  let hi = starts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export interface PreparedNotes {
  starts: Float64Array;
  /** Thời điểm nhả tiếng thật (giây trong bài) sau khi tính pedal và đánh lại cùng cao độ. */
  releaseAt: Float64Array;
  /** 1 = nốt trùng (cùng cao độ, cùng thời điểm bắt đầu với nốt trước) → không phát. */
  skip: Uint8Array;
}

/**
 * Tính thời điểm nhả cho từng nốt:
 * - Pedal đang xuống (đã xuống trước khi nốt kết thúc) → giữ tiếng tới lần nhả pedal kế tiếp.
 * - Cùng cao độ được đánh lại trước đó → nhả ngay lúc đánh lại.
 * - Không vượt quá `duration`.
 */
export function prepareNotes(
  notes: readonly { midi: number; start: number; end: number }[],
  pedal: readonly { time: number; down: boolean }[],
  duration: number,
): PreparedNotes {
  const n = notes.length;
  const starts = new Float64Array(n);
  const releaseAt = new Float64Array(n);
  const skip = new Uint8Array(n);
  const pedalTimes = pedal.map((p) => p.time);
  const lastBy = new Map<number, number>(); // midi → chỉ số nốt gần nhất cùng cao độ

  for (let i = 0; i < n; i++) {
    const note = notes[i];
    starts[i] = note.start;
    let release = note.end;
    // Trạng thái pedal ngay trước lúc nốt kết thúc.
    const k = lowerBound(pedalTimes, note.end) - 1;
    if (k >= 0 && pedal[k].down) {
      release = duration;
      for (let j = k + 1; j < pedal.length; j++) {
        if (!pedal[j].down) {
          release = pedal[j].time;
          break;
        }
      }
    }
    releaseAt[i] = Math.min(Math.max(release, note.end), duration);

    const prev = lastBy.get(note.midi);
    if (prev !== undefined) {
      if (notes[prev].start === note.start) {
        skip[i] = 1; // nốt trùng: nốt trước đã kêu, giữ nốt kéo dài hơn
        releaseAt[prev] = Math.max(releaseAt[prev], releaseAt[i]);
        continue;
      }
      releaseAt[prev] = Math.min(releaseAt[prev], note.start);
    }
    lastBy.set(note.midi, i);
  }
  return { starts, releaseAt, skip };
}

export function clampRate(rate: number): number {
  return Math.min(MAX_RATE, Math.max(MIN_RATE, Number.isFinite(rate) ? rate : 1));
}

/** Chuẩn hoá loop: sắp xếp, kẹp trong [0, duration]; quá ngắn thì null. */
export function normalizeLoop(range: Loop, duration: number): Loop {
  if (!range) return null;
  const a = Math.max(0, Math.min(range[0], range[1]));
  const b = Math.min(duration, Math.max(range[0], range[1]));
  return b - a >= MIN_LOOP ? [a, b] : null;
}

// ───────────────────────── Player ─────────────────────────

interface ActiveVoice {
  voice: Voice;
  /** Thời điểm nhả trong bài (giây thật). */
  endSong: number;
  /** Vị trí ảo = vị trí thật + offset (theo mốc hiện tại). */
  offset: number;
  /** Tay (nốt piano của bài) hoặc null (nốt bè đệm). */
  hand: Hand | null;
  /** partId của bè đệm, null = piano của bài. */
  part: string | null;
  /** Sink đã phát tiếng này. */
  sink: VoiceSink;
}

interface OwnedVoice {
  voice: Voice;
  hand: Hand | null;
  part: string | null;
  sink: VoiceSink;
}

/** Một bè đệm đã chuẩn bị để lập lịch. */
interface AccTrack {
  part: AccompanimentPart;
  /** Nốt đã sắp theo start. */
  notes: AccompanimentPart['notes'];
  prepared: PreparedNotes;
  sink: VoiceSink | null;
  muted: boolean;
}

/** Sắp nốt bè đệm theo start (rồi midi) — prepareNotes cần mảng tăng dần. Đã sắp thì trả lại chính mảng đó. */
export function sortAccompanimentNotes(notes: AccompanimentPart['notes']): AccompanimentPart['notes'] {
  for (let i = 1; i < notes.length; i++) {
    const a = notes[i - 1];
    const b = notes[i];
    if (a.start > b.start || (a.start === b.start && a.midi > b.midi)) {
      return [...notes].sort((x, y) => x.start - y.start || x.midi - y.midi);
    }
  }
  return notes;
}

function midiVolume(v: number): number {
  return Math.round(Math.max(0, Math.min(1, v)) * 127);
}
function midiPan(p: number): number {
  return Math.min(127, Math.round((Math.max(-1, Math.min(1, p || 0)) + 1) * 63.5));
}

export class Player implements PlaybackEngine {
  private sampler: VoiceSink;
  private _song: Song | null = null;
  private prepared: PreparedNotes = { starts: new Float64Array(0), releaseAt: new Float64Array(0), skip: new Uint8Array(0) };
  private _playing = false;
  private _rate = 1;
  private _loop: Loop = null;
  private readonly muted = new Set<Hand>();
  private readonly listeners = new Set<() => void>();

  /** Vị trí khi dừng. */
  private position = 0;
  /** Các mốc đồng hồ khi đang phát (tăng dần theo ctx). */
  private anchors: Anchor[] = [];
  /** Đã lên lịch các nốt có vị trí ảo < scheduledUntil. */
  private scheduledUntil = 0;
  /** Tiếng của bài chưa lên lịch nhả. */
  private active: ActiveVoice[] = [];
  /** Mọi tiếng của bài còn có thể đang kêu (để seek/pause dừng hết, kể cả tiếng đã lên lịch nhả). */
  private voices: OwnedVoice[] = [];
  /** Bè đệm (rỗng = bài thường). */
  private acc: AccTrack[] = [];
  private accParts: AccompanimentPart[] | null = null;
  private rack: InstrumentRack | null = null;
  private readonly partMix = new Map<string, PartMix>();
  /** Tắt tiếng piano của bài (solo một bè đệm). Khác setHandMuted: không đụng nút tắt tay của người dùng. */
  private pianoMuted = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastTickAt = -1;
  private lookahead = LOOKAHEAD;
  private latency = 0;

  /** Bù độ trễ thêm do người dùng hiệu chỉnh (giây), cộng vào độ trễ đo được (vd. tai nghe Bluetooth). */
  latencyOffset = 0;

  /** Gõ nhịp theo bài khi đang phát. */
  metronome = false;
  /** Cho phép đếm vào một ô nhịp khi play({ countIn: true }). */
  countIn = false;
  private click: ClickSink | null = null;
  private grid: BeatGrid = EMPTY_GRID;
  /** Đếm vào đang diễn ra: phách đầu kêu lúc `start` (giờ sink), mỗi phách `len` giây. */
  private counting: { start: number; len: number; beats: number; beatType: number } | null = null;

  constructor(sampler: VoiceSink) {
    this.sampler = sampler;
  }

  get song(): Song | null {
    return this._song;
  }
  get playing(): boolean {
    return this._playing;
  }
  get rate(): number {
    return this._rate;
  }
  get loop(): [number, number] | null {
    return this._loop;
  }
  get duration(): number {
    return this._song?.duration ?? 0;
  }

  /** Vị trí đang được nghe (giây trong bài). Đọc mỗi frame. */
  get time(): number {
    if (!this._playing || !this.anchors.length) return this.position;
    const t = songTimeAt(this.anchors, this.sampler.now() - this.latency);
    return Math.max(0, Math.min(t, this.duration));
  }

  /** Độ trễ đang dùng để căn hình theo tiếng (giây). */
  get outputLatency(): number {
    return this.latency;
  }

  /** Đầu ra hiện tại. */
  get output(): VoiceSink {
    return this.sampler;
  }

  /** Lưới phách của bài (rỗng nếu bài không có thông tin ô nhịp). */
  get beats(): BeatGrid {
    return this.grid;
  }

  /** Nơi phát tiếng tíc (gõ nhịp theo bài + đếm vào). */
  setClickSink(sink: ClickSink | null): void {
    this.click?.cancel();
    this.click = sink;
  }

  /** Phách đang được nghe: đếm vào, hoặc phách của bài khi đang phát. null nếu không có. */
  currentBeat(): BeatState | null {
    const heard = this.sampler.now() - this.latency;
    const c = this.counting;
    if (c && heard < c.start + c.beats * c.len) {
      if (heard < c.start) return null;
      const beat = Math.min(c.beats - 1, Math.floor((heard - c.start) / c.len));
      return { beat, beats: c.beats, kind: beatKind(beat, c.beats, c.beatType), countIn: true };
    }
    if (!this._playing) return null;
    const i = beatIndexAt(this.grid, this.time);
    if (i < 0) return null;
    return { beat: this.grid.beat[i], beats: this.grid.bar[i], kind: this.grid.kinds[i] as BeatState['kind'] };
  }

  /**
   * Đổi đầu ra (vd. PianoSampler ↔ MidiOutSink). Dừng nhanh mọi tiếng của bài trên đầu ra cũ (với MIDI là
   * gửi note-off); đang phát thì phát tiếp từ vị trí đang nghe trên đầu ra mới (như seek tại chỗ).
   * Không gọi releaseAll của đầu ra cũ (tiếng người chơi trên sampler không bị ảnh hưởng).
   */
  setOutput(sink: VoiceSink): void {
    if (sink === this.sampler) return;
    const pos = this.time;
    this.stopVoices(true);
    this.sampler = sink;
    this.bindAccSinks();
    if (this._playing) {
      this.position = pos;
      sink.unlock();
      this.latency = this.measureLatency();
      this.startFrom(pos);
      this.lastTickAt = -1;
      this.tick();
    }
    this.emit();
  }

  /** Nạp bài. Xoá bè đệm và cờ tắt tiếng piano (bài sáng tác: gọi setAccompaniment / setPianoMuted SAU load). */
  load(song: Song): void {
    this.stopVoices(true);
    this.stopTimer();
    this._playing = false;
    this._song = song;
    this.acc = [];
    this.accParts = null;
    // Cờ này thuộc bài (solo / tắt tiếng bè trong chế độ Sáng tác) — không để sót sang bài sau, nếu không bài mới im.
    this.pianoMuted = false;
    this.prepared = prepareNotes(song.notes, song.pedal, song.duration);
    this.grid = beatGrid(song.measures, song.duration);
    this._loop = null;
    this.position = 0;
    this.anchors = [];
    this.emit();
  }

  play(opts: PlayOptions = {}): void {
    const song = this._song;
    if (!song || this._playing) return;
    this.sampler.unlock();
    let pos = this.position;
    if (this._loop && (pos >= this._loop[1] || pos < 0)) pos = this._loop[0];
    if (!this._loop && pos >= song.duration - 1e-3) pos = 0;
    this._playing = true;
    this.latency = this.measureLatency();
    this.startFrom(pos, opts.countIn && this.countIn ? this.scheduleCountIn(pos) : 0);
    this.lastTickAt = -1;
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.tick();
    this.emit();
  }

  pause(): void {
    if (!this._playing) return;
    this.position = this.time;
    this._playing = false;
    this.stopTimer();
    this.stopVoices(true);
    this.anchors = [];
    this.emit();
  }

  seek(time: number): void {
    if (!this._song) return;
    let pos = Math.max(0, Math.min(Number.isFinite(time) ? time : 0, this._song.duration));
    if (this._loop && pos >= this._loop[1]) pos = this._loop[0];
    this.position = pos;
    if (this._playing) {
      this.stopVoices(true);
      this.startFrom(pos);
      this.tick();
    }
    this.emit();
  }

  setRate(rate: number): void {
    const r = clampRate(rate);
    if (r === this._rate) return;
    if (this._playing) this.rebase(r, this._loop);
    this._rate = r;
    this.emit();
  }

  setLoop(range: [number, number] | null): void {
    const loop = this._song ? normalizeLoop(range, this._song.duration) : null;
    if (!loop && !this._loop) return;
    if (loop && this._loop && loop[0] === this._loop[0] && loop[1] === this._loop[1]) return;
    if (!this._playing) {
      this._loop = loop;
      if (loop && this.position >= loop[1]) this.position = loop[0];
      this.emit();
      return;
    }
    const horizon = this.rebase(this._rate, loop);
    this._loop = loop;
    // Vị trí đã lên lịch tới đã vượt quá b mới → nhảy về a.
    if (loop && horizon >= loop[1]) {
      this.position = loop[0];
      this.stopVoices(true);
      this.startFrom(loop[0]);
      this.tick();
    }
    this.emit();
  }

  setHandMuted(hand: Hand, muted: boolean): void {
    if (muted === this.muted.has(hand)) return;
    if (muted) {
      this.muted.add(hand);
      const now = this.sampler.now();
      // Dừng cả tiếng đã lên lịch (kể cả đã lên lịch nhả) của tay này.
      for (const v of this.voices) if (v.hand === hand) v.sink.release(v.voice, this.sinkTime(v.sink, now, now), true);
      this.voices = this.voices.filter((v) => v.hand !== hand);
      this.active = this.active.filter((a) => a.hand !== hand);
    } else {
      this.muted.delete(hand);
    }
    this.emit();
  }

  isHandMuted(hand: Hand): boolean {
    return this.muted.has(hand);
  }

  // ───────── bè đệm (chế độ Sáng tác) ─────────

  /** Các bè đệm đang dùng (null = không có). */
  get accompaniment(): readonly AccompanimentPart[] | null {
    return this.accParts;
  }

  /**
   * Đặt / thay các bè đệm. Gọi lại mỗi khi bài đổi: đang phát thì KHÔNG dừng bài, không cắt tiếng piano; tiếng đệm
   * đang kêu được nhả nhanh, danh sách mới được lên lịch ngay từ vị trí đang phát. null / [] = bỏ bè đệm.
   * `rack`: nơi phát Web Audio (null → chỉ phát được khi đầu ra là MIDI). Bắt đầu nạp mẫu cho các nhạc cụ cần.
   * Gọi sau load(song) (load xoá bè đệm). Thời lượng bài = song.duration: nốt sau đó không phát.
   */
  setAccompaniment(parts: AccompanimentPart[] | null, rack: InstrumentRack | null): void {
    this.releaseAccVoices();
    this.rack = rack;
    this.accParts = parts && parts.length ? parts : null;
    const duration = this._song?.duration ?? Infinity;
    this.acc = (this.accParts ?? []).map((part) => {
      const notes = sortAccompanimentNotes(part.notes);
      const mix = this.partMix.get(part.partId);
      if (mix) rack?.setPartMix(part.partId, mix);
      return { part, notes, prepared: prepareNotes(notes, [], duration), sink: null, muted: mix?.muted ?? false };
    });
    this.bindAccSinks();
    for (const t of this.acc) void rack?.ensure(t.part.instrument);
    // Đang phát: lên lịch bè mới cho phần cửa sổ piano đã lên lịch (now → scheduledUntil).
    if (this._playing && this._song && this.anchors.length && this.acc.length) {
      const cur = this.anchors[this.anchors.length - 1];
      const now = this.sampler.now();
      const from = cur.ctx > now ? cur.pos : virtualAt(cur, now);
      if (this.scheduledUntil > from) this.scheduleRange(from, this.scheduledUntil, cur, now, this._song, false);
    }
  }

  /**
   * Trộn âm một bè đệm: âm lượng / pan / tắt tiếng. Web Audio: chuyển cho InstrumentRack; MIDI: gửi CC7 / CC10.
   * Tắt tiếng thì dừng ngay tiếng đang kêu và không lên lịch bè đó nữa. Solo: UI tự tính
   * (muted = muted || (có bè solo && !solo)) và dùng setPianoMuted cho piano của bài. Gọi trước hay sau setAccompaniment đều được.
   */
  setPartMix(partId: string, mix: Partial<PartMix>): void {
    const prev = this.partMix.get(partId) ?? { volume: 0.8, pan: 0, muted: false };
    const next: PartMix = { ...prev, ...mix };
    this.partMix.set(partId, next);
    this.rack?.setPartMix(partId, next);
    for (const t of this.acc) {
      if (t.part.partId !== partId) continue;
      t.muted = next.muted;
      if (t.sink?.control && this.sampler.forChannel) {
        t.sink.control(7, midiVolume(next.volume));
        t.sink.control(10, midiPan(next.pan));
      }
    }
    if (next.muted && !prev.muted) this.stopVoicesWhere((v) => v.part === partId);
  }

  /** Tắt tiếng piano của bài (vd. solo một bè đệm). Nốt vẫn hiển thị. */
  setPianoMuted(muted: boolean): void {
    if (muted === this.pianoMuted) return;
    this.pianoMuted = muted;
    if (muted) this.stopVoicesWhere((v) => v.part === null);
    this.emit();
  }

  get isPianoMuted(): boolean {
    return this.pianoMuted;
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  dispose(): void {
    this.stopTimer();
    this.stopVoices(true);
    this._playing = false;
    this.listeners.clear();
  }

  // ───────── nội bộ ─────────

  private measureLatency(): number {
    return Math.max(0, this.sampler.outputLatency() + this.latencyOffset);
  }

  /** Bắt đầu một chuỗi mốc mới tại vị trí pos (sau START_DELAY, cộng thêm `delay` giây — vd. đếm vào). */
  private startFrom(pos: number, delay = 0): void {
    const now = this.sampler.now();
    this.anchors = [{ ctx: now + START_DELAY + delay, pos, rate: this._rate, loop: this._loop }];
    this.scheduledUntil = pos;
    this.active = [];
  }

  /**
   * Thêm mốc mới tại giờ H ứng với scheduledUntil (mọi thứ trước H đã lên lịch và giữ nguyên).
   * Vị trí ảo được đặt lại = vị trí thật tại H. Trả về vị trí thật tại H.
   */
  private rebase(rate: number, loop: Loop): number {
    this.tick(); // đảm bảo đã lên lịch tới now + lookahead → H ≥ now
    const cur = this.anchors[this.anchors.length - 1];
    const vH = this.scheduledUntil;
    const tH = Math.max(ctxAt(cur, vH), cur.ctx);
    const sH = wrapTime(vH, cur.loop);
    const delta = vH - sH;
    for (const a of this.active) a.offset -= delta;
    this.scheduledUntil = sH;
    this.anchors.push({ ctx: tH, pos: sH, rate, loop });
    return sH;
  }

  /**
   * Lên lịch một ô nhịp đếm vào trước vị trí pos (số phách và độ dài phách của ô chứa pos, theo tốc độ đang phát;
   * bài không có ô nhịp → 4 phách 0,5 s). Trả về thời gian (giây) cần lùi mốc bắt đầu.
   */
  private scheduleCountIn(pos: number): number {
    if (!this.click) return 0;
    const g = this.grid;
    let beats = 4;
    let beatType = 4;
    let len = 0.5;
    if (g.times.length) {
      // Phách tại pos (hoặc phách đầu tiên sau pos).
      let i = beatIndexAt(g, pos);
      if (i < 0) {
        i = 0;
        while (i < g.times.length - 1 && g.times[i] < pos) i++;
      }
      beats = g.bar[i];
      len = g.lens[i];
      beatType = g.unit[i];
    }
    const wall = len / this._rate;
    const start = this.sampler.now() + START_DELAY;
    for (let k = 0; k < beats; k++) this.click.play(start + k * wall, beatKind(k, beats, beatType));
    this.counting = { start, len: wall, beats, beatType };
    return beats * wall;
  }

  private tick(): void {
    const song = this._song;
    if (!song || !this._playing || !this.anchors.length) return;
    const now = this.sampler.now();

    // Timer bị trình duyệt làm chậm (tab ẩn) → nới lookahead cho lần sau.
    if (this.lastTickAt >= 0) {
      const gap = now - this.lastTickAt;
      this.lookahead = Math.min(MAX_LOOKAHEAD, Math.max(LOOKAHEAD, gap * 1.5 + 0.05));
    }
    this.lastTickAt = now;
    this.latency = this.measureLatency();

    // Mẫu chưa nạp xong / AudioContext chưa chạy: giữ nguyên vị trí, đẩy mốc tới.
    if (!this.sampler.loaded || !this.accLoaded()) {
      const a = this.anchors[this.anchors.length - 1];
      // max: giữ khoảng chờ đếm vào (mốc đang ở tương lai) thay vì kéo về sớm hơn.
      this.anchors = [{ ...a, ctx: Math.max(a.ctx, now + START_DELAY), pos: this.scheduledUntil }];
      return;
    }

    // Kết thúc bài (không loop): khi vị trí đang nghe chạm cuối bài.
    const cur = this.anchors[this.anchors.length - 1];
    if (!cur.loop && songTimeAt(this.anchors, now - this.latency) >= song.duration) {
      this.finish();
      return;
    }

    // Bỏ các mốc cũ không còn cần cho `time`.
    while (this.anchors.length > 1 && this.anchors[1].ctx <= now - this.latency - 0.5) this.anchors.shift();

    const vTo = virtualAt(cur, now + this.lookahead);
    if (vTo > this.scheduledUntil) {
      this.scheduleRange(this.scheduledUntil, vTo, cur, now, song, true);
      // Gõ nhịp theo bài: tíc ở các phách nằm trong cùng các đoạn vừa lên lịch.
      if (this.metronome && this.click && this.grid.times.length) {
        const { times, kinds } = this.grid;
        for (const seg of segments(this.scheduledUntil, vTo, cur.loop, song.duration)) {
          const end = lowerBound(times, seg.to);
          for (let i = lowerBound(times, seg.from); i < end; i++) {
            const t = ctxAt(cur, times[i] + seg.offset);
            if (t < now - 0.05) continue;
            this.click.play(Math.max(t, now), kinds[i] as BeatState['kind']);
          }
        }
      }
      this.scheduledUntil = vTo;
    }

    // Lên lịch nhả cho tiếng có thời điểm nhả nằm trong cửa sổ đã lên lịch.
    const keep: ActiveVoice[] = [];
    for (const a of this.active) {
      const vEnd = (cur.loop ? Math.min(a.endSong, cur.loop[1]) : a.endSong) + a.offset;
      if (vEnd < this.scheduledUntil) a.sink.release(a.voice, this.sinkTime(a.sink, Math.max(ctxAt(cur, vEnd), now), now));
      else keep.push(a);
    }
    this.active = keep;
    if (this.voices.length > 64 + 32 * this.acc.length) this.voices = this.voices.filter((v) => !v.voice.ended);
  }

  /** Lên lịch nốt có vị trí ảo trong [v0, v1) theo mốc `cur`: piano của bài (nếu `piano`) và mọi bè đệm. */
  private scheduleRange(v0: number, v1: number, cur: Anchor, now: number, song: Song, piano: boolean): void {
    const segs = segments(v0, v1, cur.loop, song.duration);
    if (piano && !this.pianoMuted) {
      const { starts, skip } = this.prepared;
      const sink = this.sampler;
      for (const seg of segs) {
        const end = lowerBound(starts, seg.to);
        for (let i = lowerBound(starts, seg.from); i < end; i++) {
          const note = song.notes[i];
          if (skip[i] || this.muted.has(note.hand)) continue;
          const t = ctxAt(cur, note.start + seg.offset);
          if (t < now - LATE_DROP) continue;
          const voice = sink.play(note.midi, note.velocity, Math.max(t, now));
          if (!voice) continue;
          this.voices.push({ voice, hand: note.hand, part: null, sink });
          this.active.push({ voice, endSong: this.prepared.releaseAt[i], offset: seg.offset, hand: note.hand, part: null, sink });
        }
      }
    }
    for (const track of this.acc) {
      const sink = track.sink;
      if (!sink || track.muted) continue;
      const { starts, skip, releaseAt } = track.prepared;
      const part = track.part.partId;
      const shift = sink === this.sampler ? 0 : sink.now() - now;
      for (const seg of segs) {
        const end = lowerBound(starts, seg.to);
        for (let i = lowerBound(starts, seg.from); i < end; i++) {
          if (skip[i]) continue;
          const note = track.notes[i];
          const t = ctxAt(cur, note.start + seg.offset);
          if (t < now - LATE_DROP) continue;
          const voice = sink.play(note.midi, note.velocity, Math.max(t, now) + shift);
          if (!voice) continue;
          this.voices.push({ voice, hand: null, part, sink });
          this.active.push({ voice, endSong: releaseAt[i], offset: seg.offset, hand: null, part, sink });
        }
      }
    }
  }

  /** Giờ `t` (đồng hồ đầu ra chính) đổi sang đồng hồ của `sink`. */
  private sinkTime(sink: VoiceSink, t: number, now: number): number {
    return sink === this.sampler ? t : t + (sink.now() - now);
  }

  /** Chọn sink cho từng bè đệm theo đầu ra hiện tại (MIDI → kênh riêng; Web Audio → InstrumentRack). */
  private bindAccSinks(): void {
    const out = this.sampler;
    for (const t of this.acc) {
      const p = t.part;
      if (out.forChannel) {
        t.sink = out.forChannel(p.channel, p.program);
        const mix = this.partMix.get(p.partId);
        if (mix && t.sink.control) {
          t.sink.control(7, midiVolume(mix.volume));
          t.sink.control(10, midiPan(mix.pan));
        }
      } else {
        t.sink = this.rack ? this.rack.sinkFor(p.partId, p.instrument) : null;
      }
    }
  }

  /** Mọi bè đệm (không tắt tiếng) đã sẵn sàng phát. */
  private accLoaded(): boolean {
    for (const t of this.acc) if (!t.muted && t.sink && !t.sink.loaded) return false;
    return true;
  }

  /** Nhả nhanh mọi tiếng bè đệm (không đụng piano). */
  private releaseAccVoices(): void {
    this.stopVoicesWhere((v) => v.part !== null);
  }

  /** Dừng nhanh (huỷ cả tiếng đã lên lịch) các tiếng thoả `pred`. */
  private stopVoicesWhere(pred: (v: OwnedVoice) => boolean): void {
    const now = this.sampler.now();
    for (const v of this.voices) if (pred(v)) v.sink.release(v.voice, this.sinkTime(v.sink, now, now), true);
    this.voices = this.voices.filter((v) => !pred(v));
    this.active = this.active.filter((a) => !pred(a));
  }

  private finish(): void {
    this._playing = false;
    this.position = this.duration;
    this.stopTimer();
    const now = this.sampler.now();
    for (const v of this.voices) v.sink.release(v.voice, this.sinkTime(v.sink, now, now));
    this.voices = [];
    this.active = [];
    this.anchors = [];
    this.emit();
  }

  /** Dừng mọi tiếng của bài (huỷ cả tiếng đã lên lịch nhưng chưa kêu), kể cả tíc gõ nhịp / đếm vào. */
  private stopVoices(fast: boolean): void {
    this.click?.cancel();
    this.counting = null;
    const now = this.sampler.now();
    for (const v of this.voices) v.sink.release(v.voice, this.sinkTime(v.sink, now, now), fast);
    this.voices = [];
    this.active = [];
  }

  private stopTimer(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  private emit(): void {
    for (const cb of this.listeners) cb();
  }
}
