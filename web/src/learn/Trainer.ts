// Bộ máy bài tập: hỏi câu do mức sinh ra (levels.ts), nhận phím người học (mọi nguồn nhập), chấm theo kiểu câu
// (một phím · chuỗi đúng thứ tự · đủ nốt hợp âm), phản hồi, gợi ý, thống kê nốt hay sai, kỷ lục.
// Hai chế độ: Luyện (số câu cố định, có gợi ý) và Thử thách (60 giây, 3 mạng, điểm theo tốc độ + chuỗi đúng).
import { levelById, LEVELS, type Category, type Level, type Question } from './levels';
import { pitchClass } from './notes';
import { nextStep, passed, PASS_ACCURACY, stars } from './path';
import { courseTrack, focusCourse } from './progress';
import { dayKey, planSession, type BlockRole, type SessionPlan } from './session';
import { isSongStep } from './songs';

export type TrainerMode = 'practice' | 'challenge';

/** Độ đều (1 = các khoảng giữa hai nốt bằng nhau) và lệch tốc độ (+ nhanh hơn / − chậm hơn tiếng tíc). */
export interface Timing {
  steadiness: number;
  tempo: number;
}

/** Kết quả một câu tiết tấu (bài Nhịp). */
export interface RhythmScore {
  /** Lệch từng nốt so với phách (ms, + muộn / − sớm); null = trượt (không gõ trong khung). */
  offsets: (number | null)[];
  /** Số lần gõ thừa (ngoài khung mọi nốt, hoặc vào chỗ dấu lặng). */
  extra: number;
  /** Trung bình |lệch| (ms) và lệch chung (ms, + muộn) của các nốt trúng. */
  meanMs: number;
  biasMs: number;
  /** Độ chính xác 0–1 (1 = đúng phách tuyệt đối). */
  precision: number;
  /** Lệch quá ngưỡng này (ms) thì báo nốt đó sớm / muộn. */
  tolMs: number;
}

/** Câu tiết tấu đang chơi: đồng hồ phách (vẽ chấm đếm) và lệch các nốt đã gõ. */
export interface RhythmLive {
  /** performance.now() của tiếng đếm vào đầu tiên; ms một phách; số tiếng đếm vào; tổng số phách của câu. */
  t0: number;
  beatMs: number;
  countIn: number;
  beats: number;
  offsets: (number | null)[];
  extra: number;
  tolMs: number;
  /** Đã chấm xong (nốt còn null là trượt). */
  done: boolean;
}

export type Feedback =
  | { kind: 'right'; midi: number; ms: number; firstTry: boolean; points?: number; timing?: Timing; rhythm?: RhythmScore }
  /** Đủ nốt nhưng chưa đều / lệch tốc độ (bài theo tiếng tíc), hoặc tiết tấu chưa đúng (`rhythm`): luyện thì chơi lại,
   *  thử thách thì mất mạng. */
  | ({ kind: 'uneven'; rhythm?: RhythmScore } & Timing)
  /** Bấm đúng một nốt của chuỗi / hợp âm (chưa xong câu). */
  | { kind: 'step'; midi: number }
  | { kind: 'wrong'; midi: number }
  /** Đúng tên nốt nhưng sai quãng tám. */
  | { kind: 'octave'; midi: number };

export interface TrainerResult {
  level: string;
  mode: TrainerMode;
  total: number;
  firstTry: number;
  accuracy: number;
  avgMs: number;
  bestStreak: number;
  weak: number[];
  previousBest: { accuracy: number; avgMs: number } | null;
  /** Thử thách. */
  score?: number;
  previousScore?: number | null;
  /** Bài theo tiếng tíc: độ đều trung bình. */
  steadiness?: number;
  /** Lượt luyện đầy đủ (tính sao / kỷ lục / mở bài); khối ngắn của buổi tập thì không. */
  full: boolean;
  /** Lượt đầy đủ: sao của lượt này, đạt ≥ 80 %, lần đầu đạt, bài kế tiếp của lộ trình. */
  stars?: number;
  passed?: boolean;
  newlyPassed?: boolean;
  next?: string | null;
  /** Khối cuối của buổi tập hằng ngày vừa xong. */
  sessionDone?: boolean;
}

/** Đang chạy một khối của buổi tập hằng ngày. */
export interface SessionRun {
  index: number;
  total: number;
  role: BlockRole;
}

export interface TodayStats {
  /** Phút tập hôm nay (ms), mục tiêu (ms). */
  ms: number;
  goalMs: number;
  sessionDone: boolean;
  /** Số ngày liên tiếp đạt mục tiêu (tính tới hôm nay, hoặc hôm qua nếu hôm nay chưa đạt). */
  streak: number;
  goalMet: boolean;
}

export interface ChallengeState {
  endsAt: number;
  lives: number;
  score: number;
  correct: number;
}

export interface TrainerState {
  status: 'idle' | 'asking' | 'done';
  level: Level;
  mode: TrainerMode;
  /** Câu đang hỏi (0-based); tổng số câu (thử thách: null = tới khi hết giờ / hết mạng). */
  index: number;
  total: number | null;
  question: Question | null;
  /** Các phím đã bấm đúng của câu (chuỗi: theo thứ tự; hợp âm: theo lúc bấm). */
  progress: number[];
  misses: number;
  hinted: boolean;
  feedback: Feedback | null;
  streak: number;
  challenge: ChallengeState | null;
  /** Đang phát âm thanh của câu (luyện tai) — phím bấm lúc này không tính. */
  listening: boolean;
  /** Đang phát mẫu (luyện ngón, tiết tấu): nốt thứ mấy của câu đang kêu (−1 = đang đếm vào). */
  demo: number | null;
  /** Câu tiết tấu: đồng hồ phách và lệch từng nốt (null = chưa bắt đầu / không phải bài Nhịp). */
  rhythm: RhythmLive | null;
  /** Khối của buổi tập hằng ngày (null = bài tự chọn / từ lộ trình). */
  session: SessionRun | null;
  result: TrainerResult | null;
}

interface NoteStat {
  n: number;
  ok: number;
  ms: number;
}

interface Store {
  /** Thống kê từng phím theo nhóm bài (câu một phím). */
  notes: Partial<Record<Category, Record<string, NoteStat>>>;
  best: Record<string, { accuracy: number; avgMs: number }>;
  bestScore: Record<string, number>;
  labels?: boolean;
  last?: string;
  mode?: TrainerMode;
  /** Lần chơi gần nhất của từng mức (ms epoch) — chọn bài ôn. */
  played?: Record<string, number>;
  /** Theo ngày (YYYY-MM-DD): thời gian tập, đã xong buổi tập chính chưa. */
  days?: Record<string, { ms: number; session?: boolean }>;
  session?: SessionPlan;
  /** Độ chính xác các lượt đầy đủ của từng bài (cũ → mới, giữ lượt đầu tiên + 29 lượt gần nhất) — để thấy tiến bộ. */
  history?: Record<string, Attempt[]>;
  /** Bài học của khoá học đã hoàn thành (id bài học → ms epoch lần đầu xong). */
  lessons?: Record<string, number>;
}

/** Một lượt đầy đủ: lúc chơi (ms epoch) và độ chính xác. */
export interface Attempt {
  t: number;
  a: number;
}

const HISTORY_MAX = 30;

/** Mục tiêu mỗi ngày: tập đủ 10 phút hoặc xong buổi tập hằng ngày. */
export const DAILY_GOAL_MS = 10 * 60_000;
/** Một lượt bỏ dở / để quên tính tối đa chừng này vào thời gian tập. */
const MAX_RUN_MS = 20 * 60_000;

const STORE_KEY = 'piem.learn';
const OLD_STORE_KEY = 'piem.learn.finder';
const HINT_AFTER_MISSES = 2;
const NEXT_DELAY_MS = 600;
const RETRY_DELAY_MS = 1600;
export const CHALLENGE_SECONDS = 60;
export const CHALLENGE_LIVES = 3;
/** Số tiếng tíc đếm vào trước bài theo tốc độ. */
export const COUNT_IN = 4;
/** Ngưỡng qua câu theo tiếng tíc: đều ≥ 80 %, lệch tốc độ ≤ 20 %. */
const MIN_STEADY = 0.8;
const MAX_TEMPO_DEV = 0.2;
/** Bài Nhịp: khung nhận một lần gõ quanh phách của nốt = 0,3 phách (150–250 ms). */
const RHYTHM_WINDOW = 0.3;
const RHYTHM_WINDOW_MS: [number, number] = [150, 250];
/** Qua câu tiết tấu: trúng mọi nốt (từng nốt trong ngưỡng RHYTHM_NOTE_TOL), không gõ thừa, lệch chung ≤ max(0,15 phách, 120 ms) (micro / loa trễ đều đều),
 *  độ lệch quanh lệch chung trung bình ≤ max(0,12 phách, 70 ms). */
const RHYTHM_BIAS = 0.15;
const RHYTHM_BIAS_MS = 120;
const RHYTHM_SPREAD = 0.12;
const RHYTHM_SPREAD_MS = 70;
/** Mỗi nốt lệch tối đa max(0,2 phách, 120 ms); quá thì báo nốt đó sớm / muộn (và chưa qua câu). */
const RHYTHM_NOTE_TOL = 0.2;
const RHYTHM_NOTE_TOL_MS = 120;
/** Hai lần gõ cách nhau dưới chừng này (ms) là một (bấm hai phím cùng lúc, micro bắt lại tiếng ngân). */
const RHYTHM_DEBOUNCE_MS = 90;

/** Lúc bắt đầu từng nốt kêu (phách tính từ đầu câu) và tổng số phách. */
export function rhythmOnsets(durations: number[]): { onsets: number[]; total: number } {
  const onsets: number[] = [];
  let pos = 0;
  for (const d of durations) {
    if (d > 0) onsets.push(pos);
    pos += Math.abs(d);
  }
  return { onsets, total: pos };
}

/** Lượt gõ của một câu tiết tấu (nội bộ Trainer). */
interface RhythmRun {
  q: Question;
  /** performance.now() của phách đầu câu (đã cộng độ trễ loa). */
  start: number;
  beatMs: number;
  /** Lúc bắt đầu từng nốt (ms từ `start`). */
  onsets: number[];
  window: number;
  offsets: (number | null)[];
  extra: number;
  lastPress: number;
  /** Có dấu lặng cuối câu: chờ hết dấu lặng mới chấm (gõ vào đó là thừa). */
  trailingRest: boolean;
  totalMs: number;
  live: RhythmLive;
}

function loadStore(): Store {
  const empty: Store = { notes: {}, best: {}, bestScore: {} };
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const s = JSON.parse(raw) as Partial<Store>;
      return { ...empty, ...s, notes: s.notes ?? {}, best: s.best ?? {}, bestScore: s.bestScore ?? {} };
    }
    // Dữ liệu trò Tìm phím cũ (P1) → nhóm 'find'.
    const old = localStorage.getItem(OLD_STORE_KEY);
    if (old) {
      const o = JSON.parse(old) as { notes?: Record<string, NoteStat>; best?: Store['best']; labels?: boolean; last?: string };
      return { ...empty, notes: { find: o.notes ?? {} }, best: o.best ?? {}, labels: o.labels, last: o.last };
    }
  } catch {
    // hỏng → bắt đầu lại
  }
  return empty;
}

export class Trainer {
  private store = loadStore();
  private listeners = new Set<() => void>();
  private _state: TrainerState = Trainer.idle(LEVELS[0], 'practice');
  private askedAt = 0;
  private timers: number[] = [];
  private times: number[] = [];
  private firstTry = 0;
  private bestStreak = 0;
  private missCount = new Map<number, number>();
  private blockUntil = 0;
  /** Lúc bấm đúng từng nốt của câu theo tiếng tíc (performance.now). */
  private stepTimes: number[] = [];
  private steadiness: number[] = [];
  private runStartedAt = 0;
  /** App phát âm thanh câu hỏi (luyện tai, mẫu luyện ngón); trả về thời lượng (ms). */
  player: ((p: NonNullable<Question['play']>) => number) | null = null;
  /** Được học bài này không (giấy phép) — buổi tập hằng ngày chỉ xếp bài được phép. */
  allowStep: ((id: string) => boolean) | null = null;
  /** App mở màn học bài hát cho khối "song:…" của buổi tập. */
  songRunner: ((id: string, run: SessionRun) => void) | null = null;
  /** App gõ tiếng tíc: `countIn` tiếng đếm vào rồi tới tổng `beats` phách; trả về thời lượng đếm vào (ms).
   *  `latency` (nếu có): độ trễ loa (ms) — tiếng tíc nghe muộn chừng đó, bài Nhịp dời phách theo. */
  metronome: { start(bpm: number, countIn: number, beats: number): number; stop(): void; latency?(): number } | null = null;
  private rhythmRun: RhythmRun | null = null;

  private static idle(level: Level, mode: TrainerMode): TrainerState {
    return {
      status: 'idle',
      level,
      mode,
      index: 0,
      total: mode === 'practice' ? level.questions : null,
      question: null,
      progress: [],
      misses: 0,
      hinted: false,
      feedback: null,
      streak: 0,
      challenge: null,
      listening: false,
      demo: null,
      rhythm: null,
      session: null,
      result: null,
    };
  }

  get state(): TrainerState {
    return this._state;
  }

  get active(): boolean {
    return this._state.status !== 'idle';
  }

  get showLabels(): boolean {
    return !!this.store.labels;
  }

  setShowLabels(on: boolean): void {
    this.store.labels = on;
    this.save();
    this.emit();
  }

  get lastLevel(): string {
    return this.store.last ?? LEVELS[0].id;
  }

  get lastMode(): TrainerMode {
    return this.store.mode ?? 'practice';
  }

  best(id: string): { accuracy: number; avgMs: number } | null {
    return this.store.best[id] ?? null;
  }

  bestScore(id: string): number | null {
    return this.store.bestScore[id] ?? null;
  }

  /** Các lượt đầy đủ của một bài (cũ → mới). */
  history(id: string): Attempt[] {
    return this.store.history?.[id] ?? [];
  }

  /** Lần chơi gần nhất (ms epoch) của một bài. */
  lastPlayed(id: string): number | null {
    return this.store.played?.[id] ?? null;
  }

  /** Thời điểm hoàn thành một bài học của khoá học (null = chưa). */
  lessonDone(id: string): number | null {
    return this.store.lessons?.[id] ?? null;
  }

  get lessonsDone(): Readonly<Record<string, number>> {
    return this.store.lessons ?? {};
  }

  /** Ghi bài học đã hoàn thành; trả về true nếu là lần đầu. */
  markLesson(id: string): boolean {
    const lessons = (this.store.lessons ??= {});
    if (lessons[id]) return false;
    lessons[id] = Date.now();
    this.save();
    this.emit();
    return true;
  }

  private pushHistory(id: string, accuracy: number): void {
    const all = (this.store.history ??= {});
    const list = [...(all[id] ?? []), { t: Date.now(), a: Math.round(accuracy * 1000) / 1000 }];
    // Giữ lượt đầu tiên (mốc "lúc mới học") và các lượt gần nhất.
    all[id] = list.length > HISTORY_MAX ? [list[0], ...list.slice(list.length - HISTORY_MAX + 1)] : list;
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Bắt đầu một lượt. `questions`: số câu (khối ngắn); `session`: khối của buổi tập hằng ngày. */
  start(id: string, mode: TrainerMode = 'practice', opts: { questions?: number; session?: SessionRun } = {}): void {
    const level = levelById(id);
    this.addPractice();
    this.clearTimers();
    this.metronome?.stop();
    this.times = [];
    this.firstTry = 0;
    this.bestStreak = 0;
    this.steadiness = [];
    this.missCount.clear();
    this.runStartedAt = performance.now();
    if (!opts.session) {
      this.store.last = level.id;
      this.store.mode = mode;
    }
    this.save();
    this._state = {
      ...Trainer.idle(level, mode),
      total: mode === 'practice' ? (opts.questions ?? level.questions) : null,
      session: opts.session ?? null,
      status: 'asking',
      challenge:
        mode === 'challenge'
          ? { endsAt: performance.now() + CHALLENGE_SECONDS * 1000, lives: CHALLENGE_LIVES, score: 0, correct: 0 }
          : null,
    };
    if (mode === 'challenge') this.later(() => this.finish(), CHALLENGE_SECONDS * 1000);
    this.ask(0);
  }

  stop(): void {
    this.addPractice();
    this.clearTimers();
    this.metronome?.stop();
    this.rhythmRun = null;
    this._state = Trainer.idle(this._state.level, this._state.mode);
    this.emit();
  }

  // ---------------------------------------------------------------- lộ trình & buổi tập hằng ngày

  /** Kế hoạch buổi tập hôm nay (lập lần đầu mở trong ngày). */
  get plan(): SessionPlan {
    const today = dayKey();
    if (this.store.session?.date !== today) {
      this.store.session = { date: today, ...this.makePlan(), index: 0, extra: 0 };
      this.save();
    }
    return this.store.session;
  }

  /** Bắt đầu / tiếp tục buổi tập; đã xong thì lập một buổi tập thêm. */
  startSession(): void {
    let plan = this.plan;
    if (plan.index >= plan.blocks.length) {
      plan = { date: plan.date, ...this.makePlan(), index: 0, extra: plan.extra + 1 };
      this.store.session = plan;
      this.save();
    }
    this.startBlock(plan.index);
  }

  /** Khối kế tiếp của buổi tập (sau màn kết quả). */
  nextBlock(): void {
    const plan = this.plan;
    if (plan.index < plan.blocks.length) this.startBlock(plan.index);
  }

  today(): TodayStats {
    const days = this.store.days ?? {};
    const met = (key: string) => !!days[key] && (days[key].ms >= DAILY_GOAL_MS || !!days[key].session);
    const d = new Date();
    const todayKey = dayKey(d);
    const goalMet = met(todayKey);
    if (!goalMet) d.setDate(d.getDate() - 1);
    let streak = 0;
    while (met(dayKey(d))) {
      streak++;
      d.setDate(d.getDate() - 1);
    }
    return { ms: days[todayKey]?.ms ?? 0, goalMs: DAILY_GOAL_MS, sessionDone: !!days[todayKey]?.session, streak, goalMet };
  }

  /** Thời gian tập `n` ngày gần nhất (cũ → mới, gồm hôm nay). */
  recentDays(n: number): { date: string; ms: number; goalMet: boolean }[] {
    const days = this.store.days ?? {};
    const out: { date: string; ms: number; goalMet: boolean }[] = [];
    const d = new Date();
    d.setDate(d.getDate() - (n - 1));
    for (let i = 0; i < n; i++) {
      const key = dayKey(d);
      const e = days[key];
      out.push({ date: key, ms: e?.ms ?? 0, goalMet: !!e && (e.ms >= DAILY_GOAL_MS || !!e.session) });
      d.setDate(d.getDate() + 1);
    }
    return out;
  }

  /** Tổng thời gian đã tập (ms). */
  get practiceTotalMs(): number {
    return Object.values(this.store.days ?? {}).reduce((s, d) => s + (d.ms ?? 0), 0);
  }

  /** Quyền học đổi (dùng thử / hết hạn) hoặc đổi khoá đang học: lập lại kế hoạch hôm nay nếu buổi tập chưa bắt đầu. */
  refreshPlan(): void {
    const plan = this.store.session;
    if (!plan || plan.date !== dayKey() || plan.index > 0) return;
    const next = this.makePlan();
    plan.blocks = next.blocks;
    plan.course = next.course;
    this.save();
    this.emit();
  }

  /** Lập kế hoạch theo khoá đang học (xong mọi khoá → lộ trình Solo, chỉ còn ôn / thử thách). */
  private makePlan(): Pick<SessionPlan, 'blocks' | 'course'> {
    const focus = focusCourse(this);
    const blocks = planSession({
      best: (id) => this.best(id),
      played: this.store.played ?? {},
      now: Date.now(),
      allow: this.allowStep ?? undefined,
      track: focus ? courseTrack(this, focus) : undefined,
    });
    return { blocks, course: focus?.course.id };
  }

  private startBlock(i: number): void {
    const plan = this.plan;
    const b = plan.blocks[i];
    if (!b) return;
    // Khối không còn được phép (gói hết hạn sau khi lập kế hoạch) → bỏ qua.
    if (this.allowStep && !this.allowStep(b.level)) {
      plan.index = i + 1;
      this.save();
      if (plan.index < plan.blocks.length) this.startBlock(plan.index);
      else this.emit();
      return;
    }
    const run: SessionRun = { index: i, total: plan.blocks.length, role: b.role };
    // Bài hát: App mở màn học bài hát (SongLesson), xong thì gọi recordSong(…, run).
    if (isSongStep(b.level)) {
      if (this._state.status !== 'idle') this.stop();
      this.songRunner?.(b.level, run);
      return;
    }
    this.start(b.level, b.mode, { questions: b.questions, session: run });
  }

  /** Khối `run` của buổi tập vừa xong: dời sang khối sau; trả về true nếu cả buổi xong (đánh dấu ngày). */
  private advanceSession(run: SessionRun | null | undefined): boolean | undefined {
    const plan = this.store.session;
    if (!run || !plan) return undefined;
    plan.index = Math.max(plan.index, run.index + 1);
    if (plan.index < plan.blocks.length) return undefined;
    const days = (this.store.days ??= {});
    const key = dayKey();
    days[key] = { ms: days[key]?.ms ?? 0, session: true };
    return true;
  }

  /** Thời gian tập ngoài Trainer (học bài hát) cộng vào hôm nay. */
  logPractice(ms: number): void {
    if (!(ms > 0)) return;
    const days = (this.store.days ??= {});
    const key = dayKey();
    days[key] = { ...days[key], ms: (days[key]?.ms ?? 0) + Math.min(MAX_RUN_MS, ms) };
    this.save();
    this.emit();
  }

  /** Qua bài hát (bước cuối của SongLesson): ghi điểm tốt nhất, sao, dời buổi tập nếu đang chạy khối đó. */
  recordSong(id: string, accuracy: number, run: SessionRun | null): { stars: number; newlyPassed: boolean; next: string | null; sessionDone?: boolean } {
    const bestFn = (x: string) => this.best(x);
    const wasPassed = passed(bestFn, id);
    const prev = this.store.best[id];
    if (!prev || accuracy > prev.accuracy) this.store.best[id] = { accuracy, avgMs: 0 };
    this.pushHistory(id, accuracy);
    (this.store.played ??= {})[id] = Date.now();
    const sessionDone = this.advanceSession(run);
    this.save();
    this.emit();
    return { stars: stars(accuracy), newlyPassed: accuracy >= PASS_ACCURACY && !wasPassed, next: nextStep(id), sessionDone };
  }

  // ---------------------------------------------------------------- xuất / nhập tiến độ

  /** Toàn bộ tiến độ học (kỷ lục, sao, thống kê nốt, ngày tập…) dạng JSON để chuyển máy. */
  exportProgress(): string {
    return JSON.stringify({ app: 'piem', kind: 'learn-progress', version: 1, exportedAt: new Date().toISOString(), data: this.store }, null, 1);
  }

  /** Thay tiến độ bằng file đã xuất. Trả về false nếu không phải file tiến độ PiEm. */
  importProgress(text: string): boolean {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return false;
    }
    const o = parsed as { app?: unknown; kind?: unknown; data?: Partial<Store> };
    if (o?.app !== 'piem' || o.kind !== 'learn-progress' || !o.data || typeof o.data !== 'object' || typeof o.data.best !== 'object') return false;
    if (this._state.status !== 'idle') this.stop();
    const d = o.data;
    this.store = { ...d, notes: d.notes ?? {}, best: d.best ?? {}, bestScore: d.bestScore ?? {} };
    this.save();
    this.emit();
    return true;
  }

  /** Xoá hết tiến độ học (giữ tuỳ chọn hiện tên trên phím). */
  resetProgress(): void {
    if (this._state.status !== 'idle') this.stop();
    this.store = { notes: {}, best: {}, bestScore: {}, labels: this.store.labels };
    this.save();
    this.emit();
  }

  /** Cộng thời gian của lượt đang chạy vào hôm nay. */
  private addPractice(): void {
    if (this._state.status !== 'asking' || !this.runStartedAt) return;
    const ms = Math.min(MAX_RUN_MS, performance.now() - this.runStartedAt);
    this.runStartedAt = 0;
    const days = (this.store.days ??= {});
    const key = dayKey();
    days[key] = { ...days[key], ms: (days[key]?.ms ?? 0) + ms };
    this.save();
  }

  /** Luyện ngón: app chơi mẫu câu (theo tốc độ của câu nếu có), phím sáng lần lượt kèm số ngón. */
  demo(): void {
    const s = this._state;
    const q = s.question;
    if (s.status !== 'asking' || !q || !this.player || s.listening || s.mode === 'challenge') return;
    if (s.feedback?.kind === 'right' || s.feedback?.kind === 'uneven') return;
    if (q.rhythm) return this.rhythmDemo(q);
    this.metronome?.stop();
    const step = q.tempo ? 60 / q.tempo : 0.5;
    const ms = this.player({ midis: q.answer, together: false, step });
    this.blockUntil = performance.now() + ms + 250;
    this.stepTimes = [];
    this.set({ listening: true, demo: 0, progress: [], feedback: null });
    q.answer.forEach((_, i) => this.later(() => this._state.question === q && this.set({ demo: i }), 50 + i * step * 1000));
    this.later(() => {
      if (this._state.question !== q) return;
      this.set({ listening: false, demo: null });
      if (q.tempo) this.countIn(q);
      else this.askedAt = performance.now();
    }, ms + 250);
  }

  /** Phát lại âm thanh câu hỏi (luyện tai). */
  replay(): void {
    const q = this._state.question;
    if (this._state.status !== 'asking' || !q?.play) return;
    this.playQuestion(q);
  }

  hint(): void {
    const s = this._state;
    if (s.status !== 'asking' || !s.question || s.hinted || s.mode === 'challenge') return;
    this.recordMiss(this.expected() ?? s.question.answer[0]);
    this.set({ hinted: true, misses: Math.max(1, s.misses) });
  }

  skip(): void {
    const s = this._state;
    if (s.status !== 'asking' || !s.question || s.feedback?.kind === 'right' || s.feedback?.kind === 'uneven') return;
    if (s.misses === 0 && !s.hinted) this.recordMiss(this.expected() ?? s.question.answer[0]);
    if (s.question.match === 'exact') this.noteStat(s.question.answer[0], false, 0);
    if (s.challenge) {
      this.loseLife();
      if (this._state.status !== 'asking') return;
    }
    this.set({ streak: 0 });
    this.advance();
  }

  /** Phím đang chờ (chuỗi: nốt kế tiếp; một phím: đáp án; hợp âm: một nốt còn thiếu). */
  expected(): number | null {
    const s = this._state;
    const q = s.question;
    if (!q) return null;
    if (q.match === 'ordered' || q.match === 'rhythm') return q.answer[s.progress.length] ?? null;
    if (q.match === 'chord') {
      const have = new Set(s.progress.map(pitchClass));
      return q.answer.find((m) => !have.has(pitchClass(m))) ?? null;
    }
    return q.answer[0];
  }

  /** Các phím app nên chờ (gợi ý cho micro). */
  expectedMidis(): number[] {
    const s = this._state;
    const q = s.question;
    if (s.status !== 'asking' || !q || s.listening) return [];
    if (q.match === 'rhythm') return []; // phím nào cũng được
    if (q.match === 'chord') {
      const have = new Set(s.progress.map(pitchClass));
      return q.answer.filter((m) => !have.has(pitchClass(m)));
    }
    const e = this.expected();
    return e === null ? [] : [e];
  }

  noteOn(midi: number): void {
    const s = this._state;
    const q = s.question;
    if (s.status !== 'asking' || !q || s.feedback?.kind === 'right' || s.feedback?.kind === 'uneven') return;
    if (performance.now() < this.blockUntil) return; // tiếng app đang phát (luyện tai, mẫu, đếm vào)
    if (q.match === 'rhythm') return this.rhythmPress(midi);
    const expected = this.expected();
    if (expected === null) return;
    let ok: boolean;
    if (q.match === 'chord') {
      const need = new Set(q.answer.map(pitchClass));
      ok = need.has(pitchClass(midi));
      if (ok && s.progress.some((m) => pitchClass(m) === pitchClass(midi))) return; // nốt đã có: bỏ qua
    } else {
      ok = midi === expected;
    }
    if (!ok) return this.wrong(midi, expected);
    const progress = [...s.progress, midi];
    if (q.tempo) this.stepTimes.push(performance.now());
    const done =
      q.match === 'exact' ||
      (q.match === 'ordered' && progress.length >= q.answer.length) ||
      (q.match === 'chord' && new Set(progress.map(pitchClass)).size >= new Set(q.answer.map(pitchClass)).size);
    if (!done) return this.set({ progress, feedback: { kind: 'step', midi } });
    this.right(midi, progress);
  }

  dispose(): void {
    this.clearTimers();
    this.listeners.clear();
  }

  // ---------------------------------------------------------------- nội bộ

  private right(midi: number, progress: number[], rhythm?: RhythmScore): void {
    const s = this._state;
    const q = s.question!;
    const ms = performance.now() - this.askedAt;
    let timing: Timing | undefined;
    if (rhythm) this.steadiness.push(rhythm.precision);
    else if (q.tempo) {
      this.metronome?.stop();
      timing = this.timing(q.tempo);
      this.steadiness.push(timing.steadiness);
      if (timing.steadiness < MIN_STEADY || Math.abs(timing.tempo) > MAX_TEMPO_DEV) return this.uneven(timing);
    }
    const first = s.misses === 0 && !s.hinted;
    if (first) this.firstTry++;
    const streak = first ? s.streak + 1 : 0;
    this.bestStreak = Math.max(this.bestStreak, streak);
    this.times.push(ms);
    if (q.match === 'exact') this.noteStat(midi, first, ms);
    let challenge = s.challenge;
    let points: number | undefined;
    if (challenge) {
      // Điểm: 100 mỗi câu (+ theo số nốt) + thưởng tốc độ (tính theo thời gian mỗi nốt) × chuỗi đúng.
      // Bài theo tiếng tíc: tốc độ do tiếng tíc quy định → thưởng theo độ đều (tiết tấu: độ chính xác) thay cho tốc độ.
      const perNote = ms / q.answer.length;
      const speed = rhythm ? 100 * rhythm.precision : timing ? 100 * timing.steadiness : Math.max(0, Math.min(100, 100 - (perNote - 700) / 40));
      const base = 100 * Math.sqrt(q.answer.length);
      points = Math.round((base + speed) * (1 + 0.1 * Math.min(streak, 10)));
      challenge = { ...challenge, score: challenge.score + points, correct: challenge.correct + 1 };
    }
    this.set({ progress, feedback: { kind: 'right', midi, ms, firstTry: first, points, timing, rhythm }, streak, challenge });
    this.later(() => this.advance(), rhythm ? NEXT_DELAY_MS + 900 : timing ? NEXT_DELAY_MS + 600 : NEXT_DELAY_MS);
  }

  /** Độ đều và tốc độ từ lúc bấm các nốt (khoảng giữa hai nốt liên tiếp so với nhau và với tiếng tíc). */
  private timing(bpm: number): Timing {
    const t = this.stepTimes;
    const gaps = t.slice(1).map((x, i) => x - t[i]);
    if (gaps.length === 0) return { steadiness: 1, tempo: 0 };
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    const dev = gaps.reduce((a, b) => a + Math.abs(b - mean), 0) / gaps.length;
    return { steadiness: Math.max(0, 1 - dev / mean), tempo: 60000 / bpm / mean - 1 };
  }

  private uneven(timing: Timing, rhythm?: RhythmScore): void {
    const s = this._state;
    const q = s.question!;
    if (s.misses === 0 && !s.hinted) this.recordMiss(q.answer[0]);
    this.set({ feedback: { kind: 'uneven', ...timing, rhythm }, misses: s.misses + 1, streak: 0 });
    // Tiết tấu: để lâu hơn chút cho kịp đọc nốt nào sớm / muộn.
    const delay = rhythm ? RETRY_DELAY_MS + 700 : RETRY_DELAY_MS;
    if (s.challenge) {
      this.loseLife();
      if (this._state.status === 'asking') this.later(() => this.advance(), delay);
      return;
    }
    // Luyện: chơi lại đúng câu đó (đếm vào lại).
    this.later(() => this._state.question === q && this.ask(this._state.index, q), delay);
  }

  private wrong(midi: number, expected: number): void {
    const s = this._state;
    if (s.misses === 0 && !s.hinted) this.recordMiss(expected);
    const misses = s.misses + 1;
    const octave = s.question!.match !== 'chord' && pitchClass(midi) === pitchClass(expected);
    this.set({
      misses,
      streak: 0,
      hinted: s.hinted || (s.mode === 'practice' && misses >= HINT_AFTER_MISSES),
      feedback: { kind: octave ? 'octave' : 'wrong', midi },
    });
    if (s.challenge) this.loseLife();
  }

  private loseLife(): void {
    const c = this._state.challenge;
    if (!c) return;
    const lives = c.lives - 1;
    this.set({ challenge: { ...c, lives } });
    if (lives <= 0) this.finish();
  }

  private advance(): void {
    const s = this._state;
    if (s.status !== 'asking') return;
    if (s.total !== null && s.index + 1 >= s.total) return this.finish();
    this.ask(s.index + 1);
  }

  /** Hỏi câu thứ `index` (sinh câu mới), hoặc hỏi lại `same` (giữ số lần sai / gợi ý). */
  private ask(index: number, same?: Question): void {
    const s = this._state;
    this.metronome?.stop();
    const question =
      same ??
      s.level.gen(
        {
          index,
          pick: (cands) => this.pick(cands, s.level.category),
          rnd: (n) => Math.floor(Math.random() * n),
        },
        s.question,
      );
    this.askedAt = performance.now();
    this.stepTimes = [];
    this.rhythmRun = null;
    this.set({ index, question, progress: [], feedback: null, demo: null, listening: false, rhythm: null, ...(same ? {} : { misses: 0, hinted: false }) });
    if (question.play) this.playQuestion(question);
    else if (question.tempo) this.countIn(question);
  }

  /** Đếm vào bằng tiếng tíc; phím bấm trước tiếng đếm cuối (trừ ~¼ phách sớm) không tính. */
  private countIn(q: Question): void {
    if (q.rhythm) return this.rhythmCountIn(q);
    if (!this.metronome || !q.tempo) return;
    const ms = this.metronome.start(q.tempo, COUNT_IN, COUNT_IN + q.answer.length);
    const early = Math.min(250, 15000 / q.tempo);
    this.blockUntil = performance.now() + ms - early;
    this.set({ listening: true });
    this.later(() => {
      if (this._state.question !== q) return;
      this.set({ listening: false });
      this.askedAt = performance.now();
    }, Math.max(0, ms - early));
  }

  // ---------------------------------------------------------------- bài Nhịp (đọc tiết tấu)

  /** Đếm vào rồi mở lượt gõ: phách đầu câu ngay sau tiếng đếm cuối; tiếng tíc gõ tiếp suốt câu. */
  private rhythmCountIn(q: Question): void {
    const r = q.rhythm!;
    const bpm = q.tempo ?? 60;
    const beatMs = 60000 / bpm;
    const { onsets, total } = rhythmOnsets(r.durations);
    const now = performance.now();
    const ms = this.metronome ? this.metronome.start(bpm, COUNT_IN, COUNT_IN + Math.ceil(total)) : Math.round(100 + COUNT_IN * beatMs);
    const start = now + ms + (this.metronome?.latency?.() ?? 0);
    const window = Math.max(RHYTHM_WINDOW_MS[0], Math.min(RHYTHM_WINDOW_MS[1], RHYTHM_WINDOW * beatMs));
    const tolMs = Math.max(RHYTHM_NOTE_TOL_MS, RHYTHM_NOTE_TOL * beatMs);
    const live: RhythmLive = { t0: start - COUNT_IN * beatMs, beatMs, countIn: COUNT_IN, beats: total, offsets: onsets.map(() => null), extra: 0, tolMs, done: false };
    const run: RhythmRun = {
      q,
      start,
      beatMs,
      onsets: onsets.map((b) => b * beatMs),
      window,
      offsets: onsets.map(() => null),
      extra: 0,
      lastPress: -Infinity,
      trailingRest: (r.durations.at(-1) ?? 1) < 0,
      totalMs: total * beatMs,
      live,
    };
    this.rhythmRun = run;
    this.blockUntil = start - window;
    this.set({ listening: true, rhythm: live });
    this.later(() => {
      if (this.rhythmRun !== run) return;
      this.set({ listening: false });
      this.askedAt = performance.now();
    }, Math.max(0, start - window - now));
    // Hết giờ: khung nốt cuối đã qua (có dấu lặng cuối: hết dấu lặng) → chấm.
    const last = run.onsets.at(-1) ?? 0;
    const deadline = run.trailingRest ? Math.max(run.totalMs - window, last + window) : last + window;
    this.later(() => this.rhythmRun === run && this.rhythmFinish(run), start + deadline + 30 - now);
  }

  /** Một lần gõ: khớp với nốt chưa gõ gần nhất trong khung; không khớp nốt nào là gõ thừa. */
  private rhythmPress(midi: number): void {
    const run = this.rhythmRun;
    if (!run || run.live.done || this._state.question !== run.q) return;
    const now = performance.now();
    if (now - run.lastPress < RHYTHM_DEBOUNCE_MS) return;
    run.lastPress = now;
    const t = now - run.start;
    let best = -1;
    let err = Infinity;
    run.onsets.forEach((o, i) => {
      const e = t - o;
      if (run.offsets[i] === null && Math.abs(e) <= run.window && Math.abs(e) < Math.abs(err)) {
        best = i;
        err = e;
      }
    });
    if (best < 0) {
      run.extra++;
      run.live = { ...run.live, extra: run.extra };
      this.set({ rhythm: run.live });
      return;
    }
    run.offsets[best] = Math.round(err);
    run.live = { ...run.live, offsets: [...run.offsets] };
    const progress = [...this._state.progress, midi];
    const all = run.offsets.every((o) => o !== null);
    this.set({ progress, rhythm: run.live, feedback: { kind: 'step', midi } });
    // Gõ đủ mọi nốt và không còn dấu lặng cuối phải chờ → chấm ngay.
    if (all && !run.trailingRest) this.rhythmFinish(run);
  }

  private rhythmFinish(run: RhythmRun): void {
    if (run.live.done || this._state.question !== run.q) return;
    this.metronome?.stop();
    const hits = run.offsets.filter((o): o is number => o !== null);
    const beat = run.beatMs;
    const bias = hits.length ? hits.reduce((a, b) => a + b, 0) / hits.length : 0;
    const meanMs = hits.length ? hits.reduce((a, b) => a + Math.abs(b), 0) / hits.length : run.window;
    const spread = hits.length ? hits.reduce((a, b) => a + Math.abs(b - bias), 0) / hits.length : run.window;
    const missed = run.offsets.length - hits.length;
    // Độ chính xác: lệch trung bình so với khung nhận, trừ thêm cho nốt trượt / gõ thừa.
    const precision = Math.max(0, Math.min(1, (1 - meanMs / run.window) * (hits.length / Math.max(1, run.offsets.length + run.extra))));
    const score: RhythmScore = {
      offsets: [...run.offsets],
      extra: run.extra,
      meanMs: Math.round(meanMs),
      biasMs: Math.round(bias),
      precision,
      tolMs: run.live.tolMs,
    };
    run.live = { ...run.live, offsets: score.offsets, done: true };
    this.set({ rhythm: run.live });
    const ok =
      missed === 0 &&
      run.extra === 0 &&
      hits.every((o) => Math.abs(o) <= run.live.tolMs) &&
      Math.abs(bias) <= Math.min(run.window, Math.max(RHYTHM_BIAS * beat, RHYTHM_BIAS_MS)) &&
      spread <= Math.max(RHYTHM_SPREAD * beat, RHYTHM_SPREAD_MS);
    if (ok) this.right(this._state.progress.at(-1) ?? run.q.answer[0], this._state.progress, score);
    else this.uneven({ steadiness: precision, tempo: 0 }, score);
  }

  /** Nghe mẫu tiết tấu: đếm vào, app gõ đúng tiết tấu (nốt đang kêu tô xanh), rồi đếm vào lại cho người học. */
  private rhythmDemo(q: Question): void {
    const r = q.rhythm!;
    const bpm = q.tempo ?? 60;
    const beatMs = 60000 / bpm;
    const { onsets, total } = rhythmOnsets(r.durations);
    const sounding = r.durations.filter((d) => d > 0);
    this.rhythmRun = null;
    const ms = this.metronome ? this.metronome.start(bpm, COUNT_IN, COUNT_IN + Math.ceil(total)) : Math.round(100 + COUNT_IN * beatMs);
    const endMs = ms + total * beatMs + 250;
    this.blockUntil = performance.now() + endMs;
    this.set({ listening: true, demo: -1, rhythm: null, progress: [], feedback: null });
    onsets.forEach((b, i) =>
      this.later(() => {
        if (this._state.question !== q || this._state.demo === null) return;
        // player phát trễ ~50 ms (lead) → gọi sớm chừng đó.
        this.player?.({ midis: [q.answer[i]], together: false, step: (sounding[i] * beatMs) / 1000 });
        this.set({ demo: i });
      }, Math.max(0, ms + b * beatMs - 50)),
    );
    this.later(() => {
      if (this._state.question !== q || this._state.demo === null) return;
      this.set({ listening: false, demo: null });
      this.countIn(q);
    }, endMs);
  }

  private playQuestion(q: Question): void {
    if (!this.player || !q.play) return;
    const ms = this.player(q.play);
    this.blockUntil = performance.now() + ms + 250;
    this.set({ listening: true });
    this.later(() => {
      if (this._state.question === q) this.set({ listening: false });
      // Thời gian trả lời tính từ lúc nghe xong.
      if (this._state.question === q && this._state.progress.length === 0) this.askedAt = performance.now();
    }, ms + 250);
  }

  /** Chọn phím: hay sai / chậm / ít gặp thì trọng số cao hơn. */
  private pick(cands: number[], cat: Category): number {
    const stats = this.store.notes[cat] ?? {};
    const weights = cands.map((m) => {
      const st = stats[m];
      if (!st || st.n === 0) return 2.5;
      const err = 1 - st.ok / st.n;
      return 0.6 + 3 * err + Math.min(2, st.ms / 2500) + 1 / Math.sqrt(st.n);
    });
    let r = Math.random() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < cands.length; i++) {
      r -= weights[i];
      if (r <= 0) return cands[i];
    }
    return cands[cands.length - 1];
  }

  private finish(): void {
    const s = this._state;
    if (s.status !== 'asking') return;
    this.addPractice();
    this.clearTimers();
    this.metronome?.stop();
    this.rhythmRun = null;
    const answered = s.mode === 'challenge' ? this.times.length + (s.challenge ? CHALLENGE_LIVES - s.challenge.lives : 0) : s.total ?? 0;
    const total = Math.max(answered, 1);
    const accuracy = this.firstTry / total;
    const avgMs = this.times.length ? this.times.reduce((a, b) => a + b, 0) / this.times.length : 0;
    const id = s.level.id;
    const previousBest = this.store.best[id] ?? null;
    const bestFn = (x: string) => this.best(x);
    const wasPassed = passed(bestFn, id);
    // Chỉ lượt luyện đầy đủ mới tính sao / kỷ lục / mở bài (khối ngắn của buổi tập dễ đạt 100 % hơn).
    const full = s.mode === 'practice' && (s.total ?? 0) >= s.level.questions;
    let score: number | undefined;
    let previousScore: number | null | undefined;
    if (s.mode === 'challenge' && s.challenge) {
      score = s.challenge.score;
      previousScore = this.store.bestScore[id] ?? null;
      if (previousScore === null || score > previousScore) this.store.bestScore[id] = score;
    } else if (full && (!previousBest || accuracy > previousBest.accuracy || (accuracy === previousBest.accuracy && avgMs < previousBest.avgMs))) {
      this.store.best[id] = { accuracy, avgMs };
    }
    if (full) this.pushHistory(id, accuracy);
    (this.store.played ??= {})[id] = Date.now();
    const sessionDone = this.advanceSession(s.session);
    this.save();
    const isPassed = full && accuracy >= PASS_ACCURACY;
    const path = full ? { stars: stars(accuracy), passed: isPassed, newlyPassed: isPassed && !wasPassed, next: nextStep(id) } : {};
    const weak = [...this.missCount.entries()]
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, 4)
      .map(([m]) => m);
    const steadiness = this.steadiness.length ? this.steadiness.reduce((a, b) => a + b, 0) / this.steadiness.length : undefined;
    this.set({
      status: 'done',
      question: null,
      feedback: null,
      hinted: false,
      listening: false,
      demo: null,
      rhythm: null,
      result: { level: id, mode: s.mode, total: s.mode === 'challenge' ? this.times.length : total, firstTry: this.firstTry, accuracy, avgMs, bestStreak: this.bestStreak, weak, previousBest, score, previousScore, steadiness, full, sessionDone, ...path },
    });
  }

  private recordMiss(midi: number): void {
    if (this._state.level.category === 'rhythm') return; // phím nào cũng được → không có "nốt cần ôn"
    this.missCount.set(midi, (this.missCount.get(midi) ?? 0) + 1);
  }

  private noteStat(midi: number, ok: boolean, ms: number): void {
    const cat = this._state.level.category;
    const stats = (this.store.notes[cat] ??= {});
    const st = stats[midi] ?? { n: 0, ok: 0, ms: 0 };
    st.n++;
    if (ok) st.ok++;
    if (ms > 0) st.ms = st.ms ? st.ms * 0.7 + ms * 0.3 : ms;
    stats[midi] = st;
    this.save();
  }

  private later(fn: () => void, ms: number): void {
    this.timers.push(window.setTimeout(fn, ms));
  }

  private clearTimers(): void {
    for (const id of this.timers) window.clearTimeout(id);
    this.timers = [];
  }

  private save(): void {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(this.store));
    } catch {
      // không lưu được thì thôi
    }
  }

  private set(patch: Partial<TrainerState>): void {
    this._state = { ...this._state, ...patch };
    this.emit();
  }

  private emit(): void {
    for (const cb of this.listeners) cb();
  }
}
