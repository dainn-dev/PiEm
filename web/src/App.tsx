import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PianoScene } from './scene/PianoScene';
import { PlaybackVisualizer } from './scene/PlaybackVisualizer';
import { CameraRig } from './scene/CameraRig';
import { PianoSampler } from './audio/PianoSampler';
import { Player } from './audio/Player';
import { MetronomeController } from './audio/MetronomeController';
import { ClickSound } from './audio/metronome';
import { MicListener } from './input/mic/MicListener';
import { micHints } from './input/mic/hints';
import { bindComputerKeyboard } from './ui/computerKeyboard';
import { Transport } from './ui/Transport';
import { Minimap } from './ui/Minimap';
import { useCameraShortcuts } from './ui/CameraControls';
import { SettingsPanel, loadLatencyMs, type SettingsSection } from './ui/SettingsPanel';
import { STREAM_BG, StreamOverlay, loadStreamSettings, saveStreamSettings, type StreamSettings } from './ui/StreamMode';
import { LiveBar } from './ui/LiveBar';
import { LivePanel } from './ui/LivePanel';
import { LiveClassAlert } from './ui/LiveClassAlert';
import { LiveSession } from './live/LiveSession';
import { LiveBroadcaster, LiveFollower } from './live/LiveView';
import { Toast, type ToastMessage } from './ui/Toast';
import { FileDrop } from './ui/FileDrop';
import { isTypingTarget } from './ui/format';
import { PracticeBar, PracticeModeSwitch } from './ui/PracticeBar';
import { useMediaQuery } from './ui/useMediaQuery';
import { RotatePrompt } from './ui/RotatePrompt';
import { setPianoLandscape } from './platform/orientation';
import { isAndroid, platformName } from './platform';
import { track } from './analytics';
import { MidiStatusButton, loadPlayThrough } from './ui/MidiPanel';
import { EarButton } from './ui/MicPanel';
import { TrainerCard, type BeginLesson } from './ui/NoteFinderPanel';
import { Library, loadRoute, saveRoute, type LibraryActions, type PlayContext, type Route } from './ui/library/Library';
import { PlayRibbon } from './ui/library/PlayRibbon';
import { FallingNotes } from './ui/FallingNotes';
import { courses } from './learn/courses';
import { say } from './learn/text';
import { contentStore, ContentError } from './content/store';
import { syncLessonCompletion } from './learn/progress';
import { devLicense, has as hasEntitlement, onLicenseChange } from './license/entitlements';
import { isProStep } from './license/content';
import { Trainer, type SessionRun } from './learn/Trainer';
import { SongLesson } from './learn/SongLesson';
import { isSongStep, songById, songMeta, songXml } from './learn/songs';
import { SongLessonBar } from './ui/SongLessonBar';
import { midiOf } from './learn/theory';
import { labelVisible, loadNoteNameSettings, noteParts, saveNoteNameSettings, type NamingStyle, type NoteNameSettings } from './learn/notes';
import { KeyLabels } from './scene/KeyLabels';
import type { PracticeMode } from './practice/PracticeController';
import type { CameraMode } from './scene/cameraTypes';

/** Chữ trên phím 3D: tên theo kiểu đã chọn; số quãng tám ở phím Đô (mốc định vị) hoặc ở mọi phím khi `octave`. */
function keyLabelText(midi: number, style: NamingStyle, octave = false): string {
  const p = noteParts(midi);
  const o = octave || (midi % 12 === 0) ? String(p.octave) : '';
  if (style === 'solfege') return p.solfege + o;
  if (style === 'letter') return p.letter + o;
  return `${p.solfege}\n${p.letter}${o}`;
}
import { JudgmentFeed } from './ui/JudgmentFeed';
import { ResultsCard } from './ui/ResultsCard';
import { UpdateManager } from './platform/updater';
import { assignFingering, loadCore, musicXmlText, parseMusicXml, parseScoreFile, songToMusicXml, type Core } from './core';
import { HandsController } from './scene/hands/HandsController';

const HANDS_KEY = 'piem.hands';
function loadHandsPref(): boolean {
  try {
    return localStorage.getItem(HANDS_KEY) !== '0';
  } catch {
    return true;
  }
}
import type { Song } from './core/song';
import { PracticeController } from './practice/PracticeController';
import { InstrumentRack } from './audio/InstrumentRack';
import { ComposeController, TappedInputRouter } from './compose/ComposeController';
import * as composeCommands from './compose/commands';
import { buildExport, type ExportKind } from './compose/export';
import { normalizeComposition } from './compose/model';
import type { Composition } from './compose/types';
import { compositionToMusicXml } from './core/compose';
import { ComposeScreen } from './ui/compose/ComposeScreen';
import { ComposeSheet } from './ui/compose/ComposeSheet';
import { SyncActions } from './ui/compose/SyncActions';
import { ShareDialog } from './ui/compose/ShareDialog';
import { SharedView, clearShareLocation, getShareCodeFromLocation } from './ui/compose/SharedView';
import { getSession, initSession, onSessionChange, requestCode, signInWithCode, signOut, useSession, type SessionState } from './account/session';
import { startNotifications } from './notify/store';
import { startLocalReminders } from './notify/local';
import { startReminderSync } from './notify/prefs';
import { startComposeSync } from './compose/sync';
import { startProgressSync } from './learn/progressSync';
import { autoConnect, createMidiService } from './input/midi';
import type { MidiInputEvent, MidiService } from './input/types';
import { MidiOutSink } from './audio/MidiOutSink';
import { baseName, scoreFileKind, scoreFormatsText } from './score/scoreFiles';
import { SheetView, loadLayout, saveLayout, type SheetLayout } from './score/SheetView';
import { kindLabel, ReviewScreen, type ReviewData } from './score/ReviewScreen';
import { OmrDialog } from './score/OmrDialog';
import { useOmr } from './score/useOmr';
import type { ScoreFollower } from './score/osmd';
import { t, useLang } from './i18n';
import { UpgradeHost } from './license/UpgradeHost';
import { gate } from './license/upgrade';
// Sau CSS của các component (giữ thứ tự cascade như trước khi tách landing page).
import './fonts.css';
import './theme.css';
import './styles.css';
import './appearance';

const DEMO_URL = '/songs/demo.mid';

// Màu phím 3D khi làm bài tập (design-md/piem: màu tay chỉ dành cho tay). Đỏ dạ = nốt mốc / phím app chơi mẫu,
// vàng sao = gợi ý / phím kế tiếp; *_TEXT là màu chữ nhãn trên phím trắng (đậm hơn để đọc được).
/** Phần chiều cao màn đàn luôn chừa cho đàn 3D khi mở bản nhạc / nốt rơi (bảng không bao giờ che kín đàn). */
const PIANO_MIN_SHARE = 0.3;
/** Màn thấp (điện thoại ngang): chừa ít hơn để bản nhạc + nốt rơi còn đọc được. */
const PIANO_MIN_SHARE_COMPACT = 0.24;
const PIANO_MIN_SHARE_STACKED = 0.1;
/** Nốt rơi chiếm tối đa chừng này chiều cao màn đàn (đàn 3D vẫn rõ); đàn đang ẩn thì không giới hạn. */
const FALLING_MAX_SHARE = 0.3;
const PIANO_VIEW_KEY = 'piem.piano.view';
const TRAINER_MARK = 0xef5a5e;
const TRAINER_HINT = 0xe0a800;
const TRAINER_MARK_TEXT = '#b42318';
const TRAINER_HINT_TEXT = '#8a6400';
const SHEET_KEY = 'piem.sheet.open';
/** Kiểu xem "nốt rơi" thay cho bảng bản nhạc. */
const FALLING_KEY = 'piem.falling';
/** Khoá camera (không xoay / kéo / zoom khi vô tình chạm) — nhớ giữa các lần mở. */
const CAMERA_LOCK_KEY = 'piem.cameraLock';
/** Chế độ Sáng tác: bảng bản nhạc (N) và ẩn đàn 3D — nhớ riêng với chế độ thường. */
const COMPOSE_SHEET_KEY = 'piem.compose.sheet';
const COMPOSE_PIANO_KEY = 'piem.compose.pianoHidden';
const PHONE_LANDSCAPE = '(max-height: 600px) and (orientation: landscape)';
/** Điện thoại cầm dọc: Sáng tác dùng bố cục dọc (thanh công cụ một hàng cuộn ngang, phần còn lại trong menu ⋯). */
const PHONE_PORTRAIT = '(max-width: 600px) and (orientation: portrait)';
const COMPOSE_PIANO_PORTRAIT_KEY = 'piem.compose.pianoShownPortrait';

function loadFlag(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === '1';
  } catch {
    return fallback;
  }
}

function saveFlag(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    // bỏ qua
  }
}

/** off = chế độ thường · on = màn hình Sáng tác · practice = "Luyện bài này" (chế độ thường + nút quay lại). */
type ComposeView = 'off' | 'on' | 'practice';

/** Bài đang nạp: MusicXML (để vẽ bản nhạc) và kết quả OMR (để mở lại màn hình kiểm tra), nếu có. */
interface LoadedScore {
  xml: string | null;
  omr: ReviewData | null;
  /** `xml` do app dựng từ bài MIDI (songToMusicXml), không phải bản nhạc gốc. */
  generated?: boolean;
}

/** Nguồn bytes cho hook dev: URL, mảng byte hoặc Blob. */
type ByteSource = string | Uint8Array | ArrayBuffer | number[] | Blob;

async function toBytes(src: ByteSource): Promise<Uint8Array> {
  if (typeof src === 'string') {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`HTTP ${res.status} khi tải ${src}`);
    return new Uint8Array(await res.arrayBuffer());
  }
  if (src instanceof Blob) return new Uint8Array(await src.arrayBuffer());
  if (src instanceof Uint8Array) return src;
  if (src instanceof ArrayBuffer) return new Uint8Array(src);
  return Uint8Array.from(src);
}

const nameFromUrl = (url: string) => decodeURIComponent(url.split(/[?#]/)[0].split('/').pop() || 'bai');

function loadSheetPref(): boolean {
  try {
    return localStorage.getItem(SHEET_KEY) !== '0';
  } catch {
    return true;
  }
}

interface Engine {
  piano: PianoScene;
  sampler: PianoSampler;
  player: Player;
  visualizer: PlaybackVisualizer;
  rig: CameraRig;
  /** Bàn tay ảo bấm theo bài (ngón từ bản nhạc hoặc thuật toán gán ngón). */
  hands: HandsController;
  practice: PracticeController;
  /** Gom phím người chơi (chuột, bàn phím, đàn MIDI) → tiếng, chấm điểm, màu phím; có vòi nghe cho chế độ Sáng tác. */
  router: TappedInputRouter;
  /** Nhạc cụ của các bè đệm (cùng AudioContext / đồng hồ với PianoSampler). */
  rack: InstrumentRack;
  /** Chế độ Sáng tác: bài đang sửa, hoàn tác, tự lưu, thu / nhập từng bước. */
  compose: ComposeController;
  midi: MidiService;
  /** Gõ nhịp (theo bài / tự do) và đếm vào. */
  metronome: MetronomeController;
  /** Nghe tiếng đàn qua micro (đàn cơ / đàn không cắm dây). */
  mic: MicListener;
  /** Bộ bài học: tìm phím, đọc nốt, hợp âm/quãng, chuỗi/gam và luyện tai. */
  trainer: Trainer;
  /** Học bài hát theo bước (Nghe → Chờ phím → chậm → đúng tốc độ). */
  songLesson: SongLesson;
  /** Nhãn tên nốt trên phím 3D. */
  labels: KeyLabels;
  /** Phím người dùng đang giữ (midi → số nguồn giữ), cho minimap. */
  userKeys: ReadonlyMap<number, number>;
  noteOn: (midi: number, velocity?: number) => void;
  noteOff: (midi: number) => void;
  /** Đưa một sự kiện MIDI vào đúng đường của đàn thật (dùng cho cả sự kiện giả lập trong test). */
  dispatchMidi: (e: MidiInputEvent) => void;
}

export function App() {
  const hostRef = useRef<HTMLDivElement>(null);
  const hudRef = useRef<HTMLElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const topRightRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const fallingRef = useRef<HTMLDivElement>(null);
  /** Đoạn bàn phím bảng nốt rơi đang hiện (phóng to / dời khung) — camera đàn 3D khớp theo. */
  const fallingView = useRef<[number, number] | null>(null);
  const appRef = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<Engine | null>(null);
  const [status, setStatus] = useState(() => t('Đang tải mô hình…'));
  const [audioReady, setAudioReady] = useState(false);
  const [lastNote, setLastNote] = useState<string | null>(null);
  const [hoverNote, setHoverNote] = useState<string | null>(null);
  const [octave, setOctave] = useState(4);
  // Tên nốt (Đô Rê Mi / C D E) + nhãn trên phím: Cài đặt → Tên nốt, và bảng Học.
  const [noteNames, setNoteNamesState] = useState(loadNoteNameSettings);
  const setNoteNames = useCallback((patch: Partial<NoteNameSettings>) => {
    setNoteNamesState((prev) => {
      const next = { ...prev, ...patch };
      saveNoteNameSettings(next);
      return next;
    });
  }, []);
  const [trainerActive, setTrainerActive] = useState(false);
  const lang = useLang(); // nhãn phím 3D dựng lại theo ngôn ngữ (Đô / Do)
  // Cập nhật phần mềm: một bộ quản lý cho cả app; kiểm tra khi mở (nếu người dùng bật).
  const [updates] = useState(() => new UpdateManager());
  const [hasUpdate, setHasUpdate] = useState(false);
  useEffect(() => {
    const off = updates.onChange(() => setHasUpdate(updates.hasUpdate));
    void updates.startup();
    return off;
  }, [updates]);
  useEffect(() => track('app_open', { platform: platformName }), []);
  const [song, setSong] = useState<Song | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyText, setBusyText] = useState<string | undefined>(undefined);
  const [score, setScore] = useState<LoadedScore>({ xml: null, omr: null });
  const [sheetPref, setSheetPref] = useState(loadSheetPref);
  const [fallingPref, setFallingPref] = useState(() => loadFlag(FALLING_KEY, false));
  // Đàn 3D: 'auto' = hiện, trừ khi mở cùng lúc bản nhạc và nốt rơi (dải phím của nốt rơi thay cho đàn);
  // 'hidden' / 'shown' = người dùng bấm nút Đàn 3D.
  const [pianoPref, setPianoPref] = useState<'auto' | 'hidden' | 'shown'>(() => {
    try {
      const v = localStorage.getItem(PIANO_VIEW_KEY);
      return v === 'hidden' || v === 'shown' ? v : 'auto';
    } catch {
      return 'auto';
    }
  });
  /**
   * Học trò đang xem theo giáo viên: bản nhạc / nốt rơi theo màn hình giáo viên (null = theo lựa chọn của mình).
   * Tự bấm bật / tắt bản nhạc hay nốt rơi → thôi theo giáo viên, giữ nguyên những gì đang hiện rồi đổi cái vừa bấm.
   */
  const [liveView, setLiveView] = useState<{ sheet: boolean; falling: boolean } | null>(null);
  const liveViewRef = useRef(liveView);
  liveViewRef.current = liveView;
  const takeOverLiveView = useCallback((): { sheet: boolean; falling: boolean } | null => {
    const lv = liveViewRef.current;
    if (!lv) return null;
    liveRef.current?.setFollow(false);
    setLiveView(null);
    return lv;
  }, []);
  const toggleFalling = useCallback(() => {
    const lv = takeOverLiveView();
    if (lv) {
      setSheetPref(lv.sheet);
      setFallingPref(!lv.falling);
      saveFlag(FALLING_KEY, !lv.falling);
      return;
    }
    setFallingPref((v) => {
      saveFlag(FALLING_KEY, !v);
      return !v;
    });
  }, [takeOverLiveView]);
  const [review, setReview] = useState<ReviewData | null>(null);
  const followerRef = useRef<ScoreFollower | null>(null);
  const [error, setError] = useState<ToastMessage | null>(null);
  const [playThrough, setPlayThrough] = useState(loadPlayThrough);
  const [midiOut, setMidiOut] = useState(false);
  const [handsVisible, setHandsVisible] = useState(loadHandsPref);
  const [settings, setSettings] = useState<{ open: boolean; section: SettingsSection | null }>({ open: false, section: null });
  const openSettings = useCallback((section: SettingsSection | null = null) => setSettings({ open: true, section }), []);
  const closeSettings = useCallback(() => setSettings((s) => ({ ...s, open: false })), []);
  /** Chế độ dạy online (ẩn giao diện, nền một màu cho OBS tách nền). Không lưu: mở app luôn ở màn thường. */
  const [stream, setStream] = useState(false);
  /** Dạy trực tiếp: giáo viên đang phát / học trò đang xem (null = không). */
  const account = useSession();
  const [liveSession, setLiveSession] = useState<LiveSession | null>(null);
  /** Chỗ của nút "Trong lớp" trên hàng trên cùng (LivePanel vẽ nút vào đây). */
  const [liveSlot, setLiveSlot] = useState<HTMLDivElement | null>(null);
  const liveRef = useRef<LiveSession | null>(null);
  const stopLive = useCallback(() => {
    liveRef.current?.stop();
    liveRef.current = null;
    setLiveSession(null);
  }, []);
  useEffect(() => () => liveRef.current?.stop(), []);
  const [streamSettings, setStreamSettings] = useState(loadStreamSettings);
  const changeStreamSettings = useCallback((s: StreamSettings) => {
    setStreamSettings(s);
    saveStreamSettings(s);
  }, []);
  const startStream = useCallback(() => {
    setSettings((s) => ({ ...s, open: false }));
    setStream(true);
  }, []);
  const stopStream = useCallback(() => setStream(false), []);
  const [sheetLayout, setSheetLayout] = useState<SheetLayout>(loadLayout);
  const changeSheetLayout = useCallback((layout: SheetLayout) => {
    setSheetLayout(layout);
    saveLayout(layout);
  }, []);
  const songRef = useRef<Song | null>(null);
  const midiSinkRef = useRef<MidiOutSink | null>(null);
  // Chế độ Sáng tác: điện thoại luôn ở chế độ landscape.
  const [composeView, setComposeView] = useState<ComposeView>('off');
  const composeViewRef = useRef<ComposeView>('off');
  composeViewRef.current = composeView;
  const [composeSheet, setComposeSheet] = useState(() => loadFlag(COMPOSE_SHEET_KEY, false));
  const [composePianoHidden, setComposePianoHidden] = useState(() => loadFlag(COMPOSE_PIANO_KEY, false));
  const phoneLandscape = useMediaQuery(PHONE_LANDSCAPE);
  const phonePortrait = useMediaQuery(PHONE_PORTRAIT);
  const composeLayout = phoneLandscape ? 'landscape' : phonePortrait ? 'portrait' : 'desktop';
  // Dọc: mặc định ẩn đàn 3D để piano roll chiếm gần hết màn hình (bật lại trong menu ⋯; nhớ riêng cho chế độ dọc).
  const [composePianoShownPortrait, setComposePianoShownPortrait] = useState(() => loadFlag(COMPOSE_PIANO_PORTRAIT_KEY, false));
  const composePianoHiddenEff = composeLayout === 'portrait' ? !composePianoShownPortrait : composePianoHidden;
  /** Bài thường đang mở lúc vào Sáng tác — trả lại khi rời chế độ. */
  const composePrev = useRef<{ song: Song; score: LoadedScore } | null>(null);
  // Chia sẻ: link /s/<mã> lúc mở trang (bản web) → bài chỉ-xem trong chế độ Sáng tác; hộp thoại Chia sẻ của bài đang sửa.
  const [shareCode, setShareCode] = useState<string | null>(() => getShareCodeFromLocation());
  const sharedOpened = useRef(false);
  const [shareOpen, setShareOpen] = useState(false);
  // Thư viện (Khoá học · Bài hát · Tutor · Cài đặt) là màn hình chính; mở link chia sẻ thì vào thẳng màn đàn.
  const [libraryOpen, setLibraryOpen] = useState(() => !getShareCodeFromLocation());
  const [route, setRouteState] = useState<Route>(loadRoute);
  const setRoute = useCallback((r: Route) => {
    setRouteState(r);
    saveRoute(r);
  }, []);
  /** Đang học gì từ thư viện (bài học, các tầng Tutor, một bài hát) — thanh ngữ cảnh ở màn đàn. */
  const [playCtx, setPlayCtx] = useState<PlayContext | null>(null);
  /** Điều khiển thư viện cho hook dev (__piem.library), gán sau khi dựng các hành động. */
  const libraryDevRef = useRef<unknown>(null);
  const [composeInfo, setComposeInfo] = useState<{ id: string | null; title: string; readOnly: boolean }>({ id: null, title: '', readOnly: false });
  /** Tệp của bài thường đang mở (MIDI / MusicXML / kết quả OMR) — cho "Sửa bài đang mở". */
  const lastFileRef = useRef<{ bytes: Uint8Array; name: string; song: Song } | null>(null);

  const showError = useCallback((text: string) => setError({ id: Date.now(), text }), []);
  const dismissError = useCallback(() => setError(null), []);

  const toggleHands = useCallback(
    (visible: boolean) => {
      setHandsVisible(visible);
      engine?.hands.setVisible(visible);
      engine?.rig.setHandsMargin(visible);
      try {
        localStorage.setItem(HANDS_KEY, visible ? '1' : '0');
      } catch {
        // không lưu được lựa chọn: bỏ qua
      }
    },
    [engine],
  );
  const handsControl = useMemo(() => ({ visible: handsVisible, onToggle: toggleHands }), [handsVisible, toggleHands]);
  // Phím tắt C / V / B chạy cả khi bảng cài đặt đóng.
  useCameraShortcuts(engine?.rig ?? null, handsControl);

  useEffect(() => {
    const host = hostRef.current!;
    const sampler = new PianoSampler();
    let core: Core | null = null;
    const name = (midi: number) => core?.note_name(midi) ?? String(midi);

    // Thông tin phiên bản (core, lõi desktop) giờ nằm ở Cài đặt → Thông tin & cập nhật.
    loadCore()
      .then((c) => {
        core = c;
      })
      .catch((err) => setStatus(t('Lỗi nạp piano-core: {e}', { e: String(err) })));

    // Người dùng chơi: chuột, bàn phím máy tính và đàn MIDI cùng đi qua InputRouter
    // (tiếng → chấm điểm → màu phím gộp với phím bài nhạc đang giữ).
    const piano = new PianoScene(host, {
      onKeyDown: (midi, velocity) => router.down(midi, velocity, 'pointer'),
      onKeyUp: (midi) => router.up(midi, 'pointer'),
      onHover: (midi) => setHoverNote(midi === null ? null : name(midi)),
    });
    const player = new Player(sampler);
    player.latencyOffset = loadLatencyMs() / 1000; // bù độ trễ người dùng chỉnh trong Cài đặt
    const metronome = new MetronomeController(player, sampler);
    const visualizer = new PlaybackVisualizer(piano, player);
    const rig = new CameraRig(piano, player);
    const hands = new HandsController(piano, player);
    hands.setVisible(loadHandsPref());
    rig.setHandsMargin(loadHandsPref());
    rig.setLocked(loadFlag(CAMERA_LOCK_KEY, false));
    hands.ready.catch((err) => showError(t('Không tải được mô hình bàn tay: {e}', { e: err instanceof Error ? err.message : String(err) })));
    const practice = new PracticeController({ player, piano, visualizer });
    const trainer = new Trainer();
    trainer.allowStep = (id) => !isProStep(id) || hasEntitlement('learn.pro');
    void contentStore.init();
    const offLicense = onLicenseChange(() => trainer.refreshPlan());
    // Bài học đã đạt từ trước (bản cũ, buổi tập, tab Tự chọn) → ghi nhận lặng lẽ; màn chúc mừng chỉ cho lần xong mới.
    for (const id of syncLessonCompletion(trainer, courses())) trainer.markLesson(id);
    // Câu luyện tai phát bằng cùng sampler piano. Trả về khoảng thời gian phải chặn micro/chấm phím.
    trainer.player = ({ ref, midis, together, step }) => {
      sampler.unlock();
      const start = sampler.now() + 0.05;
      let cursor = start;
      const playNote = (midi: number, at: number, duration: number) => {
        const voice = sampler.play(midi, 0.78, at);
        if (voice) sampler.release(voice, at + duration);
      };
      if (ref !== undefined) {
        playNote(ref, cursor, 0.55);
        cursor += 0.85;
      }
      if (together) {
        for (const midi of midis) playNote(midi, cursor, 0.9);
        cursor += 1.05;
      } else {
        const gap = step ?? 0.85;
        for (const midi of midis) {
          playNote(midi, cursor, Math.min(0.65, gap * 0.9));
          cursor += gap;
        }
      }
      return Math.ceil((cursor - start) * 1000);
    };
    // Tiếng tíc của bài luyện ngón theo tốc độ (tần số nằm giữa hai phím → micro không nhận nhầm thành nốt).
    const trainerClick = new ClickSound();
    trainer.metronome = {
      start: (bpm, countIn, beats) => {
        sampler.unlock();
        trainerClick.cancel();
        const beat = 60 / bpm;
        const lead = 0.1;
        const t0 = trainerClick.now() + lead;
        for (let i = 0; i < beats; i++) trainerClick.play(t0 + i * beat, i === 0 || i === countIn ? 0 : 1);
        return Math.round((lead + countIn * beat) * 1000);
      },
      stop: () => trainerClick.cancel(),
      // Tiếng tíc ra loa trễ hơn lúc lên lịch (Bluetooth…): bài Nhịp dời mốc chấm theo cùng độ trễ.
      latency: () => Math.max(0, (sampler.outputLatency() + player.latencyOffset) * 1000),
    };
    const labels = new KeyLabels(piano);
    const songLesson = new SongLesson({ player, practice, trainer });
    const router = new TappedInputRouter({
      sampler,
      visualizer,
      controller: practice,
      onNote: (midi) => {
        setLastNote(name(midi));
        trainer.noteOn(midi);
      },
    });
    router.playMidiThrough = loadPlayThrough();
    // Bàn tay ảo theo phím người chơi khi không phát bài (chế độ Chờ đang đợi nhóm nốt thì vẫn theo bài).
    hands.songGuide = () => practice.holding;
    // Đang xem người khác phát trực tiếp (giáo viên, hoặc học trò đang chia sẻ): bàn tay ảo theo phím của họ
    // (LiveSession), không theo phím của mình.
    const offHandsTap = router.tap((e) => {
      if (liveRef.current?.watching) return;
      if (e.type === 'on') hands.inputDown(e.midi);
      else hands.inputUp(e.midi);
    });
    const noteOn = (midi: number, velocity = 0.75) => void router.down(midi, velocity, 'keyboard');
    const noteOff = (midi: number) => router.up(midi, 'keyboard');

    // Đàn điện: sự kiện thật và sự kiện giả lập (__piem.midiInject) đi cùng một hàm.
    const midi = createMidiService();
    const dispatchMidi = (e: MidiInputEvent) => router.midiEvent(e);
    const offMidi = midi.onEvent(dispatchMidi);

    // Micro: nốt nghe được đi cùng đường với đàn MIDI (không phát lại tiếng). Gợi ý từ bản nhạc ~20 lần/giây.
    const mic = new MicListener();
    const offMic = mic.onNote((e) => {
      if (e.type === 'on') router.down(e.midi, e.velocity, 'mic', e.time);
      else router.up(e.midi, 'mic');
    });
    let lastHint = 0;
    const offMicHints = piano.addFrameListener(() => {
      if (mic.status !== 'on') return;
      const now = performance.now();
      if (now - lastHint < 50) return;
      lastHint = now;
      // Bài học: chỉ chờ các phím còn thiếu (micro dễ nhận hơn, nốt khác phải rõ hơn).
      if (trainer.active) {
        mic.setHints(trainer.expectedMidis(), []);
        return;
      }
      const h = micHints(player.song, player.time, player.playing, {
        mode: practice.mode,
        hands: practice.hands,
        group: practice.holding || practice.mode === 'wait' ? practice.group : null,
      });
      mic.setHints(h.expected, h.suppressed);
    });
    mic.resume();
    let inputId = midi.input?.id ?? null;
    const offDevices = midi.onDevicesChanged(() => {
      // Đổi/rút đàn khi đang giữ phím → nhả hết, tránh phím kẹt.
      const id = midi.input?.id ?? null;
      if (id !== inputId) router.releaseSource('midi');
      inputId = id;
    });
    // Nối lại đàn dùng lần trước (cả khi cắm vào sau khi mở app).
    const stopAuto = autoConnect(midi, { onError: (msg) => showError(t('Không kết nối lại được đàn MIDI: {e}', { e: msg })) });

    piano
      .load('/models/piano.glb')
      .then(() => {
        setStatus('');
        // Bài đã nạp trước khi mô hình xong → báo lại cho rig để căn khung theo phím thật.
        if (songRef.current) rig.setSong(songRef.current);
      })
      .catch((err) => setStatus(t('Lỗi tải mô hình: {e}', { e: String(err) })));
    sampler.ready
      .then(() => setAudioReady(true))
      .catch(() => setStatus(t('Không tải được âm thanh')));

    const unbind = bindComputerKeyboard(noteOn, noteOff, (base) => setOctave(base / 12 - 1));
    // Bè đệm của bài sáng tác: chạy trên AudioContext của Tone (cùng đồng hồ với sampler), dùng lại mẫu Salamander.
    const rack = InstrumentRack.forTone({ piano: sampler });
    const compose = new ComposeController({
      player,
      sampler,
      rack,
      router,
      hands,
      rig,
      practice,
      metronome,
      visualizer,
      piano,
      onError: (msg) => showError(msg),
    });
    setEngine({
      rack,
      compose,
      piano,
      sampler,
      player,
      visualizer,
      rig,
      hands,
      practice,
      router,
      midi,
      metronome,
      mic,
      trainer,
      songLesson,
      labels,
      userKeys: router.userKeys,
      noteOn,
      noteOff,
      dispatchMidi,
    });

    return () => {
      compose.dispose();
      rack.dispose();
      unbind();
      stopAuto();
      offMic();
      offHandsTap();
      offMicHints();
      mic.dispose();
      router.releaseSource('mic');
      songLesson.dispose();
      offLicense();
      trainer.dispose();
      labels.dispose();
      offMidi();
      offDevices();
      midi.dispose();
      practice.dispose();
      metronome.dispose();
      hands.dispose();
      rig.dispose();
      visualizer.dispose();
      player.dispose();
      piano.dispose();
      sampler.dispose();
    };
  }, [showError]);

  /** Nạp một bài đã đọc xong vào player, camera và bảng bản nhạc. */
  const applySong = useCallback(
    (parsed: Song, loaded: LoadedScore) => {
      if (!engine) return;
      if (parsed.notes.length === 0) throw new Error(t('bài không có note nào'));
      // Đang "Luyện bài này" mà mở bài khác → rời hẳn bài sáng tác (bài đã tự lưu).
      if (composeViewRef.current === 'practice') {
        composePrev.current = null;
        setComposeView('off');
      }
      engine.player.load(parsed);
      songRef.current = parsed;
      setSong(parsed);
      setScore(loaded);
      engine.rig.setSong(parsed);
      // Bàn tay: hiện ngay với ngón tạm (in trên bản nhạc / ước lượng gần nhất), rồi thay bằng
      // kết quả thuật toán gán ngón (piano-core, vài ms) — bài trong player giữ nguyên.
      engine.hands.setSong(parsed);
      assignFingering(parsed)
        .then((fingered) => {
          if (songRef.current === parsed) engine.hands.setSong(fingered);
        })
        .catch((err) => console.warn('Không gán được ngón tay', err));
    },
    [engine],
  );

  const loadSong = useCallback(
    async (load: () => Promise<{ bytes: Uint8Array; name: string }>) => {
      if (!engine) return;
      setBusy(true);
      setBusyText(undefined);
      setError(null);
      try {
        const { bytes, name } = await load();
        const isXml = scoreFileKind(name) === 'musicxml';
        if (isXml) setBusyText(t('Đang đọc MusicXML…'));
        const [parsed, xml] = await Promise.all([
          parseScoreFile(bytes, name),
          isXml ? musicXmlText(bytes) : Promise.resolve(null),
        ]);
        if (parsed.source === 'midi') {
          // Bài MIDI: dựng khuông nhạc từ note (lỗi thì vẫn phát được, chỉ không có bản nhạc).
          let generated: string | null = null;
          try {
            generated = await songToMusicXml(parsed);
          } catch (err) {
            console.warn('Không dựng được bản nhạc từ MIDI', err);
          }
          applySong(parsed, { xml: generated, omr: null, generated: generated !== null });
        } else {
          applySong(parsed, { xml, omr: null });
        }
        lastFileRef.current = { bytes, name, song: parsed };
      } catch (err) {
        showError(t('Không mở được bài: {e}', { e: err instanceof Error ? err.message : String(err) }));
      } finally {
        setBusy(false);
        setBusyText(undefined);
      }
    },
    [engine, applySong, showError],
  );

  // PDF / ảnh → OMR → màn hình kiểm tra.
  const omr = useOmr({ onReview: setReview, onError: showError });
  const { start: startOmr } = omr;

  const openFile = useCallback(
    async (file: File) => {
      const kind = scoreFileKind(file.name);
      // Chế độ Sáng tác: thả / mở tệp .piem, MIDI, MusicXML → nhập thành bài sáng tác mới.
      if (engine && composeViewRef.current === 'on' && (/\.piem$/i.test(file.name) || kind === 'midi' || kind === 'musicxml')) {
        try {
          await engine.compose.importBytes(new Uint8Array(await file.arrayBuffer()), file.name);
        } catch (err) {
          showError(t('Không mở được bài: {e}', { e: err instanceof Error ? err.message : String(err) }));
        }
        return;
      }
      if (!kind) {
        showError(t('"{name}" không phải file bản nhạc hỗ trợ ({formats})', { name: file.name, formats: scoreFormatsText() }));
        return;
      }
      if (kind === 'pdf' || kind === 'image') {
        setError(null);
        // Nhận dạng PDF / ảnh chỉ cho gói Pro (cả bản desktop chạy Audiveris trên máy); dùng thử / mua xong thì chạy tiếp.
        const reason = t('Mở bản nhạc PDF / ảnh (tự nhận dạng thành bài để luyện) thuộc gói Pro. Dùng thử miễn phí hoặc nâng cấp để mở. File MIDI và MusicXML vẫn mở được với gói miễn phí.');
        if (!gate('omr', reason, () => void startOmr(file))) return;
        await startOmr(file);
        return;
      }
      await loadSong(async () => ({ bytes: new Uint8Array(await file.arrayBuffer()), name: file.name }));
    },
    [engine, loadSong, startOmr, showError],
  );

  const loadDemo = useCallback(
    () =>
      void loadSong(async () => {
        const res = await fetch(DEMO_URL);
        if (!res.ok) throw new Error(t('không tải được bài mẫu (HTTP {status})', { status: res.status }));
        return { bytes: new Uint8Array(await res.arrayBuffer()), name: 'demo.mid' };
      }),
    [loadSong],
  );

  // Màn hình kiểm tra: "Dùng bài này" → nạp bài, giữ kết quả OMR để mở lại sau.
  const acceptReview = useCallback(() => {
    if (!review) return;
    try {
      applySong(review.song, { xml: review.xml, omr: review });
      lastFileRef.current = { bytes: review.mxl, name: review.mxlName, song: review.song };
      setReview(null);
    } catch (err) {
      showError(t('Không dùng được bài: {e}', { e: err instanceof Error ? err.message : String(err) }));
    }
  }, [review, applySong, showError]);

  /** AI soát ô: thay bản nhận dạng đang kiểm tra bằng MusicXML đã sửa (lưu dạng .musicxml không nén). */
  const applyReviewXml = useCallback(
    async (xml: string) => {
      if (!review) return;
      const bytes = new TextEncoder().encode(xml);
      const mxlName = `${review.mxlName.replace(/\.(mxl|musicxml|xml)$/i, '')}.musicxml`;
      const parsed = await parseMusicXml(bytes, mxlName);
      setReview({ ...review, mxl: bytes, mxlName, song: parsed, xml });
    },
    [review],
  );

  const reopenReview = useCallback(() => {
    if (score.omr) setReview(score.omr);
  }, [score.omr]);

  const composing = composeView === 'on';

  // Android: thư viện và các màn thường luôn dọc; chỉ màn đàn 3D xin xoay ngang.
  useEffect(() => {
    setPianoLandscape(!libraryOpen && !composing);
  }, [libraryOpen, composing]);
  const hasSheet = !composing && !!song && !!score.xml && (song.source === 'musicxml' || !!score.generated);
  // Nốt rơi thay chỗ bảng bản nhạc (cần bài đang mở, không trong Sáng tác).
  const fallingOpen = !composing && !!song && (liveView ? liveView.falling : fallingPref);
  // Bản nhạc và nốt rơi hiện cùng lúc được: bản nhạc ở trên, nốt rơi xếp ngay dưới (vị trí do App đo, xem --falling-top).
  const sheetOpen = hasSheet && (liveView ? liveView.sheet : sheetPref);

  // Dạy trực tiếp — giáo viên: gửi bài đang mở + màn hình (bản nhạc, nốt rơi, vị trí phát) để học trò xem theo.
  const broadcasterRef = useRef<LiveBroadcaster | null>(null);
  useEffect(() => {
    if (!engine || !liveSession || liveSession.role !== 'teacher') return;
    const b = new LiveBroadcaster(liveSession, engine.player, (e) => showError(t('Không gửi được bài cho lớp: {e}', { e })));
    broadcasterRef.current = b;
    return () => {
      b.dispose();
      broadcasterRef.current = null;
    };
  }, [engine, liveSession, showError]);
  useEffect(() => {
    broadcasterRef.current?.setScreen({
      song: composing ? null : song,
      xml: composing ? null : score.xml,
      generated: !!score.generated,
      sheet: sheetOpen,
      falling: fallingOpen,
    });
  }, [liveSession, song, score, composing, sheetOpen, fallingOpen]);

  // Dạy trực tiếp — học trò: xem theo giáo viên (nạp bài giáo viên gửi, bật / tắt bản nhạc, nốt rơi, phát theo).
  useEffect(() => {
    if (!engine || !liveSession || liveSession.role !== 'student') return;
    const f = new LiveFollower(liveSession, engine.player, {
      applySong: (p) => {
        try {
          applySong(p.song, { xml: p.xml, omr: null, generated: p.generated });
        } catch (e) {
          showError(t('Không mở được bài: {e}', { e: e instanceof Error ? e.message : String(e) }));
        }
      },
      setView: setLiveView,
      listenMode: () => {
        if (engine.practice.mode !== 'listen') engine.practice.setMode('listen');
      },
      onError: (e) => showError(t('Không tải được bài của giáo viên: {e}', { e })),
    });
    return () => {
      f.dispose();
      setLiveView(null);
    };
  }, [engine, liveSession, applySong, showError]);
  const pianoHidden = !composing && (pianoPref === 'hidden' || (pianoPref === 'auto' && sheetOpen && fallingOpen && !trainerActive));
  // Đàn 3D ẩn → dải phím của nốt rơi thay đàn để bấm (cùng đường với bấm chuột trên đàn 3D).
  const fallingKeys = useMemo(
    () =>
      engine && pianoHidden
        ? { down: (midi: number) => void engine.router.down(midi, 0.75, 'pointer'), up: (midi: number) => engine.router.up(midi, 'pointer') }
        : undefined,
    [engine, pianoHidden],
  );
  const togglePiano = useCallback(() => {
    const next = pianoHidden ? 'shown' : 'hidden';
    setPianoPref(next);
    try {
      localStorage.setItem(PIANO_VIEW_KEY, next);
    } catch {
      // bỏ qua
    }
  }, [pianoHidden]);
  const composeSheetOpen = composing && composeSheet;
  const toggleComposeSheet = useCallback(() => {
    setComposeSheet((v) => {
      saveFlag(COMPOSE_SHEET_KEY, !v);
      return !v;
    });
  }, []);
  const toggleComposePiano = useCallback(() => {
    if (composeLayout === 'portrait') {
      setComposePianoShownPortrait((v) => {
        saveFlag(COMPOSE_PIANO_PORTRAIT_KEY, !v);
        return !v;
      });
      return;
    }
    setComposePianoHidden((v) => {
      saveFlag(COMPOSE_PIANO_KEY, !v);
      return !v;
    });
  }, [composeLayout]);
  const toggleSheet = useCallback(() => {
    const lv = takeOverLiveView();
    if (lv) {
      setFallingPref(lv.falling);
      setSheetPref(!lv.sheet);
      try {
        localStorage.setItem(SHEET_KEY, lv.sheet ? '0' : '1');
      } catch {
        // bỏ qua
      }
      return;
    }
    setSheetPref((v) => {
      try {
        localStorage.setItem(SHEET_KEY, v ? '0' : '1');
      } catch {
        // bỏ qua
      }
      return !v;
    });
  }, [takeOverLiveView]);
  const closeSheet = useCallback(() => {
    if (liveViewRef.current ? liveViewRef.current.sheet : sheetPref) toggleSheet();
  }, [sheetPref, toggleSheet]);
  const onFollower = useCallback((f: ScoreFollower | null) => {
    followerRef.current = f;
  }, []);

  // Phím tắt N: hiện/ẩn bản nhạc (không trùng phím đàn A W S E D F T G Y H U J K O L P ; Z X,
  // phím điều khiển phát, C/V của camera, M của chế độ luyện).
  // Chế độ Sáng tác: N bật / tắt bảng bản nhạc của bài sáng tác.
  useEffect(() => {
    if (!hasSheet && !composing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || isTypingTarget(e.target)) return;
      if (e.code !== 'KeyN') return;
      if (composing && document.querySelector('[data-compose-dialog]')) return;
      e.preventDefault();
      if (composing) toggleComposeSheet();
      else toggleSheet();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hasSheet, composing, toggleSheet, toggleComposeSheet]);

  // Chế độ dạy online: nền một màu cho OBS tách nền; thoát thì trả nền mặc định.
  useEffect(() => {
    if (!engine) return;
    engine.piano.setBackground(stream ? STREAM_BG[streamSettings.background] : null);
  }, [engine, stream, streamSettings.background]);

  // Phím tắt I: bật / tắt chế độ dạy online (không trùng phím đàn, C/V/B/M/N); Esc cũng thoát.
  useEffect(() => {
    if (!engine || libraryOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || isTypingTarget(e.target)) return;
      if (e.code === 'KeyI') {
        if (stream) setStream(false);
        else startStream();
      } else if (e.key === 'Escape' && stream) setStream(false);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [engine, libraryOpen, stream, startStream]);

  /** Vào chế độ Sáng tác: nhớ bài thường đang mở để trả lại khi rời. */
  const enterCompose = useCallback((): void => {
    if (!engine) return;
    if (!gate('compose', t('Sáng tác thuộc gói Pro: soạn nhiều bè, lời, xuất WAV / PDF, chia sẻ và đồng bộ bài. Dùng thử miễn phí hoặc nâng cấp để mở.'), () => enterCompose())) return;
    engine.sampler.unlock();
    if (engine.trainer.active) engine.trainer.stop();
    if (engine.songLesson.active) engine.songLesson.stop();
    if (composeViewRef.current === 'off') composePrev.current = songRef.current ? { song: songRef.current, score } : null;
    setComposeView('on');
    void engine.compose.enter().catch((err) => showError(t('Không mở được chế độ Sáng tác: {e}', { e: err instanceof Error ? err.message : String(err) })));
  }, [engine, score, showError]);

  /** Bản nhận dạng (có cảnh báo) → bài trong Sáng tác để sửa: dấu "⚠ …" ở đầu mỗi ô có cảnh báo, con trỏ tới ô đầu tiên. */
  const composeReview = useCallback(() => {
    if (!engine || !review) return;
    const reason = t('Sửa bản nhận dạng trong Sáng tác thuộc gói Pro. Dùng thử miễn phí hoặc nâng cấp để mở.');
    if (!gate('compose', reason, () => composeReview())) return;
    const data = review;
    const byMeasure = new Map<number, string[]>();
    for (const w of data.song.warnings ?? []) {
      if (w.scoreIndex === undefined) continue;
      const list = byMeasure.get(w.scoreIndex) ?? [];
      if (!list.includes(kindLabel(w.kind))) list.push(kindLabel(w.kind));
      byMeasure.set(w.scoreIndex, list);
    }
    // Ghi số ô như bản nhận dạng (ô lấy đà thường là "0", Sáng tác đếm từ 1) để khớp với danh sách cảnh báo.
    const label = (i: number) => data.song.measures?.find((m) => m.scoreIndex === i)?.number ?? String(i + 1);
    const notes = [...byMeasure]
      .sort((a, b) => a[0] - b[0])
      .map(([measure, kinds]) => ({ measure, text: `⚠ ${t('Ô {n}', { n: label(measure) })}: ${kinds.join(', ')}` }));
    enterCompose();
    setReview(null);
    void (async () => {
      try {
        const c = await engine.compose.importBytes(data.mxl, data.mxlName, notes);
        const first = notes.length ? c.marks.find((m) => m.text === notes[0].text) : undefined;
        if (first) engine.compose.seekTick(first.tick);
      } catch (err) {
        showError(t('Không mở được bài: {e}', { e: err instanceof Error ? err.message : String(err) }));
      }
    })();
  }, [engine, review, enterCompose, showError]);

  /** Rời chế độ Sáng tác (bài đã tự lưu): trả lại bài thường trước đó, không có thì giữ bài sáng tác để phát / luyện. */
  const exitCompose = useCallback(() => {
    if (!engine) return;
    const wasShared = engine.compose.readOnly;
    engine.compose.exit();
    setComposeView('off');
    if (wasShared) {
      // Rời bài chỉ-xem: bỏ link chia sẻ, trình soạn mở lại bài đang sửa trước đó.
      sharedOpened.current = false;
      clearShareLocation();
      setShareCode(null);
      void engine.compose.closeShared();
    }
    const prev = composePrev.current;
    composePrev.current = null;
    if (prev) {
      try {
        applySong(prev.song, prev.score);
        return;
      } catch {
        // bài cũ không nạp lại được → giữ bài sáng tác
      }
    }
    const s = engine.player.song;
    songRef.current = s;
    setSong(s);
    setScore({ xml: null, omr: null });
  }, [engine, applySong]);

  /** "Luyện bài này": chế độ thường với cùng Song + bè đệm (đã nạp sẵn trong Player), chế độ Luyện tập. */
  const practiceComposition = useCallback(() => {
    if (!engine) return;
    const comp = engine.compose.composition;
    const s = engine.player.song;
    if (!comp || !s?.notes.length) return;
    engine.compose.exit({ keepMode: true });
    setComposeView('practice');
    songRef.current = s;
    setSong(s);
    setScore({ xml: null, omr: null });
    engine.rig.setSong(s);
    if (engine.player.playing) engine.player.pause();
    if (engine.practice.mode === 'listen') engine.practice.setMode('practice');
    compositionToMusicXml(comp)
      .then((xml) => {
        if (songRef.current === s) setScore({ xml, omr: null });
      })
      .catch((err) => console.warn('Không dựng được bản nhạc của bài sáng tác', err));
  }, [engine]);

  /** Quay lại Sáng tác từ "Luyện bài này": về đúng bè / vị trí đang sửa. */
  const backToCompose = useCallback(() => {
    if (!engine) return;
    if (engine.player.playing) engine.player.pause();
    setComposeView('on');
    void engine.compose.enter();
  }, [engine]);

  /** Link chia sẻ tải xong → mở bài chỉ-xem trong chế độ Sáng tác (xem / nghe / luyện, không sửa). */
  const openSharedPiece = useCallback(
    (c: Composition) => {
      if (!engine) return;
      if (engine.trainer.active) engine.trainer.stop();
      if (engine.songLesson.active) engine.songLesson.stop();
      if (composeViewRef.current === 'off') composePrev.current = songRef.current ? { song: songRef.current, score } : null;
      setComposeView('on');
      void (async () => {
        await engine.compose.enter();
        await engine.compose.openShared(c);
        sharedOpened.current = true;
      })().catch((err) => showError(t('Không mở được bài được chia sẻ: {e}', { e: err instanceof Error ? err.message : String(err) })));
    },
    [engine, score, showError],
  );

  /** "Lưu bản sao để sửa" xong → mở bản sao (bài thường của người dùng) để sửa. */
  const openSharedCopy = useCallback(
    (copy: Composition): void => {
      if (!engine) return;
      if (!gate('compose', t('Sửa bản sao cần gói Pro (chế độ Sáng tác). Bản sao đã lưu trên máy — mở lại được khi có Pro.'), () => openSharedCopy(copy))) return;
      engine.compose.load(copy, { saved: true });
      if (composeViewRef.current !== 'on') {
        setComposeView('on');
        void engine.compose.enter();
      }
    },
    [engine],
  );

  /** Đóng thanh bài chia sẻ: trình soạn mở lại bài đang sửa trước đó. */
  const closeShared = useCallback(() => {
    sharedOpened.current = false;
    setShareCode(null);
    if (engine?.compose.readOnly) void engine.compose.closeShared();
  }, [engine]);

  // Bài đang mở trong trình soạn (id / tên / chỉ-xem) cho nút Chia sẻ + trạng thái đồng bộ.
  useEffect(() => {
    if (!engine) return;
    const ctl = engine.compose;
    const update = () => {
      const c = ctl.composition;
      const id = c?.id ?? null;
      const title = c?.title ?? '';
      const readOnly = ctl.readOnly;
      setComposeInfo((prev) => (prev.id === id && prev.title === title && prev.readOnly === readOnly ? prev : { id, title, readOnly }));
    };
    update();
    return ctl.subscribe(update);
  }, [engine]);

  // Đang xem bài chia sẻ mà trình soạn mở bài khác (Bài của tôi, bản sao…) → bỏ thanh bài chia sẻ.
  useEffect(() => {
    if (shareCode && sharedOpened.current && !composeInfo.readOnly) {
      sharedOpened.current = false;
      clearShareLocation();
      setShareCode(null);
    }
  }, [shareCode, composeInfo.readOnly]);

  // Tài khoản: đọc phiên lúc mở app; đã đăng nhập thì bật đồng bộ bài sáng tác (nối với trình soạn) + tiến độ học.
  useEffect(() => {
    if (!engine) return;
    let offSync: (() => void) | null = null;
    const apply = (s: SessionState) => {
      if (s.status !== 'signedIn' || offSync) return;
      offSync = engine.compose.attachSync(startComposeSync());
      startProgressSync(engine.trainer);
    };
    const off = onSessionChange(apply);
    apply(getSession());
    startNotifications();
    startReminderSync();
    startLocalReminders(engine.trainer);
    initSession()
      .then(apply)
      .catch((err) => console.warn('Không đọc được phiên đăng nhập', err));
    return () => {
      off();
      offSync?.();
    };
  }, [engine]);

  const unlockAudio = useCallback(() => engine?.sampler.unlock(), [engine]);
  const practiceHandsOf = useCallback(() => (engine?.practice.active ? engine.practice.hands : null), [engine]);

  const changePlayThrough = useCallback(
    (on: boolean) => {
      engine?.router.setPlayMidiThrough(on);
      setPlayThrough(on);
    },
    [engine],
  );

  // Phát bài ra đàn qua MIDI out, hoặc quay lại sampler của máy.
  const changeMidiOut = useCallback(
    (on: boolean) => {
      if (!engine) return;
      const prev = midiSinkRef.current;
      try {
        const sink = on ? (prev ?? new MidiOutSink(engine.midi)) : engine.sampler;
        engine.player.setOutput(sink);
        midiSinkRef.current = on ? (sink as MidiOutSink) : null;
        if (!on) prev?.dispose(); // gửi note-off còn treo
        setMidiOut(on);
      } catch (err) {
        engine.player.setOutput(engine.sampler);
        midiSinkRef.current?.dispose();
        midiSinkRef.current = null;
        setMidiOut(false);
        showError(t('Không phát được ra đàn: {e}', { e: err instanceof Error ? err.message : String(err) }));
      }
    },
    [engine, showError],
  );

  // Luyện lại từ đầu bài / đầu đoạn lặp (nút trong bảng kết quả).
  const replay = useCallback(() => {
    if (!engine?.player.song) return;
    engine.sampler.unlock();
    engine.player.seek(engine.player.loop?.[0] ?? 0);
    engine.practice.resetStats();
    engine.player.play({ countIn: true });
  }, [engine]);

  // Báo cho camera phần canvas bị HUD + bảng bản nhạc (trên) và dock minimap + transport (dưới) che,
  // để khung hình đặt phím vào vùng còn nhìn thấy. Đo lại khi các khối đổi kích thước.
  // Bảng bản nhạc nằm dưới hàng trên cùng (HUD + góc phải), vị trí đặt qua biến CSS --sheet-top / --sheet-right.
  useEffect(() => {
    const stage = hostRef.current;
    const hud = hudRef.current;
    const dock = dockRef.current;
    const app = appRef.current;
    const topRight = topRightRef.current;
    const sheet = sheetRef.current;
    const falling = fallingRef.current;
    if (!engine) return;
    // Chế độ dạy online: không còn giao diện nào che → camera dùng cả canvas.
    if (stream) {
      engine.rig.setViewInsets({});
      engine.rig.setFallingStrip(null);
      return;
    }
    if (!stage || !hud || !dock || !app || !topRight) return;
    const update = () => {
      const s = stage.getBoundingClientRect();
      const tr = topRight.getBoundingClientRect();
      // Hàng góc phải chỉ rộng tới mép phải HUD → thiếu chỗ thì xuống dòng thay vì đè lên HUD.
      app.style.setProperty('--hud-right', `${Math.round(hud.getBoundingClientRect().right - s.left)}px`);
      // Hàng trên cùng: HUD bên trái, chế độ luyện + nút Cài đặt bên phải.
      const topBottom = Math.max(hud.getBoundingClientRect().bottom, tr.bottom) - s.top;
      // Bảng dạy trực tiếp (nổi trên đàn, góc phải): đáy không xuống tới dock.
      app.style.setProperty('--live-bottom', `${Math.round(s.bottom - dock.getBoundingClientRect().top + 8)}px`);
      const sheetRight = Math.round(Math.max(6, s.right - tr.right));
      // Thẻ Tìm phím nằm ngay dưới hàng trên cùng.
      app.style.setProperty('--top-bottom', `${Math.round(topBottom)}px`);
      // Màn thấp mở cả bản nhạc lẫn nốt rơi: dải phím của nốt rơi thay cho đàn 3D → chừa ít cho đàn.
      const pianoShare = pianoHidden ? 0 : s.height <= 600 ? (sheet && falling ? PIANO_MIN_SHARE_STACKED : PIANO_MIN_SHARE_COMPACT) : PIANO_MIN_SHARE;
      if (sheet) {
        // Bảng nằm ngay dưới hàng trên cùng, trải hết bề ngang (thẳng mép phải với nút Cài đặt).
        const gap = s.height <= 600 ? 4 : 8;
        app.style.setProperty('--sheet-top', `${Math.round(topBottom + gap)}px`);
        app.style.setProperty('--sheet-right', `${sheetRight}px`);
        // Vị trí mặc định không bao giờ tràn xuống dock (thanh ngữ cảnh, thanh các bước Tutor, minimap, transport):
        // dock cao lên (bài học trên điện thoại ngang) thì bảng thấp lại — kể cả bảng người dùng đã tự đổi cỡ.
        const dockTop = dock.getBoundingClientRect().top - s.top;
        // Luôn chừa ~30% chiều cao cho đàn 3D; phần còn lại chia cho bản nhạc (và nốt rơi nếu đang mở, nốt rơi lấy
        // phần lớn hơn để thấy nốt rơi xuống).
        const avail = dockTop - (topBottom + gap) - gap - pianoShare * s.height;
        const sheetMax = falling ? avail * 0.45 : avail;
        app.style.setProperty('--sheet-max-h', `${Math.max(56, Math.round(sheetMax))}px`);
      }
      if (falling) {
        // Nốt rơi: ngay dưới bản nhạc (nếu đang mở), không thì ngay dưới hàng trên cùng; đáy không tràn xuống dock.
        const gap = s.height <= 600 ? 4 : 8;
        const above = sheet ? sheet.getBoundingClientRect().bottom - s.top : topBottom;
        const fTop = Math.round(above + gap);
        const dockTop = dock.getBoundingClientRect().top - s.top;
        app.style.setProperty('--falling-top', `${fTop}px`);
        const fallingRoom = dockTop - fTop - gap - pianoShare * s.height;
        // Người dùng đã kéo đổi chiều cao: cho cao tới hết phần chỗ (vẫn chừa phần cho đàn 3D), không giới hạn ở mặc định.
        const resized = falling.dataset.resized === '1';
        const fallingMax = pianoHidden || resized ? fallingRoom : Math.min(fallingRoom, FALLING_MAX_SHARE * s.height);
        app.style.setProperty('--falling-max-h', `${Math.max(72, Math.round(fallingMax))}px`);
        if (!sheet) app.style.setProperty('--sheet-right', `${sheetRight}px`);
      }
      // Sáng tác + ẩn đàn 3D: màn hình Sáng tác kéo lên tới ngay dưới hàng trên cùng / bảng bản nhạc.
      const sheetBottom = Math.max(sheet ? sheet.getBoundingClientRect().bottom - s.top : 0, falling ? falling.getBoundingClientRect().bottom - s.top : 0);
      app.style.setProperty('--cmp-top', `${Math.round(Math.max(topBottom, sheetBottom) + 6)}px`);
      let top = topBottom;
      let bottom = s.bottom - dock.getBoundingClientRect().top;
      // Thẻ Tìm phím che phần trên: đặt phím xuống dưới thẻ.
      const card = app.querySelector('.finder');
      if (card) top = Math.max(top, card.getBoundingClientRect().bottom - s.top);
      if (sheet) {
        // Bảng (người dùng có thể kéo/đổi cỡ) rộng ≥ nửa màn hình: chừa phía trên hoặc phía dưới bảng — phía nào
        // để lại vùng nhìn đàn 3D lớn hơn. Bảng nhỏ thả nổi → coi như cửa sổ nổi, camera không lùi.
        const r = sheet.getBoundingClientRect();
        const pt = r.top - s.top;
        const pb = r.bottom - s.top;
        if (r.width >= s.width * 0.5) {
          const roomBelow = s.height - bottom - Math.max(top, pb); // đàn nằm dưới bảng
          const roomAbove = Math.min(s.height - bottom, pt) - top; // đàn nằm trên bảng
          if (roomBelow >= roomAbove) top = Math.max(top, pb);
          else bottom = Math.max(bottom, s.height - pt);
        }
      }
      // Nốt rơi xếp dưới bản nhạc: luôn là vùng che phía trên đàn.
      if (falling) top = Math.max(top, falling.getBoundingClientRect().bottom - s.top);
      engine.rig.setViewInsets({ top: Math.max(0, top + 4), bottom: Math.max(0, bottom + 6) });
      // Nốt rơi + đàn 3D: camera nhìn từ trên xuống, đàn thẳng hàng với dải phím 2D của nốt rơi, ngay dưới bảng.
      const fc = falling && !pianoHidden ? falling.querySelector('.falling-canvas') : null;
      if (fc) {
        const r = fc.getBoundingClientRect();
        const gap = s.height <= 600 ? 4 : 8;
        engine.rig.setFallingStrip({
          left: r.left - s.left,
          right: r.right - s.left,
          top: falling!.getBoundingClientRect().bottom - s.top + gap,
          extent: () => fallingView.current,
        });
      } else engine.rig.setFallingStrip(null);
    };
    const ro = new ResizeObserver(update);
    const card = app.querySelector('.finder');
    for (const el of [stage, hud, dock, topRight, sheet, falling, card]) if (el) ro.observe(el);
    // Kéo bảng chỉ đổi vị trí (ResizeObserver không báo) → SheetView phát sự kiện riêng.
    sheet?.addEventListener('sheetgeometry', update);
    falling?.addEventListener('fallinggeometry', update);
    update();
    return () => {
      ro.disconnect();
      sheet?.removeEventListener('sheetgeometry', update);
      falling?.removeEventListener('fallinggeometry', update);
    };
  }, [engine, sheetOpen, fallingOpen, trainerActive, composeView, composeSheetOpen, composePianoHiddenEff, composeLayout, pianoHidden, stream]);

  // Dev hook cho test tự động (Playwright) và gỡ lỗi trong console.
  useEffect(() => {
    if (!import.meta.env.DEV || !engine) return;
    // midiInject(midi, on, velocity?): sự kiện MIDI giả đi đúng đường của đàn thật (test không cần đàn).
    const midiInject = (midi: number, on: boolean, velocity = 0.8) =>
      engine.dispatchMidi({ type: on ? 'on' : 'off', midi, velocity: on ? velocity : 0, time: performance.now() });
    // openScore(src, name?): mở bài từ URL / bytes / Blob như khi người dùng chọn file (PDF/ảnh → OMR).
    const openScore = async (src: ByteSource, name?: string) => {
      const bytes = await toBytes(src);
      const fileName =
        name ?? (typeof src === 'string' ? nameFromUrl(src) : src instanceof File ? src.name : 'bai.mxl');
      await openFile(new File([bytes as Uint8Array<ArrayBuffer>], fileName));
    };
    // openReview({ mxl, name?, original?, originalName? }): màn hình kiểm tra với kết quả OMR có sẵn (không chạy OMR).
    const openReview = async (opts: { mxl: ByteSource; name?: string; original?: ByteSource; originalName?: string }) => {
      const mxl = await toBytes(opts.mxl);
      const mxlName = opts.name ?? (typeof opts.mxl === 'string' ? nameFromUrl(opts.mxl) : 'ket-qua.mxl');
      let original: File | null = null;
      if (opts.original !== undefined) {
        const bytes = await toBytes(opts.original);
        const name =
          opts.originalName ??
          (typeof opts.original === 'string' ? nameFromUrl(opts.original) : `${baseName(mxlName)}.pdf`);
        original = new File([bytes as Uint8Array<ArrayBuffer>], name);
      }
      const [parsed, xml] = await Promise.all([parseMusicXml(mxl, mxlName), musicXmlText(mxl)]);
      setReview({ original, mxl, mxlName, song: parsed, xml });
    };
    // sheet(): con trỏ bản nhạc so với vị trí phát (kiểm tra đồng bộ).
    const sheet = () => {
      const f = followerRef.current;
      if (!f) return null;
      const time = engine.player.time;
      return { time, expected: f.locate(time), cursorMeasure: f.cursorMeasure, steps: f.stepCount };
    };
    // compose: điều khiển chế độ Sáng tác cho E2E (get/set bài, chạy lệnh commands.ts, phát, thu, xuất).
    const ctl = engine.compose;
    const commandFns = composeCommands as unknown as Record<string, (...args: unknown[]) => unknown>;
    const compose = {
      ctl,
      enter: enterCompose,
      exit: exitCompose,
      practice: practiceComposition,
      back: backToCompose,
      view: composeView,
      get: () => ctl.composition,
      set: (c: unknown) => ctl.load(normalizeComposition(c), { saved: false }),
      snapshot: () => ctl.getSnapshot(),
      /** cmd('addNotes', partId, notes) → chạy hàm dựng lệnh với bài hiện tại rồi áp; trả id các phần tử mới. */
      cmd: (name: string, ...args: unknown[]) => {
        const fn = commandFns[name];
        const c = ctl.composition;
        if (typeof fn !== 'function' || !c) throw new Error(`Không có lệnh ${name}`);
        const r = fn(c, ...args) as composeCommands.Command | null;
        if (r && typeof r === 'object' && 'apply' in r) ctl.push(r);
        return r?.created ? [...r.created] : null;
      },
      undo: () => ctl.undo(),
      redo: () => ctl.redo(),
      play: () => ctl.play(),
      pause: () => ctl.pause(),
      seek: (tick: number) => ctl.seekTick(tick),
      record: { start: () => ctl.startRecording(), stop: () => ctl.stopRecording() },
      flush: () => ctl.flush(),
      /** export(kind) → { fileName, size, type, pages?, text? (MusicXML), head? (16 byte đầu) } — không tải về, PDF không mở hộp in. */
      export: async (kind: ExportKind) => {
        const c = ctl.composition as Composition;
        const r = await buildExport(c, kind, { piano: engine.sampler, rack: engine.rack, noPrint: true });
        const text = r.blob && kind === 'musicxml' ? await r.blob.text() : undefined;
        const head = r.blob ? Array.from(new Uint8Array(await r.blob.slice(0, 16).arrayBuffer())) : undefined;
        return { fileName: r.fileName, size: r.size, type: r.blob?.type ?? null, pages: r.pages, text, head };
      },
    };
    Object.assign(window, {
      __piem: {
        ...engine,
        loadDemo,
        openFile,
        openScore,
        openReview,
        acceptReview,
        closeReview: () => setReview(null),
        review,
        score,
        sheet,
        follower: () => followerRef.current,
        updates,
        toggleSheet,
        song,
        midiInject,
        /** Phiên dạy trực tiếp đang chạy (LiveSession) — cho test. */
        live: () => liveRef.current,
        setMidiOut: changeMidiOut,
        compose,
        license: devLicense,
        content: contentStore,
        account: { requestCode, signInWithCode, signOut },
        get library() {
          return libraryDevRef.current;
        },
      },
    });
  }, [engine, loadDemo, openFile, song, score, review, acceptReview, toggleSheet, changeMidiOut, updates, enterCompose, exitCompose, practiceComposition, backToCompose, composeView]);

  // Bài học: gác bài nhạc, chuyển sang Nghe, đặt camera vào dải bài; thoát thì trả trạng thái cũ.
  const trainerRestore = useRef<{ mode: PracticeMode; cam: CameraMode } | null>(null);
  /** Trả cảnh về như trước bài học (chế độ luyện, camera, bàn tay, vùng phím sáng). */
  const restoreScene = useCallback(() => {
    if (!engine) return;
    const { practice, rig, piano } = engine;
    piano.setFocusRange(null);
    engine.hands.setVisible(handsVisible);
    const r = trainerRestore.current;
    trainerRestore.current = null;
    if (r) {
      if (practice.mode !== r.mode) practice.setMode(r.mode);
      rig.setMode(r.cam);
    }
  }, [engine, handsVisible]);

  /** Học bài hát (thư viện / lộ trình / khối của buổi tập): rời bài tập đang chạy, nạp bài, đứng ở bước Nghe. */
  const startSong = useCallback(
    (id: string, run: SessionRun | null = null) => {
      if (!engine) return;
      const def = songById(id);
      if (!def) {
        // Chưa có gói nốt nhạc của bài (bài Pro / bài mới phát hành) → tải rồi mở; không được thì báo.
        const meta = songMeta(id);
        if (!meta) return;
        contentStore
          .ensure([meta.pack])
          .then(() => songById(id) && startSongRef.current(id, run))
          .catch((err: unknown) => showError(err instanceof ContentError ? err.message : t('Không tải được bài hát: {e}', { e: String(err) })));
        return;
      }
      engine.sampler.unlock();
      if (engine.trainer.active) engine.trainer.stop();
      restoreScene();
      void engine.songLesson.start(def, run);
    },
    [engine, restoreScene, showError],
  );
  const startSongRef = useRef(startSong);
  startSongRef.current = startSong;

  const beginLesson = useCallback<BeginLesson>(
    (run) => {
      if (!engine) return;
      const { trainer, player, practice, rig, piano, sampler, songLesson } = engine;
      sampler.unlock();
      if (songLesson.active) songLesson.stop();
      trainerRestore.current ??= { mode: practice.mode, cam: rig.mode };
      if (player.playing) player.pause();
      if (practice.mode !== 'listen') practice.setMode('listen');
      run(trainer);
      if (!trainer.active) {
        // Khối bài hát (startSong đã trả cảnh) hoặc không có gì để chạy.
        if (!songLesson.active) restoreScene();
        return;
      }
      // Giữ đủ mốc nhóm 2 / 3 phím đen quanh vùng hỏi để người mới định vị (luyện ngón: camera theo từng câu).
      if (trainer.state.level.category !== 'finger') {
        const [lo, hi] = trainer.state.level.range;
        const pad = Math.max(0, Math.ceil((36 - (hi - lo)) / 2));
        rig.focusRange(lo - pad, hi + pad);
        piano.setFocusRange(hi - lo >= 87 ? null : [lo, hi]);
      }
      engine.hands.setVisible(false);
    },
    [engine, restoreScene],
  );
  const stopTrainer = useCallback(() => {
    engine?.trainer.stop();
    restoreScene();
  }, [engine, restoreScene]);

  // Bài hát: nạp MusicXML dựng từ DSL như một file người dùng mở; khối bài hát của buổi tập đi qua startSong.
  const [songActive, setSongActive] = useState(false);
  useEffect(() => {
    if (!engine) return;
    const { songLesson, trainer, player } = engine;
    songLesson.loader = async (def) => {
      const before = player.song;
      await loadSong(async () => ({ bytes: new TextEncoder().encode(songXml(def, say(def.title))), name: `${def.id}.musicxml` }));
      return !!player.song && player.song !== before;
    };
    trainer.songRunner = (id, run) => startSongRef.current(id, run);
    const sync = () => setSongActive(songLesson.active);
    sync();
    return songLesson.onChange(sync);
  }, [engine, loadSong]);
  const songBar = engine && (
    <SongLessonBar
      lesson={engine.songLesson}
      player={engine.player}
      trainer={engine.trainer}
      onPlay={() => {
        engine.sampler.unlock();
        engine.songLesson.play();
      }}
      onNext={() => {
        engine.sampler.unlock();
        engine.songLesson.next();
      }}
      onExit={() => engine.songLesson.stop()}
      onStep={(id) => (isSongStep(id) ? startSong(id) : beginLesson((tr) => tr.start(id, 'practice')))}
      onNextBlock={() => beginLesson((tr) => tr.nextBlock())}
    />
  );

  // ---------------------------------------------------------------- thư viện ↔ màn đàn

  /** Chạy hoạt động đang chọn của ngữ cảnh học (bài hát → SongLesson, còn lại → một lượt Trainer). */
  const runPlayStep = useCallback(
    (ctx: PlayContext) => {
      const s = ctx.steps[ctx.index];
      if (!s) return;
      if (isSongStep(s.step)) startSong(s.step);
      else beginLesson((tr) => tr.start(s.step, s.mode ?? 'practice'));
    },
    [startSong, beginLesson],
  );

  const playStepAt = useCallback(
    (index: number) => {
      if (!playCtx || !engine) return;
      const next = { ...playCtx, index };
      engine.sampler.unlock();
      setPlayCtx(next);
      runPlayStep(next);
    },
    [playCtx, engine, runPlayStep],
  );

  /** Dừng mọi thứ đang chạy ở màn đàn (bài tập, bài hát, phát nhạc, Sáng tác). */
  const leavePlayer = useCallback(() => {
    if (!engine) return;
    if (composeViewRef.current === 'on') exitCompose();
    if (engine.trainer.active) stopTrainer();
    if (engine.songLesson.active) engine.songLesson.stop();
    if (engine.player.playing) engine.player.pause();
  }, [engine, exitCompose, stopTrainer]);

  const backToLibrary = useCallback(() => {
    leavePlayer();
    if (playCtx) setRoute(playCtx.back);
    setPlayCtx(null);
    closeSettings();
    setLibraryOpen(true);
  }, [leavePlayer, playCtx, setRoute, closeSettings]);

  const libraryActions = useMemo<LibraryActions>(
    () => ({
      play: (ctx) => {
        if (!engine) return;
        engine.sampler.unlock();
        if (composeViewRef.current === 'on') exitCompose();
        setPlayCtx(ctx);
        setLibraryOpen(false);
        runPlayStep(ctx);
      },
      session: () => {
        engine?.sampler.unlock();
        if (composeViewRef.current === 'on') exitCompose();
        setPlayCtx(null);
        setLibraryOpen(false);
        beginLesson((tr) => tr.startSession());
      },
      openFile: (file) => {
        leavePlayer();
        setPlayCtx(null);
        setLibraryOpen(false);
        void openFile(file);
      },
      freePlay: () => {
        leavePlayer();
        setPlayCtx(null);
        setLibraryOpen(false);
      },
      live: (classId, className, role) => {
        if (!engine) return;
        leavePlayer();
        setPlayCtx(null);
        setLibraryOpen(false);
        liveRef.current?.stop();
        engine.sampler.unlock();
        const s = new LiveSession(classId, className, role, {
          router: engine.router,
          visualizer: engine.visualizer,
          hands: engine.hands,
          sampler: engine.sampler,
        });
        liveRef.current = s;
        s.start();
        setLiveSession(s);
      },
      compose: () => {
        if (engine?.trainer.active) stopTrainer();
        setPlayCtx(null);
        setLibraryOpen(false);
        enterCompose();
      },
    }),
    [engine, exitCompose, runPlayStep, beginLesson, leavePlayer, openFile, stopTrainer, enterCompose],
  );

  libraryDevRef.current = { open: () => setLibraryOpen(true), close: () => setLibraryOpen(false), route: setRoute, actions: libraryActions, ctx: playCtx };

  // Thư viện che kín màn đàn → dừng vẽ 3D và dừng phát.
  useEffect(() => {
    if (!engine) return;
    engine.piano.setPaused(libraryOpen);
    if (libraryOpen && engine.player.playing) engine.player.pause();
  }, [engine, libraryOpen]);

  // Thoát bài bằng nút ✕ của thẻ (không qua thanh ngữ cảnh) → bỏ ngữ cảnh khi không còn gì chạy.
  useEffect(() => {
    if (!engine || !playCtx) return;
    let timer = 0;
    const check = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!engine.trainer.active && !engine.songLesson.active) setPlayCtx(null);
      }, 0);
    };
    const offA = engine.trainer.onChange(check);
    const offB = engine.songLesson.onChange(check);
    return () => {
      window.clearTimeout(timer);
      offA();
      offB();
    };
  }, [engine, playCtx]);

  useEffect(() => {
    if (!engine) return;
    const sync = () => setTrainerActive(engine.trainer.active);
    sync();
    return engine.trainer.onChange(sync);
  }, [engine]);

  // Luyện ngón: mức trộn tay trái / phải, nhiều thế tay → camera theo vùng phím của từng câu.
  useEffect(() => {
    if (!engine) return;
    const { trainer, rig, piano } = engine;
    let last: unknown = null;
    return trainer.onChange(() => {
      const q = trainer.state.question;
      if (!q || q === last || q.kind !== 'finger') return;
      last = q;
      const lo = Math.min(...q.answer);
      const hi = Math.max(...q.answer);
      const pad = Math.max(0, Math.ceil((30 - (hi - lo)) / 2));
      rig.focusRange(lo - pad, hi + pad);
      piano.setFocusRange([lo, hi]);
    });
  }, [engine]);

  // Nhãn và màu phím theo câu: nốt mốc / phím app chơi mẫu đỏ dạ; nốt đã đúng xanh lá; gợi ý / phím kế tiếp vàng sao;
  // phím sai hiện tên. Không dùng cam / xanh dương — hai màu đó chỉ dành cho tay trái / tay phải.
  useEffect(() => {
    if (!engine) return;
    const { trainer, labels, piano } = engine;
    let glowing = new Set<number>();
    const apply = () => {
      const s = trainer.state;
      const nextGlow = new Map<number, number>();
      if (s.status === 'asking' && s.question) {
        const q = s.question;
        const show = new Set<number>();
        if (trainer.showLabels) for (let m = s.level.range[0]; m <= s.level.range[1]; m++) show.add(m);
        if (s.feedback && 'midi' in s.feedback && s.feedback.kind !== 'right') show.add(s.feedback.midi);
        for (const m of s.progress) {
          show.add(m);
          nextGlow.set(m, 0x4ade80);
        }
        if (q.base) {
          const base = midiOf(q.base);
          show.add(base);
          nextGlow.set(base, TRAINER_MARK);
        }
        if (q.play?.ref !== undefined) nextGlow.set(q.play.ref, TRAINER_MARK);
        const reveal = s.hinted || s.feedback?.kind === 'right' ? q.answer : [];
        for (const m of reveal) {
          show.add(m);
          nextGlow.set(m, s.feedback?.kind === 'right' ? 0x4ade80 : TRAINER_HINT);
        }
        if (q.fingers) {
          // Luyện ngón: số ngón trên các phím còn phải chơi (lần gặp đầu tiên), phím kế tiếp nhấn đậm; mẫu: phím đang kêu sáng.
          const from = s.demo ?? s.progress.length;
          const fingerOf = new Map<number, number>();
          for (let i = from; i < q.answer.length; i++) if (!fingerOf.has(q.answer[i])) fingerOf.set(q.answer[i], q.fingers[i]);
          if (s.demo !== null) nextGlow.set(q.answer[s.demo], TRAINER_MARK);
          const next = q.answer[from];
          labels.set((m) => {
            const f = fingerOf.get(m);
            if (f !== undefined) return trainer.showLabels ? `${keyLabelText(m, noteNames.style)}\n${f}` : String(f);
            return show.has(m) ? keyLabelText(m, noteNames.style) : null;
          });
          labels.setEmphasis(next === undefined ? [] : [next], s.demo !== null ? TRAINER_MARK_TEXT : TRAINER_HINT_TEXT);
        } else {
          labels.set((m) => (show.has(m) ? keyLabelText(m, noteNames.style, q.withOctave) : null));
          labels.setEmphasis(reveal.length ? reveal : s.progress, s.feedback?.kind === 'right' ? '#15803d' : TRAINER_HINT_TEXT);
        }
      } else {
        labels.set((m) => (labelVisible(m, noteNames.labels) ? keyLabelText(m, noteNames.style) : null));
        labels.setEmphasis([]);
      }
      for (const m of glowing) if (!nextGlow.has(m)) piano.setGlow(m, 0, 0);
      for (const [m, color] of nextGlow) piano.setGlow(m, color, 1);
      glowing = new Set(nextGlow.keys());
    };
    apply();
    const off = trainer.onChange(apply);
    return () => {
      off();
      for (const m of glowing) piano.setGlow(m, 0, 0);
    };
  }, [engine, noteNames, lang]);

  // "Sửa bài đang mở": bài thường (MIDI / MusicXML / OMR) đang mở lúc vào Sáng tác → nhập thành bài sáng tác.
  const editCurrent = useMemo(() => {
    const prev = composePrev.current;
    const file = lastFileRef.current;
    if (!engine || !prev || !file || file.song !== prev.song) return null;
    return { name: prev.song.name, run: async () => void (await engine.compose.importBytes(file.bytes, file.name)) };
  }, [engine, composeView]); // eslint-disable-line react-hooks/exhaustive-deps

  const midiButton = engine && (
    <MidiStatusButton
      service={engine.midi}
      midiOut={midiOut}
      onMidiOut={changeMidiOut}
      onOpen={() => openSettings('midi')}
    />
  );

  return (
    <div
      ref={appRef}
      className={`app${(sheetOpen || fallingOpen) && !trainerActive ? ' sheet-open' : ''}${trainerActive ? ' finding' : ''}${composing ? ' composing' : ''}${composeSheetOpen ? ' sheet-open' : ''}${pianoHidden ? ' piano-hidden' : ''}${stream ? ' stream' : ''}`}
    >
      <div ref={hostRef} className="stage" />
      {engine && stream && <StreamOverlay router={engine.router} settings={streamSettings} onExit={stopStream} />}
      {liveSession && <LiveBar session={liveSession} onStop={stopLive} />}
      {liveSession && !stream && <LivePanel session={liveSession} slot={liveSlot} />}
      {!stream && (
        <LiveClassAlert
          signedIn={account.status === 'signedIn'}
          inSession={!!liveSession}
          onJoin={(id, name) => libraryActions.live(id, name, 'student')}
        />
      )}
      <header ref={hudRef} className="hud">
        <button
          type="button"
          className={`btn hud-library${liveSession ? ' live-class' : ''}`}
          title={liveSession ? t('Lớp {c} — về Thư viện', { c: liveSession.className }) : t('Thư viện: khoá học, bài hát, Tutor')}
          onClick={(e) => (e.currentTarget.blur(), backToLibrary())}
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M15 18l-6-6 6-6" />
          </svg>
          {/* Đang dạy / học trực tiếp: góc trên là tên lớp (thanh trạng thái không lặp lại tên lớp). */}
          {liveSession ? <span className="hud-class-name">{liveSession.className}</span> : t('Thư viện')}
        </button>
        <div className="readout">
          <span className="label">{t('Phím')}</span>
          <span className="note">{(trainerActive && engine && !engine.trainer.showLabels ? null : hoverNote) ?? lastNote ?? '—'}</span>
        </div>
        {status && <div className="status">{status}</div>}
        {!status && !audioReady && <div className="status">{t('Đang tải âm thanh…')}</div>}
      </header>
      <div ref={topRightRef} className="top-right">
        {/* Xếp từ phải sang (row-reverse): cụm kính mờ (micro · đàn MIDI · chế độ · Cài đặt), rồi thanh luyện tập;
            thiếu chỗ thì thanh luyện tập xuống dòng dưới, vẫn căn phải. */}
        <div className="top-row">
          <div className="top-cluster">
            {engine && midiButton}
            {engine && <EarButton mic={engine.mic} midiConnected={() => !!engine.midi.input} onOpenMidi={() => openSettings('midi')} />}
            {engine && !composing && <PracticeModeSwitch controller={engine.practice} />}
            {engine && <CameraLockButton rig={engine.rig} />}
            <button
              type="button"
              className={`btn settings-btn${settings.open ? ' active' : ''}`}
              title={t('Cài đặt: camera, bản nhạc, đàn MIDI, âm thanh, phím tắt')}
              aria-label={t('Cài đặt')}
              aria-expanded={settings.open}
              onClick={(e) => {
                e.currentTarget.blur();
                if (settings.open) closeSettings();
                else openSettings();
              }}
            >
              <IconGear />
            </button>
          </div>
          {/* Dạy trực tiếp: nút "Trong lớp" (LivePanel gắn vào đây) nằm cạnh cụm góc phải, không đè lên bảng nào. */}
          {liveSession && !stream && <div ref={setLiveSlot} className="live-slot" />}
          {engine && !composing && <PracticeBar controller={engine.practice} hasSong={!!song} />}
        </div>
        {hasUpdate && !settings.open && (
          <button
            type="button"
            className="btn update-notice"
            onClick={(e) => {
              e.currentTarget.blur();
              // Thông tin & cập nhật nằm ở trang Cài đặt của thư viện (không còn trong ngăn ⚙ của màn đàn).
              setRoute({ tab: 'settings' });
              setLibraryOpen(true);
            }}
          >
            {t('Có bản mới {v} · Cập nhật', { v: updates.state.info?.version ?? '' })}
          </button>
        )}
      </div>
      {engine && composeSheetOpen && (
        <ComposeSheet ctl={engine.compose} onClose={toggleComposeSheet} panelRef={sheetRef} />
      )}
      {engine && fallingOpen && !trainerActive && (
        <FallingNotes player={engine.player} userKeys={engine.userKeys} practiceHands={practiceHandsOf} onClose={toggleFalling} panelRef={fallingRef} keys={fallingKeys} viewRef={fallingView} />
      )}
      {engine && song && sheetOpen && score.xml && !trainerActive && (
        <SheetView
          panelRef={sheetRef}
          song={song}
          xml={score.xml}
          generated={!!score.generated}
          player={engine.player}
          onClose={closeSheet}
          onReview={score.omr ? reopenReview : undefined}
          onFollower={onFollower}
          layout={sheetLayout}
          onLayoutChange={changeSheetLayout}
        />
      )}
      {engine && <JudgmentFeed controller={engine.practice} />}
      {engine && !songActive && <ResultsCard controller={engine.practice} onReplay={replay} />}
      {engine && <TrainerCard trainer={engine.trainer} names={noteNames} onBegin={beginLesson} onSong={startSong} onExit={stopTrainer} />}
      {engine && composing && (
        <div ref={dockRef} className="dock">
          <Toast message={error} onDismiss={dismissError} />
          <ComposeScreen
            ctl={engine.compose}
            metronome={engine.metronome}
            layout={composeLayout}
            pianoHidden={composePianoHiddenEff}
            onTogglePiano={toggleComposePiano}
            sheetOpen={composeSheetOpen}
            onToggleSheet={toggleComposeSheet}
            onPractice={practiceComposition}
            onExit={exitCompose}
            onError={showError}
            editCurrent={editCurrent}
            onShare={() => setShareOpen(true)}
            extraActions={
              <SyncActions
                pieceId={composeInfo.id}
                readOnly={composeInfo.readOnly}
                compact={composeLayout !== 'desktop'}
                onShare={() => setShareOpen(true)}
              />
            }
          />
        </div>
      )}
      {engine && !composing && (
        <div ref={dockRef} className="dock">
          <Toast message={error} onDismiss={dismissError} />
          {composeView === 'practice' && (
            <div className="cmp-back-bar">
              <span className="cmp-back-text">{t('Đang luyện bài sáng tác "{t}"', { t: engine.compose.composition?.title ?? '' })}</span>
              <button type="button" className="btn primary" onClick={(e) => (e.currentTarget.blur(), backToCompose())}>
                {t('Quay lại Sáng tác')}
              </button>
            </div>
          )}
          {playCtx && (
            <PlayRibbon ctx={playCtx} trainer={engine.trainer} songLesson={engine.songLesson} onBack={backToLibrary} onStep={playStepAt} />
          )}
          {songBar}
          <Minimap player={engine.player} rig={engine.rig} userKeys={engine.userKeys} />
          <Transport
            player={engine.player}
            song={song}
            busy={busy}
            busyText={busyText}
            unlockAudio={unlockAudio}
            onOpenFile={(f) => void openFile(f)}
            sheet={hasSheet ? { open: sheetOpen, onToggle: toggleSheet } : null}
            onReview={score.omr ? reopenReview : null}
            metronome={engine.metronome}
            practice={engine.practice}
            piano={{ hidden: pianoHidden, onToggle: togglePiano }}
            learn={
              <>
                <FallingButton on={fallingOpen} disabled={!song} onClick={toggleFalling} />
                {/* Sáng tác chỉ có trên máy tính. */}
                {!isAndroid && <ComposeButton onClick={enterCompose} />}
              </>
            }
          />
        </div>
      )}
      {engine && libraryOpen && (
        <Library
          route={route}
          onRoute={setRoute}
          trainer={engine.trainer}
          names={noteNames}
          actions={libraryActions}
          hasUpdate={hasUpdate}
          resume={song || composeView !== 'off' ? { label: song?.name ?? '', run: () => setLibraryOpen(false) } : null}
          settings={
            <SettingsPanel
              variant="page"
              open
              section={null}
              onClose={closeSettings}
              rig={engine.rig}
              player={engine.player}
              hands={handsControl}
              sheet={{ available: hasSheet, open: sheetOpen, onToggle: toggleSheet, layout: sheetLayout, onLayout: changeSheetLayout }}
              midi={{ service: engine.midi, playThrough, onPlayThrough: changePlayThrough, midiOut, onMidiOut: changeMidiOut }}
              mic={engine.mic}
              noteNames={noteNames}
              onNoteNames={setNoteNames}
              trainer={engine.trainer}
              onError={showError}
              octave={octave}
              updates={updates}
            />
          }
        />
      )}
      <UpgradeHost />
      {engine && (
        <SettingsPanel
          open={settings.open}
          section={settings.section}
          onClose={closeSettings}
          rig={engine.rig}
          player={engine.player}
          hands={handsControl}
          sheet={{
            available: hasSheet,
            open: sheetOpen,
            onToggle: toggleSheet,
            layout: sheetLayout,
            onLayout: changeSheetLayout,
          }}
          midi={{
            service: engine.midi,
            playThrough,
            onPlayThrough: changePlayThrough,
            midiOut,
            onMidiOut: changeMidiOut,
          }}
          mic={engine.mic}
          noteNames={noteNames}
          onNoteNames={setNoteNames}
          trainer={engine.trainer}
          onError={showError}
          octave={octave}
          updates={updates}
          stream={{ settings: streamSettings, onChange: changeStreamSettings, onStart: startStream }}
        />
      )}
      {engine && shareOpen && composeInfo.id && !composeInfo.readOnly && (
        <ShareDialog composition={{ id: composeInfo.id, title: composeInfo.title }} onClose={() => setShareOpen(false)} />
      )}
      {engine && shareCode && (
        <SharedView code={shareCode} onOpen={(c) => openSharedPiece(c)} onCopySaved={openSharedCopy} onClose={closeShared} />
      )}
      <FileDrop onFile={(f) => void openFile(f)} />
      {omr.state && <OmrDialog state={omr.state} onCancel={omr.cancel} />}
      {review && (
        <ReviewScreen
          data={review}
          isCurrent={review === score.omr && song === review.song}
          onUse={acceptReview}
          onClose={() => setReview(null)}
          onApplyXml={applyReviewXml}
          onCompose={engine ? composeReview : undefined}
        />
      )}
      <RotatePrompt active={!libraryOpen && !composing} />
    </div>
  );
}

/** Nút "Nốt rơi": thay bảng bản nhạc bằng nốt rơi xuống dải phím. */
function FallingButton({ on, disabled, onClick }: { on: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className={`btn${on ? ' active' : ''}`}
      disabled={disabled}
      aria-pressed={on}
      title={t('Nốt rơi: nốt sắp tới rơi xuống phím, thay cho bản nhạc')}
      onClick={(e) => {
        e.currentTarget.blur();
        onClick();
      }}
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
        <rect x="5" y="3" width="3" height="7" rx="1" />
        <rect x="11" y="6" width="3" height="9" rx="1" />
        <rect x="17" y="2" width="3" height="5" rx="1" />
        <path d="M3 19h18" />
      </svg>
      {t('Nốt rơi')}
    </button>
  );
}

/** Nút "Sáng tác" (cạnh Mở bài / Học): vào chế độ viết nhạc. */
function ComposeButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      className="btn compose-btn"
      title={t('Sáng tác: viết nhạc bằng piano roll, thu từ đàn, nhiều bè, lời, xuất MIDI / MusicXML / PDF')}
      onClick={(e) => {
        e.currentTarget.blur();
        onClick();
      }}
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M9 18V6l10-2v12" />
        <circle cx="6.5" cy="18" r="2.5" />
        <circle cx="16.5" cy="16" r="2.5" />
      </svg>
      {t('Sáng tác')}
    </button>
  );
}

/** Biểu tượng bánh răng (nút Cài đặt). */
/** Ổ khoá camera (cam khi đang khoá): khoá thì chạm / kéo trên đàn không xoay camera nữa. */
function CameraLockButton({ rig }: { rig: CameraRig }) {
  const [locked, setLocked] = useState(rig.locked);
  useEffect(() => {
    setLocked(rig.locked);
    return rig.onChange(() => setLocked(rig.locked));
  }, [rig]);
  const title = locked ? t('Camera đang khoá — bấm để mở khoá') : t('Khoá camera để khỏi xoay khi vô tình chạm');
  return (
    <button
      type="button"
      className={`btn camera-lock${locked ? ' locked' : ''}`}
      title={title}
      aria-label={title}
      aria-pressed={locked}
      onClick={(e) => {
        e.currentTarget.blur();
        const next = !rig.locked;
        rig.setLocked(next);
        saveFlag(CAMERA_LOCK_KEY, next);
      }}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <rect x="5" y="11" width="14" height="10" rx="2" />
        {locked ? <path d="M8 11V8a4 4 0 0 1 8 0v3" /> : <path d="M8 11V8a4 4 0 0 1 7.5-2" />}
      </svg>
    </button>
  );
}

function IconGear() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1.1 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34H9a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z" />
    </svg>
  );
}
