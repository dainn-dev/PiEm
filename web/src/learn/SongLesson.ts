// Học một bài hát theo các bước (xem songSteps): Nghe (xem mẫu) → Chờ phím → Luyện tập chậm → đúng tốc độ.
// Dùng Player + PracticeController sẵn có; chấm mỗi bước bằng bảng tổng kết cuối bài (PracticeController.onSummary).
// Qua bước cuối (đúng ≥ 80 %) thì ghi sao vào lộ trình (Trainer.recordSong).
import type { Player } from '../audio/Player';
import type { Hand } from '../core/song';
import type { MsgKey } from '../i18n';
import type { PracticeController, PracticeMode, PracticeSummary } from '../practice/PracticeController';
import { PASS_ACCURACY } from './path';
import { SONG_PREFIX, type SongDef } from './songs';
import type { SessionRun, Trainer } from './Trainer';

export type SongStepKind = 'listen' | 'wait' | 'slow' | 'medium' | 'full';

export interface SongStep {
  kind: SongStepKind;
  mode: PracticeMode;
  hands: Record<Hand, boolean>;
  rate: number;
  name: MsgKey;
}

export interface SongStepResult {
  accuracy: number;
  passed: boolean;
}

export interface SongLessonState {
  status: 'idle' | 'loading' | 'ready' | 'playing' | 'stepDone' | 'done';
  def: SongDef | null;
  steps: SongStep[];
  index: number;
  /** Kết quả từng bước đã chơi (theo chỉ số bước). */
  results: (SongStepResult | null)[];
  /** Bước cuối đạt: sao, lần đầu đạt, bài kế tiếp trong lộ trình, xong buổi tập. */
  final: { accuracy: number; stars: number; newlyPassed: boolean; next: string | null; sessionDone?: boolean } | null;
  session: SessionRun | null;
}

const BOTH = { L: true, R: true };
const RIGHT = { L: false, R: true };
const LEFT = { L: true, R: false };
const SLOW_RATE = 0.6;

const MEDIUM_RATE = 0.8;

/**
 * Các bước học một bài, theo `plan`:
 *   solo   — Nghe → Chờ phím (từng tay) → chậm 60 % → đúng tốc độ
 *   accomp — Đệm hát: người học chơi tay trái, app phát giai điệu như người hát: Nghe → Chờ phím tay trái → 60 % → đúng tốc độ
 *   tutor  — Nghe → Chờ phím tay phải → tay trái → hai tay → 60 % → 80 % → đúng tốc độ
 */
export function songSteps(def: Pick<SongDef, 'lh' | 'plan'>): SongStep[] {
  const two = !!def.lh;
  const plan = def.plan ?? 'solo';
  const steps: SongStep[] = [{ kind: 'listen', mode: 'listen', hands: two ? BOTH : RIGHT, rate: 1, name: 'Nghe mẫu' }];
  if (plan === 'accomp' && two) {
    steps.push({ kind: 'wait', mode: 'wait', hands: LEFT, rate: 1, name: 'Chờ phím: tay trái' });
    steps.push({ kind: 'slow', mode: 'practice', hands: LEFT, rate: SLOW_RATE, name: 'Chậm 60 %' });
    steps.push({ kind: 'full', mode: 'practice', hands: LEFT, rate: 1, name: 'Đúng tốc độ' });
    return steps;
  }
  steps.push({ kind: 'wait', mode: 'wait', hands: RIGHT, rate: 1, name: two ? 'Chờ phím: tay phải' : 'Chờ phím' });
  if (two) steps.push({ kind: 'wait', mode: 'wait', hands: LEFT, rate: 1, name: 'Chờ phím: tay trái' });
  if (plan === 'tutor' && two) steps.push({ kind: 'wait', mode: 'wait', hands: BOTH, rate: 1, name: 'Chờ phím: hai tay' });
  steps.push({ kind: 'slow', mode: 'practice', hands: two ? BOTH : RIGHT, rate: SLOW_RATE, name: 'Chậm 60 %' });
  if (plan === 'tutor') steps.push({ kind: 'medium', mode: 'practice', hands: two ? BOTH : RIGHT, rate: MEDIUM_RATE, name: 'Vừa 80 %' });
  steps.push({ kind: 'full', mode: 'practice', hands: two ? BOTH : RIGHT, rate: 1, name: 'Đúng tốc độ' });
  return steps;
}

interface Deps {
  player: Player;
  practice: PracticeController;
  trainer: Trainer;
}

export class SongLesson {
  /** App nạp bài (MusicXML dựng từ DSL) vào player; trả về true nếu nạp được. */
  loader: ((def: SongDef) => Promise<boolean>) | null = null;
  private _state: SongLessonState = SongLesson.idle();
  private readonly listeners = new Set<() => void>();
  private readonly offs: (() => void)[];
  private restore: { mode: PracticeMode; hands: Record<Hand, boolean>; rate: number; looseLeft: boolean } | null = null;
  private stepStartedAt = 0;
  private token = 0;

  constructor(private readonly deps: Deps) {
    this.offs = [deps.practice.onSummary((s) => this.onSummary(s)), deps.player.onChange(() => this.onPlayer())];
  }

  private static idle(): SongLessonState {
    return { status: 'idle', def: null, steps: [], index: 0, results: [], final: null, session: null };
  }

  get state(): SongLessonState {
    return this._state;
  }

  get active(): boolean {
    return this._state.status !== 'idle';
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Mở bài và đứng ở bước Nghe (chưa phát). */
  async start(def: SongDef, session: SessionRun | null = null): Promise<void> {
    const token = ++this.token;
    this.halt();
    const { player, practice } = this.deps;
    this.restore ??= { mode: practice.mode, hands: practice.hands, rate: player.rate, looseLeft: practice.looseLeft };
    practice.setLooseLeft(!!def.looseLeft);
    const steps = songSteps(def);
    this.set({ ...SongLesson.idle(), status: 'loading', def, steps, results: steps.map(() => null), session });
    const ok = (await this.loader?.(def)) ?? false;
    if (token !== this.token) return;
    if (!ok) return this.stop();
    this.set({ status: 'ready' });
  }

  /** Phát bước hiện tại từ đầu bài (gọi trong sự kiện bấm — App mở khoá âm thanh trước). */
  play(): void {
    const s = this._state;
    const step = s.steps[s.index];
    if (!step || !s.def || s.status === 'loading' || s.status === 'idle') return;
    const { player, practice } = this.deps;
    this.logTime();
    player.pause();
    practice.setHands(step.hands);
    if (practice.mode !== step.mode) practice.setMode(step.mode);
    player.setRate(step.rate);
    player.seek(0);
    practice.resetStats();
    this.stepStartedAt = performance.now();
    this.set({ status: 'playing' });
    player.play({ countIn: step.kind !== 'listen' });
  }

  /** Tiếp tục khi người chơi tự dừng giữa bước. */
  resume(): void {
    if (this._state.status !== 'playing' || this.deps.player.playing) return;
    this.deps.player.play();
  }

  /** Sang bước sau và phát luôn (bỏ qua được mọi bước trừ bước cuối). */
  next(): void {
    const s = this._state;
    if (s.index >= s.steps.length - 1) return;
    this.deps.player.pause();
    this.set({ index: s.index + 1, status: 'ready' });
    this.play();
  }

  /** Chọn một bước bất kỳ (bấm vào nhãn bước). */
  goTo(index: number): void {
    const s = this._state;
    if (index < 0 || index >= s.steps.length || s.status === 'loading') return;
    this.deps.player.pause();
    this.set({ index, status: 'ready' });
  }

  stop(): void {
    this.token++;
    this.halt();
    const r = this.restore;
    this.restore = null;
    if (r) {
      const { player, practice } = this.deps;
      player.pause();
      if (practice.mode !== r.mode) practice.setMode(r.mode);
      practice.setHands(r.hands);
      practice.setLooseLeft(r.looseLeft);
      player.setRate(r.rate);
    }
    this._state = SongLesson.idle();
    this.emit();
  }

  dispose(): void {
    for (const off of this.offs) off();
    this.listeners.clear();
  }

  // ---------------------------------------------------------------- nội bộ

  private halt(): void {
    this.logTime();
  }

  /** Cộng thời gian của bước đang chơi vào phút tập hôm nay. */
  private logTime(): void {
    if (!this.stepStartedAt) return;
    this.deps.trainer.logPractice(performance.now() - this.stepStartedAt);
    this.stepStartedAt = 0;
  }

  /** Bước Nghe xong khi bài phát hết (Player tự dừng ở cuối). */
  private onPlayer(): void {
    const s = this._state;
    const step = s.steps[s.index];
    if (s.status !== 'playing' || step?.kind !== 'listen') return;
    const { player } = this.deps;
    if (!player.playing && player.duration > 0 && player.time >= player.duration - 0.05) this.complete({ accuracy: 1, passed: true });
  }

  private onSummary(sum: PracticeSummary): void {
    const s = this._state;
    const step = s.steps[s.index];
    if (s.status !== 'playing' || !step || step.kind === 'listen' || sum.reason !== 'end' || sum.mode !== step.mode) return;
    const accuracy = sum.stats.accuracy;
    this.complete({ accuracy, passed: accuracy >= PASS_ACCURACY });
  }

  private complete(result: SongStepResult): void {
    const s = this._state;
    this.logTime();
    const results = s.results.slice();
    results[s.index] = result;
    const last = s.index === s.steps.length - 1;
    if (last && result.passed && s.def) {
      const rec = this.deps.trainer.recordSong(SONG_PREFIX + s.def.id, result.accuracy, s.session);
      this.set({ results, status: 'done', final: { accuracy: result.accuracy, ...rec } });
      return;
    }
    this.set({ results, status: 'stepDone' });
  }

  private set(patch: Partial<SongLessonState>): void {
    this._state = { ...this._state, ...patch };
    this.emit();
  }

  private emit(): void {
    for (const cb of this.listeners) cb();
  }
}
