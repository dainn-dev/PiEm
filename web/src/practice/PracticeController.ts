// Điều phối luyện tập: nối Player (phát bài), Matcher (chấm điểm, WASM), phím người chơi và hình ảnh.
//
// Chế độ
// ------
// - 'listen'   : như trước — app phát cả bài, không chấm.
// - 'practice' : chấm theo thời gian. Tay đang luyện bị tắt tiếng trong Player (người chơi tự bấm),
//                tay còn lại app vẫn phát. Mỗi frame matcher.advance() báo các note bị lỡ.
// - 'wait'     : không chấm thời gian. Bài dừng ở mỗi nhóm note (hợp âm) của tay đang luyện cho tới
//                khi người chơi bấm đủ, rồi phát tiếp.
//
// Dừng ở nhóm (wait mode)
// -----------------------
// Player lên lịch tiếng trước ~150 ms, còn `player.time` là vị trí đang NGHE (đã trừ độ trễ ra loa).
// Nếu đợi time chạm đúng start của nhóm mới pause thì tiếng đệm (tay kia) tại start đã bắt đầu kêu
// → bị cắt cụt sau vài ms rồi phát lại khi chạy tiếp: nghe thành tiếng "tách". Vì vậy dừng SỚM hơn
// một chút: khi time ≥ start − (độ trễ ra loa + STOP_LEAD)·rate, lúc đó tiếng tại start mới chỉ được
// lên lịch chứ chưa vào loa (MidiOutSink: chưa chuyển cho cổng MIDI), pause() huỷ chúng êm. Sau đó
// seek tới đúng start (vị trí nhảy tới vài chục ms, mắt không thấy) và chờ. Đổi lại: nốt đệm bắt đầu
// trong khoảng nhảy đó (hiếm, vd. nốt hoa mỹ ngay trước nhóm) bị bỏ qua. Bấm đủ nhóm → play() từ start: tiếng đệm tại start kêu cùng lúc
// với note người chơi vừa bấm. Tiếng đệm đang ngân từ trước nhóm bị dừng khi chờ (Player.pause).
//
// Tua / lặp / tốc độ
// ------------------
// - Player.onChange: đổi bài → tạo matcher mới; đổi tốc độ → setOptions({rate}); vị trí nhảy (seek)
//   → matcher.reset(time). Phát lại từ đầu bài/đầu đoạn lặp sau khi hết → xoá thống kê.
// - Vòng lặp A–B quay về A không phát onChange → phát hiện mỗi frame khi time lùi lại: tổng kết vòng
//   vừa xong (onSummary) rồi bắt đầu vòng mới với thống kê sạch.

import type { Player } from '../audio/Player';
import { createMatcher } from '../core';
import type { Matcher, NoteGroup, NoteResult, PracticeOptions, PracticeStats } from '../core/practice';
import type { Hand, Song } from '../core/song';
import type { PianoScene } from '../scene/PianoScene';
import type { PlaybackVisualizer } from '../scene/PlaybackVisualizer';
import { t } from '../i18n';

export type PracticeMode = 'listen' | 'practice' | 'wait';
export const PRACTICE_MODES: readonly PracticeMode[] = ['listen', 'practice', 'wait'];

export interface JudgmentEvent extends NoteResult {
  /** Tăng dần, dùng làm key cho UI. */
  id: number;
}

export interface PracticeSummary {
  id: number;
  reason: 'end' | 'loop';
  mode: PracticeMode;
  hands: Record<Hand, boolean>;
  songName: string;
  stats: PracticeStats;
}

/** Dừng sớm thêm (giây thật) ngoài độ trễ ra loa: MidiOutSink chuyển note đi trước 40 ms (không rút lại được) + 1–2 frame phát hiện. */
const STOP_LEAD = 0.07;
/** Lệch vị trí lớn hơn mức này (giây bài) khi Player báo đổi trạng thái → coi là tua. */
const SEEK_EPS = 0.12;
/** Độ trễ tối đa (giây) lấy từ dấu thời gian sự kiện MIDI để bù vào thời điểm bấm. */
const MAX_INPUT_DELAY = 0.1;

export const EMPTY_STATS: PracticeStats = {
  total: 0,
  perfect: 0,
  good: 0,
  early: 0,
  late: 0,
  wrong: 0,
  miss: 0,
  accuracy: 1,
  combo: 0,
  maxCombo: 0,
};

interface Deps {
  player: Player;
  piano: PianoScene;
  visualizer: PlaybackVisualizer;
  /** Thay được trong test; mặc định createMatcher của piano-core (WASM). */
  createMatcher?: (song: Song, opts: PracticeOptions) => Promise<Matcher>;
}

export class PracticeController {
  private readonly player: Player;
  private readonly visualizer: PlaybackVisualizer;
  private readonly makeMatcher: (song: Song, opts: PracticeOptions) => Promise<Matcher>;

  private _mode: PracticeMode = 'listen';
  private _hands: Record<Hand, boolean> = { L: false, R: true };
  private _looseLeft = false;
  private matcher: Matcher | null = null;
  private song: Song | null = null;
  private loadToken = 0;
  private _error: string | null = null;

  /** Wait mode: đang dừng chờ nhóm tại vị trí holdAt. */
  private _holding = false;
  private holdAt = 0;
  private _group: NoteGroup | null = null;

  /** Tay app đã tắt tiếng để người chơi tự bấm (để bật lại khi rời luyện tập). */
  private readonly ourMutes = new Set<Hand>();
  /** Bỏ qua onChange do chính controller gọi player (pause/seek/play khi chờ nhóm). */
  private internal = 0;
  private lastT = 0;
  private lastFrameAt = performance.now();
  private wasPlaying = false;
  private rate = 1;
  private nextId = 1;
  private _stats: PracticeStats = EMPTY_STATS;

  private readonly listeners = new Set<() => void>();
  private readonly resultListeners = new Set<(e: JudgmentEvent) => void>();
  private readonly summaryListeners = new Set<(s: PracticeSummary) => void>();
  private readonly unsubs: (() => void)[] = [];
  private disposed = false;

  constructor(deps: Deps) {
    this.player = deps.player;
    this.visualizer = deps.visualizer;
    this.makeMatcher = deps.createMatcher ?? createMatcher;
    this.rate = this.player.rate;
    this.unsubs.push(this.player.onChange(() => this.onPlayerChange()));
    this.unsubs.push(deps.piano.addFrameListener(() => this.frame()));
    this.loadSong(this.player.song);
  }

  // ───────────────────────── trạng thái đọc từ UI ─────────────────────────

  get mode(): PracticeMode {
    return this._mode;
  }
  get hands(): Record<Hand, boolean> {
    return { ...this._hands };
  }
  /** Đang luyện (practice/wait) và có bài. */
  get active(): boolean {
    return this._mode !== 'listen';
  }
  /** Matcher đã sẵn sàng cho bài hiện tại. */
  get ready(): boolean {
    return this.matcher !== null;
  }
  get error(): string | null {
    return this._error;
  }
  /** Wait mode: bài đang dừng chờ người chơi bấm nhóm hiện tại. */
  get holding(): boolean {
    return this._holding;
  }
  /** Wait mode: nhóm đang chờ / sắp tới (null nếu không ở wait mode hoặc hết bài). */
  get group(): NoteGroup | null {
    return this._group;
  }
  get stats(): PracticeStats {
    return this._stats;
  }
  /** Có đang nhận phím để chấm không (đang phát, hoặc đang dừng chờ nhóm). */
  get accepting(): boolean {
    return this.active && this.matcher !== null && (this.player.playing || this._holding);
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  onResult(cb: (e: JudgmentEvent) => void): () => void {
    this.resultListeners.add(cb);
    return () => this.resultListeners.delete(cb);
  }
  onSummary(cb: (s: PracticeSummary) => void): () => void {
    this.summaryListeners.add(cb);
    return () => this.summaryListeners.delete(cb);
  }

  // ───────────────────────── điều khiển ─────────────────────────

  setMode(mode: PracticeMode): void {
    if (mode === this._mode) return;
    const wasHolding = this._holding;
    this._mode = mode;
    this._holding = false;
    this._group = null;
    this.visualizer.setWaitGroup(null);
    this.applyOptions();
    // Đang dừng chờ nhóm mà rời wait mode → phát tiếp như người chơi đang chơi dở.
    if (wasHolding && !this.player.playing) this.withInternal(() => this.player.play());
    this.emit();
  }

  cycleMode(): void {
    const i = PRACTICE_MODES.indexOf(this._mode);
    this.setMode(PRACTICE_MODES[(i + 1) % PRACTICE_MODES.length]);
  }

  /** Chọn tay người chơi tự bấm (ít nhất một tay). */
  /** Tay trái chấm theo tên nốt (thế đảo / quãng tám nào cũng đúng) — bài đệm sinh từ hợp âm. */
  get looseLeft(): boolean {
    return this._looseLeft;
  }

  setLooseLeft(on: boolean): void {
    if (on === this._looseLeft) return;
    this._looseLeft = on;
    this.matcher?.setOptions({ looseLeft: on });
    this.emit();
  }

  setHands(hands: Record<Hand, boolean>): void {
    if (!hands.L && !hands.R) return;
    if (hands.L === this._hands.L && hands.R === this._hands.R) return;
    this._hands = { L: hands.L, R: hands.R };
    this.applyOptions();
    this.emit();
  }

  /** Xoá thống kê, chấm lại từ vị trí hiện tại. */
  resetStats(): void {
    this.matcher?.reset(this.player.time, true);
    this.refreshStats();
    this.emit();
  }

  /**
   * Người chơi bấm phím (chuột, bàn phím máy tính, đàn MIDI, micro). `eventTime` = performance.now() (ms)
   * lúc phím được đánh (MIDI: lúc nhận; micro: thời điểm khởi âm ước lượng), để bù độ trễ xử lý — tối đa `maxDelay` giây. Trả về kết quả chấm, hoặc null nếu không chấm (chế độ nghe,
   * bài đang dừng…).
   */
  noteOn(midi: number, eventTime?: number, maxDelay = MAX_INPUT_DELAY): NoteResult | null {
    const matcher = this.matcher;
    if (!this.accepting || !matcher) return null;
    let t = this.player.time;
    if (eventTime !== undefined && this.player.playing) {
      const delay = Math.min(maxDelay, Math.max(0, (performance.now() - eventTime) / 1000));
      t = Math.max(0, t - delay * this.player.rate);
    }
    const result = matcher.noteOn(midi, t);
    this.publish([result]);
    if (this._holding) this.checkHold();
    return result;
  }

  dispose(): void {
    this.disposed = true;
    for (const u of this.unsubs) u();
    this.unsubs.length = 0;
    this.restoreMutes();
    this.visualizer.setPractice(null);
    this.visualizer.setWaitGroup(null);
    this.matcher?.dispose();
    this.matcher = null;
    this.listeners.clear();
    this.resultListeners.clear();
    this.summaryListeners.clear();
  }

  // ───────────────────────── nội bộ ─────────────────────────

  private options(): PracticeOptions {
    return { hands: { ...this._hands }, wait: this._mode === 'wait', rate: this.player.rate, looseLeft: this._looseLeft };
  }

  /** Áp chế độ/tay hiện tại cho matcher, Player (tắt tiếng tay đang luyện) và visualizer. */
  private applyOptions(): void {
    const active = this.active;
    if (this.matcher) {
      this.matcher.setOptions(this.options());
      this.matcher.reset(this.player.time, true);
    }
    this.refreshStats();
    // Tắt tiếng tay đang luyện; bật lại tay không còn luyện (chỉ tay do controller đã tắt).
    for (const hand of ['L', 'R'] as const) {
      const want = active && this._hands[hand];
      if (want && !this.ourMutes.has(hand) && !this.player.isHandMuted(hand)) {
        this.ourMutes.add(hand);
        this.player.setHandMuted(hand, true);
      } else if (!want && this.ourMutes.has(hand)) {
        this.ourMutes.delete(hand);
        this.player.setHandMuted(hand, false);
      }
    }
    this.visualizer.setPractice(active ? this._hands : null);
  }

  private restoreMutes(): void {
    for (const hand of this.ourMutes) this.player.setHandMuted(hand, false);
    this.ourMutes.clear();
  }

  private loadSong(song: Song | null): void {
    this.song = song;
    this.matcher?.dispose();
    this.matcher = null;
    this._holding = false;
    this._group = null;
    this._error = null;
    this.lastT = this.player.time;
    this.refreshStats();
    const token = ++this.loadToken;
    if (song) {
      this.makeMatcher(song, this.options())
        .then((m) => {
          if (this.disposed || token !== this.loadToken) {
            m.dispose();
            return;
          }
          this.matcher = m;
          m.reset(this.player.time, true);
          this.refreshStats();
          this.emit();
        })
        .catch((err: unknown) => {
          if (token !== this.loadToken) return;
          this._error = t('Không tạo được bộ chấm điểm: {e}', { e: err instanceof Error ? err.message : String(err) });
          this.emit();
        });
    }
    this.emit();
  }

  private onPlayerChange(): void {
    const player = this.player;
    if (player.song !== this.song) {
      this.loadSong(player.song);
      this.wasPlaying = player.playing;
      return;
    }
    const matcher = this.matcher;
    if (player.rate !== this.rate) {
      this.rate = player.rate;
      matcher?.setOptions({ rate: player.rate });
    }
    const t = player.time;
    if (this.internal > 0) {
      this.lastT = t;
      return;
    }
    let changed = false;
    // Vị trí dự đoán nếu không có tua (lastT cập nhật mỗi frame, có thể trễ một frame).
    const expected = this.wasPlaying
      ? this.lastT + ((performance.now() - this.lastFrameAt) / 1000) * player.rate
      : this.lastT;
    const finished = this.wasPlaying && !player.playing && t >= player.duration - 1e-3;
    if (finished) {
      this.finishPass('end', player.duration + 10);
      changed = true;
    } else if (Math.abs(t - expected) > SEEK_EPS) {
      // Tua (kể cả phát lại từ đầu sau khi hết bài): chấm lại từ vị trí mới. Về đầu bài/đầu đoạn lặp → xoá thống kê.
      const fromStart = t <= (player.loop?.[0] ?? 0) + 1e-3;
      matcher?.reset(t, fromStart);
      this.refreshStats();
      this._holding = false;
      changed = true;
    }
    if (this._holding && player.playing) {
      // Người chơi tự bấm phát khi đang chờ → frame sau sẽ dừng lại nếu nhóm vẫn chưa xong.
      this._holding = false;
      changed = true;
    }
    this.lastT = t;
    this.wasPlaying = player.playing;
    if (changed) this.emit();
  }

  private frame(): void {
    const player = this.player;
    const matcher = this.matcher;
    const now = performance.now();
    const t = player.time;
    const prevT = this.lastT;
    this.lastT = t;
    this.lastFrameAt = now;
    this.wasPlaying = player.playing;
    if (!this.active || !matcher || !this.song) return;

    if (player.playing) {
      const loop = player.loop;
      if (loop && t < prevT - 0.05 && prevT > loop[0]) {
        // Vòng lặp A–B vừa quay về A.
        this.finishPass('loop', loop[1]);
        matcher.reset(t, true);
        this.refreshStats();
        this.emit();
      } else {
        const misses = matcher.advance(t);
        if (misses.length) this.publish(misses);
      }
    }

    if (this._mode === 'wait') this.waitFrame(matcher, t);
  }

  private waitFrame(matcher: Matcher, t: number): void {
    const player = this.player;
    if (this._holding) {
      this.checkHold();
      return;
    }
    const group = matcher.currentGroup(t);
    const loop = player.loop;
    const reachable = group && (!loop || group.start < loop[1]);
    if (player.playing && reachable) {
      const margin = (player.outputLatency + STOP_LEAD) * player.rate;
      if (t >= group.start - margin) {
        this.hold(group);
        return;
      }
    }
    this.setGroup(reachable ? group : null);
  }

  /** Dừng chờ nhóm: pause trước start một chút (tiếng tại start chưa vào loa), rồi đặt vị trí đúng start. */
  private hold(group: NoteGroup): void {
    this.withInternal(() => {
      this.player.pause();
      this.player.seek(group.start);
    });
    this._holding = true;
    this.holdAt = group.start;
    this.setGroup(group);
    this.emit();
  }

  /** Đang chờ: nhóm đã bấm đủ thì phát tiếp. */
  private checkHold(): void {
    const matcher = this.matcher;
    if (!matcher) return;
    const group = matcher.currentGroup(this.holdAt);
    if (group && group.start <= this.holdAt + 1e-6) {
      this.setGroup(group);
      return;
    }
    this._holding = false;
    this.setGroup(null);
    this.withInternal(() => this.player.play());
    this.emit();
  }

  private setGroup(group: NoteGroup | null): void {
    const prev = this._group;
    this._group = group;
    this.visualizer.setWaitGroup(group);
    const same =
      prev === group ||
      (prev && group && prev.start === group.start && prev.satisfied.length === group.satisfied.length);
    if (!same) this.emit();
  }

  /** Kết thúc một lượt (hết bài / hết một vòng lặp): chốt các note còn treo thành miss rồi báo tổng kết. */
  private finishPass(reason: 'end' | 'loop', until: number): void {
    const matcher = this.matcher;
    if (!matcher || !this.active) return;
    if (this._mode !== 'wait') {
      const misses = matcher.advance(until);
      if (misses.length) this.publish(misses);
    }
    this._holding = false;
    this.setGroup(null);
    const stats = matcher.stats;
    if (stats.total + stats.wrong === 0) return; // không chơi gì → không tổng kết
    const summary: PracticeSummary = {
      id: this.nextId++,
      reason,
      mode: this._mode,
      hands: { ...this._hands },
      songName: this.song?.name ?? '',
      stats: { ...stats },
    };
    for (const cb of this.summaryListeners) cb(summary);
  }

  private publish(results: NoteResult[]): void {
    for (const r of results) {
      if (r.judgment === 'miss') this.visualizer.flashMiss(r.midi);
      const e: JudgmentEvent = { ...r, id: this.nextId++ };
      for (const cb of this.resultListeners) cb(e);
    }
    this.refreshStats();
    this.emit();
  }

  private refreshStats(): void {
    this._stats = this.matcher ? { ...this.matcher.stats } : EMPTY_STATS;
  }

  private withInternal(fn: () => void): void {
    this.internal++;
    try {
      fn();
    } finally {
      this.internal--;
    }
  }

  private emit(): void {
    for (const cb of this.listeners) cb();
  }
}
