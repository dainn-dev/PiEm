// Toán thuần cho camera tập trung: chọn dải phím cần nhìn, vùng đệm chống giật, khoảng cách camera.
// Không phụ thuộc three.js để test được bằng `node --experimental-strip-types`.
//
// Toạ độ thế giới (giống piano.glb trong three.js): bàn phím chạy dọc trục X (A0 bên trái),
// mép trước phím ở z = 0, mép sau phím trắng ở z = -0.15, Y hướng lên, mặt phím trắng ở y ≈ 0.022.

export type Range = [number, number];

export const FIRST_KEY = 21; // A0
export const LAST_KEY = 108; // C8

// ------------------------------------------------------------------ hình học phím
// Khớp với blender/build_piano.py (W, GAP, BW, BLACK_OFFSET...).

export const WHITE_PITCH = 0.0235; // bước phím trắng (m)
const GAP = 0.001;
export const BLACK_WIDTH = 0.0137;
const N_WHITE = 52;
const X0 = (-N_WHITE * WHITE_PITCH) / 2; // mép trái phím A0
/** Độ sâu phím trắng (m) và độ cao mặt phím: dùng để ước lượng phần cần lọt khung theo chiều dọc. */
export const KEY_DEPTH = 0.15;
export const KEY_TOP_Y = 0.022;

const BLACK_PCS = new Set([1, 3, 6, 8, 10]);
const WHITE_OFFSET: Record<number, number> = { 0: 0, 2: 1, 4: 2, 5: 3, 7: 4, 9: 5, 11: 6 };
const BLACK_OFFSET: Record<number, number> = {
  1: (1.5 * 3) / 5,
  3: (3.5 * 3) / 5,
  6: 3 + (1.5 * 4) / 7,
  8: 3 + (3.5 * 4) / 7,
  10: 3 + (5.5 * 4) / 7,
};

export const isBlack = (midi: number): boolean => BLACK_PCS.has(((midi % 12) + 12) % 12);

/** x mép trái phím C của octave chứa midi (C0 nằm ngoài đàn, bên trái A0). */
function octaveCX(midi: number): number {
  const c = midi - (midi % 12);
  return X0 + (2 + (7 * (c - 24)) / 12) * WHITE_PITCH;
}

/** Mép trái/phải (x, m) của một phím. */
export function keyExtentX(midi: number): Range {
  const pc = midi % 12;
  if (isBlack(midi)) {
    const xc = octaveCX(midi) + BLACK_OFFSET[pc] * WHITE_PITCH;
    return [xc - BLACK_WIDTH / 2, xc + BLACK_WIDTH / 2];
  }
  const xl = octaveCX(midi) + WHITE_OFFSET[pc] * WHITE_PITCH;
  return [xl + GAP / 2, xl + WHITE_PITCH - GAP / 2];
}

/** Tâm x của một phím. */
export function keyCenterX(midi: number): number {
  const [a, b] = keyExtentX(midi);
  return (a + b) / 2;
}

/** Bề rộng thế giới [trái, phải] của dải phím [lo, hi]. */
export function rangeExtentX(lo: number, hi: number): Range {
  return [keyExtentX(lo)[0], keyExtentX(hi)[1]];
}

/**
 * Biên x [trái, phải] của dải phím [lo, hi] tính theo ô phím trắng (gồm cả khe giữa các phím): ô của phím trắng thấp nhất
 * tới ô của phím trắng cao nhất. lo/hi phải là phím trắng. Dải phím 2D của nốt rơi chia đúng theo các ô này.
 */
export function cellExtentX(lo: number, hi: number): Range {
  return [keyExtentX(lo)[0] - GAP / 2, keyExtentX(hi)[1] + GAP / 2];
}

/**
 * Dải phím của bảng nốt rơi cho vùng nốt [lo, hi] của bài: chừa 2 phím mỗi bên, tối thiểu `minSpan` bán cung,
 * kẹp trong đàn, hai đầu là phím trắng. Camera nhìn từ trên xuống dùng cùng dải này để đàn 3D khớp làn nốt rơi.
 */
export function fallingRange(songRange: Range, minSpan = 24): Range {
  let lo = songRange[0] - 2;
  let hi = songRange[1] + 2;
  if (hi - lo < minSpan) {
    const c = (lo + hi) / 2;
    lo = Math.round(c - minSpan / 2);
    hi = lo + minSpan;
  }
  lo = Math.max(FIRST_KEY, lo);
  hi = Math.min(LAST_KEY, hi);
  while (isBlack(lo)) lo--;
  while (isBlack(hi)) hi++;
  return [lo, hi];
}

// ------------------------------------------------------------------ dải note sắp tới

/** Tối thiểu cần ở note: start/end tính bằng giây. */
export interface TimedNote {
  midi: number;
  start: number;
  end: number;
}

/** Chỉ số đầu tiên có start >= t (notes sắp theo start). */
export function lowerBound(notes: readonly TimedNote[], t: number): number {
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (notes[mid].start < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Dải [midi thấp, cao] của các note đang kêu tại `time` hoặc bắt đầu trong (time, time + windowSec].
 * Chỉ duyệt các note có start trong [time − maxNoteDuration, time + windowSec] (binary search 2 đầu),
 * nên chi phí tỉ lệ với số note trong cửa sổ chứ không phải cả bài. Không có note nào → null.
 */
export function upcomingRange(
  notes: readonly TimedNote[],
  time: number,
  windowSec: number,
  maxNoteDuration: number,
): Range | null {
  const from = lowerBound(notes, time - maxNoteDuration);
  const to = lowerBound(notes, time + windowSec + 1e-9); // note start == time + window vẫn tính
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = from; i < to; i++) {
    const n = notes[i];
    if (n.end <= time) continue; // đã tắt
    if (n.midi < lo) lo = n.midi;
    if (n.midi > hi) hi = n.midi;
  }
  return lo <= hi ? [lo, hi] : null;
}

/** Hợp 2 dải (null = rỗng). */
export function unionRange(a: Range | null, b: Range | null): Range | null {
  if (!a) return b;
  if (!b) return a;
  return [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
}

// ------------------------------------------------------------------ dải khung hình

export interface FrameOptions {
  /** Số phím (bán cung) chừa thêm mỗi bên note ngoài cùng. */
  pad: number;
  /** Độ rộng tối thiểu (bán cung) để camera không zoom sát quá mức. 24 = 2 octave. */
  minSpan: number;
}

export const DEFAULT_FRAME: FrameOptions = { pad: 2, minSpan: 24 };

/**
 * Dải phím nên đưa vào khung cho dải note [lo, hi]: chừa `pad`, nới đủ `minSpan` quanh tâm,
 * dịch vào trong nếu chạm đầu đàn, rồi nới ra tới phím trắng ở 2 đầu (khung luôn bắt đầu/kết thúc ở phím trắng).
 */
export function frameRange(lo: number, hi: number, opts: FrameOptions = DEFAULT_FRAME): Range {
  let a = lo - opts.pad;
  let b = hi + opts.pad;
  const missing = opts.minSpan - (b - a);
  if (missing > 0) {
    a -= Math.floor(missing / 2);
    b += Math.ceil(missing / 2);
  }
  // Chạm đầu đàn → dịch phần thừa sang phía bên kia (giữ độ rộng).
  if (a < FIRST_KEY) {
    b += FIRST_KEY - a;
    a = FIRST_KEY;
  }
  if (b > LAST_KEY) {
    a -= b - LAST_KEY;
    b = LAST_KEY;
  }
  a = Math.max(FIRST_KEY, a);
  b = Math.min(LAST_KEY, b);
  while (a > FIRST_KEY && isBlack(a)) a--;
  while (b < LAST_KEY && isBlack(b)) b++;
  return [a, b];
}

// ------------------------------------------------------------------ vùng đệm (hysteresis)

export interface HysteresisOptions {
  /** Lề trong (tỉ lệ độ rộng khung, mỗi bên): note lấn vào lề này là phải dời khung. */
  safeMargin: number;
  /** Lề trong tối đa (bán cung), để khung rộng không có lề quá dày. */
  maxSafeMargin: number;
  /** Khi dời khung: note mới cách mép vùng an toàn ít nhất bấy nhiêu bán cung (chống dời liên tục). */
  slack: number;
  /** Khung mong muốn hẹp hơn tỉ lệ này so với khung hiện tại thì mới tính chuyện zoom vào. */
  shrinkRatio: number;
  /** Phải hẹp liên tục bao lâu (giây, giờ thực) mới zoom vào. */
  shrinkHold: number;
}

export const DEFAULT_HYSTERESIS: HysteresisOptions = {
  safeMargin: 0.15,
  maxSafeMargin: 3,
  slack: 1,
  shrinkRatio: 0.7,
  shrinkHold: 1.5,
};

/** Vùng an toàn bên trong khung: bỏ lề mỗi bên (phía chạm đầu đàn thì không bỏ vì không dời thêm được). */
export function safeZone(frame: Range, margin: number, maxMargin = Infinity): Range {
  const m = Math.min(maxMargin, (frame[1] - frame[0]) * margin);
  return [frame[0] <= FIRST_KEY ? FIRST_KEY : frame[0] + m, frame[1] >= LAST_KEY ? LAST_KEY : frame[1] - m];
}

/**
 * Khung mong muốn cho dải note: frameRange rồi nới thêm cho tới khi note nằm trong vùng an toàn
 * (cách mép vùng ít nhất `slack`). Nhờ vậy ngay sau khi dời khung, note không còn chạm lề → không dời liên tục.
 */
export function safeFrame(
  notes: Range,
  frame: FrameOptions = DEFAULT_FRAME,
  hyst: HysteresisOptions = DEFAULT_HYSTERESIS,
): Range {
  let [a, b] = frameRange(notes[0], notes[1], frame);
  for (let i = 0; i < LAST_KEY - FIRST_KEY; i++) {
    const [zlo, zhi] = safeZone([a, b], hyst.safeMargin, hyst.maxSafeMargin);
    const lowOk = a <= FIRST_KEY || notes[0] >= zlo + hyst.slack;
    const highOk = b >= LAST_KEY || notes[1] <= zhi - hyst.slack;
    if (lowOk && highOk) break;
    if (!lowOk) do a--; while (a > FIRST_KEY && isBlack(a));
    if (!highOk) do b++; while (b < LAST_KEY && isBlack(b));
  }
  return [Math.max(FIRST_KEY, a), Math.min(LAST_KEY, b)];
}

/**
 * Khung mong muốn từ 2 tầng nhìn trước:
 * - `must`: note trong cửa sổ gần (~1 s) — bắt buộc phải thấy;
 * - `want`: note trong cửa sổ xa (vài giây) — đưa vào nếu khung gộp không rộng quá `maxSpan` bán cung,
 *   để khi bài nhảy xa (vd. 2 octave) camera không lùi ra sớm cả mấy giây mà chỉ ngay trước cú nhảy.
 */
export function chooseDesired(
  must: Range | null,
  want: Range | null,
  maxSpan: number,
  frame: FrameOptions = DEFAULT_FRAME,
  hyst: HysteresisOptions = DEFAULT_HYSTERESIS,
): Range | null {
  const all = unionRange(must, want);
  if (!all) return null;
  const wide = safeFrame(all, frame, hyst);
  if (!must || wide[1] - wide[0] <= maxSpan) return wide;
  return safeFrame(must, frame, hyst);
}

export type FrameDecision = 'hold' | 'expand' | 'shrink';

export interface HysteresisState {
  /** Khung đang nhắm tới (đã đệm, đã nới tới phím trắng). */
  frame: Range;
  /** Đã thấy khung mong muốn hẹp hơn hẳn được bao lâu (giây). */
  shrinkTimer: number;
}

/**
 * Quyết định có dời khung không (gọi mỗi frame, sửa `state` tại chỗ).
 * - `notes`: dải note thô cần nhìn (cửa sổ nhìn trước, đã gồm note đang kêu) — null = không có gì → giữ khung.
 * - `desired`: khung mong muốn ứng với `notes` (safeFrame).
 * Quy tắc:
 * 1. Note lấn ra ngoài vùng an toàn → nhảy ngay sang `desired` ('expand': dời/zoom ra nhanh).
 *    Vì cửa sổ nhìn trước vài giây, camera bắt đầu dời trước khi note thực sự rơi ra ngoài khung.
 * 2. `desired` hẹp hơn hẳn (< shrinkRatio) liên tục `shrinkHold` giây → zoom vào ('shrink': chậm).
 * 3. Còn lại giữ nguyên ('hold').
 */
export function decideFrame(
  state: HysteresisState,
  notes: Range | null,
  desired: Range | null,
  dt: number,
  opts: HysteresisOptions = DEFAULT_HYSTERESIS,
): FrameDecision {
  if (!notes || !desired) {
    state.shrinkTimer = 0;
    return 'hold';
  }
  const [zlo, zhi] = safeZone(state.frame, opts.safeMargin, opts.maxSafeMargin);
  if (notes[0] < zlo || notes[1] > zhi) {
    state.frame = [desired[0], desired[1]];
    state.shrinkTimer = 0;
    return 'expand';
  }
  const cur = state.frame[1] - state.frame[0];
  const want = desired[1] - desired[0];
  if (want < cur * opts.shrinkRatio) {
    state.shrinkTimer += dt;
    if (state.shrinkTimer >= opts.shrinkHold) {
      state.frame = [desired[0], desired[1]];
      state.shrinkTimer = 0;
      return 'shrink';
    }
  } else {
    state.shrinkTimer = 0;
  }
  return 'hold';
}

// ------------------------------------------------------------------ khoảng cách camera

export interface FitParams {
  /** Bề rộng thế giới của dải phím (m). */
  width: number;
  /** Độ sâu cần lọt khung theo chiều dọc (m), mặc định cả phím trắng. */
  depth?: number;
  /** Độ cao cần lọt khung (m), vd. mặt phím + nắp phím phía sau. */
  height?: number;
  /** Mép trước phím nằm trước điểm nhìn bao xa theo +z (m): mép gần camera trông to hơn nên cần lùi thêm. */
  frontOffset?: number;
  vfovDeg: number;
  aspect: number;
  /** Góc ngẩng so với mặt phẳng ngang (90 = nhìn thẳng từ trên xuống). */
  elevationDeg: number;
  /** Khoảng trống thêm mỗi bên (tỉ lệ nửa khung), vd. 0.04. */
  margin?: number;
}

/**
 * Khoảng cách camera → điểm nhìn để dải phím vừa khít bề ngang, camera nhìn từ phía trước
 * (azimuth 0) với góc ngẩng cho trước. Lấy max của 2 ràng buộc:
 * - ngang: điểm mép trước ở độ sâu d − frontOffset·cos(el) phải thấy được nửa bề rộng;
 * - dọc: hình chiếu độ sâu phím (depth·sin el) và độ cao (height·cos el) lọt nửa vfov
 *   (quan trọng khi khung hẹp-cao, vd. cửa sổ dọc, hoặc rất rộng-thấp với dải hẹp).
 */
export function fitDistance(p: FitParams): number {
  const depth = p.depth ?? KEY_DEPTH;
  const height = p.height ?? 0.04;
  const front = p.frontOffset ?? 0;
  const margin = 1 + (p.margin ?? 0);
  const el = (p.elevationDeg * Math.PI) / 180;
  const tanV = Math.tan((p.vfovDeg * Math.PI) / 360);
  const tanH = tanV * p.aspect;
  const horizontal = ((p.width / 2) * margin) / tanH + front * Math.cos(el);
  const vertical = (((depth * Math.sin(el) + height * Math.cos(el)) / 2) * margin) / tanV;
  return Math.max(horizontal, vertical);
}

export type Vec3 = [number, number, number];

/** Vị trí camera từ điểm nhìn + toạ độ cầu (azimuth 0 = phía trước bàn phím, +z; dương = lệch sang phải). */
export function orbitPosition(target: Vec3, distance: number, azimuthDeg: number, elevationDeg: number): Vec3 {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  const h = Math.cos(el) * distance;
  return [target[0] + Math.sin(az) * h, target[1] + Math.sin(el) * distance, target[2] + Math.cos(az) * h];
}

/** Trục phải/lên của camera nhìn theo azimuth/góc ngẩng (về phía điểm nhìn). */
export function cameraAxes(azimuthDeg: number, elevationDeg: number): { right: Vec3; up: Vec3 } {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  const right: Vec3 = [Math.cos(az), 0, -Math.sin(az)];
  // up = right × forward, forward = −(sin az·cos el, sin el, cos az·cos el)
  const up: Vec3 = [-Math.sin(az) * Math.sin(el), Math.cos(el), -Math.cos(az) * Math.sin(el)];
  return { right, up };
}

/**
 * Chiếu điểm lên NDC của camera đặt tại `eye` nhìn vào `target` (up = +Y). Trả về [x, y, độ sâu];
 * độ sâu ≤ 0 nghĩa là điểm ở sau camera.
 */
export function projectNdc(eye: Vec3, target: Vec3, vfovDeg: number, aspect: number, p: Vec3): Vec3 {
  // Trục camera: f = hướng nhìn, r = phải, u = lên.
  let fx = target[0] - eye[0];
  let fy = target[1] - eye[1];
  let fz = target[2] - eye[2];
  const fl = Math.hypot(fx, fy, fz);
  fx /= fl;
  fy /= fl;
  fz /= fl;
  // r = f × up(0,1,0)
  let rx = -fz;
  let rz = fx;
  const rl = Math.hypot(rx, rz) || 1;
  rx /= rl;
  rz /= rl;
  // u = r × f
  const ux = -rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy;
  const dx = p[0] - eye[0];
  const dy = p[1] - eye[1];
  const dz = p[2] - eye[2];
  const depth = dx * fx + dy * fy + dz * fz;
  const tanV = Math.tan((vfovDeg * Math.PI) / 360);
  const x = (dx * rx + dz * rz) / (depth * tanV * aspect);
  const y = (dx * ux + dy * uy + dz * uz) / (depth * tanV);
  return [x, y, depth];
}

/** Vùng màn hình dùng được (NDC, -1..1), vd. trừ phần bị thanh điều khiển che ở dưới. */
export interface NdcWindow {
  left: number;
  right: number;
  bottom: number;
  top: number;
}

export const FULL_WINDOW: NdcWindow = { left: -1, right: 1, bottom: -1, top: 1 };

export interface FitResult {
  distance: number;
  /** Dịch điểm nhìn (và camera) theo trục phải/lên của camera để nội dung nằm giữa `window`. */
  offset: Vec3;
}

/**
 * Khoảng cách nhỏ nhất (tìm nhị phân) để mọi điểm `points` lọt vùng `window` (thu thêm `margin` mỗi bên),
 * với điểm nhìn, azimuth, góc ngẩng cho trước. Camera được tịnh tiến song song mặt phẳng ảnh để `target`
 * hiện ở tâm của `window` thay vì tâm màn hình. Dùng cho mọi góc, kể cả nghiêng (side) nơi công thức
 * trực diện (fitDistance) không còn đúng.
 */
export function fitView(
  points: readonly Vec3[],
  target: Vec3,
  azimuthDeg: number,
  elevationDeg: number,
  vfovDeg: number,
  aspect: number,
  margin = 0.04,
  window: NdcWindow = FULL_WINDOW,
  minDist = 0.05,
  maxDist = 10,
): FitResult {
  const { right, up } = cameraAxes(azimuthDeg, elevationDeg);
  const tanV = Math.tan((vfovDeg * Math.PI) / 360);
  const cx = (window.left + window.right) / 2;
  const cy = (window.bottom + window.top) / 2;
  const offsetAt = (d: number): Vec3 => {
    const sx = -cx * d * tanV * aspect;
    const sy = -cy * d * tanV;
    return [right[0] * sx + up[0] * sy, right[1] * sx + up[1] * sy, right[2] * sx + up[2] * sy];
  };
  const fits = (d: number) => {
    const o = offsetAt(d);
    const look: Vec3 = [target[0] + o[0], target[1] + o[1], target[2] + o[2]];
    const eye = orbitPosition(look, d, azimuthDeg, elevationDeg);
    for (const p of points) {
      const [x, y, depth] = projectNdc(eye, look, vfovDeg, aspect, p);
      if (depth <= 0.01) return false;
      if (x < window.left + margin || x > window.right - margin) return false;
      if (y < window.bottom + margin || y > window.top - margin) return false;
    }
    return true;
  };
  let distance: number;
  if (fits(minDist)) distance = minDist;
  else if (!fits(maxDist)) distance = maxDist;
  else {
    let lo = minDist;
    let hi = maxDist;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid;
      else lo = mid;
    }
    distance = hi;
  }
  return { distance, offset: offsetAt(distance) };
}

/** Như fitView với cả màn hình, chỉ trả về khoảng cách. */
export function fitDistanceNumeric(
  points: readonly Vec3[],
  target: Vec3,
  azimuthDeg: number,
  elevationDeg: number,
  vfovDeg: number,
  aspect: number,
  margin = 0.04,
): number {
  return fitView(points, target, azimuthDeg, elevationDeg, vfovDeg, aspect, margin).distance;
}

// ------------------------------------------------------------------ lò xo

/** Một giá trị theo lò xo tới hạn (critically damped): không vọt lố, độc lập frame rate. */
export interface Spring {
  value: number;
  velocity: number;
}

/**
 * Bước lò xo tới hạn, nghiệm chính xác (không phụ thuộc dt).
 * `smoothTime` ≈ thời gian đi được ~phần lớn quãng đường (ω = 2 / smoothTime).
 */
export function stepSpring(s: Spring, target: number, smoothTime: number, dt: number): void {
  const omega = 2 / Math.max(1e-4, smoothTime);
  const x = s.value - target;
  const e = Math.exp(-omega * dt);
  const temp = (s.velocity + omega * x) * dt;
  s.velocity = (s.velocity - omega * temp) * e;
  s.value = target + (x + temp) * e;
}
