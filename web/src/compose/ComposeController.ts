// Trạng thái chế độ Sáng tác (không phụ thuộc React): bài đang sửa + hoàn tác + tự lưu, bè đang sửa, công cụ, lưới,
// trường độ, chọn, bộ nhớ chép; nối bài với Player (bài piano + bè đệm, giữ vị trí khi đang phát), bàn tay ảo (gán ngón
// có debounce), camera; thu trực tiếp / nhập từng bước từ InputRouter (đàn MIDI, micro, bàn phím máy tính, phím 3D).
// UI đọc bằng useSyncExternalStore(subscribe, getSnapshot) — snapshot là object mới mỗi lần đổi.

import type { Player } from '../audio/Player';
import type { PianoSampler } from '../audio/PianoSampler';
import type { InstrumentRack } from '../audio/InstrumentRack';
import type { MetronomeController } from '../audio/MetronomeController';
import type { Voice, VoiceSink } from '../audio/types';
import type { CameraRig } from '../scene/CameraRig';
import type { HandsController } from '../scene/hands/HandsController';
import type { PlaybackVisualizer } from '../scene/PlaybackVisualizer';
import type { PianoScene } from '../scene/PianoScene';
import type { PracticeController, PracticeMode } from '../practice/PracticeController';
import { InputRouter, type InputSource } from '../practice/InputRouter';
import type { NoteResult } from '../core/practice';
import type { MidiInputEvent } from '../input/types';
import type { Song } from '../core/song';
import { assignFingering } from '../core';
import { compositionPlayOrder, importMidiComposition, importMusicXmlComposition } from '../core/compose';
import { t, type MsgKey } from '../i18n';
import type { BarMarks, Composition, InstrumentId, Mark, Part } from './types';
import {
  barAt,
  compileComposition,
  contentEndTick,
  findPart,
  gridTicks,
  keyAt,
  measureIndexAt,
  measureList,
  meterAt,
  newComposition,
  newPart,
  normalizeComposition,
  snapTick,
  tempoAt,
  withPianoVolume,
  type BarPatch,
  type CompiledComposition,
  type MeasureInfo,
} from './model';
import {
  addMark,
  addNotes,
  addPart,
  copyNotes,
  deleteNotes,
  duplicateNotes,
  moveNotes,
  movePart,
  pasteClipboard,
  quantizeNotes,
  removeKey,
  removeMark,
  removeMeter,
  removePart,
  removeTempo,
  sequence,
  setBarMarks,
  deleteMeasures,
  insertMeasures,
  setKey,
  setMeter,
  setTempo,
  setTitle,
  stretchNotes,
  transposeDiatonic,
  transposeNotes,
  updateMark,
  updatePart,
  type Clipboard,
  type Command,
  type PartMeta,
  type QuantizeOptions,
} from './commands';
import { History } from './history';
import { Autosaver, importPiem, openComposeStore, PIEM_EXT, type ComposeStore, type PieceMeta } from './storage';
import { eventSongTime, Recorder, RECORD_MAX_DELAY, recordingToCommand, requantize, type Recording } from './recorder';
import { estimateBeats, guessBpm, timeToBeat, type BeatTrack } from './tempoEstimate';
import { durationTicks, StepInput, valueFromDigit, type NoteValue, type StepDuration } from './stepInput';
import { applyLyrics } from './lyrics';
import { chordPattern, detectChord, drumPattern, type AccompPattern, type DegreeChord, type DrumStyle } from './harmony';
import { compositionId, markId } from './ids';
import { getComposeSync, type ComposeSync, type PieceUpdate } from './sync';

// ───────────────────────── Router có "vòi" nghe phím ─────────────────────────

export interface TapEvent {
  type: 'on' | 'off';
  midi: number;
  /** 0..1 (off: 0) */
  velocity: number;
  source: InputSource;
  /** performance.now() lúc sự kiện xảy ra (đàn MIDI / micro), nếu có. */
  time?: number;
}
export type NoteTap = (e: TapEvent) => void;

/**
 * InputRouter có thêm vòi nghe: mọi phím người chơi (chuột / phím 3D, bàn phím máy tính, đàn MIDI, micro) sau khi đã
 * đi đường thường (tiếng → chấm → màu phím) được báo cho các vòi — chế độ Sáng tác dùng để thu / nhập từng bước.
 */
export class TappedInputRouter extends InputRouter {
  private readonly taps = new Set<NoteTap>();
  private readonly down_ = new Set<string>();

  tap(fn: NoteTap): () => void {
    this.taps.add(fn);
    return () => this.taps.delete(fn);
  }

  private readonly pedalTaps = new Set<(down: boolean) => void>();

  /** Nghe pedal sustain của đàn MIDI (dạy trực tiếp gửi cho học trò). */
  tapPedal(fn: (down: boolean) => void): () => void {
    this.pedalTaps.add(fn);
    return () => this.pedalTaps.delete(fn);
  }

  override midiEvent(e: MidiInputEvent): void {
    super.midiEvent(e);
    if (e.type === 'pedal') for (const fn of [...this.pedalTaps]) fn(e.down);
  }

  override down(midi: number, velocity: number, source: InputSource, eventTime?: number): NoteResult | null {
    const r = super.down(midi, velocity, source, eventTime);
    this.down_.add(`${source}:${midi}`);
    this.emit({ type: 'on', midi, velocity, source, time: eventTime });
    return r;
  }

  override up(midi: number, source: InputSource): void {
    super.up(midi, source);
    if (!this.down_.delete(`${source}:${midi}`)) return;
    this.emit({ type: 'off', midi, velocity: 0, source });
  }

  private emit(e: TapEvent): void {
    for (const fn of [...this.taps]) {
      try {
        fn(e);
      } catch (err) {
        console.error('NoteTap', err);
      }
    }
  }
}

// ───────────────────────── Kiểu trạng thái ─────────────────────────

/** Trùng RollTool của PianoRoll. */
export type ComposeTool = 'draw' | 'select' | 'erase';

export interface GridSetting {
  /** 0 = tắt bám lưới; 1 = nốt tròn … 32 = móc ba. */
  division: number;
  triplet: boolean;
}

export interface RecordOptions {
  mode: 'overdub' | 'replace';
  /** Bè 2 khuông: tự tách theo Đô giữa, hoặc ép tay phải (1) / trái (2). */
  hand: 'auto' | 1 | 2;
  /** Lượng tử hoá ngay theo lưới đang chọn (đầu nốt). */
  quantize: boolean;
  /** Đếm vào một ô trước khi thu. */
  countIn: boolean;
  /** Thu tự do: không gõ nhịp / không phát bài, chơi theo nhịp riêng → app đoán nhịp độ và đặt nốt vào ô nhịp. */
  free?: boolean;
}

/** Bản thu tự do gần nhất: nhịp độ đã dùng để đặt nốt (sửa được bằng ×2 / ÷2 / gõ BPM). */
export interface FreeTempoState {
  bpm: number;
  /** Nhịp app đoán ban đầu. */
  guessed: number;
  /** Bài trống khi thu → nhịp độ của bài đặt theo nhịp vừa chơi. */
  setsTempo: boolean;
}

export type SaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

export interface RecordingState {
  startTick: number;
  /** Số nốt đã thu (cập nhật ~4 lần/giây). */
  notes: number;
  takes: number;
}

export interface ComposeSnapshot {
  ready: boolean;
  composition: Composition | null;
  compiled: CompiledComposition | null;
  /** Bè đang sửa. */
  partId: string;
  part: Part | null;
  tool: ComposeTool;
  grid: GridSetting;
  /** Lưới bám (tick), 0 = tắt. */
  snap: number;
  /** Trường độ đang chọn (nốt vẽ mới + nhập từng bước). */
  duration: StepDuration;
  noteLength: number;
  selection: ReadonlySet<string>;
  showOtherParts: boolean;
  followPlayhead: boolean;
  scaleHighlight: boolean;
  lanes: { velocity: boolean; pedal: boolean };
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: MsgKey | null;
  redoLabel: MsgKey | null;
  hasClipboard: boolean;
  playing: boolean;
  /** Vị trí con trỏ (tick) — vị trí phát khi dừng; nhập từng bước: con trỏ nhập. */
  cursorTick: number;
  /** Ô nhịp chứa con trỏ. */
  cursorMeasure: MeasureInfo | null;
  /** Vòng lặp A–B (tick). */
  loop: [number, number] | null;
  recording: RecordingState | null;
  recordOptions: RecordOptions;
  /** Bản thu gần nhất còn lượng tử hoá lại được. */
  canRequantize: boolean;
  /** Bản thu tự do gần nhất (bè đang sửa) — hiện nhịp đoán + ×2 / ÷2. */
  freeTempo: FreeTempoState | null;
  stepMode: boolean;
  save: { status: SaveStatus; at: number | null; error: string | null };
  /** Kho không lưu được trên máy (đã dịch). */
  storeError: string | null;
  /** Bài chỉ-xem (mở từ link chia sẻ): không sửa, không lưu; chỉ xem / nghe / luyện (tắt tiếng / solo bè được). */
  readOnly: boolean;
}

export interface ComposeDeps {
  player: Player;
  sampler: PianoSampler;
  rack: InstrumentRack;
  router: TappedInputRouter;
  hands: HandsController;
  rig: CameraRig;
  practice: PracticeController;
  metronome: MetronomeController;
  visualizer: PlaybackVisualizer;
  piano: PianoScene;
  /** Báo lỗi cho người dùng (Toast). */
  onError?: (message: string) => void;
  /** Thông báo thường (không phải lỗi); thiếu → dùng onError (cùng Toast). */
  onNotice?: (message: string) => void;
}

const UI_KEY = 'piem.compose.ui';
const LAST_KEY = 'piem.compose.last';
const FINGER_DEBOUNCE_MS = 600;
/** Khi thu: kéo bài thêm chừng này ô trống sau con trỏ để Player không dừng giữa chừng. */
const RECORD_TAIL_MEASURES = 64;

interface UiPrefs {
  tool: ComposeTool;
  grid: GridSetting;
  duration: StepDuration;
  showOtherParts: boolean;
  followPlayhead: boolean;
  scaleHighlight: boolean;
  lanes: { velocity: boolean; pedal: boolean };
  recordOptions: RecordOptions;
}

const DEFAULT_UI: UiPrefs = {
  tool: 'draw',
  grid: { division: 16, triplet: false },
  duration: { value: 4, dots: 0, triplet: false },
  showOtherParts: true,
  followPlayhead: true,
  scaleHighlight: false,
  lanes: { velocity: false, pedal: false },
  recordOptions: { mode: 'overdub', hand: 'auto', quantize: true, countIn: true },
};

function loadUi(): UiPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(UI_KEY) ?? 'null') as Partial<UiPrefs> | null;
    if (!v || typeof v !== 'object') return structuredClone(DEFAULT_UI);
    return {
      ...structuredClone(DEFAULT_UI),
      ...v,
      grid: { ...DEFAULT_UI.grid, ...v.grid },
      duration: { ...DEFAULT_UI.duration, ...v.duration },
      lanes: { ...DEFAULT_UI.lanes, ...v.lanes },
      recordOptions: { ...DEFAULT_UI.recordOptions, ...v.recordOptions },
    };
  } catch {
    return structuredClone(DEFAULT_UI);
  }
}

function saveLocal(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // không lưu được thì thôi
  }
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Tên tệp không đuôi. */
const stem = (name: string): string => name.replace(/\.[^.]+$/, '') || name;

/** Song rỗng (bài không có bè piano) nhưng đủ ô nhịp (thứ tự phát) / thời lượng để phát bè đệm, gõ nhịp, thu. */
function emptySong(c: Composition, compiled: CompiledComposition): Song {
  return {
    name: c.title,
    duration: compiled.duration,
    notes: [],
    pedal: [],
    tracks: [],
    range: [48, 72],
    source: 'musicxml',
    measures: compiled.songMeasures,
  };
}

/** Vòng lặp A–B (tick viết) → giây phát: đầu = lần phát đầu của tick A, cuối = lần đầu phát hết tick B sau đó. */
function loopSeconds(compiled: CompiledComposition, range: [number, number] | null): [number, number] | null {
  if (!range) return null;
  const a = compiled.tickToTime(range[0]);
  const b = compiled.endTimeOf(range[1], a);
  return b > a ? [a, b] : null;
}

/** Các tham chiếu quyết định tiếng phát: đổi một trong số này → nạp lại Player. Chỉ đổi âm lượng / pan → setPartMix. */
function audioKey(c: Composition): unknown[] {
  const key: unknown[] = [c.tempos, c.meters, c.title, c.bars];
  for (const p of c.parts) {
    key.push(p.id, p.notes, p.pedal, p.instrument, p.program, p.muted, p.solo, p.staves);
    if (p.instrument === 'piano') key.push(p.volume);
  }
  return key;
}

/** Trường bè đổi được khi xem bài chỉ-xem (chỉ để nghe; không lưu). */
const MIX_KEYS = new Set(['muted', 'solo', 'volume', 'pan']);

const sameKey = (a: unknown[] | null, b: unknown[]): boolean => !!a && a.length === b.length && a.every((v, i) => v === b[i]);

// ───────────────────────── Controller ─────────────────────────

export class ComposeController {
  readonly deps: ComposeDeps;
  private history: History | null = null;
  private _store: ComposeStore | null = null;
  private autosaver: Autosaver | null = null;
  private initPromise: Promise<void> | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly savedListeners = new Set<(meta: PieceMeta) => void>();
  private snap: ComposeSnapshot;
  private ui: UiPrefs = loadUi();

  private compiled: CompiledComposition | null = null;
  private lastAudioKey: unknown[] | null = null;
  private lastEndTick = -1;
  private partId = '';
  private selection: ReadonlySet<string> = new Set();
  private clipboard: Clipboard | null = null;
  private loopTicks: [number, number] | null = null;
  private cursorTick = 0;
  private saveState: ComposeSnapshot['save'] = { status: 'idle', at: null, error: null };
  /** Đang xem bài chỉ-xem; `prevId` = bài đang sửa trước đó (mở lại khi đóng). */
  private shared: { prevId: string | null } | null = null;
  private sync: ComposeSync | null = null;

  private active = false;
  private savedMode: PracticeMode | null = null;
  private offs: (() => void)[] = [];
  private fingerTimer: ReturnType<typeof setTimeout> | null = null;
  private songForRig: Song | null = null;

  // thu
  private recorder: Recorder | null = null;
  private recordStartTick = 0;
  private recordInfo: RecordingState | null = null;
  private recordExtend = false;
  private lastRecording: { partId: string; raw: Map<string, { tick: number; end: number }> } | null = null;
  /** Thu tự do: đồng hồ (performance.now lúc bắt đầu) + vị trí bài (giây) tương ứng; null = thu theo Player. */
  private freeClock: { at: number; songTime: number } | null = null;
  /** Bản thu tự do gần nhất: thời điểm (giây) từng nốt để đặt lại khi đổi nhịp độ. */
  private lastFree: { partId: string; startTick: number; times: Map<string, { start: number; end: number }>; quantize: boolean; state: FreeTempoState } | null = null;
  private recordPoll = 0;
  /** Đang nạp lại Player (bỏ qua sự kiện onChange do chính mình gây ra). */
  private syncing = false;

  // nhập từng bước
  private step: StepInput | null = null;

  // dấu lặp: chờ WASM nạp để biên dịch lại theo thứ tự phát; bài đã báo "thu trong bài có dấu lặp"
  private orderWait: Promise<void> | null = null;
  private repeatNoticeFor: string | null = null;

  // nghe thử
  private readonly previewVoices = new Map<number, { sink: VoiceSink | null; voice: Voice | null }>();

  constructor(deps: ComposeDeps) {
    this.deps = deps;
    this.snap = this.buildSnapshot();
  }

  // ───────── React ─────────

  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  readonly getSnapshot = (): ComposeSnapshot => this.snap;

  private emit(): void {
    this.snap = this.buildSnapshot();
    for (const fn of [...this.listeners]) fn();
  }

  private buildSnapshot(): ComposeSnapshot {
    const c = this.history?.state ?? null;
    const part = c ? (findPart(c, this.partId) ?? null) : null;
    const compiled = this.compiled;
    const cursorMeasure = compiled ? (compiled.measures[measureIndexAt(compiled.measures, this.cursorTick)] ?? null) : null;
    return {
      ready: !!c,
      composition: c,
      compiled,
      partId: this.partId,
      part,
      tool: this.ui.tool,
      grid: this.ui.grid,
      snap: gridTicks(this.ui.grid.division, this.ui.grid.triplet),
      duration: this.ui.duration,
      noteLength: durationTicks(this.ui.duration),
      selection: this.selection,
      showOtherParts: this.ui.showOtherParts,
      followPlayhead: this.ui.followPlayhead,
      scaleHighlight: this.ui.scaleHighlight,
      lanes: this.ui.lanes,
      canUndo: this.history?.canUndo ?? false,
      canRedo: this.history?.canRedo ?? false,
      undoLabel: this.history?.undoLabel ?? null,
      redoLabel: this.history?.redoLabel ?? null,
      hasClipboard: !!this.clipboard,
      playing: this.deps.player.playing,
      cursorTick: this.cursorTick,
      cursorMeasure,
      loop: this.loopTicks,
      recording: this.recordInfo,
      recordOptions: this.ui.recordOptions,
      canRequantize: !!this.lastRecording && this.lastRecording.partId === this.partId,
      freeTempo: this.lastFree && this.lastFree.partId === this.partId && this.lastRecording?.partId === this.partId ? this.lastFree.state : null,
      stepMode: !!this.step,
      save: this.saveState,
      storeError: this._store?.error ?? null,
      readOnly: !!this.shared,
    };
  }

  // ───────── Khởi động / vào / ra ─────────

  /** Mở kho + bài lần trước (hoặc bài mới). Gọi nhiều lần được. */
  init(): Promise<void> {
    this.initPromise ??= (async () => {
      const store = await openComposeStore();
      this._store = store;
      this.autosaver = new Autosaver(store, {
        onSaved: (meta) => {
          this.saveState = { status: this.autosaver?.pending ? 'pending' : 'saved', at: Date.now(), error: null };
          for (const fn of [...this.savedListeners]) fn(meta);
          this.emit();
        },
        onError: (e) => {
          this.saveState = { status: 'error', at: this.saveState.at, error: errText(e) };
          this.emit();
        },
      });
      let c: Composition | null = null;
      let lastId: string | null = null;
      try {
        lastId = localStorage.getItem(LAST_KEY);
      } catch {
        // bỏ qua
      }
      if (lastId) {
        const meta = await store.getMeta(lastId).catch(() => null);
        if (meta && meta.deletedAt === null) c = await store.get(lastId).catch(() => null);
      }
      if (!c) {
        const list = await store.list().catch(() => [] as PieceMeta[]);
        if (list.length) c = await store.get(list[0].id).catch(() => null);
      }
      if (c) this.load(c, { saved: true });
      else this.load(newComposition(t('Bản nhạc mới')), { saved: false });
    })();
    return this.initPromise;
  }

  get store(): ComposeStore | null {
    return this._store;
  }

  get composition(): Composition | null {
    return this.history?.state ?? null;
  }

  get compiledComposition(): CompiledComposition | null {
    return this.compiled;
  }

  /** Song đang nạp trong Player (bè piano, hoặc Song rỗng nếu bài không có piano). */
  get song(): Song | null {
    return this.deps.player.song;
  }

  get isActive(): boolean {
    return this.active;
  }

  /** Vào chế độ Sáng tác: nghe phím từ router, đặt chế độ Nghe (không chấm), nạp bài vào Player. */
  async enter(): Promise<void> {
    if (this.active) return;
    this.active = true;
    const { practice, player, router, piano } = this.deps;
    // Quay lại từ "Luyện bài này": giữ chế độ luyện của người dùng từ lần vào đầu tiên.
    this.savedMode ??= practice.mode;
    if (practice.mode !== 'listen') practice.setMode('listen');
    if (player.playing) player.pause();
    this.offs.push(router.tap((e) => this.onTap(e)));
    this.offs.push(
      player.onChange(() => {
        if (!this.active || this.syncing) return;
        if (!player.playing && this.recorder) this.stopRecording();
        this.updateCursorFromPlayer();
      }),
    );
    this.offs.push(
      piano.addFrameListener(() => {
        if (!this.recorder) return;
        const songTime = this.recordTime();
        this.recorder.tick(songTime);
        const now = performance.now();
        if (now - this.recordPoll > 250 && this.recordInfo) {
          this.recordPoll = now;
          const n = this.recorder.preview(songTime).length;
          if (n !== this.recordInfo.notes || this.recorder.takes !== this.recordInfo.takes) {
            this.recordInfo = { ...this.recordInfo, notes: n, takes: this.recorder.takes };
            this.emit();
          }
        }
      }),
    );
    await this.init();
    if (!this.active) return;
    // Có thể bài khác đã nạp vào Player khi đang ở chế độ thường → nạp lại bài sáng tác.
    this.lastAudioKey = null;
    this.syncPlayer({ restorePosition: false, frame: true });
    // syncPlayer biên dịch lại (this.compiled mới) → snapshot phải theo, nếu không UI giữ bản biên dịch cũ.
    this.emit();
  }

  /** Ra khỏi chế độ Sáng tác (bài đã tự lưu). `keepMode`: không trả chế độ luyện cũ (Luyện bài này tự đặt). */
  exit(opts: { keepMode?: boolean } = {}): void {
    if (!this.active) return;
    if (this.recorder) this.stopRecording();
    this.setStepMode(false);
    this.releasePreview();
    for (const off of this.offs.splice(0)) off();
    this.active = false;
    // Rời Sáng tác: bỏ tắt tiếng bè piano (solo / mute của bài này) để các chế độ khác nghe được bài.
    this.deps.player.setPianoMuted(false);
    // Sampler piano dùng chung cho mọi chế độ: trả pan về giữa (Luyện bài này, Học, phát bài thường).
    this.deps.sampler.setPan(0);
    if (!opts.keepMode) {
      if (this.savedMode && this.deps.practice.mode !== this.savedMode) this.deps.practice.setMode(this.savedMode);
      this.savedMode = null;
    }
    void this.autosaver?.flush();
    this.emit();
  }

  /** Lưu ngay mọi thay đổi còn chờ. */
  flush(): Promise<void> {
    return this.autosaver?.flush() ?? Promise.resolve();
  }

  dispose(): void {
    this.exit();
    if (this.fingerTimer) clearTimeout(this.fingerTimer);
    void this.autosaver?.dispose();
    this.listeners.clear();
  }

  // ───────── Mở / tạo bài ─────────

  /**
   * Mở một bài (đặt lại hoàn tác). `saved`: bài vừa đọc từ kho, không cần ghi lại. `readOnly`: bài chỉ-xem (link chia
   * sẻ) — không ghi kho, không nhớ làm "bài lần trước"; dùng openShared() thay vì gọi thẳng.
   */
  load(c: Composition, opts: { saved?: boolean; readOnly?: boolean } = {}): void {
    if (this.recorder) this.stopRecording();
    if (!opts.readOnly) this.shared = null;
    else this.setStepMode(false);
    if (this.history) {
      void this.autosaver?.flush();
      this.history.reset(c);
    } else {
      this.history = new History(c);
      this.history.onChange((state, e) => this.onHistory(state, e.kind));
    }
    this.partId = c.parts[0]?.id ?? '';
    this.selection = new Set();
    this.loopTicks = null;
    this.cursorTick = 0;
    this.lastRecording = null;
    this.lastAudioKey = null;
    if (this.step) this.step = new StepInput({ partId: this.partId, cursor: 0, duration: this.ui.duration });
    if (opts.readOnly) {
      this.saveState = { status: 'idle', at: null, error: null };
    } else if (opts.saved) {
      this.autosaver?.markSaved(c);
      this.saveState = { status: 'saved', at: c.modified, error: null };
    } else {
      this.saveState = { status: 'pending', at: null, error: null };
      this.autosaver?.schedule(c);
    }
    if (!opts.readOnly) saveLocal(LAST_KEY, c.id);
    if (this.active) {
      const { player } = this.deps;
      if (player.playing) player.pause();
      player.setLoop(null);
      this.syncPlayer({ restorePosition: false, frame: true });
    } else this.compiled = this.compile(c);
    this.emit();
  }

  newPiece(title = t('Bản nhạc mới')): void {
    this.load(newComposition(title), { saved: false });
  }

  async openPiece(id: string): Promise<boolean> {
    await this.init();
    const c = await this._store!.get(id);
    if (!c) {
      this.deps.onError?.(t('Không tìm thấy bài'));
      return false;
    }
    this.load(c, { saved: true });
    return true;
  }

  /**
   * Nhập tệp thành bài mới (.piem, MIDI, MusicXML / .mxl) và mở nó. Ném Error (đã dịch) nếu không đọc được.
   */
  /**
   * Nhập tệp thành bài sáng tác mới. `notes`: dấu chữ gắn vào đầu các ô (chỉ số ô theo thứ tự viết, vd cảnh báo của bản
   * nhận dạng PDF) — nằm sẵn trong bài, không thành bước hoàn tác; người dùng xoá như mọi dấu khác.
   */
  async importBytes(bytes: Uint8Array, name: string, notes: { measure: number; text: string }[] = []): Promise<Composition> {
    await this.init();
    const lower = name.toLowerCase();
    let c: Composition;
    if (lower.endsWith(PIEM_EXT)) c = await importPiem(bytes, { newId: true });
    else if (lower.endsWith('.mid') || lower.endsWith('.midi')) c = await importMidiComposition(bytes, stem(name));
    else if (lower.endsWith('.mxl') || lower.endsWith('.musicxml') || lower.endsWith('.xml'))
      c = await importMusicXmlComposition(bytes, stem(name));
    else throw new Error(t('"{name}" không phải tệp nhập được (.piem, MIDI, MusicXML)', { name }));
    const now = Date.now();
    c = normalizeComposition({ ...c, id: lower.endsWith(PIEM_EXT) ? c.id : compositionId(), created: now, modified: now });
    if (!c.title.trim()) c = { ...c, title: stem(name) };
    if (!c.parts.length) c = { ...c, parts: [newPart('piano')] };
    if (notes.length) {
      const ms = measureList(c);
      const extra = notes
        .filter((n) => ms[n.measure])
        .map((n) => ({ id: markId(), tick: ms[n.measure].start, text: n.text, kind: 'text' as const }));
      c = { ...c, marks: [...c.marks, ...extra] };
    }
    await this._store!.put(c);
    this.load(c, { saved: true });
    this.notifySync(c.id);
    return c;
  }

  /** Nhân bản một bài trong kho (bản sao mới, tên "… (bản sao)"). Trả về meta bản sao. */
  async duplicatePiece(id: string): Promise<PieceMeta | null> {
    await this.init();
    if (id === this.composition?.id) await this.flush();
    const c = await this._store!.get(id);
    if (!c) return null;
    const now = Date.now();
    const copy: Composition = { ...structuredClone(c), id: compositionId(), title: t('{title} (bản sao)', { title: c.title }), created: now, modified: now };
    const meta = await this._store!.put(copy);
    this.notifySync(copy.id);
    return meta;
  }

  /** Đổi tên bài trong kho (bài đang mở thì qua lệnh, hoàn tác được). */
  async renamePiece(id: string, title: string): Promise<void> {
    await this.init();
    const name = title.trim();
    if (!name) return;
    if (id === this.composition?.id) {
      this.rename(name);
      return;
    }
    const c = await this._store!.get(id);
    if (!c) return;
    await this._store!.put({ ...c, title: name, modified: Date.now() });
    this.notifySync(id);
  }

  /** Chuyển bài vào thùng rác; bài đang mở thì mở bài khác (hoặc bài mới). */
  async deletePiece(id: string): Promise<void> {
    await this.init();
    const store = this._store!;
    if (id === this.composition?.id) await this.flush();
    await store.softDelete(id);
    this.notifySync(id);
    if (id === this.composition?.id && !this.shared) {
      const list = await store.list();
      const next = list.find((m) => m.id !== id);
      if (next && (await this.openPiece(next.id))) return;
      this.newPiece();
    }
  }

  /** Khôi phục bài từ thùng rác (Bài của tôi) và báo lớp đồng bộ. */
  async restorePiece(id: string): Promise<void> {
    await this.init();
    await this._store!.restore(id);
    this.notifySync(id);
  }

  // ───────── Bài chỉ-xem (link chia sẻ) ─────────

  /** Bài đang mở là bài chỉ-xem. */
  get readOnly(): boolean {
    return !!this.shared;
  }

  /** Mở bài chỉ-xem (link chia sẻ): không sửa, không lưu; nhớ bài đang sửa để closeShared() mở lại. */
  async openShared(c: Composition): Promise<void> {
    await this.init();
    const cur = this.composition;
    // Lần đầu mở app bằng link chia sẻ: init() vừa tạo "Bản nhạc mới" trống, chưa ghi xuống kho → bỏ, không ghi
    // (nếu không người xem có thêm một bài rỗng trong "Bài của tôi", đăng nhập thì bài rỗng đó còn được đẩy lên máy chủ).
    const blank =
      !this.shared &&
      !!cur &&
      !!this.autosaver?.pending &&
      !this.history?.canUndo &&
      cur.parts.every((p) => p.notes.length === 0) &&
      !(await this._store!.getMeta(cur.id).catch(() => null));
    if (blank) this.autosaver!.markSaved(cur!);
    const prevId = this.shared ? this.shared.prevId : blank ? null : (cur?.id ?? null);
    await this.flush();
    this.load(c, { readOnly: true });
    this.shared = { prevId };
    this.emit();
  }

  /** Thôi xem bài chỉ-xem: mở lại bài đang sửa trước đó (không còn thì bài gần nhất / bài mới). */
  async closeShared(): Promise<void> {
    const s = this.shared;
    if (!s) return;
    this.shared = null;
    const store = this._store;
    if (store) {
      const ids = [s.prevId, ...(await store.list().catch(() => [] as PieceMeta[])).map((m) => m.id)];
      for (const id of ids) {
        if (!id) continue;
        const meta = await store.getMeta(id).catch(() => null);
        const c = meta && meta.deletedAt === null ? await store.get(id).catch(() => null) : null;
        if (c) {
          this.load(c, { saved: true });
          return;
        }
      }
    }
    this.newPiece();
  }

  // ───────── Đồng bộ ─────────

  /**
   * Nối lớp đồng bộ (sync.ts): trước khi đồng bộ đọc / ghi bài đang sửa thì ghi nốt bản đang sửa; bài đang mở bị thay
   * từ máy chủ (gộp / tải về / xoá) thì thay trong trình soạn; mỗi lần tự lưu xong thì hẹn đẩy. Trả hàm gỡ.
   */
  attachSync(sync: ComposeSync): () => void {
    this.sync = sync;
    const offHooks = sync.setEditorHooks({
      flush: (id) => (!this.shared && id === this.composition?.id ? this.flush() : undefined),
      onPieceUpdated: (u) => this.onSyncUpdate(u),
    });
    const offSaved = this.onSaved((meta) => sync.notifyLocalChange(meta.id));
    return () => {
      offHooks();
      offSaved();
      if (this.sync === sync) this.sync = null;
    };
  }

  private notifySync(id: string): void {
    (this.sync ?? getComposeSync())?.notifyLocalChange(id);
  }

  private onSyncUpdate(u: PieceUpdate): void {
    if (u.conflictCopyId) {
      this.deps.onError?.(
        t('"{t}" vừa được sửa ở máy khác cùng lúc — đã gộp; phần không gộp được lưu thành "Bản xung đột" trong Bài của tôi.', {
          t: u.composition?.title ?? '',
        }),
      );
    }
    if (this.shared || !this.history || u.id !== this.history.state.id) return;
    if (u.composition && u.reason !== 'deleted') {
      this.replaceFromOutside(u.composition);
      return;
    }
    // Bài đang mở bị xoá ở máy khác → mở bài khác (bài vẫn nằm trong thùng rác, khôi phục được).
    this.deps.onError?.(t('Bài đang mở đã bị xoá ở máy khác (vẫn còn trong thùng rác).'));
    void (async () => {
      const list = (await this._store?.list().catch(() => [] as PieceMeta[])) ?? [];
      const next = list.find((m) => m.id !== u.id);
      if (next && (await this.openPiece(next.id))) return;
      this.newPiece();
    })();
  }

  /** Thay bài từ ngoài (đồng bộ kéo bản gộp về): không ghi bước hoàn tác, giữ bè / vị trí nếu còn. */
  replaceFromOutside(c: Composition): void {
    if (this.shared) return;
    if (!this.history) {
      this.load(c, { saved: true });
      return;
    }
    if (this.history.state.id !== c.id) {
      this.load(c, { saved: true });
      return;
    }
    this.history.replace(c);
    this.autosaver?.markSaved(c);
  }

  /** Mỗi lần ghi xong vào kho (cho lớp đồng bộ). */
  onSaved(fn: (meta: PieceMeta) => void): () => void {
    this.savedListeners.add(fn);
    return () => this.savedListeners.delete(fn);
  }

  // ───────── Lệnh / hoàn tác ─────────

  /** Áp lệnh (từ piano roll / thanh công cụ). null = không đổi gì. */
  push(cmd: Command | null, opts: { coalesceKey?: string } = {}): void {
    if (!cmd || !this.history || this.shared) return;
    this.history.push(cmd, opts);
    if (cmd.created?.length) {
      const part = this.part();
      const ids = part ? cmd.created.filter((id) => part.notes.some((n) => n.id === id)) : [];
      if (ids.length) this.select(new Set(ids));
    }
  }

  /** Dựng lệnh từ bài hiện tại rồi áp: `run((c) => moveNotes(c, …))`. */
  run(build: (c: Composition) => Command | null, opts: { coalesceKey?: string } = {}): void {
    const c = this.composition;
    if (c) this.push(build(c), opts);
  }

  endCoalesce(): void {
    this.history?.endCoalesce();
  }

  undo(): void {
    this.history?.undo();
  }

  redo(): void {
    this.history?.redo();
  }

  private onHistory(state: Composition, kind: string): void {
    if (kind !== 'reset' && kind !== 'replace' && !this.shared) {
      this.saveState = { ...this.saveState, status: 'pending' };
      this.autosaver?.schedule(state);
    }
    if (!findPart(state, this.partId)) this.partId = state.parts[0]?.id ?? '';
    // Bỏ khỏi vùng chọn các nốt không còn.
    const part = findPart(state, this.partId);
    if (this.selection.size) {
      const ids = new Set(part?.notes.map((n) => n.id) ?? []);
      const kept = [...this.selection].filter((id) => ids.has(id));
      if (kept.length !== this.selection.size) this.selection = new Set(kept);
    }
    if (this.step) this.step.partId = this.partId;
    if (this.active) this.syncPlayer({ restorePosition: true });
    else this.compiled = this.compile(state);
    this.emit();
  }

  // ───────── Nối với Player ─────────

  /**
   * Biên dịch bài. Bài có dấu lặp mà WASM chưa nạp → tạm phát theo thứ tự viết và hẹn biên dịch lại (nạp lại Player
   * nếu đang ở chế độ Sáng tác) ngay khi module nạp xong (compositionPlayOrder chờ nạp; sau đó bản đồng bộ có kết quả).
   */
  private compile(c: Composition): CompiledComposition {
    const compiled = compileComposition(c, this.compileOpts(c));
    if (compiled.playOrderPending && !this.orderWait) {
      this.orderWait = compositionPlayOrder(c)
        .then(() => {
          this.orderWait = null;
          const state = this.history?.state;
          if (!state) return;
          if (this.compiled?.playOrderPending) {
            if (this.active) {
              this.lastAudioKey = null;
              this.syncPlayer({ restorePosition: true });
            } else this.compiled = this.compile(state);
          }
          // Luôn phát snapshot: có thể đã biên dịch lại ở chỗ khác (vd. enter()) mà snapshot còn bản chờ WASM.
          this.emit();
        })
        .catch((err) => {
          this.orderWait = null;
          console.warn('Không nạp được piano-core để trải dấu lặp', err);
        });
    }
    return compiled;
  }

  private compileOpts(c: Composition): { endTick?: number } {
    if (!this.recordExtend) return {};
    const ms = measureList(c);
    const m = ms[measureIndexAt(ms, this.recordStartTick)];
    const len = m ? m.end - m.start : 1920;
    return { endTick: Math.max(contentEndTick(c), this.recordStartTick) + RECORD_TAIL_MEASURES * len };
  }

  /**
   * Dịch bài → Song + bè đệm → Player. Chỉ nạp lại khi phần ảnh hưởng tiếng đổi; đang phát thì phát tiếp từ cùng vị trí
   * (theo tick, đúng cả khi đổi tempo), giữ vòng lặp.
   */
  private syncPlayer(o: { restorePosition: boolean; frame?: boolean }): void {
    const c = this.history?.state;
    if (!c) return;
    const { player, rack, hands, rig } = this.deps;
    const prev = this.compiled;
    const compiled = this.compile(c);
    this.compiled = compiled;
    const key = audioKey(c);
    const reload = !sameKey(this.lastAudioKey, key) || compiled.endTick !== this.lastEndTick || player.song === null;
    // Âm lượng / pan bè đệm: không cần nạp lại.
    for (const p of c.parts) if (p.instrument !== 'piano' || p.id !== compiled.pianoPartId) player.setPartMix(p.id, { volume: p.volume, pan: p.pan, muted: false });
    // Pan bè piano chính: đặt thẳng trên sampler piano chung (trả về giữa khi rời Sáng tác — xem exit()).
    const pianoPart = compiled.pianoPartId ? findPart(c, compiled.pianoPartId) : undefined;
    this.deps.sampler.setPan(pianoPart?.pan ?? 0);
    if (!reload) return;
    this.lastAudioKey = key;
    this.lastEndTick = compiled.endTick;

    const wasPlaying = player.playing;
    // Giữ vị trí theo tick viết + lượt lặp (đang ở lượt 2 của đoạn lặp thì vẫn ở lượt 2 sau khi sửa).
    const at = o.restorePosition && prev && player.song ? prev.locate(player.time) : { tick: this.cursorTick, occurrence: 0 };
    let song = compiled.song ?? emptySong(c, compiled);
    const piano = compiled.pianoPartId ? findPart(c, compiled.pianoPartId) : undefined;
    // Âm lượng bè piano: nhân vào cường độ (mặc định 0.8 = giữ nguyên) — bản xuất WAV dùng đúng hàm này.
    if (piano && compiled.song) song = withPianoVolume(song, piano.volume);
    this.syncing = true;
    try {
      player.load(song);
      player.setAccompaniment(compiled.accompaniment, rack);
      player.setPianoMuted(compiled.pianoMuted);
      if (this.loopTicks) player.setLoop(loopSeconds(compiled, this.loopTicks));
      player.seek(compiled.tickToTime(Math.max(0, at.tick), at.occurrence));
      if (wasPlaying) player.play();
    } finally {
      this.syncing = false;
    }
    if (this.recorder) {
      // Đang thu (bài đổi vì lý do khác): metronome / đếm vào do bản thu điều khiển.
      player.metronome = true;
    }
    hands.setSong(song);
    if (o.frame || !this.songForRig || (this.songForRig.notes.length === 0) !== (song.notes.length === 0)) {
      rig.setSong(song);
      this.songForRig = song;
    }
    this.scheduleFingering(song);
  }

  private scheduleFingering(song: Song): void {
    if (this.fingerTimer) clearTimeout(this.fingerTimer);
    if (!song.notes.length) return;
    this.fingerTimer = setTimeout(() => {
      this.fingerTimer = null;
      assignFingering(song)
        .then((fingered) => {
          if (this.deps.player.song === song) this.deps.hands.setSong(fingered);
        })
        .catch((err) => console.warn('Không gán được ngón tay', err));
    }, FINGER_DEBOUNCE_MS);
  }

  private updateCursorFromPlayer(): void {
    const { player } = this.deps;
    const compiled = this.compiled;
    if (!compiled) return;
    const tick = Math.max(0, Math.round(compiled.timeToTick(player.time)));
    if (this.step && !player.playing) {
      // Nhập từng bước: con trỏ nhập đi theo vị trí người dùng tua tới.
      if (Math.abs(this.step.cursor - tick) > 1) this.step.setCursor(tick);
    }
    if (tick === this.cursorTick && this.snap.playing === player.playing) return;
    this.cursorTick = tick;
    this.emit();
  }

  /** Vị trí phát (tick) — piano roll gọi mỗi frame. null khi Player đang nạp bài khác. */
  readonly getPlayheadTick = (): number | null => {
    const c = this.compiled;
    if (!c || !this.active) return null;
    return c.timeToTick(this.deps.player.time);
  };

  togglePlay(): void {
    const { player, sampler } = this.deps;
    if (this.recorder) {
      this.stopRecording();
      return;
    }
    if (!player.song) return;
    if (player.playing) {
      player.pause();
      return;
    }
    sampler.unlock();
    this.deps.rack.unlock();
    if (!player.loop && player.time >= player.song.duration - 0.01) player.seek(0);
    player.play({ countIn: true });
  }

  play(): void {
    if (!this.deps.player.playing) this.togglePlay();
  }

  pause(): void {
    if (this.recorder) this.stopRecording();
    else if (this.deps.player.playing) this.deps.player.pause();
  }

  /**
   * Tua tới tick viết (bấm thước thời gian, phím ←→, Home, bấm bản nhạc…). Bài có dấu lặp: tới LẦN PHÁT ĐẦU của tick
   * đó (đoán lượt người dùng muốn là không chắc chắn — lần đầu thì dễ đoán và giống MuseScore).
   */
  seekTick(tick: number): void {
    const c = this.compiled;
    if (!c) return;
    const tk = Math.max(0, Math.min(tick, c.endTick));
    this.deps.player.seek(c.tickToTime(tk));
    this.step?.setCursor(Math.round(tk));
    this.cursorTick = Math.round(tk);
    this.emit();
  }

  /** Vòng lặp A–B theo tick viết (null = bỏ). Bài có dấu lặp: từ lần phát đầu của A tới lần đầu phát hết B sau đó. */
  setLoop(range: [number, number] | null): void {
    const c = this.compiled;
    if (range && !(range[1] > range[0])) range = null;
    this.loopTicks = range ? [Math.max(0, range[0]), range[1]] : null;
    if (c) this.deps.player.setLoop(loopSeconds(c, this.loopTicks));
    this.emit();
  }

  // ───────── Dấu lặp ─────────

  /** Dấu lặp của ô nhịp chứa `tick` (undefined = ô không có dấu). */
  barMarksAt(tick: number): BarMarks | undefined {
    const c = this.composition;
    const compiled = this.compiled;
    if (!c || !compiled) return undefined;
    const m = compiled.measures[measureIndexAt(compiled.measures, tick)];
    return m ? barAt(c, m.start) : undefined;
  }

  /** Sửa dấu lặp của ô chứa `tick` (gộp `patch`; trường undefined / false = bỏ; null = xoá dấu cả ô). Hoàn tác được. */
  setBarMarks(tick: number, patch: BarPatch | null): void {
    this.run((c) => setBarMarks(c, tick, patch));
  }

  /** Chèn một ô nhịp trống ngay trước ô chứa con trỏ. Mọi bè và dấu phía sau dời theo; hoàn tác được. */
  insertMeasureAtCursor(): void {
    const c = this.composition;
    const compiled = this.compiled;
    if (!c || !compiled || this.readOnly) return;
    const index = measureIndexAt(compiled.measures, this.cursorTick);
    this.run((cur) => insertMeasures(cur, index));
    this.cursorTick = compiled.measures[index]?.start ?? this.cursorTick;
  }

  /** Xoá ô nhịp chứa con trỏ ở mọi bè. Nốt trong ô bị xoá, phần sau dời lại; hoàn tác được. */
  deleteMeasureAtCursor(): void {
    const c = this.composition;
    const compiled = this.compiled;
    if (!c || !compiled || this.readOnly) return;
    const index = measureIndexAt(compiled.measures, this.cursorTick);
    this.run((cur) => deleteMeasures(cur, index));
    this.cursorTick = compiled.measures[index]?.start ?? this.cursorTick;
  }

  // ───────── Bè / công cụ / lưới / chọn ─────────

  private part(): Part | undefined {
    const c = this.composition;
    return c ? findPart(c, this.partId) : undefined;
  }

  setPart(partId: string): void {
    if (partId === this.partId || !this.composition || !findPart(this.composition, partId)) return;
    this.partId = partId;
    this.selection = new Set();
    if (this.step) this.step.partId = partId;
    this.emit();
  }

  private setUi(patch: Partial<UiPrefs>): void {
    this.ui = { ...this.ui, ...patch };
    saveLocal(UI_KEY, JSON.stringify(this.ui));
    if (patch.duration && this.step) {
      this.step.setValue(this.ui.duration.value);
      this.step.setDots(this.ui.duration.dots);
      if (this.step.duration.triplet !== this.ui.duration.triplet) this.step.toggleTriplet();
    }
    this.emit();
  }

  setTool(tool: ComposeTool): void {
    this.setUi({ tool });
  }

  setGrid(grid: Partial<GridSetting>): void {
    this.setUi({ grid: { ...this.ui.grid, ...grid } });
  }

  setDuration(d: Partial<StepDuration>): void {
    this.setUi({ duration: { ...this.ui.duration, ...d } });
  }

  /** Phím số 1–7 (kiểu MuseScore: 5 = nốt đen). */
  setDurationDigit(digit: number): void {
    const v = valueFromDigit(digit);
    if (v) this.setDuration({ value: v as NoteValue });
  }

  toggleDot(): void {
    this.setDuration({ dots: this.ui.duration.dots ? 0 : 1 });
  }

  toggleTriplet(): void {
    this.setDuration({ triplet: !this.ui.duration.triplet });
  }

  setView(patch: Partial<Pick<UiPrefs, 'showOtherParts' | 'followPlayhead' | 'scaleHighlight' | 'lanes' | 'recordOptions'>>): void {
    this.setUi(patch);
  }

  select(ids: ReadonlySet<string>): void {
    this.selection = ids;
    this.emit();
  }

  selectAll(): void {
    const p = this.part();
    if (p) this.select(new Set(p.notes.map((n) => n.id)));
  }

  clearSelection(): void {
    if (this.selection.size) this.select(new Set());
  }

  /** Nốt được chọn; không chọn gì → `all` thì cả bè. */
  targetIds(all = false): string[] {
    if (this.selection.size) return [...this.selection];
    return all ? (this.part()?.notes.map((n) => n.id) ?? []) : [];
  }

  // ───────── Chép / dán / sửa nhanh ─────────

  copy(): boolean {
    const c = this.composition;
    if (!c || !this.selection.size) return false;
    this.clipboard = copyNotes(c, this.partId, this.selection);
    this.emit();
    return !!this.clipboard;
  }

  cut(): void {
    if (this.copy()) this.deleteSelected();
  }

  /** Dán tại con trỏ (bám lưới xuống). */
  paste(): void {
    const c = this.composition;
    const compiled = this.compiled;
    if (!c || !this.clipboard || !compiled) return;
    const at = snapTick(this.cursorTick, this.snap.snap, { measures: compiled.measures, mode: 'floor' });
    this.push(pasteClipboard(c, this.clipboard, at, { targetPartId: this.partId }));
  }

  deleteSelected(): void {
    if (!this.selection.size) return;
    this.run((c) => deleteNotes(c, this.partId, this.selection));
    this.select(new Set());
  }

  duplicateSelected(): void {
    if (!this.selection.size) return;
    this.run((c) => duplicateNotes(c, this.partId, this.selection));
  }

  /** Mũi tên: ↑↓ nửa cung (Shift: quãng 8), ←→ một ô lưới (Shift: một ô nhịp). */
  nudge(dir: 'up' | 'down' | 'left' | 'right', big: boolean): void {
    if (!this.selection.size) return;
    const compiled = this.compiled;
    if (dir === 'up' || dir === 'down') {
      const d = (big ? 12 : 1) * (dir === 'up' ? 1 : -1);
      this.run((c) => moveNotes(c, this.partId, this.selection, 0, d));
      return;
    }
    let step = this.snap.snap || this.snap.noteLength;
    if (big && compiled) step = (this.snap.cursorMeasure?.end ?? 1920) - (this.snap.cursorMeasure?.start ?? 0);
    this.run((c) => moveNotes(c, this.partId, this.selection, dir === 'right' ? step : -step, 0));
  }

  quantize(opts: QuantizeOptions, scope: 'selection' | 'part'): void {
    const ids = scope === 'selection' && this.selection.size ? [...this.selection] : this.targetIds(true);
    if (ids.length) this.run((c) => quantizeNotes(c, this.partId, ids, opts));
  }

  /** Lượng tử hoá lại bản thu gần nhất từ bản thô (null = về đúng bản thô). */
  requantizeLast(q: QuantizeOptions | null): void {
    const last = this.lastRecording;
    if (!last) return;
    this.run((c) => requantize(c, last.partId, last.raw, q));
  }

  /** Số tick của một phách khi đặt bản thu tự do: nốt đen; nhịp kép (6/8, 9/8, 12/8) là nốt đen chấm dôi. */
  private freeBeatTicks(c: Composition, tick: number): number {
    const m = meterAt(c, tick);
    const compound = m.beatType === 8 && m.beats % 3 === 0 && m.beats > 3;
    return compound ? c.ppq * 1.5 : c.ppq;
  }

  /** Bản thu (giây) → tick theo đường phách đã dò, tính từ ô bắt đầu thu. */
  private fitFree(c: Composition, rec: Recording, track: BeatTrack): Recording {
    const start = this.recordStartTick;
    const bt = this.freeBeatTicks(c, start);
    const at = (sec: number) => start + timeToBeat(track, sec) * bt;
    const notes = rec.notes.map((n) => {
      const startTick = at(n.start);
      return { ...n, startTick, endTick: Math.max(at(n.end), startTick + 10) };
    });
    const end = Math.max(start + 1, ...notes.map((n) => n.endTick));
    return { ...rec, notes, rangeTicks: [start, end] };
  }

  /** Đặt lại bản thu tự do gần nhất theo nhịp độ khác (×2 / ÷2 / BPM gõ tay) — một bước hoàn tác. */
  refitFreeRecording(bpm: number): void {
    const free = this.lastFree;
    const last = this.lastRecording;
    const c = this.composition;
    if (!free || !last || !c || last.partId !== free.partId || !(bpm >= 20 && bpm <= 300)) return;
    const track = estimateBeats([...free.times.values()].map((x) => x.start), bpm);
    if (!track) return;
    const bt = this.freeBeatTicks(c, free.startTick);
    const raw = new Map<string, { tick: number; end: number }>();
    for (const [id, x] of free.times) {
      const tick = free.startTick + timeToBeat(track, x.start) * bt;
      raw.set(id, { tick, end: Math.max(free.startTick + timeToBeat(track, x.end) * bt, tick + 10) });
    }
    last.raw = raw;
    free.state = { ...free.state, bpm: track.bpm };
    const grid = this.snap.snap;
    const ids = [...raw.keys()];
    const q: QuantizeOptions =
      free.quantize && grid > 0 ? { grid, strength: 1, ends: true, legato: true, source: raw } : { grid: 1, strength: 1, ends: false, source: raw };
    this.run((cur) =>
      sequence(cur, 'Thu', [
        (x) => quantizeNotes(x, free.partId, ids, q),
        (x) => (free.state.setsTempo ? setTempo(x, 0, Math.round(track.bpm)) : null),
      ]),
    );
  }

  /** Dịch giọng: `diatonic` = theo bậc trong hoá biểu. scope 'all' = mọi bè (trừ trống). */
  transpose(amount: number, diatonic: boolean, scope: 'selection' | 'part' | 'all'): void {
    const c = this.composition;
    if (!c || !amount) return;
    const fn = diatonic ? transposeDiatonic : transposeNotes;
    if (scope === 'all') {
      const parts = c.parts.filter((p) => p.instrument !== 'drums' && p.notes.length);
      this.push(sequence(c, 'Dịch giọng', parts.map((p) => (cur: Composition) => fn(cur, p.id, findPart(cur, p.id)!.notes.map((n) => n.id), amount))));
      return;
    }
    const ids = scope === 'selection' && this.selection.size ? [...this.selection] : this.targetIds(true);
    if (ids.length) this.push(fn(c, this.partId, ids, amount));
  }

  stretch(factor: number): void {
    const ids = this.targetIds(false);
    if (ids.length) this.run((c) => stretchNotes(c, this.partId, ids, factor));
  }

  // ───────── Đầu bài: tempo / nhịp / giọng / tên / đoạn ─────────

  rename(title: string): void {
    const name = title.trim();
    if (name) this.run((c) => setTitle(c, name));
  }

  /** Đặt tempo / nhịp / giọng tại ô nhịp chứa con trỏ (ô 1 → đổi giá trị đầu bài). */
  setTempoAtCursor(bpm: number): void {
    const m = this.snap.cursorMeasure;
    this.run((c) => setTempo(c, m?.start ?? 0, Math.max(10, Math.min(400, Math.round(bpm)))));
  }

  setMeterAtCursor(beats: number, beatType: number): void {
    const m = this.snap.cursorMeasure;
    this.run((c) => setMeter(c, m?.start ?? 0, beats, beatType));
  }

  setKeyAtCursor(fifths: number, mode: 'major' | 'minor'): void {
    const m = this.snap.cursorMeasure;
    this.run((c) => setKey(c, m?.start ?? 0, fifths, mode));
  }

  /** Bỏ thay đổi tempo / nhịp / giọng đặt đúng ở đầu ô con trỏ (không xoá giá trị đầu bài). */
  removeChangeAtCursor(kind: 'tempo' | 'meter' | 'key'): void {
    const tick = this.snap.cursorMeasure?.start ?? 0;
    if (tick <= 0) return;
    this.run((c) => (kind === 'tempo' ? removeTempo(c, tick) : kind === 'meter' ? removeMeter(c, tick) : removeKey(c, tick)));
  }

  /** Giá trị đang có hiệu lực ở con trỏ. */
  valuesAtCursor(): { bpm: number; beats: number; beatType: number; fifths: number; mode: 'major' | 'minor'; tick: number } | null {
    const c = this.composition;
    if (!c) return null;
    const tick = this.snap.cursorMeasure?.start ?? 0;
    const tp = tempoAt(c, tick);
    const mt = meterAt(c, tick);
    const k = keyAt(c, tick);
    return { bpm: tp.bpm, beats: mt.beats, beatType: mt.beatType, fifths: k.fifths, mode: k.mode, tick };
  }

  addSection(text: string): void {
    const name = text.trim();
    if (!name) return;
    const tick = this.snap.cursorMeasure?.start ?? 0;
    this.run((c) => addMark(c, { tick, text: name, kind: 'section' }));
  }

  renameMark(id: string, text: string): void {
    const name = text.trim();
    if (name) this.run((c) => updateMark(c, id, { text: name }));
  }

  removeMark(id: string): void {
    this.run((c) => removeMark(c, id));
  }

  /** Các đoạn (mark section) theo thứ tự, kèm vùng [tick, tick đoạn sau / cuối bài). */
  sections(): { mark: Mark; start: number; end: number }[] {
    const c = this.composition;
    const compiled = this.compiled;
    if (!c || !compiled) return [];
    const marks = c.marks.filter((m) => m.kind === 'section').sort((a, b) => a.tick - b.tick);
    return marks.map((mark, i) => ({ mark, start: mark.tick, end: marks[i + 1]?.tick ?? compiled.endTick }));
  }

  jumpToSection(id: string, loop = false): void {
    const s = this.sections().find((x) => x.mark.id === id);
    if (!s) return;
    if (loop) this.setLoop([s.start, s.end]);
    this.seekTick(s.start);
  }

  // ───────── Bè ─────────

  addPart(instrument: InstrumentId): void {
    if (this.shared) return;
    const c = this.composition;
    if (!c) return;
    const part = newPart(instrument);
    // Tên trùng → đánh số (Sáo 2…).
    const same = c.parts.filter((p) => p.instrument === instrument).length;
    if (same) part.name = `${part.name} ${same + 1}`;
    this.push(addPart(c, part));
    this.setPart(part.id);
    void this.deps.rack.ensure(instrument);
  }

  updatePart(partId: string, patch: Partial<PartMeta>, opts: { coalesceKey?: string } = {}): void {
    if (this.shared) {
      // Bài chỉ-xem: chỉ tắt tiếng / solo / âm lượng / pan để nghe (không lưu).
      const c = this.composition;
      if (c && this.history && Object.keys(patch).every((k) => MIX_KEYS.has(k))) {
        const cmd = updatePart(c, partId, patch);
        if (cmd) this.history.push(cmd, opts);
      }
      return;
    }
    this.run((c) => updatePart(c, partId, patch), opts);
    if (patch.instrument) void this.deps.rack.ensure(patch.instrument);
  }

  removePart(partId: string): void {
    const c = this.composition;
    if (!c || this.shared || c.parts.length <= 1) return;
    const cmd = removePart(c, partId);
    if (!cmd) return;
    this.push(cmd);
    // Bỏ dải kênh + sink của bè trong rack (nếu không, mỗi lần xoá bè để lại node treo vào master).
    // Hoàn tác: syncPlayer gọi setPartMix lại → dải kênh được dựng lại.
    this.deps.rack.removePart(partId);
  }

  movePart(partId: string, toIndex: number): void {
    this.run((c) => movePart(c, partId, toIndex));
  }

  // ───────── Hoà âm / lời ─────────

  /**
   * Chèn hợp âm theo mẫu vào bè `partId` (piano: khuông `staff`), phủ `measures` ô nhịp từ ô con trỏ; tuỳ chọn ghi ký
   * hiệu hợp âm. Con trỏ nhảy tới ô kế tiếp để bấm liền nhiều hợp âm.
   */
  insertChord(chord: DegreeChord, pattern: AccompPattern, o: { partId: string; staff: 1 | 2; measures: number; low?: number; symbol: boolean }): void {
    const c = this.composition;
    const compiled = this.compiled;
    if (!c || !compiled) return;
    const part = findPart(c, o.partId);
    if (!part) return;
    const ms = measureList(c, { endTick: compiled.endTick + o.measures * 1920 * 2 });
    const i0 = measureIndexAt(ms, this.cursorTick);
    const span = ms.slice(i0, i0 + Math.max(1, o.measures));
    if (!span.length) return;
    const notes = span.flatMap((m) =>
      chordPattern(chord, pattern, {
        tick: m.start,
        dur: m.end - m.start,
        beats: m.beats,
        beatType: m.beatType,
        staff: part.staves === 2 ? o.staff : 1,
        low: o.low ?? (part.staves === 2 && o.staff === 1 ? 60 : 48),
      }),
    );
    const steps: ((cur: Composition) => Command | null)[] = [(cur) => addNotes(cur, o.partId, notes, 'Thêm nốt')];
    if (o.symbol) steps.push((cur) => addMark(cur, { tick: span[0].start, text: chord.symbol, kind: 'chord' }));
    this.push(sequence(c, 'Thêm nốt', steps));
    const next = span[span.length - 1].end;
    this.seekTick(next);
  }

  /** Mẫu trống phủ `measures` ô từ ô con trỏ vào bè trống `partId`. */
  insertDrums(style: DrumStyle, partId: string, measures: number): void {
    const c = this.composition;
    const compiled = this.compiled;
    if (!c || !compiled) return;
    const ms = measureList(c, { endTick: compiled.endTick + measures * 1920 * 2 });
    const i0 = measureIndexAt(ms, this.cursorTick);
    const span = ms.slice(i0, i0 + Math.max(1, measures));
    if (!span.length) return;
    this.push(addNotes(c, partId, drumPattern(style, span)));
    this.seekTick(span[span.length - 1].end);
  }

  /** Đoán hợp âm từ các nốt đang chọn → ghi ký hiệu ở nốt sớm nhất. Trả ký hiệu (null nếu không nhận ra). */
  detectChordFromSelection(): string | null {
    const c = this.composition;
    const part = this.part();
    if (!c || !part || !this.selection.size) return null;
    const notes = part.notes.filter((n) => this.selection.has(n.id));
    const tick = Math.min(...notes.map((n) => n.tick));
    const k = keyAt(c, tick);
    const d = detectChord(notes.map((n) => n.midi), k);
    if (!d) return null;
    this.push(addMark(c, { tick, text: d.symbol, kind: 'chord' }));
    return d.symbol;
  }

  /** Gõ lời: gán `text` từ nốt `fromNoteId` (null = đầu bè), dòng `line`; gộp cả lần gõ thành một bước hoàn tác. */
  applyLyrics(fromNoteId: string | null, text: string, line: number): void {
    const c = this.composition;
    if (!c) return;
    const r = applyLyrics(c, this.partId, fromNoteId, text, { line, clearRest: true });
    this.push(r.command, { coalesceKey: `lyrics:${this.partId}:${line}:${fromNoteId ?? ''}` });
  }

  // ───────── Nghe thử (bấm cột phím / khi vẽ) ─────────

  preview(midi: number, on: boolean, velocity = 0.75): void {
    const { sampler, rack, visualizer } = this.deps;
    const part = this.part();
    const prev = this.previewVoices.get(midi);
    if (prev) {
      if (prev.sink && prev.voice) prev.sink.release(prev.voice);
      else sampler.noteOff(midi);
      this.previewVoices.delete(midi);
      if (!prev.sink) visualizer.userUp(midi);
    }
    if (!on || !part) return;
    sampler.unlock();
    rack.unlock();
    if (part.instrument === 'piano') {
      sampler.noteOn(midi, velocity);
      visualizer.userDown(midi);
      this.previewVoices.set(midi, { sink: null, voice: null });
      return;
    }
    const sink = rack.sinkFor(part.id, part.instrument);
    const voice = sink.play(midi, velocity * Math.max(0.2, part.volume / 0.8));
    this.previewVoices.set(midi, { sink, voice });
  }

  private releasePreview(): void {
    for (const midi of [...this.previewVoices.keys()]) this.preview(midi, false);
  }

  // ───────── Thu trực tiếp ─────────

  get isRecording(): boolean {
    return !!this.recorder;
  }

  /** Bắt đầu thu vào bè đang sửa từ con trỏ (đếm vào + gõ nhịp); có vòng lặp A–B thì mỗi vòng một lớp. */
  startRecording(): void {
    const c = this.composition;
    const { player, sampler, rack } = this.deps;
    if (!c || this.recorder || !this.part() || this.shared) return;
    if (this.step) this.setStepMode(false);
    sampler.unlock();
    rack.unlock();
    if (player.playing) player.pause();
    const startTick = this.loopTicks ? this.loopTicks[0] : this.cursorTick;
    this.recordStartTick = startTick;
    this.recordExtend = true;
    this.cursorTick = startTick;
    this.lastAudioKey = null;
    this.syncPlayer({ restorePosition: false });
    const compiled = this.compiled!;
    player.seek(compiled.tickToTime(startTick));
    const startTime = player.time;
    // Thời điểm phát → tick viết theo thứ tự phát (dấu lặp) của bài lúc bắt đầu thu.
    this.recorder = new Recorder(compiled, startTime, player.loop);
    if (compiled.hasRepeats && this.repeatNoticeFor !== c.id) {
      this.repeatNoticeFor = c.id;
      (this.deps.onNotice ?? this.deps.onError)?.(
        t('Bài có dấu lặp: nốt thu ở lượt lặp sau được ghi vào cùng ô nhịp với lượt đầu (bài lưu theo thứ tự viết).'),
      );
    }
    this.recordInfo = { startTick, notes: 0, takes: 1 };
    if (this.ui.recordOptions.free) {
      // Thu tự do: không phát bài, không gõ nhịp; thời điểm theo đồng hồ máy, dừng thì đoán nhịp độ.
      this.freeClock = { at: performance.now(), songTime: startTime };
      this.recorder = new Recorder(compiled, startTime, null);
      this.emit();
      return;
    }
    this.freeClock = null;
    player.metronome = true;
    player.countIn = this.ui.recordOptions.countIn;
    player.play({ countIn: this.ui.recordOptions.countIn });
    this.emit();
  }

  /** Vị trí bài (giây) cho bản thu đang chạy: Player, hoặc đồng hồ máy khi thu tự do. */
  private recordTime(): number {
    const free = this.freeClock;
    return free ? free.songTime + (performance.now() - free.at) / 1000 : this.deps.player.time;
  }

  /** Dừng thu: đưa bản thu vào bè (một bước hoàn tác "Thu"), về đầu vùng thu để nghe lại ngay. */
  stopRecording(): void {
    const rec = this.recorder;
    if (!rec) return;
    const { player, metronome } = this.deps;
    this.recorder = null;
    const free = this.freeClock;
    let recording = rec.stop(this.recordTime());
    this.freeClock = null;
    if (player.playing) player.pause();
    this.recordExtend = false;
    this.recordInfo = null;
    metronome.set({}); // trả gõ nhịp / đếm vào theo cài đặt người dùng
    const c = this.composition;
    if (c && recording.notes.length) {
      const o = this.ui.recordOptions;
      const grid = this.snap.snap;
      // Thu tự do: đoán nhịp độ, đổi giây → phách → tick của bài (từ ô bắt đầu thu). Quá ít nốt thì giữ theo nhịp bài.
      let freeFit: { track: BeatTrack; guessed: number; setsTempo: boolean } | null = null;
      if (free) {
        const starts = recording.notes.map((n) => n.start);
        const guessed = guessBpm(starts);
        const track = guessed === null ? null : estimateBeats(starts, guessed);
        if (track && guessed !== null) {
          const setsTempo = c.parts.every((p) => p.notes.length === 0);
          freeFit = { track, guessed, setsTempo };
          recording = this.fitFree(c, recording, track);
        } else {
          (this.deps.onNotice ?? this.deps.onError)?.(t('Thu tự do cần ít nhất 4 nốt để đoán nhịp độ — đã đặt nốt theo nhịp độ của bài.'));
        }
      }
      const startTick = this.recordStartTick;
      const partId = this.partId;
      let raw = new Map<string, { tick: number; end: number }>();
      const command = sequence(c, 'Thu', [
        (cur) => {
          const r = recordingToCommand(cur, recording, {
            partId,
            mode: o.mode,
            hand: o.hand,
            quantize: o.quantize && grid > 0 ? { grid, strength: 1, ends: true, legato: true } : undefined,
          });
          raw = r.raw;
          return r.command;
        },
        (cur) => (freeFit?.setsTempo ? setTempo(cur, 0, Math.round(freeFit.track.bpm)) : null),
      ]);
      this.lastRecording = { partId, raw };
      if (freeFit) {
        const times = new Map<string, { start: number; end: number }>();
        const ids = [...raw.keys()];
        // recordingToCommand giữ thứ tự nốt của bản thu (thu tự do chỉ có một lớp) → ghép id ↔ thời điểm theo thứ tự.
        recording.notes.forEach((n, i) => {
          if (ids[i]) times.set(ids[i], { start: n.start, end: n.end });
        });
        this.lastFree = {
          partId,
          startTick,
          times,
          quantize: o.quantize && grid > 0,
          state: { bpm: freeFit.track.bpm, guessed: freeFit.guessed, setsTempo: freeFit.setsTempo },
        };
      } else this.lastFree = null;
      this.cursorTick = startTick;
      this.push(command);
      this.select(new Set(raw.keys()));
    } else {
      this.lastAudioKey = null;
      this.syncPlayer({ restorePosition: false });
    }
    this.seekTick(this.recordStartTick);
    this.emit();
  }

  toggleRecording(): void {
    if (this.recorder) this.stopRecording();
    else this.startRecording();
  }

  // ───────── Nhập từng bước ─────────

  setStepMode(on: boolean): void {
    if (on === !!this.step || (on && this.shared)) return;
    if (on) {
      if (this.recorder) this.stopRecording();
      if (this.deps.player.playing) this.deps.player.pause();
      this.step = new StepInput({ partId: this.partId, cursor: this.cursorTick, duration: this.ui.duration });
    } else {
      this.step?.releaseAll();
      this.step = null;
    }
    this.emit();
  }

  stepRest(): void {
    if (!this.step) return;
    this.applyStep(this.step.rest());
  }

  stepBack(): void {
    const c = this.composition;
    if (!this.step || !c) return;
    this.applyStep(this.step.back(c));
  }

  private applyStep(r: { command: Command | null; coalesceKey?: string; cursor: number }): void {
    if (r.command && !this.shared) this.history?.push(r.command, { coalesceKey: r.coalesceKey });
    const compiled = this.compiled;
    // Kẹp một lần cho cả vị trí phát và con trỏ: lệch nhau thì onChange của Player sẽ gọi step.setCursor và xoá
    // lịch sử bước (Backspace). Đặt thẳng step.cursor (không setCursor) để giữ lịch sử bước.
    const cur = compiled ? Math.max(0, Math.min(r.cursor, compiled.endTick)) : Math.max(0, r.cursor);
    if (this.step) this.step.cursor = cur;
    if (compiled) {
      this.syncing = true;
      try {
        this.deps.player.seek(compiled.tickToTime(cur));
      } finally {
        this.syncing = false;
      }
    }
    this.cursorTick = cur;
    this.emit();
  }

  // ───────── Phím người chơi (router) ─────────

  private onTap(e: TapEvent): void {
    if (!this.active) return;
    const { player } = this.deps;
    if (this.recorder) {
      const free = this.freeClock;
      const time = free
        ? free.songTime + Math.max(0, (e.time ?? performance.now()) - free.at) / 1000
        : eventSongTime(player.time, player.rate, e.time, RECORD_MAX_DELAY[e.source]);
      if (e.type === 'on') this.recorder.noteOn(e.midi, e.velocity, time);
      else this.recorder.noteOff(e.midi, time);
      return;
    }
    if (this.step) {
      const c = this.composition;
      if (e.type === 'off') this.step.keyUp(e.midi);
      else if (c) this.applyStep(this.step.keyDown(c, e.midi, e.time ?? performance.now(), e.velocity));
    }
  }
}
