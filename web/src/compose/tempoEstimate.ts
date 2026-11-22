// Thu tự do (E8): người chơi không theo tiếng tíc → đoán nhịp độ + dò phách từ thời điểm bấm phím, rồi đổi giây → phách.
//
// 1. Gộp các nốt bấm gần nhau (≤ 50 ms, hợp âm) thành một lần khởi âm.
// 2. Nhịp độ: thử chu kỳ phách 40–200 BPM; mỗi chu kỳ đo độ "thẳng hàng" của các lần khởi âm theo pha (độ dài vectơ trung
//    bình của e^{2πi·t/p}), tính theo từng cửa sổ ~8 giây rồi lấy trung bình — người chơi nhanh / chậm dần vẫn thẳng hàng
//    trong từng cửa sổ. Nhân với một tiên nghiệm quanh 100 BPM để không chọn nhịp gấp đôi / một nửa vô cớ. Chuỗi móc đơn
//    đều vẫn có thể bị đọc thành nốt đen ở nhịp gấp đôi — giao diện có nút ×2 / ÷2.
// 3. Dò phách: phách đầu = lần khởi âm đầu (người chơi thường vào ở đầu phách); mỗi phách dự đoán phách sau theo chu kỳ hiện
//    tại, có khởi âm gần (±25 % chu kỳ) thì kéo phách về phía đó một nửa và chỉnh chu kỳ một chút (giới hạn ±15 %).
// 4. Giây → phách: nội suy tuyến tính giữa các phách đã dò (ngoài hai đầu: ngoại suy theo chu kỳ đầu / cuối).

export interface BeatTrack {
  /** Nhịp độ trung bình (BPM, theo phách dò được). */
  bpm: number;
  /** Thời điểm từng phách (giây, tăng dần, ít nhất 2). */
  beats: number[];
}

const CHORD_GAP = 0.05;
const WINDOW = 8;
const HOP = 4;

/** Nhịp độ có điểm cao nhất (BPM) cho các lần khởi âm đã gộp. */
function bestPeriod(onsets: number[]): number {
  const t0 = onsets[0];
  const t1 = onsets[onsets.length - 1];
  const windows: number[][] = [];
  for (let w = t0; w === t0 || w + WINDOW / 2 < t1; w += HOP) {
    const sel = onsets.filter((t) => t >= w && t < w + WINDOW);
    if (sel.length >= 3) windows.push(sel);
  }
  if (!windows.length) windows.push(onsets);
  let best = 100;
  let bestScore = -1;
  for (let bpm = 40; bpm <= 200; bpm += 0.5) {
    const p = 60 / bpm;
    let sum = 0;
    let weight = 0;
    for (const win of windows) {
      // Thẳng hàng theo lưới NỬA phách (nốt móc đơn rơi giữa phách không làm giảm điểm)…
      const half = p / 2;
      let re = 0;
      let im = 0;
      for (const t of win) {
        const a = (2 * Math.PI * t) / half;
        re += Math.cos(a);
        im += Math.sin(a);
      }
      const r = Math.hypot(re, im) / win.length;
      // …nhân với độ phủ: tỉ lệ phách (trong khoảng có nốt) có nốt rơi gần. Nhịp gấp đôi thì nửa số phách trống.
      const origin = ((Math.atan2(im, re) / (2 * Math.PI)) * half + half) % half;
      let cover = 0;
      for (const shift of [0, half]) {
        const o = origin + shift;
        const k0 = Math.ceil((win[0] - o) / p - 0.15);
        const k1 = Math.floor((win[win.length - 1] - o) / p + 0.15);
        if (k1 < k0) continue;
        let hit = 0;
        for (let k = k0; k <= k1; k++) {
          const at = o + k * p;
          if (win.some((t) => Math.abs(t - at) <= p * 0.15)) hit++;
        }
        cover = Math.max(cover, hit / (k1 - k0 + 1));
      }
      sum += r * r * cover * win.length;
      weight += win.length;
    }
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 100) / 0.7) ** 2);
    const score = (sum / weight) * prior;
    if (score > bestScore) {
      bestScore = score;
      best = bpm;
    }
  }
  return best;
}

/** Gộp thời điểm bấm (giây) thành các lần khởi âm (sắp xếp, bỏ nốt cách nốt trước ≤ 50 ms). */
export function mergeOnsets(times: readonly number[]): number[] {
  const out: number[] = [];
  for (const t of [...times].sort((a, b) => a - b)) if (!out.length || t - out[out.length - 1] > CHORD_GAP) out.push(t);
  return out;
}

/** Nhịp độ đoán được (BPM) từ thời điểm bấm phím; null nếu quá ít nốt (< 4 lần khởi âm). */
export function guessBpm(times: readonly number[]): number | null {
  const onsets = mergeOnsets(times);
  return onsets.length < 4 ? null : bestPeriod(onsets);
}

/**
 * Dò phách theo nhịp độ `bpm` (mặc định: guessBpm). Người dùng sửa nhịp đoán nhầm bằng ×2 / ÷2 hoặc gõ BPM → truyền vào đây.
 * Trả null khi quá ít nốt (< 4 lần khởi âm).
 *
 * Giới hạn đã biết (không tránh được chỉ từ thời điểm bấm): nốt đen ở 160 BPM trùng hệt móc đơn ở 80 BPM (thuật toán
 * nghiêng về 60–140); bài toàn nốt trắng / tròn quá thưa để biết phách.
 */
export function estimateBeats(times: readonly number[], bpm?: number): BeatTrack | null {
  const onsets = mergeOnsets(times);
  if (onsets.length < 4) return null;
  const bpm0 = Math.min(240, Math.max(30, bpm ?? bestPeriod(onsets)));
  const p0 = 60 / bpm0;
  const end = onsets[onsets.length - 1];
  const beats = [onsets[0]];
  let period = p0;
  while (beats[beats.length - 1] < end + period * 0.5 && beats.length < 10_000) {
    const predicted = beats[beats.length - 1] + period;
    let near: number | null = null;
    for (const t of onsets) {
      if (Math.abs(t - predicted) <= period * 0.25 && (near === null || Math.abs(t - predicted) < Math.abs(near - predicted))) near = t;
    }
    if (near === null) {
      beats.push(predicted);
      continue;
    }
    const err = near - predicted;
    beats.push(predicted + err * 0.5);
    period = Math.min(p0 * 1.15, Math.max(p0 * 0.85, period + err * 0.2));
  }
  if (beats.length < 2) beats.push(beats[0] + p0);
  const gaps = beats.slice(1).map((b, i) => b - beats[i]).sort((a, b) => a - b);
  const median = gaps[Math.floor(gaps.length / 2)];
  return { bpm: Math.round((60 / median) * 10) / 10, beats };
}

/** Vị trí theo phách (0 = phách đầu) của thời điểm `t` (giây) trên đường phách đã dò. */
export function timeToBeat(track: BeatTrack, t: number): number {
  const b = track.beats;
  if (t <= b[0]) return (t - b[0]) / (b[1] - b[0]);
  const last = b.length - 1;
  if (t >= b[last]) return last + (t - b[last]) / (b[last] - b[last - 1]);
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (b[mid] <= t) lo = mid;
    else hi = mid;
  }
  return lo + (t - b[lo]) / (b[lo + 1] - b[lo]);
}
