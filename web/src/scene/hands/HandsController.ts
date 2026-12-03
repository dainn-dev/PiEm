// Bàn tay ảo bấm theo bài: tải hands.glb, vật liệu "tay ma" 2 pass, đặt cổ tay + IK từng ngón.
//
// Mỗi frame (addLateFrameListener: SAU khi PianoScene animate phím, nên đọc được độ lún của phím
// ở chính frame này → đầu ngón và mặt phím đi cùng nhau, không trễ 1 frame):
// 1. Với từng ngón: tra note hiện tại/kế tiếp của ngón (theo player.time, không giữ trạng thái →
//    tua/lặp/dừng đều đúng) → đích của tâm đầu ngón trong thế giới:
//      - đang bấm: điểm bấm trên mặt phím (theo độ lún hiện tại) + bán kính đầu ngón;
//      - sắp bấm (ANTICIPATION trước note-on): bay tới trên phím rồi hạ xuống chạm mặt phím đúng lúc note-on;
//      - vừa nhả: nhấc lên LIFT theo phím, một lúc sau về tư thế nghỉ (theo bàn tay);
//      - nghỉ: lơ lửng trên phím trắng ở "khe" tự nhiên của ngón.
// 2. Cổ tay: x = trung bình có trọng số của vị trí tay mong muốn cho note đang kêu + sắp tới
//    (LOOKAHEAD), làm mượt bằng lò xo tới hạn, rồi kẹp vào khoảng mà mọi ngón đang/sắp bấm vẫn
//    với tới (tầm dạng/khép từng ngón). Độ sâu z theo vị trí bấm (phím đen → tay tiến vào); cao cố định.
// 3. IK giải tích từng ngón (fingerIK.ts) trong không gian bàn tay, rồi quay từng xương từ khung
//    nghỉ sang khung mới (không phụ thuộc quy ước trục xương của file GLB).

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { PlaybackEngine } from '../../audio/types';
import type { Hand, Song } from '../../core/song';
import type { PianoScene } from '../PianoScene';
import { HAND_COLOR } from '../PlaybackVisualizer';
import { onAppearanceChange } from '../../appearance';
import { solveFinger, newSolution, type FingerChainSpec, type FingerSolution } from './fingerIK';
import { buildTimeline, upperBound, type FingerTimeline, type HandNote } from './fingering';
import { LiveFingering } from './liveFingering';
import {
  HAND_COLOR_ORDER,
  HAND_DEPTH_ORDER,
  HAND_LABEL_ORDER,
  addFingerAttributes,
  createFingerLabelTextures,
  createGhostMaterials,
  type GhostMaterials,
} from './ghostMaterial';

const HANDS_URL = '/models/hands.glb';

// ------------------------------------------------------------------ tham số (m, giây thật)

/** Ngón tới trên phím trước note-on bao lâu (giây thật, nhân rate ra giây trong bài). */
const ANTICIPATION = 0.11;
/** Thời gian nhấc ngón sau khi nhả. */
const RELEASE_TIME = 0.09;
/** Ngón nhả xong chờ bao lâu rồi mới về tư thế nghỉ, và thời gian chuyển. */
const IDLE_DELAY = 0.3;
const IDLE_BLEND = 0.35;
/** Cửa sổ nhìn trước để đặt cổ tay. */
const LOOKAHEAD = 0.5;
/** Thời gian lò xo cổ tay (giây thật). */
const WRIST_SMOOTH = 0.11;
/** Nhảy vị trí phát quá mức này (giây trong bài) so với dự kiến → coi là tua, đặt lại ngay. */
const SEEK_JUMP = 0.2;
/**
 * Chế độ theo phím người chơi: không biết trước note nên không có pha "bay tới trước note-on"; đầu
 * ngón đi theo lò xo ngắn (nhấc lên khi di chuyển ngang) và cổ tay theo lò xo nhanh hơn thay vì nhảy.
 */
const LIVE_FINGER_SMOOTH = 0.045;
const LIVE_WRIST_SMOOTH = 0.07;
/** Chuyển qua lại giữa theo bài / theo phím: đầu ngón đi mượt trong khoảng này (giây thật). */
const MODE_BLEND = 0.3;

/** Ngón nhấc cao hơn mặt phím khi không bấm. */
const LIFT = 0.014;
const IDLE_LIFT = 0.016;
/** Mặt phím đen (y) và mép trước phím đen (z), khớp build_piano.py. */
const BLACK_TOP = 0.0345;
const BLACK_FRONT_Z = -0.055;
/** Tư thế nghỉ: [ψ (về phía ngón út), θ1, θ2] (rad) theo ngón 1..5. */
const IDLE_POSE: [number, number, number][] = [
  [0.1, -0.45, 0.35],
  [0.04, -0.28, 0.95],
  [0, -0.28, 0.95],
  [-0.04, -0.26, 0.95],
  [-0.08, -0.2, 0.85],
];
/** Mặt phím trắng (y) và mép trước phím (z = 0), khớp build_piano.py. */
const WHITE_TOP = 0.022;
/** Cổ tay: độ cao cố định. */
const WRIST_Y = 0.068;
/** Tỉ lệ tầm với dễ chịu (khoảng cách gốc ngón → đầu ngón / tầm với tối đa) và giới hạn. */
const COMFORT_REACH = 0.68;
/** Ngón cái gần như duỗi khi bấm (không quặp như ngón khác). */
const THUMB_COMFORT_REACH = 0.92;
const MAX_REACH = 0.97;
const MIN_REACH = 0.42;

/** Điểm bấm: khoảng cách từ mép trước mặt phím (m) theo ngón 1..5. */
const PRESS_WHITE = [0.018, 0.05, 0.05, 0.048, 0.04];
/**
 * Phím trắng bấm được trong khoảng độ sâu này (từ mép trước, m; sâu hơn là vùng phím đen).
 * Mặc định bấm ở PRESS_WHITE; khi tay phải tiến vào (vd. ngón khác bấm phím đen) hoặc lùi ra (hợp
 * âm rộng), điểm bấm phím trắng dời theo chỗ ngón với tới thoải mái.
 */
const WHITE_DEPTH: [number, number] = [0.012, 0.05];
const PRESS_BLACK = [0.006, 0.012, 0.012, 0.012, 0.01];

/** Tầm dạng/khép dùng để đặt cổ tay = tỉ lệ này × tầm đo được bằng IK lúc nạp (calibrateLateral). */
const LATERAL_SAFETY = 0.85;
/** Khe ngón cái: cách khe ngón trỏ chừng 1 phím trắng về phía ngoài. */
const THUMB_SLOT_GAP = 0.025;
/** Khe tự nhiên ngón 2–5 = vị trí khớp gốc × hệ số này (ngón dang nhẹ ra cho vừa bước phím). */
const SLOT_SPREAD = 1.12;

/** Giới hạn khớp (rad). Ngón 2–5: θ1 = khớp gốc (MCP), θ2 = khớp giữa (PIP), khớp cuối = K·θ2. */
const FINGER_LIMITS = { theta1: [-0.35, 1.45] as [number, number], theta2: [0.08, 1.75] as [number, number], k: 0.7 };
/** Ngón cái: θ1 = gốc ngón cái (CMC), θ2 = MCP, khớp IP = K·θ2; ψ rộng hơn (ngón cái đi ngang). */
const THUMB_LIMITS = { theta1: [-1.2, 0.9] as [number, number], theta2: [0.05, 1.0] as [number, number], k: 0.6 };
/** Giới hạn xoay mặt phẳng ngón (rad, dương = về phía ngón út). */
const YAW: [number, number][] = [
  [-1.1, 1.45], // ngón cái: dang rộng ra ngoài, luồn sâu dưới bàn tay
  [-0.9, 0.45],
  [-0.5, 0.5],
  [-0.45, 0.7],
  [-0.4, 1.0],
];
/** Mặt phẳng gập ngón cái: tỉ lệ pha hướng "xuống" (0 = gập ngang lòng bàn tay như lúc nghỉ). */
const THUMB_DOWN = 0.62;

const FINGER_NAMES = ['thumb', 'index', 'middle', 'ring', 'pinky'] as const;
const CHAINS: string[][] = [
  ['thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'],
  ...(['index', 'middle', 'ring', 'pinky'] as const).map((f) => [
    `${f}-finger-phalanx-proximal`,
    `${f}-finger-phalanx-intermediate`,
    `${f}-finger-phalanx-distal`,
    `${f}-finger-tip`,
  ]),
];

const BLACK_PCS = new Set([1, 3, 6, 8, 10]);
const isBlack = (midi: number) => BLACK_PCS.has(midi % 12);
const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
const smoothstep = (x: number) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};
const retriggerGap = (n: HandNote) => Math.min(0.04, (n.end - n.start) * 0.25);

// ------------------------------------------------------------------ kiểu nội bộ

type FingerState = 'idle' | 'approach' | 'press' | 'release';

interface FingerRig {
  index: number; // 0 = ngón cái
  bones: [THREE.Bone, THREE.Bone, THREE.Bone];
  tip: THREE.Bone;
  /** Hướng nghỉ của khung cha (không gian tay) của bones[0] — không đổi vì cha không bị IK động tới. */
  parentRest: THREE.Quaternion;
  rest: THREE.Quaternion[]; // hướng nghỉ (không gian tay) của 3 xương
  restDir: THREE.Vector3[]; // hướng đốt lúc nghỉ
  restAxis: THREE.Vector3; // trục gập lúc nghỉ (ψ = 0)
  base: THREE.Vector3; // gốc chuỗi (không gian tay)
  spec: FingerChainSpec;
  reach: number;
  radius: number;
  /** Khe tự nhiên: x (không gian tay) của đầu ngón khi tay đặt thẳng. */
  slotX: number;
  sol: FingerSolution;
  // trạng thái frame hiện tại
  state: FingerState;
  midi: number | null;
  target: THREE.Vector3; // tâm đầu ngón (thế giới)
  glow: number;
  label: THREE.Sprite;
  /** Độ sâu điểm bấm phím trắng ở frame này (m từ mép trước), theo vị trí cổ tay. */
  whiteDepth: number;
  /** Tâm đầu ngón ở tư thế nghỉ (không gian tay). */
  idle: THREE.Vector3;
  /** Tầm lệch đầu ngón so với khe (m, dương = về phía ngón út) mà IK còn với tới, đã nhân hệ số an toàn. */
  lateral: [number, number];
  /** Mặt phím mà đầu ngón đang chạm/sắp chạm (y thế giới), null khi nghỉ. */
  surfaceY: number | null;
  /** Đỉnh lưới thuộc đầu ngón (để chống xuyên phím). */
  tipVerts: number[];
  /** Lò xo đầu ngón (chế độ theo phím / lúc chuyển chế độ); ngoài lúc đó bám theo đích. */
  smooth: [Spring, Spring, Spring];
}

interface Spring {
  x: number;
  v: number;
}

interface HandRig {
  hand: Hand;
  /** +1 tay phải (ngón út ở +X), −1 tay trái. */
  side: number;
  root: THREE.Object3D;
  meshes: THREE.SkinnedMesh[];
  mats: GhostMaterials;
  fingers: FingerRig[];
  wristX: Spring;
  wristZ: Spring;
  /** Vị trí cổ tay đích gần nhất (giữ nguyên khi không có note). */
  goalX: number;
  goalZ: number;
  /** Khoảng cổ tay bắt buộc theo x, z (để mọi ngón đang/sắp bấm với tới). */
  mustX: [number, number];
  mustZ: [number, number];
  /** Đã đặt vị trí ban đầu theo phím (cần piano.glb đã nạp). */
  homed: boolean;
}

export interface HandsFingerDebug {
  finger: number; // 1..5
  state: FingerState;
  midi: number | null;
  /** Điểm bấm trên mặt phím (thế giới) khi state = press, else null. */
  pressPoint: [number, number, number] | null;
  /** Điểm chạm của đầu ngón (tâm đầu ngón − bán kính theo phương thẳng đứng), đọc từ xương sau FK. */
  contact: [number, number, number];
  /** Sai lệch IK (m). */
  ikError: number;
  angles: [number, number, number]; // yaw, θ1, θ2
}

export interface HandsDebug {
  loaded: boolean;
  visible: boolean;
  /** Đang theo phím người chơi (true) hay theo bài (false). */
  live: boolean;
  notes: number;
  fallbackFingers: number;
  hands: Record<Hand, { wrist: [number, number, number]; fingers: HandsFingerDebug[] } | null>;
}

const _inv = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _d = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _mr = new THREE.Matrix4();
const _mn = new THREE.Matrix4();
const _tmp = new THREE.Vector3();
const _v = new THREE.Vector3();

/** Quaternion quay khung (d0, a0) sang khung (d, a): d là trục chính, a chỉ định xoắn. */
function frameRotation(d0: THREE.Vector3, a0: THREE.Vector3, d: THREE.Vector3, a: THREE.Vector3, out: THREE.Quaternion) {
  const basis = (dir: THREE.Vector3, ax: THREE.Vector3, m: THREE.Matrix4) => {
    _b.copy(ax).addScaledVector(dir, -ax.dot(dir)).normalize();
    _tmp.crossVectors(dir, _b);
    m.makeBasis(dir, _b, _tmp);
  };
  basis(d0, a0, _mr);
  basis(d, a, _mn);
  _mn.multiply(_mr.transpose());
  return out.setFromRotationMatrix(_mn);
}

function springStep(s: Spring, goal: number, smooth: number, dt: number) {
  const w = 2 / smooth;
  const x = w * dt;
  const e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = s.x - goal;
  const temp = (s.v + w * change) * dt;
  s.v = (s.v - w * temp) * e;
  s.x = goal + (change + temp) * e;
}

/** Tâm đầu ngón (không gian tay) khi chuỗi ngón ở góc [ψ về phía ngón út, θ1, θ2]. */
function idlePoint(spec: FingerChainSpec, base: THREE.Vector3, pose: [number, number, number], side: number): THREE.Vector3 {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -side * pose[0]);
  const e1 = spec.e1.clone().applyQuaternion(q);
  const e2 = spec.e2.clone().applyQuaternion(q);
  const [l1, l2, l3] = spec.lengths;
  const t1 = pose[1];
  const t2 = pose[1] + pose[2];
  const t3 = t2 + spec.k * pose[2];
  const p = base.clone();
  for (const [l, t] of [[l1, t1], [l2, t2], [l3, t3]]) p.addScaledVector(e1, l * Math.cos(t)).addScaledVector(e2, l * Math.sin(t));
  return p;
}

/**
 * Gộp khoảng cứng [h0, h1] và mềm [s0, s1]: ưu tiên giao của cả hai; giao rỗng thì chỉ giữ khoảng
 * cứng; khoảng cứng tự mâu thuẫn (h0 > h1) thì lấy điểm giữa.
 */
function mergeRange(h0: number, h1: number, s0: number, s1: number): [number, number] {
  if (h0 > h1) {
    const m = (h0 + h1) / 2;
    return [m, m];
  }
  const a = Math.max(h0, s0);
  const b = Math.min(h1, s1);
  if (a <= b) return [a, b];
  return [h0, h1];
}

/** Tên node gốc: GLTFLoader đổi tên trùng thành "<tên>_1"… */
/** Đồng hồ thật (giây) cho chế độ theo phím. */
const now = () => performance.now() / 1000;

const baseName = (o: THREE.Object3D): string => (o.userData.name as string | undefined) ?? o.name.replace(/_\d+$/, '');

export class HandsController {
  /** Hiện số ngón trên đầu ngón đang bấm. */
  showFingerNumbers = true;
  readonly ready: Promise<void>;

  private group = new THREE.Group();
  private hands: Partial<Record<Hand, HandRig>> = {};
  private timeline: FingerTimeline | null = null;
  private song: Song | null = null;
  private visible = true;
  private disposed = false;
  private labelTextures: THREE.CanvasTexture[] = [];
  private lastTime: number | null = null;
  private nearNotes: HandNote[] = [];
  private unsubscribe: () => void;
  /** Tay ảo theo phím người chơi khi không phát bài. */
  followInput = true;
  /** true → giữ tay theo bài dù đang dừng (vd. chế độ Chờ đang đợi người chơi bấm nhóm nốt). */
  songGuide: (() => boolean) | null = null;
  private live = new LiveFingering();
  /** Đang hiển thị theo phím người chơi. */
  private liveOn = false;
  /** Có bài nhưng đang dừng và người chơi đã bấm phím → theo phím tới khi phát/tua. */
  private liveArmed = false;
  private switchAt = -Infinity;

  constructor(
    private piano: PianoScene,
    private player: PlaybackEngine,
  ) {
    this.group.name = 'Hands';
    piano.scene.add(this.group);
    const offFrame = piano.addLateFrameListener((dt) => this.update(dt));
    // Đổi màu tay trong Cài đặt → nhuộm lại bàn tay ảo.
    const offColor = onAppearanceChange(() => {
      for (const hand of ['L', 'R'] as const) this.hands[hand]?.mats.setTint(HAND_COLOR[hand]);
    });
    this.unsubscribe = () => {
      offFrame();
      offColor();
    };
    this.ready = this.load();
  }

  // ------------------------------------------------------------------ API

  setSong(song: Song | null): void {
    this.song = song;
    this.timeline = song ? buildTimeline(song) : null;
    // Bài mới (hoặc bản có ngón của cùng bài): hiện tay theo bài cho tới khi người chơi bấm phím.
    this.liveArmed = false;
    this.lastTime = null; // đặt lại lò xo ở frame sau
  }

  /** Phím người chơi (mọi nguồn) — cho chế độ tay theo phím. */
  inputDown(midi: number): void {
    this.live.down(midi, now());
    if (!this.player.playing && !this.songGuide?.()) this.liveArmed = true;
  }

  inputUp(midi: number): void {
    this.live.up(midi, now());
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.group.visible = v;
  }

  get debug(): HandsDebug {
    const hands: HandsDebug['hands'] = { L: null, R: null };
    for (const hand of ['L', 'R'] as const) {
      const rig = this.hands[hand];
      if (!rig) continue;
      rig.root.updateMatrixWorld(true);
      hands[hand] = {
        wrist: rig.root.position.toArray() as [number, number, number],
        fingers: rig.fingers.map((f) => {
          const c = this.contactPoint(f, new THREE.Vector3());
          let press: [number, number, number] | null = null;
          if (f.state === 'press' && f.midi !== null) {
            const p = this.piano.keyTopPoint(f.midi, this.pressDepth(f, f.midi));
            if (p) press = p.toArray() as [number, number, number];
          }
          return {
            finger: f.index + 1,
            state: f.state,
            midi: f.midi,
            pressPoint: press,
            contact: c.toArray() as [number, number, number],
            ikError: f.sol.error,
            angles: [f.sol.yaw, f.sol.theta1, f.sol.theta2],
          };
        }),
      };
    }
    return {
      loaded: Boolean(this.hands.L && this.hands.R),
      visible: this.visible,
      live: this.liveOn,
      notes: this.song?.notes.length ?? 0,
      fallbackFingers: this.timeline?.fallbackCount ?? 0,
      hands,
    };
  }

  /** Các SkinnedMesh màu (để test đo đỉnh lưới). */
  meshes(hand: Hand): THREE.SkinnedMesh[] {
    return this.hands[hand]?.meshes ?? [];
  }

  dispose(): void {
    this.disposed = true;
    this.unsubscribe();
    this.group.removeFromParent();
    for (const rig of Object.values(this.hands)) {
      if (!rig) continue;
      rig.meshes[0]?.geometry.dispose();
      rig.mats.dispose();
      for (const f of rig.fingers) (f.label.material as THREE.SpriteMaterial).dispose();
    }
    for (const t of this.labelTextures) t.dispose();
    this.hands = {};
  }

  // ------------------------------------------------------------------ nạp mô hình

  private async load(): Promise<void> {
    const gltf = await new GLTFLoader().loadAsync(HANDS_URL);
    if (this.disposed) return;
    this.labelTextures = createFingerLabelTextures();
    for (const hand of ['L', 'R'] as const) {
      const root = gltf.scene.children.find((o) => baseName(o) === `Hand${hand}`);
      if (!root) throw new Error(`hands.glb: thiếu node Hand${hand}`);
      this.hands[hand] = this.buildHand(hand, root);
    }
  }

  private buildHand(hand: Hand, root: THREE.Object3D): HandRig {
    root.removeFromParent();
    root.position.set(0, 0, 0);
    root.quaternion.identity();
    root.updateMatrixWorld(true);
    this.group.add(root);

    const extras = root.userData as { tipRadius?: Record<string, number> };
    const bones = new Map<string, THREE.Bone>();
    let skinned: THREE.SkinnedMesh | null = null;
    root.traverse((o) => {
      if ((o as THREE.Bone).isBone) bones.set(baseName(o), o as THREE.Bone);
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned = o as THREE.SkinnedMesh;
    });
    const mesh = skinned as THREE.SkinnedMesh | null;
    if (!mesh) throw new Error(`hands.glb: Hand${hand} không có SkinnedMesh`);
    const bone = (name: string) => {
      const b = bones.get(name);
      if (!b) throw new Error(`hands.glb: thiếu xương ${name}`);
      return b;
    };

    // Vật liệu 2 pass dùng chung geometry + skeleton.
    const mats = createGhostMaterials(HAND_COLOR[hand]);
    addFingerAttributes(mesh.geometry, mesh.skeleton.bones.map(baseName));
    (mesh.material as THREE.Material).dispose();
    mesh.material = mats.color;
    mesh.renderOrder = HAND_COLOR_ORDER;
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = false;
    const depthMesh = new THREE.SkinnedMesh(mesh.geometry, mats.depth);
    depthMesh.name = `${mesh.name}_depth`;
    depthMesh.position.copy(mesh.position);
    depthMesh.quaternion.copy(mesh.quaternion);
    depthMesh.scale.copy(mesh.scale);
    mesh.parent!.add(depthMesh);
    depthMesh.bind(mesh.skeleton, mesh.bindMatrix);
    depthMesh.bindMode = mesh.bindMode;
    depthMesh.renderOrder = HAND_DEPTH_ORDER;
    depthMesh.frustumCulled = false;

    const aF = mesh.geometry.getAttribute('aFinger');
    const aT = mesh.geometry.getAttribute('aTip');
    const tipVerts: number[][] = [[], [], [], [], []];
    for (let i = 0; i < aF.count; i++) {
      const fi = Math.round(aF.getX(i));
      if (fi >= 0 && aT.getX(i) >= 0.5) tipVerts[fi].push(i);
    }

    // Khung nghỉ của mọi xương trong không gian tay (root đang ở gốc, không xoay).
    const restPos = (b: THREE.Object3D) => new THREE.Vector3().setFromMatrixPosition(b.matrixWorld);
    const restQuat = (b: THREE.Object3D) => {
      b.matrixWorld.decompose(_p, _q, _d);
      return _q.clone();
    };

    const side = hand === 'R' ? 1 : -1;
    const fingers: FingerRig[] = CHAINS.map((chain, index) => {
      const bs = chain.slice(0, 3).map(bone) as [THREE.Bone, THREE.Bone, THREE.Bone];
      const tip = bone(chain[3]);
      const heads = [...bs, tip].map(restPos);
      const restDir = [0, 1, 2].map((i) => heads[i + 1].clone().sub(heads[i]).normalize());
      const lengths = [0, 1, 2].map((i) => heads[i + 1].distanceTo(heads[i])) as [number, number, number];
      const thumb = index === 0;
      let e1: THREE.Vector3;
      let e2: THREE.Vector3;
      if (thumb) {
        // Ngón cái: đốt gốc theo hướng nghỉ của xương bàn ngón cái; gập = chủ yếu xuống dưới, một
        // phần vào phía lòng bàn tay (về phía ngón út) — đủ để bấm xuống và luồn dưới bàn tay.
        e1 = restDir[0].clone();
        e2 = new THREE.Vector3(side * (1 - THUMB_DOWN), -THUMB_DOWN, 0);
        e2.addScaledVector(e1, -e2.dot(e1)).normalize();
      } else {
        // Ngón 2–5: mặt phẳng thẳng đứng chứa hướng đốt gốc; gập = về phía lòng bàn tay (−Y).
        e1 = new THREE.Vector3(restDir[0].x, 0, restDir[0].z).normalize();
        e2 = new THREE.Vector3(0, -1, 0);
      }
      const lim = thumb ? THUMB_LIMITS : FINGER_LIMITS;
      const yawP = YAW[index]; // dương = về phía ngón út
      // ψ quay quanh +Y: tay phải, ngón út ở +X → về phía ngón út là ψ âm.
      const yaw: [number, number] = side > 0 ? [-yawP[1], -yawP[0]] : [yawP[0], yawP[1]];
      const spec: FingerChainSpec = { lengths, k: lim.k, theta1: lim.theta1, theta2: lim.theta2, yaw, e1, e2 };
      const parent = bs[0].parent!;
      const label = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: this.labelTextures[index], depthTest: false, depthWrite: false, transparent: true }),
      );
      label.scale.setScalar(0.011);
      label.renderOrder = HAND_LABEL_ORDER;
      label.visible = false;
      this.group.add(label);
      return {
        index,
        bones: bs,
        tip,
        parentRest: restQuat(parent),
        rest: bs.map(restQuat),
        restDir,
        restAxis: new THREE.Vector3().crossVectors(e1, e2).normalize(),
        base: heads[0].clone(),
        spec,
        reach: lengths[0] + lengths[1] + lengths[2],
        radius: extras.tipRadius?.[FINGER_NAMES[index]] ?? 0.0065,
        slotX: heads[0].x * SLOT_SPREAD, // ngón cái: đặt lại bên dưới
        idle: idlePoint(spec, heads[0], IDLE_POSE[index], side),
        whiteDepth: PRESS_WHITE[index],
        lateral: [0, 0] as [number, number],
        sol: newSolution(),
        state: 'idle' as FingerState,
        midi: null,
        target: new THREE.Vector3(),
        glow: 0,
        label,
        surfaceY: null,
        tipVerts: tipVerts[index],
        smooth: [
          { x: 0, v: 0 },
          { x: 0, v: 0 },
          { x: 0, v: 0 },
        ] as [Spring, Spring, Spring],
      };
    });

    fingers[0].slotX = fingers[1].slotX - side * THUMB_SLOT_GAP;
    for (const f of fingers) this.calibrateLateral(f, side);

    return {
      hand,
      side,
      root,
      meshes: [mesh, depthMesh],
      mats,
      fingers,
      wristX: { x: 0, v: 0 },
      wristZ: { x: 0.08, v: 0 },
      goalX: 0,
      goalZ: 0.08,
      mustX: [-Infinity, Infinity],
      mustZ: [-Infinity, Infinity],
      homed: false,
    };
  }

  /** Vị trí nghỉ ban đầu: tay phải quanh G4, tay trái quanh C3 (ngón giữa). */
  private home(rig: HandRig): boolean {
    const p = this.piano.keyTopPoint(rig.hand === 'R' ? 67 : 48, PRESS_WHITE[2], _a);
    if (!p) return false;
    const f = rig.fingers[2];
    rig.goalX = p.x - f.slotX;
    rig.goalZ = this.comfortZ(f, p.z, p.y);
    rig.homed = true;
    return true;
  }

  // ------------------------------------------------------------------ mỗi frame

  private update(dt: number): void {
    if (!this.visible || !this.hands.L || !this.hands.R) return;
    const t = this.player.time;
    const rate = this.player.rate || 1;
    const expected = this.lastTime === null ? null : this.lastTime + (this.player.playing ? dt * rate : 0);
    const jumped = expected === null || Math.abs(t - expected) > SEEK_JUMP;
    this.lastTime = t;

    // Theo bài khi đang phát / đang chờ nhóm nốt / vừa tua; theo phím người chơi khi không có bài,
    // hoặc có bài nhưng đang dừng và người chơi bấm phím (thầy dừng bài để làm mẫu).
    const clock = now();
    const guide = this.player.playing || Boolean(this.songGuide?.());
    if (guide || (jumped && expected !== null)) this.liveArmed = false;
    const live = this.followInput && !guide && (!this.song || this.liveArmed);
    if (live !== this.liveOn) {
      this.liveOn = live;
      this.switchAt = clock;
    }
    this.live.prune(clock);
    for (const hand of ['L', 'R'] as const) {
      if (live) this.updateHand(this.hands[hand]!, clock, 1, dt, false, true, clock);
      else this.updateHand(this.hands[hand]!, t, rate, dt, jumped, false, clock);
    }
  }

  private updateHand(rig: HandRig, t: number, rate: number, dt: number, snap: boolean, live: boolean, clock: number): void {
    if (!rig.homed) {
      if (!this.home(rig)) return;
      snap = true;
    }
    // 1. Cổ tay: trục x trước (chọn vị trí ngang), rồi z theo độ lệch ngang thật của từng ngón.
    const near = this.wristNotes(rig, t, rate, live);
    this.wristAxis(rig, near, t, rate, 'x');
    if (live && !snap) {
      // Không biết trước note: kẹp đích (không kẹp vị trí) để cổ tay lướt tới thay vì nhảy.
      springStep(rig.wristX, clamp(rig.goalX, rig.mustX[0], rig.mustX[1]), LIVE_WRIST_SMOOTH, dt);
    } else {
      if (snap) rig.wristX = { x: rig.goalX, v: 0 };
      else springStep(rig.wristX, rig.goalX, WRIST_SMOOTH, dt);
      const cx = clamp(rig.wristX.x, rig.mustX[0], rig.mustX[1]);
      if (cx !== rig.wristX.x) rig.wristX = { x: cx, v: 0 };
    }
    this.wristAxis(rig, near, t, rate, 'z');
    if (live && !snap) {
      springStep(rig.wristZ, clamp(rig.goalZ, rig.mustZ[0], rig.mustZ[1]), LIVE_WRIST_SMOOTH * 1.5, dt);
    } else {
      if (snap) rig.wristZ = { x: rig.goalZ, v: 0 };
      else springStep(rig.wristZ, rig.goalZ, WRIST_SMOOTH * 1.5, dt);
      const cz = clamp(rig.wristZ.x, rig.mustZ[0], rig.mustZ[1]);
      if (cz !== rig.wristZ.x) rig.wristZ = { x: cz, v: 0 };
    }
    // Điểm bấm phím trắng theo cổ tay: chỗ đầu ngón với tới thoải mái (mép trước phím ở z = 0).
    for (const f of rig.fingers) {
      const z0 = this.comfortZ(f, 0, WHITE_TOP); // cổ tay z khi đầu ngón thoải mái ở z = 0
      f.whiteDepth = clamp(z0 - rig.wristZ.x, WHITE_DEPTH[0], WHITE_DEPTH[1]);
    }
    rig.root.position.set(rig.wristX.x, WRIST_Y, rig.wristZ.x);
    rig.root.updateMatrixWorld(true);
    _inv.copy(rig.root.matrixWorld).invert();

    // 2. Đích từng ngón (thế giới) → không gian tay → IK → xương.
    const smooth = (live || clock - this.switchAt < MODE_BLEND) && !snap;
    for (const f of rig.fingers) {
      this.fingerTarget(rig, f, t, rate, live);
      this.smoothFinger(f, smooth, dt);
      _p.copy(f.target).applyMatrix4(_inv);
      solveFinger(f.spec, f.base, _p, f.sol);
      this.applyFinger(f);
    }
    rig.root.updateMatrixWorld(true);

    // Chống xuyên phím: mô hình đầu ngón là mặt cầu nên lưới thật (nhất là ngón cái chạm bằng cạnh)
    // có thể thấp hơn vài mm. Đo đỉnh thấp nhất của đầu ngón trên phím, thấp hơn mặt phím → nâng
    // đích lên đúng phần thiếu và giải lại.
    const mesh = rig.meshes[0];
    for (const f of rig.fingers) {
      if (f.surfaceY === null || f.midi === null) continue;
      const pen = f.surfaceY - this.tipMinY(mesh, f, f.midi);
      if (pen <= 1e-4) continue;
      f.target.y += pen + 2e-4;
      _p.copy(f.target).applyMatrix4(_inv);
      solveFinger(f.spec, f.base, _p, f.sol);
      this.applyFinger(f);
      f.bones[0].updateMatrixWorld(true);
    }

    // 3. Đầu ngón phát sáng + số ngón.
    for (const f of rig.fingers) {
      rig.mats.glow[f.index] = f.glow;
      const show = this.showFingerNumbers && f.glow > 0.05;
      f.label.visible = show;
      if (show) {
        this.contactPoint(f, f.label.position);
        f.label.position.y += 0.016;
        f.label.position.z += 0.004;
        (f.label.material as THREE.SpriteMaterial).opacity = Math.min(1, f.glow * 1.2);
      }
    }
  }

  /**
   * Lò xo đầu ngón: bật → đích đi theo lò xo (nhấc lên theo quãng còn phải đi ngang để không quệt
   * qua phím khác); tắt → lò xo bám đích để lần bật sau bắt đầu từ chỗ ngón đang đứng.
   */
  private smoothFinger(f: FingerRig, on: boolean, dt: number): void {
    const [sx, sy, sz] = f.smooth;
    const tg = f.target;
    if (!on) {
      sx.x = tg.x;
      sy.x = tg.y;
      sz.x = tg.z;
      sx.v = sy.v = sz.v = 0;
      return;
    }
    const horiz = Math.hypot(tg.x - sx.x, tg.z - sz.x);
    springStep(sx, tg.x, LIVE_FINGER_SMOOTH, dt);
    springStep(sz, tg.z, LIVE_FINGER_SMOOTH, dt);
    springStep(sy, tg.y + Math.min(LIFT, horiz * 0.6), LIVE_FINGER_SMOOTH * 0.8, dt);
    tg.set(sx.x, sy.x, sz.x);
  }

  /** y thấp nhất (thế giới) của các đỉnh đầu ngón nằm trên phím `midi`. */
  private tipMinY(mesh: THREE.SkinnedMesh, f: FingerRig, midi: number): number {
    const pos = mesh.geometry.getAttribute('position');
    const half = isBlack(midi) ? 0.007 : 0.0115;
    let min = Infinity;
    for (const i of f.tipVerts) {
      _v.fromBufferAttribute(pos, i);
      mesh.applyBoneTransform(i, _v);
      _v.applyMatrix4(mesh.matrixWorld);
      if (Math.abs(_v.x - f.target.x) < half && Math.abs(_v.z - f.target.z) < 0.02 && _v.y < min) min = _v.y;
    }
    return min;
  }

  /** Điểm chạm đầu ngón (thế giới) theo xương hiện tại. */
  private contactPoint(f: FingerRig, out: THREE.Vector3): THREE.Vector3 {
    f.tip.updateWorldMatrix(true, false);
    out.setFromMatrixPosition(f.tip.matrixWorld);
    out.y -= f.radius;
    return out;
  }

  private pressDepth(f: FingerRig, midi: number): number {
    return isBlack(midi) ? PRESS_BLACK[f.index] : f.whiteDepth;
  }

  /** Tâm đầu ngón khi chạm mặt phím (theo độ lún hiện tại), thế giới. */
  private keyContact(f: FingerRig, midi: number, out: THREE.Vector3): THREE.Vector3 {
    if (!this.piano.keyTopPoint(midi, this.pressDepth(f, midi), out)) out.set(0, WHITE_TOP, -0.05);
    out.y += f.radius;
    return out;
  }

  /**
   * Tư thế nghỉ của ngón: cong tự nhiên theo bàn tay (góc khớp IDLE_POSE), đầu ngón không thấp hơn
   * mặt phím + IDLE_LIFT (trên vùng phím đen thì tính theo mặt phím đen).
   */
  private idleTarget(rig: HandRig, f: FingerRig, out: THREE.Vector3): THREE.Vector3 {
    out.copy(f.idle).applyMatrix4(rig.root.matrixWorld);
    const black = out.z < BLACK_FRONT_Z + f.radius;
    out.y = Math.max(out.y, (black ? BLACK_TOP : WHITE_TOP) + f.radius + IDLE_LIFT * (black ? 0.5 : 1));
    return out;
  }

  /** Ngón vừa nhả `n` được `e` giây (trong bài): nhấc lên theo phím, rồi về tư thế nghỉ. */
  private releasedTarget(rig: HandRig, f: FingerRig, n: HandNote, e: number, rate: number, out: THREE.Vector3) {
    this.keyContact(f, n.midi, out);
    out.y += LIFT * smoothstep(e / (RELEASE_TIME * rate));
    const w = smoothstep((e - IDLE_DELAY * rate) / (IDLE_BLEND * rate));
    if (w > 0) out.lerp(this.idleTarget(rig, f, _a), w);
    return out;
  }

  private fingerTarget(rig: HandRig, f: FingerRig, t: number, rate: number, live: boolean): void {
    const out = f.target;
    const tl = live ? this.live.timeline : this.timeline;
    const list = tl?.byFinger[rig.hand][f.index] ?? [];
    const antic = ANTICIPATION * rate;
    const i = upperBound(list, t + antic) - 1;
    const N = i >= 0 ? list[i] : null;
    const P = i >= 1 ? list[i - 1] : null;
    f.midi = null;
    f.surfaceY = null;
    if (!N) {
      f.state = 'idle';
      f.glow = 0;
      this.idleTarget(rig, f, out);
      return;
    }
    if (t >= N.start) {
      const off = N.end - retriggerGap(N);
      if (t < off) {
        f.state = 'press';
        f.midi = N.midi;
        f.glow = 1;
        this.keyContact(f, N.midi, out);
        f.surfaceY = out.y - f.radius;
      } else {
        const e = t - off;
        f.state = e < (IDLE_DELAY + IDLE_BLEND) * rate ? 'release' : 'idle';
        f.midi = f.state === 'release' ? N.midi : null;
        f.glow = Math.max(0, 1 - e / (0.15 * rate));
        if (f.state === 'release') f.surfaceY = this.keyContact(f, N.midi, _b).y - f.radius;
        this.releasedTarget(rig, f, N, e, rate, out);
      }
      return;
    }
    // Sắp bấm N. Note trước của cùng ngón còn giữ → giữ tới khi nhả.
    const pOff = P ? P.end - retriggerGap(P) : -Infinity;
    if (P && t >= P.start && t < pOff) {
      f.state = 'press';
      f.midi = P.midi;
      f.glow = 1;
      this.keyContact(f, P.midi, out);
      f.surfaceY = out.y - f.radius;
      return;
    }
    // Điểm xuất phát: trạng thái "không có N" ở thời điểm t.
    if (P) this.releasedTarget(rig, f, P, t - pOff, rate, out);
    else this.idleTarget(rig, f, out);
    const t0 = Math.max(N.start - antic, pOff);
    const u = clamp((t - t0) / Math.max(1e-4, N.start - t0), 0, 1);
    const contact = this.keyContact(f, N.midi, _b);
    const hoverY = contact.y + LIFT;
    const MOVE = 0.7; // phần đầu: bay tới trên phím; phần cuối: hạ xuống
    const m = smoothstep(u / MOVE);
    const fromY = out.y;
    out.x += (contact.x - out.x) * m;
    out.z += (contact.z - out.z) * m;
    if (u < MOVE) out.y = fromY + (Math.max(hoverY, fromY) - fromY) * m;
    else {
      const k = (u - MOVE) / (1 - MOVE);
      out.y = contact.y + (Math.max(hoverY, fromY) - contact.y) * (1 - k * k);
    }
    f.state = 'approach';
    f.midi = N.midi;
    f.surfaceY = contact.y - f.radius;
    f.glow = 0.25 * u;
  }

  /**
   * Cổ tay z sao cho ngón f bấm thoải mái điểm có độ sâu pz, độ cao py (mặt phím): khoảng cách gốc
   * ngón → tâm đầu ngón = frac × tầm với (tính cả độ lệch ngang giữa gốc ngón và khe của ngón).
   */
  private comfortZ(f: FingerRig, pz: number, py: number, frac?: number, dx = f.slotX - f.base.x): number {
    frac ??= f.index === 0 ? THUMB_COMFORT_REACH : COMFORT_REACH;
    const dy = WRIST_Y + f.base.y - (py + f.radius);
    const r = f.reach * frac;
    const h = Math.sqrt(Math.max(1e-6, r * r - dy * dy - dx * dx));
    return pz + h - f.base.z;
  }

  /** Đo tầm lệch ngang của ngón bằng chính IK: đích trên mặt phím trắng, cổ tay ở độ sâu thoải mái. */
  private calibrateLateral(f: FingerRig, side: number): void {
    const y = WHITE_TOP + f.radius - WRIST_Y; // không gian tay, cổ tay ở gốc
    const z = -PRESS_WHITE[f.index] - this.comfortZ(f, -PRESS_WHITE[f.index], WHITE_TOP);
    const sol = newSolution();
    const target = new THREE.Vector3();
    const reachable = (lat: number) => {
      // Cổ tay giữ ở độ sâu thoải mái của khe tự nhiên (không tính phần cổ tay tiến/lùi thêm, để
      // khoảng x còn dư cho trục z khi nhiều ngón cùng bấm).
      target.set(f.slotX + side * lat, y, z);
      return solveFinger(f.spec, f.base, target, sol).error < 5e-4;
    };
    const range: [number, number] = [0, 0];
    for (const dir of [-1, 1]) {
      let lat = 0;
      while (Math.abs(lat) < 0.08 && reachable(lat + dir * 0.001)) lat += dir * 0.001;
      range[dir < 0 ? 0 : 1] = lat * LATERAL_SAFETY;
    }
    f.lateral = range;
  }

  /** Note của tay ảnh hưởng tới cổ tay lúc t: đang kêu, hoặc sắp bắt đầu trong LOOKAHEAD. */
  private wristNotes(rig: HandRig, t: number, rate: number, live: boolean): HandNote[] {
    const out = this.nearNotes;
    out.length = 0;
    const tl = live ? this.live.timeline : this.timeline;
    const notes = tl?.byHand[rig.hand];
    if (!tl || !notes) return out;
    const end = upperBound(notes, t + LOOKAHEAD * rate);
    for (let i = upperBound(notes, t - tl.maxDuration - 1e-6); i < end; i++) {
      const n = notes[i];
      if (n.start <= t && t >= n.end - retriggerGap(n)) continue; // đã nhả
      out.push(n);
    }
    // Không có note gần: chuẩn bị sẵn cho note kế tiếp (nếu có).
    if (out.length === 0 && notes[end]) out.push(notes[end]);
    return out;
  }

  /**
   * Cổ tay theo một trục: trung bình có trọng số vị trí mong muốn của từng note (note đang kêu nặng
   * nhất, note sắp tới nhẹ dần theo khoảng cách thời gian) + khoảng bắt buộc (cứng: note đang kêu,
   * mềm: note sắp bấm trong ANTICIPATION). axis = 'x': cần trước; 'z': dùng x cổ tay đã chốt
   * (độ lệch ngang thật giữa gốc ngón và phím).
   */
  private wristAxis(rig: HandRig, notes: HandNote[], t: number, rate: number, axis: 'x' | 'z'): void {
    const look = LOOKAHEAD * rate;
    const antic = ANTICIPATION * rate * 1.2;
    const hard: [number, number] = [-Infinity, Infinity];
    const soft: [number, number] = [-Infinity, Infinity];
    let sw = 0;
    let sum = 0;
    const p = _d;
    const wx = rig.wristX.x;
    for (const n of notes) {
      const sounding = n.start <= t;
      const f = rig.fingers[n.finger - 1];
      this.keyContact(f, n.midi, p);
      const py = p.y - f.radius;
      let goal: number;
      let lo: number;
      let hi: number;
      if (axis === 'x') {
        goal = p.x - f.slotX;
        // x_tay = phím − khe − lệch; lệch (về phía ngón út) ∈ f.lateral.
        const a = p.x - f.slotX - rig.side * f.lateral[0];
        const b = p.x - f.slotX - rig.side * f.lateral[1];
        lo = Math.min(a, b);
        hi = Math.max(a, b);
      } else {
        const dx = p.x - (wx + f.base.x);
        if (isBlack(n.midi)) {
          goal = this.comfortZ(f, p.z, py, undefined, dx);
          lo = this.comfortZ(f, p.z, py, MIN_REACH, dx);
          hi = this.comfortZ(f, p.z, py, MAX_REACH, dx);
        } else {
          // Phím trắng: điểm bấm trượt được trong WHITE_DEPTH → khoảng cổ tay rộng hơn.
          const front = p.z + f.whiteDepth; // z mép trước phím
          goal = this.comfortZ(f, front - PRESS_WHITE[f.index], py, undefined, dx);
          lo = this.comfortZ(f, front - WHITE_DEPTH[1], py, MIN_REACH, dx);
          hi = this.comfortZ(f, front - WHITE_DEPTH[0], py, MAX_REACH, dx);
        }
      }
      const w = sounding ? 1 : 0.85 * Math.max(0, 1 - (n.start - t) / look) ** 2 + 0.02;
      sw += w;
      sum += w * goal;
      if (sounding || n.start - t < antic) {
        const box = sounding ? hard : soft;
        box[0] = Math.max(box[0], lo);
        box[1] = Math.min(box[1], hi);
      }
    }
    if (sw > 0) {
      if (axis === 'x') rig.goalX = sum / sw;
      else rig.goalZ = sum / sw;
    }
    const m = mergeRange(hard[0], hard[1], soft[0], soft[1]);
    if (axis === 'x') rig.mustX = m;
    else rig.mustZ = m;
  }

  /** Quay 3 xương của ngón theo nghiệm IK. */
  private applyFinger(f: FingerRig): void {
    const j = f.sol.joints;
    const parent = _q3.copy(f.parentRest); // hướng (không gian tay) của xương cha, cập nhật dần
    for (let i = 0; i < 3; i++) {
      _d.subVectors(j[i + 1], j[i]).normalize();
      frameRotation(f.restDir[i], f.restAxis, _d, f.sol.axis, _q);
      _q.multiply(f.rest[i]); // hướng mới của xương i trong không gian tay
      _q2.copy(parent).invert().multiply(_q);
      f.bones[i].quaternion.copy(_q2);
      parent.copy(_q);
    }
  }
}
