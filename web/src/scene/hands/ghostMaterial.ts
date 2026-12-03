// Vật liệu "tay ma": bán trong suốt, viền fresnel, đầu ngón đang bấm phát sáng.
//
// Vẽ 2 pass để lưới tự chồng lên nhau (ngón trước lòng bàn tay, 2 tay chồng nhau) không bị cộng
// alpha thành mảng đậm:
//   1. depth pre-pass: colorWrite = false, depthWrite = true → chỉ ghi độ sâu mặt gần nhất;
//   2. color pass: depthWrite = false, depthFunc = LessEqual → chỉ mặt gần nhất qua được depth test,
//      mỗi pixel được tô đúng 1 lần.
// Cả 2 pass đều là transparent (nằm trong danh sách vẽ sau mọi vật đục), sắp theo renderOrder:
// pre-pass của CẢ 2 tay (HAND_DEPTH_ORDER) vẽ trước color pass của cả 2 tay (HAND_COLOR_ORDER).
// Nếu pre-pass nằm trong danh sách vật đục, nó sẽ ghi độ sâu trước khi vẽ phím → phím sau tay bị
// khuyết. Cả 2 pass dùng chung geometry + skeleton (2 SkinnedMesh bind cùng Skeleton).

import * as THREE from 'three';

export const HAND_DEPTH_ORDER = 20;
export const HAND_COLOR_ORDER = 21;
export const HAND_LABEL_ORDER = 22;

const vertexShader = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
#include <logdepthbuf_pars_vertex>

attribute float aFinger; // 0 = ngón cái … 4 = ngón út, -1 = lòng bàn tay
attribute float aTip;    // 0..1: thuộc đốt cuối / đầu ngón tới mức nào
attribute float aFade;   // 0..1: phần cẳng tay sau cổ tay mờ dần (lưới bị cắt ngang ở đó)
uniform float uGlow[5];

varying vec3 vNormalV;
varying vec3 vViewDir;
varying float vGlow;
varying float vFade;

void main() {
  vFade = aFade;
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  #include <logdepthbuf_vertex>
  vNormalV = normalize(transformedNormal);
  vViewDir = normalize(-mvPosition.xyz);
  int f = int(aFinger + 0.5);
  vGlow = (f >= 0 && f < 5) ? uGlow[f] * aTip : 0.0;
}
`;

const fragmentShader = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform vec3 uColor;     // màu thân (đã pha màu tay)
uniform vec3 uRimColor;  // màu viền
uniform vec3 uGlowColor; // màu đầu ngón đang bấm
uniform float uOpacity;  // độ đục ở giữa
uniform float uRimOpacity;
uniform float uFade;     // 0..1 (ẩn/hiện mượt)

varying vec3 vNormalV;
varying vec3 vViewDir;
varying float vGlow;
varying float vFade;

void main() {
  #include <logdepthbuf_fragment>
  vec3 n = normalize(vNormalV);
  if (!gl_FrontFacing) n = -n;
  float ndv = clamp(abs(dot(n, normalize(vViewDir))), 0.0, 1.0);
  float rim = pow(1.0 - ndv, 2.0);
  // Ánh sáng giả (hướng cố định trong không gian camera) để đọc được khối, không dùng đèn của scene.
  float light = 0.62 + 0.38 * max(0.0, dot(n, normalize(vec3(-0.35, 0.8, 0.5))));
  vec3 col = mix(uColor * light, uRimColor, rim);
  float glow = clamp(vGlow, 0.0, 1.0);
  col = mix(col, uGlowColor, glow * 0.85) + uGlowColor * glow * 0.6;
  float alpha = mix(uOpacity, uRimOpacity, rim);
  alpha = max(alpha, glow * 0.8) * uFade * (1.0 - vFade);
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export interface GhostMaterials {
  depth: THREE.Material;
  color: THREE.ShaderMaterial;
  /** Độ sáng đầu ngón 0..1 theo thứ tự ngón cái → ngón út (gán trực tiếp vào mảng). */
  glow: number[];
  setFade(v: number): void;
  /** Đổi màu tay (người dùng chọn lại màu trong Cài đặt). */
  setTint(tint: number): void;
  dispose(): void;
}

/** Tạo cặp vật liệu (pre-pass + color) cho một tay. `tint`: màu tay (0x38bdf8 phải, 0xf59e0b trái). */
export function createGhostMaterials(tint: number): GhostMaterials {
  const body = new THREE.Color();
  const rimColor = new THREE.Color();
  const glowColor = new THREE.Color();
  const tintTo = (tint: number) => {
    const handTint = new THREE.Color(tint);
    body.set(0xe8edf2).lerp(handTint, 0.42);
    rimColor.set(0xffffff).lerp(handTint, 0.75);
    glowColor.set(0xffffff).lerp(handTint, 0.4);
  };
  tintTo(tint);
  const glow = [0, 0, 0, 0, 0];

  const depth = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: true,
    transparent: true, // nằm trong danh sách transparent → vẽ sau phím (xem đầu file)
  });

  const color = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uColor: { value: body },
      uRimColor: { value: rimColor },
      uGlowColor: { value: glowColor },
      uOpacity: { value: 0.26 },
      uRimOpacity: { value: 0.9 },
      uFade: { value: 1 },
      uGlow: { value: glow },
    },
    transparent: true,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
    side: THREE.FrontSide,
  });

  return {
    depth,
    color,
    glow,
    setFade(v) {
      color.uniforms.uFade.value = v;
    },
    setTint: tintTo,
    dispose() {
      depth.dispose();
      color.dispose();
    },
  };
}

/** Thêm thuộc tính aFinger / aTip vào geometry của tay, suy ra từ trọng số skin theo tên xương. */
export function addFingerAttributes(geometry: THREE.BufferGeometry, boneNames: string[]): void {
  const FINGER_PREFIX = ['thumb', 'index', 'middle', 'ring', 'pinky'];
  const finger = boneNames.map((n) => FINGER_PREFIX.findIndex((p) => n.startsWith(p)));
  const tipness = boneNames.map((n) => (n.endsWith('-tip') ? 1 : n.endsWith('phalanx-distal') ? 1 : n.endsWith('intermediate') ? 0.25 : 0));
  // Ngón cái không có đốt intermediate: đốt proximal của ngón cái tính như intermediate.
  boneNames.forEach((n, i) => {
    if (n === 'thumb-phalanx-proximal') tipness[i] = 0.25;
  });
  const idx = geometry.getAttribute('skinIndex');
  const wts = geometry.getAttribute('skinWeight');
  const count = idx.count;
  const aFinger = new Float32Array(count);
  const aTip = new Float32Array(count);
  for (let v = 0; v < count; v++) {
    const fw = [0, 0, 0, 0, 0];
    let tip = 0;
    let palm = 0;
    for (let k = 0; k < 4; k++) {
      const b = idx.getComponent(v, k);
      const w = wts.getComponent(v, k);
      if (w <= 0) continue;
      const f = finger[b];
      if (f >= 0) fw[f] += w;
      else palm += w;
      tip += w * tipness[b];
    }
    let best = -1;
    let bw = palm;
    for (let f = 0; f < 5; f++) if (fw[f] > bw) (best = f), (bw = fw[f]);
    aFinger[v] = best;
    aTip[v] = best >= 0 ? Math.min(1, tip) : 0;
  }
  // Lưới gốc ở tư thế bind = không gian tay (cổ tay ở gốc, ngón về −Z): z > 0 là cẳng tay.
  const pos = geometry.getAttribute('position');
  const aFade = new Float32Array(count);
  for (let v = 0; v < count; v++) aFade[v] = THREE.MathUtils.smoothstep(pos.getZ(v), 0.0, 0.03);
  geometry.setAttribute('aFade', new THREE.BufferAttribute(aFade, 1));
  geometry.setAttribute('aFinger', new THREE.BufferAttribute(aFinger, 1));
  geometry.setAttribute('aTip', new THREE.BufferAttribute(aTip, 1));
}

/** Sprite số ngón (1–5) vẽ trên canvas. */
export function createFingerLabelTextures(): THREE.CanvasTexture[] {
  const out: THREE.CanvasTexture[] = [];
  for (let n = 1; n <= 5; n++) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    g.fillStyle = 'rgba(15, 18, 24, 0.78)';
    g.beginPath();
    g.arc(32, 32, 28, 0, Math.PI * 2);
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    g.stroke();
    g.fillStyle = '#ffffff';
    g.font = 'bold 38px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(n), 32, 34);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    out.push(tex);
  }
  return out;
}
