// Camera tập trung: tự căn khung theo dải note sắp chơi, góc nhìn đặt sẵn, chuyển động lò xo.
//
// Mỗi frame (sau PlaybackVisualizer, trước khi render):
// 1. Chọn dải phím đích theo chế độ: follow = note sắp tới (có vùng đệm chống giật, xem framing.ts),
//    song = dải cả bài, free = không đụng camera trừ khi đang chạy hiệu ứng focusRange()/đổi góc.
// 2. Từ dải đích + góc đặt sẵn tính "mục tiêu" camera: điểm nhìn, khoảng cách (vừa khít bề ngang),
//    azimuth, góc ngẩng.
// 3. Đưa camera tới mục tiêu bằng lò xo tới hạn (không vọt lố, độc lập frame rate). Khoảng cách
//    nội suy theo log để zoom xa/gần trông đều tay.
// Camera bị dời từ bên ngoài (OrbitControls, frameKeys) → đọc lại trạng thái từ camera rồi đi tiếp.

import * as THREE from 'three';
import type { PlaybackEngine } from '../audio/types';
import type { Song } from '../core/song';
import type { CameraMode, CameraRigApi, ViewPreset } from './cameraTypes';
import {
  DEFAULT_FRAME,
  DEFAULT_HYSTERESIS,
  FIRST_KEY,
  KEY_DEPTH,
  KEY_TOP_Y,
  LAST_KEY,
  FULL_WINDOW,
  cellExtentX,
  chooseDesired,
  decideFrame,
  fallingRange,
  fitView,
  keyCenterX,
  orbitPosition,
  rangeExtentX,
  stepSpring,
  unionRange,
  upcomingRange,
  type FrameDecision,
  type HysteresisState,
  type NdcWindow,
  type Range,
  type Spring,
  type Vec3,
} from './framing';
import type { PianoScene } from './PianoScene';
import { songFrameRange } from './PlaybackVisualizer';

/** Góc đặt sẵn: azimuth (0 = chính diện, âm = lệch sang trái) và góc ngẩng (độ). */
const PRESETS: Record<ViewPreset, { azimuth: number; elevation: number }> = {
  player: { azimuth: 0, elevation: 50 }, // từ ghế người chơi
  top: { azimuth: 0, elevation: 76 }, // gần như từ trên xuống, nghiêng nhẹ để còn thấy khối phím đen
  side: { azimuth: -38, elevation: 20 }, // thấp, chếch từ phía trước bên trái (sau này để nhìn ngón tay)
};

/**
 * Cửa sổ nhìn trước của follow, tính bằng giây giờ thực (nhân với tốc độ phát ra giây trong bài):
 * gần = note bắt buộc phải thấy (lấn lề vùng an toàn → dời khung); xa = note muốn đưa vào khung luôn.
 * `min` = giới hạn dưới trong bài (giây) khi phát rất chậm.
 */
const NEAR_WINDOW = { wall: 1.2, min: 0.5 };
const FAR_WINDOW = { wall: 4, min: 1.5 };
/** Gộp note của cửa sổ xa chỉ khi khung không rộng quá chừng này (bán cung). */
const MAX_LOOKAHEAD_SPAN = 36;
/** Vị trí phát nhảy quá mức này so với dự kiến → coi là tua, căn khung lại ngay. */
const SEEK_JUMP = 0.75;

/** Thời gian lò xo (giây): dời/zoom ra nhanh, zoom vào chậm. */
const SMOOTH = { expand: 0.35, shrink: 1.1, preset: 0.55, focus: 0.22, song: 0.5 };
/** Khoảng trống mỗi bên khi căn khung (tỉ lệ nửa khung). */
const FIT_MARGIN = 0.04;
const FOCUS_MARGIN = 0.01;
/** Dải tối thiểu khi người dùng chọn trên minimap (bán cung). */
const FOCUS_MIN_SPAN = 7;
/** Điểm nhìn: giữa chiều sâu phím, ngang mặt phím. */
const TARGET_Y = 0.02;
const TARGET_Z = -0.07;
/** Mặt phẳng tham chiếu cho viewRange: ngay sau mép trước phím (vùng đặt ngón). */
const VIEW_Z = -0.01;
/** Kéo chuột quá bao nhiêu px trên nền thì coi là người dùng tự xoay camera. */
const DRAG_TAKEOVER_PX = 4;
/** UI (HUD, bảng nhạc, dock) che tối đa chừng này mỗi chiều canvas khi căn khung; phần còn lại luôn dành cho đàn. */
const MAX_COVER = 0.88;
/** Hộp bao bàn tay ảo (m, cùng hệ toạ độ phím): nới ngang, đỉnh mu bàn tay, cổ tay phía trước mép phím. */
// Theo HandsController: cổ tay cao 6.8 cm, nằm trước mép phím ~5.6 cm; khớp ngón cao ~9 cm.
const HAND_PAD_X = 0.02;
const WRIST = { y: 0.07, z: 0.05 };
const KNUCKLES = { y: 0.09, z: -0.03 };

/** Góc ngẩng khi khớp nốt rơi: gần như thẳng từ trên xuống (đúng 90° thì lookAt với up = +Y suy biến). */
const STRIP_ELEVATION = 89.5;
/** Lò xo khi khớp nốt rơi (sau lần căn đầu): gần như bám ngay, để đàn trượt/phóng to cùng lúc với nốt rơi. */
const STRIP_SMOOTH = 0.04;
/** Thời gian bay vào góc nhìn từ trên xuống khi vừa bật khớp (giây). */
const STRIP_ENTER = 1.2;
/**
 * Góc nhìn dọc (độ) khi khớp nốt rơi: hẹp hơn mặc định để camera lùi xa → gần như chiếu thẳng, phím đen (cao hơn mặt
 * phím trắng) không phình to / lộ thành bên khi phóng to sát. Đổi mượt khi vào/ra.
 */
const STRIP_FOV = 12;
const FOV_SMOOTH = 0.4;

/**
 * Vị trí dải phím 2D của bảng nốt rơi trên canvas đàn 3D (px CSS, gốc ở góc trên trái canvas): mép trái/phải của dải
 * và mép trên chỗ đặt đàn (ngay dưới bảng). Camera nhìn từ trên xuống để từng phím 3D nằm thẳng dưới làn của nó.
 */
export interface FallingStrip {
  left: number;
  right: number;
  top: number;
  /** Đoạn bàn phím (x thế giới, m) bảng nốt rơi đang hiện — đổi theo khi phóng to / dời khung. null = cả dải của bài. */
  extent?: () => Range | null;
}

/** Phần canvas bị UI che (px CSS), camera căn khung trong phần còn lại. */
export interface ViewInsets {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
}

interface Goal {
  target: Vec3;
  logDist: number;
  azimuth: number;
  elevation: number;
}

/** Thông tin gỡ lỗi (window.__piem.rig.debug). */
export interface CameraRigDebug {
  mode: CameraMode;
  preset: ViewPreset;
  /** Dải note thô trong cửa sổ gần (follow): bắt buộc phải thấy. */
  notes: Range | null;
  /** Dải note thô trong cửa sổ xa (follow). */
  lookahead: Range | null;
  /** Khung mong muốn (chooseDesired). */
  desired: Range | null;
  /** Khung đang nhắm tới (sau hysteresis / theo chế độ). */
  target: Range;
  view: Range;
  decision: FrameDecision;
  shrinkTimer: number;
  smoothTime: number;
  animating: boolean;
  goal: { target: Vec3; distance: number; azimuth: number; elevation: number };
}

export class CameraRig implements CameraRigApi {
  private _mode: CameraMode = 'follow';
  private _preset: ViewPreset = 'player';
  private _locked = false;
  private _viewRange: Range = [FIRST_KEY, LAST_KEY];
  private listeners = new Set<() => void>();

  private song: Song | null = null;
  private lastPlayerSong: Song | null = null;
  private maxDuration = 0;
  private lastTime: number | null = null;

  private hyst: HysteresisState = { frame: [FIRST_KEY, LAST_KEY], shrinkTimer: 0 };
  private notes: Range | null = null;
  private lookahead: Range | null = null;
  private desired: Range | null = null;
  private decision: FrameDecision = 'hold';
  /** Khung đang nhắm tới (follow/song: theo chế độ; free: dải của focusRange). */
  private targetRange: Range = [FIRST_KEY, LAST_KEY];
  private focusMargin = FIT_MARGIN;
  private smoothTime = SMOOTH.preset;
  /** free: đang chạy hiệu ứng tới focusRange / góc mới. */
  private animating = false;
  private goal: Goal | null = null;
  private insets: Required<ViewInsets> = { top: 0, bottom: 0, left: 0, right: 0 };
  private handsMargin = false;
  private strip: FallingStrip | null = null;
  /** Đang khớp nốt rơi ở frame trước (để đặt lò xo khi vừa vào/ra). */
  private stripActive = false;
  /** Đã khớp nốt rơi được bao lâu (giây): lúc đầu bay mượt vào góc trên xuống, sau đó bám gần như ngay. */
  private stripTime = 0;
  /** Giới hạn gần nhất của OrbitControls ban đầu; khớp nốt rơi phóng to sát có thể cần gần hơn (controls.update() kẹp lại). */
  private minDistance: number;
  private maxDistance: number;
  /** Góc nhìn dọc gốc của camera và lò xo góc nhìn (đổi khi vào/ra khớp nốt rơi). */
  private baseFov: number;
  private fov: Spring;

  private springs = {
    tx: spring(0),
    ty: spring(TARGET_Y),
    tz: spring(TARGET_Z),
    logDist: spring(0),
    azimuth: spring(0),
    elevation: spring(50),
  };
  /** Vị trí camera/điểm nhìn rig đặt ở frame trước, để nhận ra camera bị dời từ bên ngoài. */
  private lastSet: { pos: THREE.Vector3; target: THREE.Vector3 } | null = null;

  private dragArmed = false;
  private dragPx = 0;
  private unsubscribeFrame: () => void;
  private projected = new THREE.Vector3();

  constructor(
    private piano: PianoScene,
    private player: PlaybackEngine,
  ) {
    piano.autoFrame = false; // rig nắm camera từ đây
    this.minDistance = piano.controls.minDistance;
    this.maxDistance = piano.controls.maxDistance;
    this.baseFov = piano.camera.fov;
    this.fov = spring(this.baseFov);
    this.unsubscribeFrame = piano.addFrameListener((dt) => this.update(dt));

    const controls = piano.controls;
    controls.addEventListener('start', this.onControlStart);
    controls.addEventListener('end', this.onControlEnd);
    const canvas = piano.renderer.domElement;
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('wheel', this.onWheel, { passive: true });

    this.setSong(player.song);
    this.lastPlayerSong = player.song;
    // Đặt ngay vào vị trí ban đầu (không lò xo) để khỏi bay từ gốc toạ độ vào.
    this.snap();
  }

  // ------------------------------------------------------------------ API

  get mode(): CameraMode {
    return this._mode;
  }

  get preset(): ViewPreset {
    return this._preset;
  }

  get locked(): boolean {
    return this._locked;
  }

  /** Khoá: tắt xoay / kéo / zoom của OrbitControls (bấm phím đàn vẫn bình thường) và bỏ qua lăn chuột. */
  setLocked(locked: boolean): void {
    if (locked === this._locked) return;
    this._locked = locked;
    const c = this.piano.controls;
    c.enableRotate = !locked;
    c.enablePan = !locked;
    c.enableZoom = !locked;
    if (locked) {
      this.dragArmed = false;
      this.animating = false;
    }
    this.notify();
  }

  get viewRange(): [number, number] {
    return this._viewRange;
  }

  get debug(): CameraRigDebug {
    const g = this.goal ?? this.computeGoal(this.targetRange);
    return {
      mode: this._mode,
      preset: this._preset,
      notes: this.notes,
      lookahead: this.lookahead,
      desired: this.desired,
      target: [this.targetRange[0], this.targetRange[1]],
      view: [this._viewRange[0], this._viewRange[1]],
      decision: this.decision,
      shrinkTimer: this.hyst.shrinkTimer,
      smoothTime: this.smoothTime,
      animating: this.animating,
      goal: { target: g.target, distance: Math.exp(g.logDist), azimuth: g.azimuth, elevation: g.elevation },
    };
  }

  setMode(mode: CameraMode): void {
    if (mode === this._mode) return;
    this._mode = mode;
    this.smoothTime = SMOOTH.preset;
    this.animating = false;
    if (mode === 'follow') {
      // Căn ngay theo note sắp tới (không chờ hysteresis); không có gì thì giữ khung đang thấy.
      this.computeFollowNotes();
      this.hyst = { frame: this.desired ?? clampRange(this._viewRange), shrinkTimer: 0 };
    }
    if (mode === 'free') this.piano.setFocusRange(null);
    this.notify();
  }

  setPreset(preset: ViewPreset): void {
    if (preset === this._preset) return;
    this._preset = preset;
    this.smoothTime = SMOOTH.preset;
    if (this._mode === 'free') {
      // Giữ vùng đang nhìn, chỉ đổi góc.
      this.targetRange = clampRange(this._viewRange);
      this.focusMargin = FIT_MARGIN;
      this.animating = true;
    }
    this.notify();
  }

  focusRange(lo: number, hi: number): void {
    if (this._mode !== 'free') {
      this._mode = 'free';
      this.piano.setFocusRange(null);
      this.notify();
    }
    let a = Math.round(Math.min(lo, hi));
    let b = Math.round(Math.max(lo, hi));
    const missing = FOCUS_MIN_SPAN - (b - a);
    if (missing > 0) {
      a -= Math.floor(missing / 2);
      b += Math.ceil(missing / 2);
    }
    if (a < FIRST_KEY) [a, b] = [FIRST_KEY, b + FIRST_KEY - a];
    if (b > LAST_KEY) [a, b] = [a - (b - LAST_KEY), LAST_KEY];
    this.targetRange = clampRange([a, b]);
    this.focusMargin = FOCUS_MARGIN;
    this.smoothTime = SMOOTH.focus;
    this.animating = true;
  }

  /**
   * Khai báo phần canvas bị UI che (px CSS, vd. thanh điều khiển + minimap ở dưới). Camera căn khung
   * trong phần còn lại và viewRange chỉ tính phím nhìn thấy ở đó. Gọi lại khi UI đổi kích thước.
   */
  setViewInsets(insets: ViewInsets): void {
    this.insets = { top: 0, bottom: 0, left: 0, right: 0, ...insets };
  }

  /**
   * Bảng nốt rơi đang mở cùng đàn 3D (null = không): ở follow/song camera nhìn từ trên xuống, căn sao cho phím 3D
   * thẳng hàng với làn nốt rơi. Vừa mở nốt rơi khi đang tự xoay (free) → về follow để khớp luôn. Gọi lại khi bố cục đổi.
   */
  setFallingStrip(strip: FallingStrip | null): void {
    const opened = strip !== null && this.strip === null;
    this.strip = strip;
    if (opened && this._mode === 'free') this.setMode('follow');
  }

  /** Bàn tay ảo đang hiện → khung hình chừa thêm chỗ cho bàn tay (cao hơn phím, nhô ra trước, rộng hơn dải note). */
  setHandsMargin(on: boolean): void {
    this.handsMargin = on;
  }

  /** Báo bài mới (hoặc null). Gọi sau player.load(); rig cũng tự nhận ra khi player.song đổi. */
  setSong(song: Song | null): void {
    this.song = song;
    let max = 0;
    for (const n of song?.notes ?? []) max = Math.max(max, n.end - n.start);
    this.maxDuration = max;
    this.lastTime = null;
    if (!song) return; // không có bài → giữ khung hiện tại
    this.computeFollowNotes();
    this.hyst = { frame: this.desired ?? songFrameRange(song), shrinkTimer: 0 };
    this.smoothTime = SMOOTH.song;
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  dispose(): void {
    this.unsubscribeFrame();
    const controls = this.piano.controls;
    controls.removeEventListener('start', this.onControlStart);
    controls.removeEventListener('end', this.onControlEnd);
    const canvas = this.piano.renderer.domElement;
    canvas.removeEventListener('pointermove', this.onPointerMove);
    canvas.removeEventListener('wheel', this.onWheel);
    this.piano.setFocusRange(null);
    this.piano.controls.minDistance = this.minDistance;
    this.piano.controls.maxDistance = this.maxDistance;
    this.piano.camera.fov = this.baseFov;
    this.piano.camera.updateProjectionMatrix();
    this.piano.autoFrame = true;
    this.listeners.clear();
  }

  // ------------------------------------------------------------------ mỗi frame

  private update(dt: number): void {
    if (this.player.song !== this.lastPlayerSong) {
      this.lastPlayerSong = this.player.song;
      if (this.player.song !== this.song) this.setSong(this.player.song);
    }

    this.stepFov(dt);
    const stripGoal = this._mode !== 'free' ? this.computeStripGoal() : null;
    if (!!stripGoal !== this.stripActive) {
      this.stripActive = !!stripGoal;
      this.stripTime = 0;
      if (!stripGoal) {
        this.piano.controls.minDistance = this.minDistance;
        this.piano.controls.maxDistance = this.maxDistance;
      }
      this.smoothTime = SMOOTH.preset;
      // Ra khỏi chế độ khớp: follow căn lại ngay theo note sắp tới.
      if (!stripGoal && this._mode === 'follow') this.lastTime = null;
    }
    if (stripGoal) {
      this.goal = stripGoal.goal;
      const d = Math.exp(stripGoal.goal.logDist);
      this.piano.controls.minDistance = Math.min(this.minDistance, d * 0.5);
      this.piano.controls.maxDistance = Math.max(this.maxDistance, d * 2);
      this.targetRange = stripGoal.range;
      this.syncFromCamera();
      this.stepTowards(this.goal, dt);
      // Khung nốt rơi có thể trượt liên tục (phóng to, tự theo nốt) nên không chờ "đứng yên": hết lúc bay vào là bám ngay.
      this.stripTime += dt;
      if (this.smoothTime > STRIP_SMOOTH && (this.stripTime > STRIP_ENTER || this.settled(this.goal))) this.smoothTime = STRIP_SMOOTH;
      this.piano.setFocusRange(this.targetRange);
      this.updateViewRange();
      return;
    }

    if (this._mode === 'follow') this.updateFollow(dt);
    else if (this._mode === 'song') {
      if (this.song) {
        const r = songFrameRange(this.song);
        if (r[0] !== this.targetRange[0] || r[1] !== this.targetRange[1]) this.smoothTime = SMOOTH.song;
        this.targetRange = r;
      }
      this.focusMargin = FIT_MARGIN;
    }

    const drive = this._mode !== 'free' || this.animating;
    if (drive) {
      this.goal = this.computeGoal(this.targetRange);
      this.syncFromCamera();
      this.stepTowards(this.goal, dt);
      if (this._mode === 'free' && this.settled(this.goal)) this.animating = false;
    }
    this.piano.setFocusRange(this._mode === 'free' ? null : this.targetRange);
    this.updateViewRange();
  }

  private updateFollow(dt: number): void {
    const t = this.player.time;
    // Tua (hoặc quay vòng loop) → căn khung lại ngay theo vị trí mới.
    const expected = this.lastTime === null ? t : this.lastTime + dt * this.player.rate;
    const jumped = this.lastTime === null || Math.abs(t - expected) > SEEK_JUMP;
    this.lastTime = t;

    this.computeFollowNotes();
    if (jumped && this.desired) {
      this.hyst = { frame: this.desired, shrinkTimer: 0 };
      this.decision = 'expand';
    } else {
      this.decision = decideFrame(this.hyst, this.notes, this.desired, dt, DEFAULT_HYSTERESIS);
    }
    if (this.decision === 'expand') this.smoothTime = SMOOTH.expand;
    else if (this.decision === 'shrink') this.smoothTime = SMOOTH.shrink;
    this.targetRange = this.hyst.frame;
    this.focusMargin = FIT_MARGIN;
  }

  /** Dải note trong 2 cửa sổ nhìn trước → notes (gần), lookahead (xa), desired. */
  private computeFollowNotes(): void {
    if (!this.song) {
      this.notes = this.lookahead = this.desired = null;
      return;
    }
    const rate = this.player.rate;
    this.notes = this.windowRange(Math.max(NEAR_WINDOW.min, NEAR_WINDOW.wall * rate));
    this.lookahead = this.windowRange(Math.max(FAR_WINDOW.min, FAR_WINDOW.wall * rate));
    this.desired = chooseDesired(this.notes, this.lookahead, MAX_LOOKAHEAD_SPAN, DEFAULT_FRAME, DEFAULT_HYSTERESIS);
  }

  /** upcomingRange từ vị trí hiện tại; có loop A–B thì phần vượt quá B tính tiếp từ A. */
  private windowRange(window: number): Range | null {
    const notes = this.song!.notes;
    const t = this.player.time;
    const loop = this.player.loop;
    if (loop && t < loop[1] && t + window > loop[1]) {
      const head = upcomingRange(notes, t, loop[1] - t, this.maxDuration);
      return unionRange(head, upcomingRange(notes, loop[0], t + window - loop[1], this.maxDuration));
    }
    return upcomingRange(notes, t, window, this.maxDuration);
  }

  /** Mục tiêu camera cho dải phím theo góc đặt sẵn: điểm nhìn ở giữa dải, khoảng cách vừa khít. */
  private computeGoal(range: Range): Goal {
    const { azimuth, elevation } = PRESETS[this._preset];
    const [x0, x1] = rangeExtentX(range[0], range[1]);
    const target: Vec3 = [(x0 + x1) / 2, TARGET_Y, TARGET_Z];
    const y = KEY_TOP_Y;
    const points: Vec3[] = [
      [x0, y, 0],
      [x1, y, 0],
      [x0, y, -KEY_DEPTH],
      [x1, y, -KEY_DEPTH],
    ];
    if (this.handsMargin) {
      // Thể tích bàn tay ảo: mu bàn tay cao hơn mặt phím, cổ tay nhô ra trước mép phím,
      // ngón cái / ngón út có thể vượt ra ngoài dải note nửa bàn tay.
      const hx0 = x0 - HAND_PAD_X;
      const hx1 = x1 + HAND_PAD_X;
      points.push([hx0, WRIST.y, WRIST.z], [hx1, WRIST.y, WRIST.z], [hx0, KNUCKLES.y, KNUCKLES.z], [hx1, KNUCKLES.y, KNUCKLES.z]);
    }
    const cam = this.piano.camera;
    const fit = fitView(points, target, azimuth, elevation, cam.fov, cam.aspect, this.focusMargin, this.ndcWindow());
    const o = fit.offset;
    return { target: [target[0] + o[0], target[1] + o[1], target[2] + o[2]], logDist: Math.log(fit.distance), azimuth, elevation };
  }

  /** Góc nhìn hẹp khi (sắp) khớp nốt rơi, về gốc khi thôi; mục tiêu camera tính theo góc hiện tại nên vẫn khớp lúc đang đổi. */
  private stepFov(dt: number): void {
    const want = this._mode !== 'free' && this.strip && this.song?.notes.length ? STRIP_FOV : this.baseFov;
    const s = this.fov;
    if (s.value === want && s.velocity === 0) return;
    stepSpring(s, want, FOV_SMOOTH, dt);
    if (Math.abs(s.value - want) < 0.01 && Math.abs(s.velocity) < 0.05) {
      s.value = want;
      s.velocity = 0;
    }
    const cam = this.piano.camera;
    cam.fov = s.value;
    cam.updateProjectionMatrix();
  }

  /**
   * Mục tiêu camera khi khớp nốt rơi: nhìn (gần như) thẳng xuống mặt phím, nên mặt phím chiếu lên màn hình theo một
   * tỉ lệ đều. Chọn khoảng cách để bề rộng dải phím của bảng nốt rơi bằng đúng bề rộng dải 2D trên màn hình, dịch ngang
   * cho hai mép trùng nhau, dịch dọc cho mép sau phím nằm ngay dưới bảng (phần trước phím có thể bị dock che khi màn thấp).
   */
  private computeStripGoal(): { goal: Goal; range: Range } | null {
    const strip = this.strip;
    if (!strip || !this.song || this.song.notes.length === 0) return null;
    const el = this.piano.renderer.domElement;
    const w = el.clientWidth;
    const h = el.clientHeight;
    const px = strip.right - strip.left;
    if (w === 0 || h === 0 || px < 40) return null;
    const range = fallingRange(this.song.range);
    const [x0, x1] = strip.extent?.() ?? cellExtentX(range[0], range[1]);
    const perPx = (x1 - x0) / px; // m trên mặt phím ứng với 1 px màn hình
    const tanV = Math.tan((this.piano.camera.fov * Math.PI) / 360);
    const distance = (perPx * h) / (2 * tanV);
    // Tâm màn hình ứng với điểm nào trên mặt phím (màn hình: phải = +x, xuống = +z).
    const cx = (x0 + x1) / 2 - ((strip.left + strip.right) / 2 - w / 2) * perPx;
    const cz = -KEY_DEPTH - (strip.top - h / 2) * perPx;
    const goal: Goal = { target: [cx, KEY_TOP_Y, cz], logDist: Math.log(distance), azimuth: 0, elevation: STRIP_ELEVATION };
    return { goal, range };
  }

  /**
   * Vùng NDC không bị UI che. UI che quá MAX_COVER một chiều (vd. điện thoại dọc: bảng nhạc + dock) → thu
   * nhỏ insets chiều đó theo tỉ lệ, chừa tối thiểu (1 − MAX_COVER) canvas: đàn bị che một phần còn hơn bỏ
   * hẳn insets (khi đó đàn căn giữa cả màn hình và rơi xuống dưới dock).
   */
  private ndcWindow(): NdcWindow {
    const el = this.piano.renderer.domElement;
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (w === 0 || h === 0) return FULL_WINDOW;
    const fit = (a: number, b: number, size: number): [number, number] => {
      const k = Math.min(1, (size * MAX_COVER) / Math.max(1e-6, a + b));
      return [a * k, b * k];
    };
    const [top, bottom] = fit(this.insets.top, this.insets.bottom, h);
    const [left, right] = fit(this.insets.left, this.insets.right, w);
    return { left: -1 + (2 * left) / w, right: 1 - (2 * right) / w, bottom: -1 + (2 * bottom) / h, top: 1 - (2 * top) / h };
  }

  private stepTowards(goal: Goal, dt: number): void {
    const s = this.springs;
    const st = this.smoothTime;
    stepSpring(s.tx, goal.target[0], st, dt);
    stepSpring(s.ty, goal.target[1], st, dt);
    stepSpring(s.tz, goal.target[2], st, dt);
    stepSpring(s.logDist, goal.logDist, st, dt);
    stepSpring(s.azimuth, goal.azimuth, st, dt);
    stepSpring(s.elevation, goal.elevation, st, dt);
    this.apply();
  }

  /** Nhảy thẳng tới mục tiêu (lúc khởi tạo). */
  private snap(): void {
    if (this._mode === 'follow') this.targetRange = this.hyst.frame;
    const g = this.computeGoal(this.targetRange);
    this.goal = g;
    const s = this.springs;
    const set = (sp: Spring, v: number) => {
      sp.value = v;
      sp.velocity = 0;
    };
    set(s.tx, g.target[0]);
    set(s.ty, g.target[1]);
    set(s.tz, g.target[2]);
    set(s.logDist, g.logDist);
    set(s.azimuth, g.azimuth);
    set(s.elevation, g.elevation);
    this.apply();
    this.updateViewRange();
  }

  private apply(): void {
    const s = this.springs;
    const target: Vec3 = [s.tx.value, s.ty.value, s.tz.value];
    const [px, py, pz] = orbitPosition(target, Math.exp(s.logDist.value), s.azimuth.value, s.elevation.value);
    const cam = this.piano.camera;
    const controls = this.piano.controls;
    controls.target.set(target[0], target[1], target[2]);
    cam.position.set(px, py, pz);
    cam.lookAt(controls.target);
    cam.updateMatrixWorld();
    if (this.lastSet) {
      this.lastSet.pos.copy(cam.position);
      this.lastSet.target.copy(controls.target);
    } else {
      this.lastSet = { pos: cam.position.clone(), target: controls.target.clone() };
    }
  }

  /** Camera bị dời từ bên ngoài (người dùng xoay ở free, frameKeys...) → lấy trạng thái lò xo từ camera. */
  private syncFromCamera(): void {
    const cam = this.piano.camera;
    const target = this.piano.controls.target;
    const last = this.lastSet;
    if (last && last.pos.distanceToSquared(cam.position) < 1e-10 && last.target.distanceToSquared(target) < 1e-10) {
      return;
    }
    const s = this.springs;
    const off = cam.position.clone().sub(target);
    const dist = Math.max(1e-4, off.length());
    const elevation = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(off.y / dist, -1, 1)));
    let azimuth = THREE.MathUtils.radToDeg(Math.atan2(off.x, off.z));
    // Chọn cách biểu diễn góc gần mục tiêu nhất để không quay vòng đường xa.
    const goalAz = this.goal?.azimuth ?? 0;
    azimuth = goalAz + (((((azimuth - goalAz) % 360) + 540) % 360) - 180);
    const set = (sp: Spring, v: number) => {
      sp.value = v;
      sp.velocity = 0;
    };
    set(s.tx, target.x);
    set(s.ty, target.y);
    set(s.tz, target.z);
    set(s.logDist, Math.log(dist));
    set(s.azimuth, azimuth);
    set(s.elevation, elevation);
  }

  private settled(goal: Goal): boolean {
    const s = this.springs;
    const near = (sp: Spring, v: number, eps: number) => Math.abs(sp.value - v) < eps && Math.abs(sp.velocity) < eps * 4;
    return (
      near(s.tx, goal.target[0], 1e-4) &&
      near(s.ty, goal.target[1], 1e-4) &&
      near(s.tz, goal.target[2], 1e-4) &&
      near(s.logDist, goal.logDist, 1e-3) &&
      near(s.azimuth, goal.azimuth, 0.02) &&
      near(s.elevation, goal.elevation, 0.02)
    );
  }

  /**
   * Phím nào đang trong khung: chiếu tâm từng phím (ngay sau mép trước, ngang mặt phím) lên màn hình,
   * lấy phím thấp/cao nhất lọt vùng không bị UI che. Không phím nào lọt → giữ giá trị cũ.
   */
  private updateViewRange(): void {
    const cam = this.piano.camera;
    cam.updateMatrixWorld();
    const p = this.projected;
    const win = this.ndcWindow();
    let lo = Infinity;
    let hi = -Infinity;
    for (let m = FIRST_KEY; m <= LAST_KEY; m++) {
      p.set(keyCenterX(m), KEY_TOP_Y, VIEW_Z).applyMatrix4(cam.matrixWorldInverse);
      if (p.z >= -cam.near) continue; // sau camera
      p.applyMatrix4(cam.projectionMatrix);
      if (p.x < win.left || p.x > win.right || p.y < win.bottom || p.y > win.top) continue;
      if (m < lo) lo = m;
      if (m > hi) hi = m;
    }
    if (lo <= hi && (lo !== this._viewRange[0] || hi !== this._viewRange[1])) this._viewRange = [lo, hi];
  }

  // ------------------------------------------------------------------ người dùng tự xoay camera

  /** OrbitControls chỉ phát 'start' khi bấm ra ngoài phím (PianoScene tắt controls khi bấm trúng phím). */
  private onControlStart = (): void => {
    this.dragArmed = true;
    this.dragPx = 0;
  };

  private onControlEnd = (): void => {
    this.dragArmed = false;
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.dragArmed || e.buttons === 0) return;
    this.dragPx += Math.abs(e.movementX) + Math.abs(e.movementY);
    if (this.dragPx > DRAG_TAKEOVER_PX) this.takeOver();
  };

  private onWheel = (): void => {
    const c = this.piano.controls;
    if (c.enabled && c.enableZoom) this.takeOver();
  };

  /** Người dùng tự điều khiển: follow/song → free; huỷ hiệu ứng đang chạy. */
  private takeOver(): void {
    this.dragArmed = false;
    this.animating = false;
    if (this._mode !== 'free') this.setMode('free');
  }

  private notify(): void {
    for (const cb of this.listeners) cb();
  }
}

function spring(value: number): Spring {
  return { value, velocity: 0 };
}

function clampRange(r: Range): Range {
  const lo = Math.max(FIRST_KEY, Math.min(LAST_KEY, Math.round(r[0])));
  const hi = Math.max(lo, Math.min(LAST_KEY, Math.round(r[1])));
  return [lo, hi];
}
