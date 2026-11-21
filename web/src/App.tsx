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
import { Toast, type ToastMessage } from './ui/Toast';
import { FileDrop } from './ui/FileDrop';
import { isTypingTarget } from './ui/format';
import { PracticeBar, PracticeModeSwitch } from './ui/PracticeBar';
import { NARROW_PORTRAIT, useMediaQuery } from './ui/useMediaQuery';
import { MidiStatusButton, loadPlayThrough } from './ui/MidiPanel';
import { MicStatusButton } from './ui/MicPanel';
import { LearnButton, TrainerCard, type BeginLesson } from './ui/NoteFinderPanel';
import { Trainer, type SessionRun } from './learn/Trainer';
import { SongLesson } from './learn/SongLesson';
import { isSongStep, songById, songXml } from './learn/songs';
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
import { InputRouter } from './practice/InputRouter';
import { autoConnect, createMidiService } from './input/midi';
import type { MidiInputEvent, MidiService } from './input/types';
import { MidiOutSink } from './audio/MidiOutSink';
import { baseName, scoreFileKind, scoreFormatsText } from './score/scoreFiles';
import { SheetView, loadLayout, saveLayout, type SheetLayout } from './score/SheetView';
import { ReviewScreen, type ReviewData } from './score/ReviewScreen';
import { OmrDialog } from './score/OmrDialog';
import { useOmr } from './score/useOmr';
import type { ScoreFollower } from './score/osmd';
import { t, useLang } from './i18n';

const DEMO_URL = '/songs/demo.mid';
const SHEET_KEY = 'piem.sheet.open';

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
  /** Gom phím người chơi (chuột, bàn phím, đàn MIDI) → tiếng, chấm điểm, màu phím. */
  router: InputRouter;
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
  const [song, setSong] = useState<Song | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyText, setBusyText] = useState<string | undefined>(undefined);
  const [score, setScore] = useState<LoadedScore>({ xml: null, omr: null });
  const [sheetPref, setSheetPref] = useState(loadSheetPref);
  const [review, setReview] = useState<ReviewData | null>(null);
  const followerRef = useRef<ScoreFollower | null>(null);
  const [error, setError] = useState<ToastMessage | null>(null);
  const [playThrough, setPlayThrough] = useState(loadPlayThrough);
  const [midiOut, setMidiOut] = useState(false);
  const [handsVisible, setHandsVisible] = useState(loadHandsPref);
  const [settings, setSettings] = useState<{ open: boolean; section: SettingsSection | null }>({ open: false, section: null });
  const openSettings = useCallback((section: SettingsSection | null = null) => setSettings({ open: true, section }), []);
  const closeSettings = useCallback(() => setSettings((s) => ({ ...s, open: false })), []);
  const [sheetLayout, setSheetLayout] = useState<SheetLayout>(loadLayout);
  const changeSheetLayout = useCallback((layout: SheetLayout) => {
    setSheetLayout(layout);
    saveLayout(layout);
  }, []);
  // Điện thoại dọc: góc trên quá hẹp → thanh luyện tập + nút đàn MIDI ở dock; nơi khác chúng lên hàng trên cùng.
  const narrowPortrait = useMediaQuery(NARROW_PORTRAIT);
  const songRef = useRef<Song | null>(null);
  const midiSinkRef = useRef<MidiOutSink | null>(null);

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
    hands.ready.catch((err) => showError(t('Không tải được mô hình bàn tay: {e}', { e: err instanceof Error ? err.message : String(err) })));
    const practice = new PracticeController({ player, piano, visualizer });
    const trainer = new Trainer();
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
    const router = new InputRouter({
      sampler,
      visualizer,
      controller: practice,
      onNote: (midi) => {
        setLastNote(name(midi));
        trainer.noteOn(midi);
      },
    });
    router.playMidiThrough = loadPlayThrough();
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
    setEngine({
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
      unbind();
      stopAuto();
      offMic();
      offMicHints();
      mic.dispose();
      router.releaseSource('mic');
      songLesson.dispose();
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
  const { start: startOmr, service: omrService } = omr;

  const openFile = useCallback(
    async (file: File) => {
      const kind = scoreFileKind(file.name);
      if (!kind) {
        showError(t('"{name}" không phải file bản nhạc hỗ trợ ({formats})', { name: file.name, formats: scoreFormatsText() }));
        return;
      }
      if (kind === 'pdf' || kind === 'image') {
        setError(null);
        await startOmr(file);
        return;
      }
      await loadSong(async () => ({ bytes: new Uint8Array(await file.arrayBuffer()), name: file.name }));
    },
    [loadSong, startOmr, showError],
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
      setReview(null);
    } catch (err) {
      showError(t('Không dùng được bài: {e}', { e: err instanceof Error ? err.message : String(err) }));
    }
  }, [review, applySong, showError]);

  const editReviewed = useCallback(async () => {
    if (!review) return null;
    return omrService().openForEditing(review.mxl, review.mxlName);
  }, [review, omrService]);

  const reopenReview = useCallback(() => {
    if (score.omr) setReview(score.omr);
  }, [score.omr]);

  const hasSheet = !!song && !!score.xml && (song.source === 'musicxml' || !!score.generated);
  const sheetOpen = hasSheet && sheetPref;
  const toggleSheet = useCallback(() => {
    setSheetPref((v) => {
      try {
        localStorage.setItem(SHEET_KEY, v ? '0' : '1');
      } catch {
        // bỏ qua
      }
      return !v;
    });
  }, []);
  const closeSheet = useCallback(() => {
    if (sheetPref) toggleSheet();
  }, [sheetPref, toggleSheet]);
  const onFollower = useCallback((f: ScoreFollower | null) => {
    followerRef.current = f;
  }, []);

  // Phím tắt N: hiện/ẩn bản nhạc (không trùng phím đàn A W S E D F T G Y H U J K O L P ; Z X,
  // phím điều khiển phát, C/V của camera, M của chế độ luyện).
  useEffect(() => {
    if (!hasSheet) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || isTypingTarget(e.target)) return;
      if (e.code !== 'KeyN') return;
      e.preventDefault();
      toggleSheet();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hasSheet, toggleSheet]);

  const unlockAudio = useCallback(() => engine?.sampler.unlock(), [engine]);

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
    if (!engine || !stage || !hud || !dock || !app || !topRight) return;
    const update = () => {
      const s = stage.getBoundingClientRect();
      const tr = topRight.getBoundingClientRect();
      // Hàng góc phải chỉ rộng tới mép phải HUD → thiếu chỗ thì xuống dòng thay vì đè lên HUD.
      app.style.setProperty('--hud-right', `${Math.round(hud.getBoundingClientRect().right - s.left)}px`);
      // Hàng trên cùng: HUD bên trái, chế độ luyện + nút Cài đặt bên phải.
      const topBottom = Math.max(hud.getBoundingClientRect().bottom, tr.bottom) - s.top;
      // Thẻ Tìm phím nằm ngay dưới hàng trên cùng.
      app.style.setProperty('--top-bottom', `${Math.round(topBottom)}px`);
      if (sheet) {
        // Bảng nằm ngay dưới hàng trên cùng, trải hết bề ngang (thẳng mép phải với nút Cài đặt).
        const gap = s.height <= 600 ? 4 : 8;
        app.style.setProperty('--sheet-top', `${Math.round(topBottom + gap)}px`);
        app.style.setProperty('--sheet-right', `${Math.round(Math.max(6, s.right - tr.right))}px`);
      }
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
      engine.rig.setViewInsets({ top: Math.max(0, top + 4), bottom: Math.max(0, bottom + 6) });
    };
    const ro = new ResizeObserver(update);
    const card = app.querySelector('.finder');
    for (const el of [stage, hud, dock, topRight, sheet, card]) if (el) ro.observe(el);
    // Kéo bảng chỉ đổi vị trí (ResizeObserver không báo) → SheetView phát sự kiện riêng.
    sheet?.addEventListener('sheetgeometry', update);
    update();
    return () => {
      ro.disconnect();
      sheet?.removeEventListener('sheetgeometry', update);
    };
  }, [engine, sheetOpen, trainerActive]);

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
        setMidiOut: changeMidiOut,
      },
    });
  }, [engine, loadDemo, openFile, song, score, review, acceptReview, toggleSheet, changeMidiOut, updates]);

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
      const def = songById(id);
      if (!engine || !def) return;
      engine.sampler.unlock();
      if (engine.trainer.active) engine.trainer.stop();
      restoreScene();
      void engine.songLesson.start(def, run);
    },
    [engine, restoreScene],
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
      await loadSong(async () => ({ bytes: new TextEncoder().encode(songXml(def, t(def.title))), name: `${def.id}.musicxml` }));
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

  // Nhãn và màu phím theo câu: nốt mốc xanh lam; nốt đã đúng xanh lá; gợi ý vàng; phím sai hiện tên.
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
          nextGlow.set(base, 0x38bdf8);
        }
        if (q.play?.ref !== undefined) nextGlow.set(q.play.ref, 0x38bdf8);
        const reveal = s.hinted || s.feedback?.kind === 'right' ? q.answer : [];
        for (const m of reveal) {
          show.add(m);
          nextGlow.set(m, s.feedback?.kind === 'right' ? 0x4ade80 : 0xfacc15);
        }
        if (q.fingers) {
          // Luyện ngón: số ngón trên các phím còn phải chơi (lần gặp đầu tiên), phím kế tiếp nhấn đậm; mẫu: phím đang kêu sáng.
          const from = s.demo ?? s.progress.length;
          const fingerOf = new Map<number, number>();
          for (let i = from; i < q.answer.length; i++) if (!fingerOf.has(q.answer[i])) fingerOf.set(q.answer[i], q.fingers[i]);
          if (s.demo !== null) nextGlow.set(q.answer[s.demo], 0x38bdf8);
          const next = q.answer[from];
          labels.set((m) => {
            const f = fingerOf.get(m);
            if (f !== undefined) return trainer.showLabels ? `${keyLabelText(m, noteNames.style)}\n${f}` : String(f);
            return show.has(m) ? keyLabelText(m, noteNames.style) : null;
          });
          labels.setEmphasis(next === undefined ? [] : [next], s.demo !== null ? '#0369a1' : '#b45309');
        } else {
          labels.set((m) => (show.has(m) ? keyLabelText(m, noteNames.style, q.withOctave) : null));
          labels.setEmphasis(reveal.length ? reveal : s.progress, s.feedback?.kind === 'right' ? '#15803d' : '#b45309');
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

  const midiButton = engine && (
    <MidiStatusButton
      service={engine.midi}
      midiOut={midiOut}
      onMidiOut={changeMidiOut}
      onOpen={() => openSettings('midi')}
    />
  );

  return (
    <div ref={appRef} className={`app${sheetOpen && !trainerActive ? ' sheet-open' : ''}${trainerActive ? ' finding' : ''}`}>
      <div ref={hostRef} className="stage" />
      <header ref={hudRef} className="hud">
        <div className="brand">
          PiEm
        </div>
        <div className="readout">
          <span className="label">{t('Phím')}</span>
          <span className="note">{(trainerActive && engine && !engine.trainer.showLabels ? null : hoverNote) ?? lastNote ?? '—'}</span>
        </div>
        {status && <div className="status">{status}</div>}
        {!status && !audioReady && <div className="status">{t('Đang tải âm thanh…')}</div>}
      </header>
      <div ref={topRightRef} className="top-right">
        {/* Xếp từ phải sang (row-reverse): Cài đặt, chế độ, đàn MIDI, thanh luyện tập; thiếu chỗ thì thanh luyện tập
            xuống dòng dưới, vẫn căn phải. */}
        <div className="top-row">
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
            {hasUpdate && <span className="settings-dot" aria-label={t('Có bản cập nhật')} />}
          </button>
          {engine && <PracticeModeSwitch controller={engine.practice} />}
          {engine && !narrowPortrait && midiButton}
          {engine && !narrowPortrait && <MicStatusButton mic={engine.mic} onOpen={() => openSettings('mic')} />}
          {engine && !narrowPortrait && <PracticeBar controller={engine.practice} hasSong={!!song} />}
        </div>
        {hasUpdate && !settings.open && (
          <button
            type="button"
            className="btn update-notice"
            onClick={(e) => {
              e.currentTarget.blur();
              openSettings('about');
            }}
          >
            {t('Có bản mới {v} · Cập nhật', { v: updates.state.info?.version ?? '' })}
          </button>
        )}
      </div>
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
      {engine && (
        <div ref={dockRef} className="dock">
          <Toast message={error} onDismiss={dismissError} />
          {songBar}
          <Minimap player={engine.player} rig={engine.rig} userKeys={engine.userKeys} />
          {narrowPortrait && (
            <PracticeBar controller={engine.practice} hasSong={!!song}>
              {midiButton}
              <MicStatusButton mic={engine.mic} onOpen={() => openSettings('mic')} />
            </PracticeBar>
          )}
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
            learn={<LearnButton trainer={engine.trainer} names={noteNames} onNames={setNoteNames} onBegin={beginLesson} onSong={startSong} />}
          />
        </div>
      )}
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
        />
      )}
      <FileDrop onFile={(f) => void openFile(f)} />
      {omr.state && <OmrDialog state={omr.state} onCancel={omr.cancel} />}
      {review && (
        <ReviewScreen
          data={review}
          isCurrent={review === score.omr && song === review.song}
          onUse={acceptReview}
          onClose={() => setReview(null)}
          onEdit={editReviewed}
        />
      )}
    </div>
  );
}

/** Biểu tượng bánh răng (nút Cài đặt). */
function IconGear() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1.1 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34H9a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z" />
    </svg>
  );
}
