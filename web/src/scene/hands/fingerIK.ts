// IK giải tích cho một ngón: chuỗi 3 đốt trong một mặt phẳng, mặt phẳng được xoay quanh trục
// "lên" của bàn tay (dạng/khép ngón) để chứa điểm đích.
//
// Mô hình (toạ độ không gian bàn tay):
// - Gốc B (khớp MCP của ngón 2–5; khớp CMC của ngón cái) cố định theo bàn tay.
// - Mặt phẳng ngón: e1 = hướng "thẳng" (góc 0), e2 = hướng gập (về phía lòng bàn tay),
//   a = e1 × e2 = trục gập. Xoay cả mặt phẳng quanh trục Y của bàn tay một góc ψ (giới hạn).
// - Góc tuyệt đối từng đốt: φ1 = θ1, φ2 = θ1 + θ2, φ3 = θ1 + θ2 + k·θ2 (khớp cuối gập theo khớp
//   giữa, như ngón thật: DIP ≈ 2/3 PIP). Góc dương = gập; giới hạn dưới ≥ 0 ở khớp giữa nên ngón
//   không bao giờ gập ngược.
// - Giải: |đích| quyết định θ2 (khoảng cách gốc→đầu ngón giảm đơn điệu theo θ2, chia đôi),
//   rồi θ1 = góc tới đích − góc của chuỗi khi θ1 = 0.

import * as THREE from 'three';

export interface FingerChainSpec {
  /** Độ dài 3 đốt (m): gốc→khớp 2, khớp 2→khớp 3, khớp 3→tâm đầu ngón. */
  lengths: [number, number, number];
  /** Hệ số khớp cuối theo khớp giữa. */
  k: number;
  /** Giới hạn θ1 (khớp gốc), θ2 (khớp giữa), rad. */
  theta1: [number, number];
  theta2: [number, number];
  /** Giới hạn góc xoay mặt phẳng ψ quanh trục Y bàn tay (rad, dấu theo trục Y của không gian tay). */
  yaw: [number, number];
  /** Hướng thẳng và hướng gập lúc ψ = 0 (đơn vị, vuông góc nhau). */
  e1: THREE.Vector3;
  e2: THREE.Vector3;
}

export interface FingerSolution {
  yaw: number;
  theta1: number;
  theta2: number;
  /** Vị trí 4 khớp (gốc, khớp 2, khớp 3, tâm đầu ngón) trong không gian bàn tay. */
  joints: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
  /** Trục gập của mặt phẳng đã xoay (đơn vị). */
  axis: THREE.Vector3;
  /** Khoảng cách còn thiếu tới đích (m), 0 nếu tới được. */
  error: number;
}

const Y = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();
const _a0 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();

export function newSolution(): FingerSolution {
  return {
    yaw: 0,
    theta1: 0,
    theta2: 0,
    joints: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()],
    axis: new THREE.Vector3(),
    error: 0,
  };
}

const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);

/** Góc ψ quanh Y để a(ψ)·v = 0 (đích nằm trong mặt phẳng), chọn nghiệm |ψ| nhỏ nhất, rồi kẹp. */
function solveYaw(a0: THREE.Vector3, v: THREE.Vector3, lim: [number, number]): number {
  // Ry(ψ)·a0 = (ax cosψ + az sinψ, ay, −ax sinψ + az cosψ)
  const A = a0.x * v.x + a0.z * v.z;
  const B = a0.z * v.x - a0.x * v.z;
  const C = a0.y * v.y;
  const R = Math.hypot(A, B);
  if (R < 1e-9) return 0;
  const phi = Math.atan2(B, A);
  const d = Math.acos(clamp(-C / R, -1, 1));
  const wrap = (x: number) => Math.atan2(Math.sin(x), Math.cos(x));
  const c1 = wrap(phi + d);
  const c2 = wrap(phi - d);
  const psi = Math.abs(c1) < Math.abs(c2) ? c1 : c2;
  return clamp(psi, lim[0], lim[1]);
}

/** Khoảng cách gốc→đầu ngón (2D) và góc của vector đó khi θ1 = 0. */
function chainEnd(L: [number, number, number], k: number, t2: number): [number, number] {
  const x = L[0] + L[1] * Math.cos(t2) + L[2] * Math.cos((1 + k) * t2);
  const y = L[1] * Math.sin(t2) + L[2] * Math.sin((1 + k) * t2);
  return [Math.hypot(x, y), Math.atan2(y, x)];
}

/**
 * Giải IK cho đích `target` (tâm đầu ngón, không gian bàn tay) từ gốc `base`.
 * Ghi kết quả vào `out` (tái dùng vector, không cấp phát).
 */
export function solveFinger(spec: FingerChainSpec, base: THREE.Vector3, target: THREE.Vector3, out: FingerSolution): FingerSolution {
  const v = _v.subVectors(target, base);
  _a0.crossVectors(spec.e1, spec.e2).normalize();
  const yaw = solveYaw(_a0, v, spec.yaw);
  _q.setFromAxisAngle(Y, yaw);
  const e1 = _e1.copy(spec.e1).applyQuaternion(_q);
  const e2 = _e2.copy(spec.e2).applyQuaternion(_q);
  out.axis.crossVectors(e1, e2).normalize();
  const tx = v.dot(e1);
  const ty = v.dot(e2);
  const dist = Math.hypot(tx, ty);

  const L = spec.lengths;
  const [lo2, hi2] = spec.theta2;
  let t2: number;
  if (dist >= chainEnd(L, spec.k, lo2)[0]) t2 = lo2;
  else if (dist <= chainEnd(L, spec.k, hi2)[0]) t2 = hi2;
  else {
    let a = lo2;
    let b = hi2;
    for (let i = 0; i < 24; i++) {
      const m = (a + b) / 2;
      if (chainEnd(L, spec.k, m)[0] > dist) a = m;
      else b = m;
    }
    t2 = (a + b) / 2;
  }
  const t1 = clamp(Math.atan2(ty, tx) - chainEnd(L, spec.k, t2)[1], spec.theta1[0], spec.theta1[1]);

  // Toạ độ các khớp.
  const e1x = e1.x, e1y = e1.y, e1z = e1.z;
  const e2x = e2.x, e2y = e2.y, e2z = e2.z;
  const [j0, j1, j2, j3] = out.joints;
  j0.copy(base);
  const seg = (from: THREE.Vector3, to: THREE.Vector3, len: number, ang: number) => {
    const c = Math.cos(ang) * len;
    const s = Math.sin(ang) * len;
    to.set(from.x + c * e1x + s * e2x, from.y + c * e1y + s * e2y, from.z + c * e1z + s * e2z);
  };
  seg(j0, j1, L[0], t1);
  seg(j1, j2, L[1], t1 + t2);
  seg(j2, j3, L[2], t1 + t2 + spec.k * t2);

  out.yaw = yaw;
  out.theta1 = t1;
  out.theta2 = t2;
  out.error = j3.distanceTo(target);
  return out;
}
