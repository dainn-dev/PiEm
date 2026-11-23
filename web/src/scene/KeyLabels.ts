import * as THREE from 'three';
import type { PianoKey, PianoScene } from './PianoScene';

// Nhãn tên nốt vẽ nằm phẳng trên mặt phím, gần mép trước (phía người chơi). Mỗi nhãn là con của mesh
// phím nên lún theo phím. Chữ "hướng lên" về −Z (ra xa người chơi) → đọc xuôi từ ghế ngồi.

const PX_PER_M = 10000; // độ phân giải texture: 10 px/mm (đủ nét khi phóng to trên màn DPR 2–3)
const LIFT = 0.0004; // nâng khỏi mặt phím 0,4 mm, tránh z-fighting
const LINE_H = 1.12; // chiều cao dòng / cỡ chữ
const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, sans-serif';
const DIM_FADE = 0.6; // phím mờ hết → nhãn còn 40% độ đậm
// Kéo dãn chữ theo chiều dọc phím: từ ghế người chơi mặt phím bị nhìn xiên (co lại ~0,7) → chữ trông cân.
const STRETCH = 1.3;
// Phím đen lún/gợi ý được tô màu sáng → chữ sáng không đọc được: nhân màu chữ về tối theo độ sáng phím.
const LIT_DARKEN = 0.92;
// Mặt trên phím đen lùi vào so với đáy ở mép trước (B_SLOPE trong build_piano.py).
const BLACK_TOP_SLOPE = 0.01;

interface Kind {
  /** Bề rộng vùng chữ (m): phần phẳng mặt phím trừ vát mép. */
  width: number;
  /** Lề trong texture hai bên/trên/dưới (m). */
  pad: number;
  /** Khoảng cách từ mép trước mặt phím tới đáy nhãn (m). */
  margin: number;
  /** Cỡ chữ tối đa (m). */
  maxFont: number;
  /** Ép ngang chữ (1 = không ép): phím đen hẹp, chữ hơi hẹp lại để được cỡ lớn hơn. */
  squeeze: number;
  color: string;
}

const KINDS: Record<'white' | 'black', Kind> = {
  // Phím trắng rộng 22,5 mm (bước 23,5 mm trừ khe), vát 0,8 mm mỗi bên.
  white: { width: 0.0205, pad: 0.0006, margin: 0.004, maxFont: 0.0085, squeeze: 1, color: '#2b2f36' },
  // Mặt trên phím đen rộng 10,5 mm.
  black: { width: 0.0098, pad: 0.0003, margin: 0.0025, maxFont: 0.0056, squeeze: 0.86, color: '#e5e7eb' },
};

interface TexEntry {
  tex: THREE.CanvasTexture;
  refs: number;
  /** Kích thước tấm nhãn (m). */
  w: number;
  h: number;
}

interface Slot {
  key: PianoKey;
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  texKey: string | null;
  fade: number;
  /** Mức phím đen đang sáng lên (lún / gợi ý), 0..1. */
  lit: number;
}

// Canvas dùng chung để đo chữ.
let measureCtx: CanvasRenderingContext2D | null = null;
function measure(text: string, weight: number): number {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * 60;
  measureCtx.font = `${weight} 100px ${FONT}`;
  return measureCtx.measureText(text).width; // bề rộng khi cỡ chữ 100 px
}

/** Cỡ chữ lớn nhất (m) để các dòng vừa bề rộng nhãn. */
function fitFont(lines: string[], weight: number, kind: Kind): number {
  const avail = kind.width - 2 * kind.pad;
  let widest = 0;
  for (const l of lines) widest = Math.max(widest, measure(l, weight) / 100);
  return widest > 0 ? Math.min(kind.maxFont, avail / (widest * kind.squeeze)) : kind.maxFont;
}

/** Độ sáng tương đối (0..1) của màu CSS, để quyết định có viền tối cho chữ nhấn trên phím trắng không. */
function luminance(css: string): number {
  const c = new THREE.Color();
  try {
    c.setStyle(css);
  } catch {
    return 0;
  }
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

/** Nhãn tên nốt trên phím 3D. Xem từng hàm bên dưới. */
export class KeyLabels {
  private texts = new Map<number, string>();
  private emphasis = new Set<number>();
  private emphColor = '#8a6400';
  private visible = true;
  private slots = new Map<number, Slot>();
  private cache = new Map<string, TexEntry>();
  /** Tấm phẳng 1×1 nằm trong mặt XZ, mặt hướng +Y; chiều "lên" của texture = −Z. */
  private geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  private anisotropy: number;
  private offFrame: () => void;

  constructor(private piano: PianoScene) {
    this.anisotropy = Math.min(8, piano.renderer.capabilities.getMaxAnisotropy());
    this.offFrame = piano.addFrameListener(this.onFrame);
  }

  /**
   * Đặt nhãn: `labelFor(midi)` trả chữ ('\n' = xuống dòng, dòng đầu nằm phía trong phím) hoặc null.
   * Gọi lại thoải mái: texture được cache theo nội dung, cái không dùng nữa bị giải phóng.
   */
  set(labelFor: (midi: number) => string | null): void {
    this.texts.clear();
    for (let m = 21; m <= 108; m++) {
      const t = labelFor(m);
      if (t && t.trim()) this.texts.set(m, t);
    }
    this.refresh();
  }

  /** Nhấn mạnh nhãn các phím (màu riêng, đậm và to hơn chút). Rỗng = bỏ nhấn mạnh. */
  setEmphasis(midis: Iterable<number>, color?: string): void {
    this.emphasis = new Set(midis);
    if (color) this.emphColor = color;
    this.refresh();
  }

  /** Ẩn/hiện tất cả nhãn, không dựng lại. */
  setVisible(on: boolean): void {
    this.visible = on;
    for (const s of this.slots.values()) s.mesh.visible = on && s.texKey !== null;
  }

  dispose(): void {
    this.offFrame();
    for (const s of this.slots.values()) {
      s.mesh.removeFromParent();
      s.material.dispose();
    }
    this.slots.clear();
    for (const e of this.cache.values()) e.tex.dispose();
    this.cache.clear();
    this.geometry.dispose();
  }

  // ------------------------------------------------------------------ nội bộ

  private onFrame = (): void => {
    if (this.slots.size === 0) {
      // Mô hình nạp xong thì keys được điền một lượt → thấy phím là dựng được.
      if (this.piano.keys.size === 0) return;
      this.build();
    }
    // Chỉ đụng tới material khi giá trị đổi (phần lớn frame không có gì đổi).
    for (const s of this.slots.values()) {
      const k = s.key;
      // Phím mờ (ngoài vùng tập trung) → nhãn nhạt theo; cùng công thức với PianoScene.applyLook.
      const fade = k.dim * (1 - k.press) * (1 - k.glow);
      if (Math.abs(fade - s.fade) >= 1e-3 || (fade !== s.fade && (fade === 0 || fade === 1))) {
        s.fade = fade;
        s.material.opacity = 1 - DIM_FADE * fade;
      }
      if (!k.black) continue;
      const lit = Math.max(k.press, k.glow);
      if (Math.abs(lit - s.lit) >= 1e-3 || (lit !== s.lit && (lit === 0 || lit === 1))) {
        s.lit = lit;
        s.material.color.setScalar(1 - LIT_DARKEN * lit);
      }
    }
  };

  private build(): void {
    for (const key of this.piano.keys.values()) {
      const material = new THREE.MeshBasicMaterial({
        transparent: true,
        depthWrite: false,
        toneMapped: false, // giữ đúng màu chữ, không bị tone mapping làm nhạt
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const mesh = new THREE.Mesh(this.geometry, material);
      mesh.name = `label_${key.midi}`;
      mesh.visible = false;
      mesh.raycast = () => {}; // không chặn chuột/chạm: bấm vào nhãn = bấm phím bên dưới
      mesh.renderOrder = 1;
      key.mesh.add(mesh);
      this.slots.set(key.midi, { key, mesh, material, texKey: null, fade: -1, lit: -1 });
    }
    this.refresh();
  }

  /** So nhãn mong muốn với nhãn đang gắn, đổi texture khi khác, giải phóng texture thừa. */
  private refresh(): void {
    if (this.slots.size === 0) return; // chưa có phím: áp khi build()
    // Cỡ chữ chung cho mỗi loại phím (= nhãn dài nhất còn vừa) để các nhãn trông đều nhau.
    const base = { white: Infinity, black: Infinity };
    for (const [m, t] of this.texts) {
      const s = this.slots.get(m);
      if (!s) continue;
      const kind = s.key.black ? 'black' : 'white';
      base[kind] = Math.min(base[kind], fitFont(t.split('\n'), 600, KINDS[kind]));
    }
    for (const [m, s] of this.slots) {
      const text = this.texts.get(m) ?? null;
      let texKey: string | null = null;
      let spec: Parameters<KeyLabels['makeTexture']>[0] | null = null;
      if (text !== null) {
        const kindName = s.key.black ? 'black' : 'white';
        const kind = KINDS[kindName];
        const emph = this.emphasis.has(m);
        const lines = text.split('\n');
        const weight = emph ? 800 : 600;
        const font = emph ? Math.min(base[kindName] * 1.15, fitFont(lines, weight, kind)) : base[kindName];
        const color = emph ? this.emphColor : kind.color;
        // Chữ nhấn màu sáng trên phím trắng → viền tối cho dễ đọc.
        const outline = emph && kindName === 'white' && luminance(color) > 0.35;
        // Làm tròn cỡ chữ tới 0,01 mm để khoá cache ổn định.
        const fontPx = Math.round(font * PX_PER_M * 10) / 10;
        texKey = `${kindName}|${fontPx}|${weight}|${color}|${outline ? 1 : 0}|${text}`;
        spec = { kind, lines, fontPx, weight, color, outline };
      }
      if (texKey === s.texKey) continue;
      if (s.texKey) this.release(s.texKey);
      s.texKey = texKey;
      if (texKey && spec) {
        let e = this.cache.get(texKey);
        if (!e) {
          e = this.makeTexture(spec);
          this.cache.set(texKey, e);
        }
        e.refs++;
        const hadMap = s.material.map !== null;
        s.material.map = e.tex;
        if (!hadMap) s.material.needsUpdate = true;
        this.place(s, e);
      }
      s.mesh.visible = this.visible && texKey !== null;
    }
    for (const [k, e] of this.cache) {
      if (e.refs > 0) continue;
      e.tex.dispose();
      this.cache.delete(k);
    }
  }

  private release(texKey: string): void {
    const e = this.cache.get(texKey);
    if (e) e.refs--;
  }

  /** Đặt tấm nhãn trên mặt phím: đáy nhãn cách mép trước mặt phẳng `margin`. */
  private place(s: Slot, e: TexEntry): void {
    const geo = s.key.mesh.geometry;
    if (!geo.boundingBox) geo.computeBoundingBox();
    const bb = geo.boundingBox!;
    const black = s.key.black;
    // Toạ độ local phím: origin ở mép sau, đáy phím; +Z về phía người chơi (xem PianoScene.keyTopPoint).
    const front = bb.max.z - (black ? BLACK_TOP_SLOPE : 0);
    const margin = (black ? KINDS.black : KINDS.white).margin;
    s.mesh.position.set(0, bb.max.y + LIFT, front - margin - e.h / 2);
    s.mesh.scale.set(e.w, 1, e.h);
  }

  private makeTexture(spec: {
    kind: Kind;
    lines: string[];
    fontPx: number;
    weight: number;
    color: string;
    outline: boolean;
  }): TexEntry {
    const { kind, lines, fontPx, weight, color, outline } = spec;
    const padPx = kind.pad * PX_PER_M;
    const lineH = fontPx * LINE_H;
    const wPx = Math.ceil(kind.width * PX_PER_M);
    const hPx = Math.ceil(lines.length * lineH * STRETCH + 2 * padPx);
    const canvas = document.createElement('canvas');
    canvas.width = wPx;
    canvas.height = hPx;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.font = `${weight} ${fontPx}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.scale(kind.squeeze, STRETCH);
      const x = wPx / 2 / kind.squeeze;
      // Dòng đầu ở trên canvas = phía trong phím (xa người chơi), dòng cuối gần mép trước.
      lines.forEach((line, i) => {
        const y = padPx / STRETCH + lineH * (i + 0.5) + fontPx * 0.04; // chữ có dấu: hạ nhẹ cho cân
        if (outline) {
          ctx.strokeStyle = 'rgba(17, 24, 39, 0.85)';
          ctx.lineWidth = fontPx * 0.16;
          ctx.strokeText(line, x, y);
        }
        ctx.fillStyle = color;
        ctx.fillText(line, x, y);
      });
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.anisotropy;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    return { tex, refs: 0, w: wPx / PX_PER_M, h: hPx / PX_PER_M };
  }
}
