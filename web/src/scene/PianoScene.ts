import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { cssColorNumber, HAND_COLOR, onAppearanceChange } from '../appearance';

export const FIRST_KEY = 21; // A0
export const LAST_KEY = 108; // C8

// Phím xoay quanh mép sau (origin của node trong GLB); rotation.x dương = lún xuống.
const DEFAULT_BACKGROUND = 0x141519;
const PRESS_ANGLE_WHITE = 0.065; // đầu phím trắng lún ~10 mm
const PRESS_ANGLE_BLACK = 0.09; // phím đen ngắn hơn nên cần góc lớn hơn
const SPEED_DOWN = 45; // 1/s, hệ số tiến tới vị trí đích
const SPEED_UP = 16;
// Phím trắng vốn sáng nên phát sáng thêm cũng gần như trắng → nhuộm màu nền là chính.
const TINT = { white: 0.88, black: 0.35 };
const GLOW = { white: 0.25, black: 1.3 };
// Phím "gợi ý" (setGlow): nhuộm/phát sáng nhẹ hơn phím lún, phím không chuyển động.
const HINT_TINT = { white: 0.6, black: 0.3 };
const HINT_GLOW = { white: 0.2, black: 1.0 };
// Làm mờ phím ngoài vùng tập trung: kéo màu nền về một sắc xám tối (mất độ bão hoà) và giảm phản chiếu
// môi trường. Phím đang lún luôn đủ màu (độ mờ nhân với 1 − press).
const DIM_AMOUNT = 0.45; // tỉ lệ lerp về sắc tối
const DIM_SHADE = 0.3; // sắc tối = độ sáng của màu nền × hệ số này (xám)
const DIM_ENV = 0.55; // phản chiếu môi trường còn lại khi mờ hết
const DIM_SPEED = 3.5; // 1/s
// Mặt trên phím đen lùi vào so với đáy ở mép trước (B_SLOPE trong build_piano.py).
const BLACK_TOP_SLOPE = 0.01;

export interface PianoKey {
  midi: number;
  note: string;
  black: boolean;
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  baseColor: THREE.Color;
  press: number; // 0 = nhả, 1 = lún hết
  down: boolean;
  /** Màu nền khi bị làm mờ hết (xám tối). */
  dimColor: THREE.Color;
  baseEnvIntensity: number;
  dim: number; // 0 = đủ màu, 1 = mờ hết (ngoài vùng tập trung)
  /** Màu tô khi phím lún (press). */
  pressColor: THREE.Color;
  /** Màu gợi ý khi phím chưa lún (setGlow) và độ mạnh 0..1. */
  glowColor: THREE.Color;
  glow: number;
}

/** Hàm gọi mỗi frame trước khi animate phím và render. */
export type FrameListener = (dt: number) => void;

export interface PianoSceneEvents {
  onKeyDown?: (midi: number, velocity: number) => void;
  onKeyUp?: (midi: number) => void;
  onHover?: (midi: number | null) => void;
}

/** Scene 3D: chỉ hiển thị và bắt chuột. Âm thanh/logic do bên ngoài gọi press()/release(). */
export class PianoScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(30, 1, 0.01, 20);
  readonly controls: OrbitControls;
  readonly keys = new Map<number, PianoKey>();
  /**
   * Tự căn khung (frameKeys) khi nạp mô hình và khi đổi kích thước canvas.
   * CameraRig tắt đi khi nắm quyền điều khiển camera.
   */
  autoFrame = true;

  private keyMeshes: THREE.Mesh[] = [];
  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  /** Phím đang giữ theo từng con trỏ (chuột / mỗi ngón tay) → chạm nhiều ngón chơi được hợp âm. */
  private pointerKeys = new Map<number, number>();
  private hoverKey: number | null = null;
  private framed: [number, number] = [FIRST_KEY, LAST_KEY];
  private frameListeners: FrameListener[] = [];
  private lateFrameListeners: FrameListener[] = [];
  private focus: [number, number] | null = null;
  private lastTime = performance.now();
  private raf = 0;
  private paused = false;
  private disposed = false;
  private offAppearance: () => void;
  private resizeObserver: ResizeObserver;

  constructor(
    private container: HTMLElement,
    private events: PianoSceneEvents = {},
  ) {
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    this.scene.background = new THREE.Color(cssColorNumber('--scene-bg', DEFAULT_BACKGROUND));
    // Đổi theme → nền cảnh theo (trừ khi đang có nền riêng của chế độ Stream).
    this.offAppearance = onAppearanceChange(() => this.setBackground(this.customBackground));
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    const hemi = new THREE.HemisphereLight(0xffffff, 0x202024, 0.35);
    const sun = new THREE.DirectionalLight(0xffffff, 2.4);
    sun.position.set(-0.35, 1.2, 0.7);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 1024);
    sun.shadow.camera.left = -0.75;
    sun.shadow.camera.right = 0.75;
    sun.shadow.camera.top = 0.45;
    sun.shadow.camera.bottom = -0.45;
    sun.shadow.camera.near = 0.2;
    sun.shadow.camera.far = 3;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.0015;
    this.scene.add(hemi, sun);

    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.minDistance = 0.15;
    this.controls.maxDistance = 6; // cửa sổ dọc cần lùi xa mới thấy đủ 88 phím
    this.controls.maxPolarAngle = Math.PI * 0.49;

    // Capture phase trên container: chạy trước OrbitControls (gắn trên canvas),
    // để bấm vào phím thì không xoay camera.
    container.addEventListener('pointerdown', this.onPointerDown, { capture: true });
    container.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.raf = requestAnimationFrame(this.tick);
  }

  /**
   * Màu nền (null = nền mặc định). Nền Color được vẽ bằng màu xoá của renderer, không qua tone mapping → đúng màu
   * tuyệt đối, để OBS tách nền (chroma key) ở chế độ dạy online.
   */
  setBackground(color: number | null): void {
    this.customBackground = color;
    (this.scene.background as THREE.Color).set(color ?? cssColorNumber('--scene-bg', DEFAULT_BACKGROUND));
  }

  /** Nền riêng (chế độ Stream) — null = theo theme (--scene-bg). */
  private customBackground: number | null = null;

  async load(url: string): Promise<void> {
    const gltf = await new GLTFLoader().loadAsync(url);
    if (this.disposed) return;
    gltf.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const data = mesh.userData as { midi?: number; black?: boolean; note?: string };
      if (data.midi === undefined) return;
      // Mỗi phím một material riêng để đổi màu phát sáng độc lập.
      const material = (mesh.material as THREE.MeshStandardMaterial).clone();
      mesh.material = material;
      const base = material.color;
      const shade = (0.2126 * base.r + 0.7152 * base.g + 0.0722 * base.b) * DIM_SHADE;
      this.keys.set(data.midi, {
        midi: data.midi,
        note: data.note ?? String(data.midi),
        black: Boolean(data.black),
        mesh,
        material,
        baseColor: material.color.clone(),
        press: 0,
        down: false,
        dimColor: new THREE.Color(shade, shade, shade),
        baseEnvIntensity: material.envMapIntensity,
        dim: this.dimTarget(data.midi),
        pressColor: new THREE.Color(HAND_COLOR.R),
        glowColor: new THREE.Color(HAND_COLOR.R),
        glow: 0,
      });
      this.keyMeshes.push(mesh);
    });
    if (this.keys.size !== LAST_KEY - FIRST_KEY + 1) {
      console.warn(`piano.glb: tìm thấy ${this.keys.size} phím, cần 88`);
    }
    this.scene.add(gltf.scene);
    for (const key of this.keys.values()) this.applyLook(key);
    if (this.autoFrame) this.frameKeys(FIRST_KEY, LAST_KEY);
  }

  press(midi: number, color: THREE.ColorRepresentation = HAND_COLOR.R): void {
    const key = this.keys.get(midi);
    if (!key) return;
    key.down = true;
    key.pressColor.set(color);
    // Phím đang lún hết thì tick() không cập nhật màu nữa → áp màu mới ngay (vd. đổi nguồn bấm).
    this.applyLook(key);
  }

  release(midi: number): void {
    const key = this.keys.get(midi);
    if (key) key.down = false;
  }

  /**
   * Tô sáng phím mà không làm phím lún (gợi ý phím sắp chơi, nháy báo lỡ note…). amount 0..1, 0 = tắt.
   * Phím đang lún thì màu lún được ưu tiên. Gọi mỗi frame được (rẻ) để làm hiệu ứng nhấp nháy.
   */
  setGlow(midi: number, color: THREE.ColorRepresentation, amount: number): void {
    const key = this.keys.get(midi);
    if (!key) return;
    const a = Math.max(0, Math.min(1, amount));
    if (a === 0 && key.glow === 0) return;
    key.glowColor.set(color);
    key.glow = a;
    this.applyLook(key);
  }

  /**
   * Đăng ký hàm chạy mỗi frame (theo thứ tự đăng ký), trước khi animate phím và render.
   * Trả về hàm huỷ đăng ký.
   */
  addFrameListener(cb: FrameListener): () => void {
    this.frameListeners.push(cb);
    return () => {
      this.frameListeners = this.frameListeners.filter((l) => l !== cb);
    };
  }

  /**
   * Như addFrameListener nhưng chạy SAU khi animate phím (độ lún của frame này đã có), ngay trước
   * render. Dùng cho thứ phải bám theo phím đang lún (bàn tay). Trả về hàm huỷ đăng ký.
   */
  addLateFrameListener(cb: FrameListener): () => void {
    this.lateFrameListeners.push(cb);
    return () => {
      this.lateFrameListeners = this.lateFrameListeners.filter((l) => l !== cb);
    };
  }

  /**
   * Điểm trên mặt trên của phím (toạ độ thế giới), theo độ lún hiện tại của phím.
   * `fromFront`: khoảng cách (m) từ mép trước của mặt trên (phím đen: mép trước phần mặt phẳng,
   * sau đoạn vát). Trả về null nếu chưa có phím.
   */
  keyTopPoint(midi: number, fromFront: number, out = new THREE.Vector3()): THREE.Vector3 | null {
    const key = this.keys.get(midi);
    if (!key) return null;
    const geo = key.mesh.geometry;
    if (!geo.boundingBox) geo.computeBoundingBox();
    const bb = geo.boundingBox!;
    // Toạ độ local: origin ở mép sau, đáy phím; +Z về phía mép trước (khớp build_piano.py).
    const front = bb.max.z - (key.black ? BLACK_TOP_SLOPE : 0);
    out.set(0, bb.max.y, front - fromFront);
    key.mesh.updateWorldMatrix(true, false);
    return out.applyMatrix4(key.mesh.matrixWorld);
  }

  /**
   * Vùng tập trung: phím ngoài [lo, hi] được làm tối dần để mắt dồn vào vùng đang chơi.
   * null = bỏ làm mờ. Phím đang lún luôn hiện đủ màu.
   */
  setFocusRange(range: [number, number] | null): void {
    if (range && this.focus && range[0] === this.focus[0] && range[1] === this.focus[1]) return;
    if (!range && !this.focus) return;
    this.focus = range ? [range[0], range[1]] : null;
  }

  /** Đặt camera nhìn từ ghế người chơi sao cho dải phím [lo, hi] vừa khung hình. */
  frameKeys(lo: number, hi: number, elevationDeg = 50): void {
    this.framed = [lo, hi];
    const box = new THREE.Box3();
    for (let m = lo; m <= hi; m++) {
      const key = this.keys.get(m);
      if (key) box.expandByObject(key.mesh);
    }
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const width = box.max.x - box.min.x + 0.03;
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);
    const dist = width / 2 / Math.tan(hfov / 2);
    const el = THREE.MathUtils.degToRad(elevationDeg);
    const target = new THREE.Vector3(center.x, 0.02, -0.07);
    this.controls.target.copy(target);
    this.camera.position.set(target.x, target.y + Math.sin(el) * dist, target.z + Math.cos(el) * dist);
    this.camera.lookAt(target);
    this.controls.update();
  }

  /** Dừng / chạy lại vòng render (thư viện che kín màn đàn → không vẽ, đỡ tốn pin). */
  setPaused(paused: boolean): void {
    if (paused === this.paused || this.disposed) return;
    this.paused = paused;
    if (paused) {
      cancelAnimationFrame(this.raf);
    } else {
      this.lastTime = performance.now();
      this.raf = requestAnimationFrame(this.tick);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.offAppearance();
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.container.removeEventListener('pointerdown', this.onPointerDown, { capture: true });
    this.container.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ------------------------------------------------------------------ nội bộ

  private tick = (now: number): void => {
    this.raf = requestAnimationFrame(this.tick);
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;
    for (const cb of this.frameListeners) cb(dt);
    const kDim = Math.min(1, dt * DIM_SPEED);
    for (const key of this.keys.values()) {
      const target = key.down ? 1 : 0;
      const dimTarget = this.dimTarget(key.midi);
      if (key.press === target && key.dim === dimTarget) continue;
      if (key.press !== target) {
        const k = Math.min(1, dt * (key.down ? SPEED_DOWN : SPEED_UP));
        key.press += (target - key.press) * k;
        if (Math.abs(target - key.press) < 1e-3) key.press = target;
        key.mesh.rotation.x = key.press * (key.black ? PRESS_ANGLE_BLACK : PRESS_ANGLE_WHITE);
      }
      if (key.dim !== dimTarget) {
        key.dim += (dimTarget - key.dim) * kDim;
        if (Math.abs(dimTarget - key.dim) < 2e-3) key.dim = dimTarget;
      }
      this.applyLook(key);
    }
    for (const cb of this.lateFrameListeners) cb(dt);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  private dimTarget(midi: number): number {
    const f = this.focus;
    return f && (midi < f[0] || midi > f[1]) ? 1 : 0;
  }

  private applyLook(key: PianoKey): void {
    const kind = key.black ? 'black' : 'white';
    const glow = key.glow * (1 - key.press); // phím lún thì màu lún thay cho màu gợi ý
    // Phím lún hoặc đang được gợi ý → đủ màu, không đè lên màu tô sáng.
    const fade = key.dim * (1 - key.press) * (1 - key.glow);
    const emissive = key.material.emissive;
    if (glow > 0) emissive.copy(key.glowColor).lerp(key.pressColor, key.press);
    else emissive.copy(key.pressColor);
    key.material.color
      .copy(key.baseColor)
      .lerp(key.dimColor, fade * DIM_AMOUNT)
      .lerp(key.glowColor, glow * HINT_TINT[kind])
      .lerp(key.pressColor, key.press * TINT[kind]);
    key.material.emissiveIntensity = key.press * GLOW[kind] + glow * HINT_GLOW[kind];
    key.material.envMapIntensity = key.baseEnvIntensity * (1 - fade * (1 - DIM_ENV));
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.container;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.autoFrame) this.frameKeys(...this.framed);
  }

  private pick(e: PointerEvent): number | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hit = this.raycaster.intersectObjects(this.keyMeshes, false)[0];
    return hit ? (hit.object.userData.midi as number) : null;
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    const midi = this.pick(e);
    if (midi === null) return; // bấm ra ngoài phím → để OrbitControls xoay camera
    this.controls.enabled = false;
    const prev = this.pointerKeys.get(e.pointerId);
    if (prev !== undefined) this.events.onKeyUp?.(prev);
    this.pointerKeys.set(e.pointerId, midi);
    this.events.onKeyDown?.(midi, 0.75);
  };

  private onPointerMove = (e: PointerEvent): void => {
    const midi = this.pick(e);
    const held = this.pointerKeys.get(e.pointerId);
    if (held !== undefined && midi !== null && midi !== held) {
      // Kéo chuột / ngón tay lướt qua các phím (glissando)
      this.events.onKeyUp?.(held);
      this.pointerKeys.set(e.pointerId, midi);
      this.events.onKeyDown?.(midi, 0.75);
    }
    if (midi !== this.hoverKey) {
      this.hoverKey = midi;
      this.events.onHover?.(midi);
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    const held = this.pointerKeys.get(e.pointerId);
    if (held !== undefined) {
      this.events.onKeyUp?.(held);
      this.pointerKeys.delete(e.pointerId);
    }
    if (this.pointerKeys.size === 0) this.controls.enabled = true;
  };
}
