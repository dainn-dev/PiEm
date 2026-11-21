//! Nghe tiếng đàn qua micro: nhận các nốt piano vừa được đánh từ âm thanh (đơn âm và hợp âm).
//!
//! Hai bước, mỗi khung 10 ms:
//! 1. **Phát hiện khởi âm** bằng mức tăng của toàn phổ (spectral flux trên phổ nén log, 30 Hz–5 kHz): búa gõ dây làm
//!    cả phổ tăng vọt. Đỉnh cục bộ vượt ngưỡng thích nghi (theo trung vị gần đây) → một khởi âm.
//! 2. **Xác định nốt** ~60 ms sau khởi âm, khi tiếng đã ổn định trong cửa sổ phân tích: so **độ nổi bật** của từng phím
//!    với ngay trước khởi âm. Độ nổi bật = tổng có trọng số độ nổi của đỉnh phổ tại các bồi âm h·f0·√(1 + B·h²) so với các
//!    tần số sát bên (B: độ không hoà âm của dây đàn). Phím nhận khi độ tăng vượt ngưỡng và:
//!    - **độ phủ**: hầu hết các bồi âm đầu cùng tăng (phím thấp hơn chỉ trùng vài bồi âm với nốt mới — vd. Đô 3 có bồi
//!      âm chẵn trùng Đô 4 — bị loại);
//!    - không phải **bồi âm** của nốt thấp hơn vừa nhận (cách quãng 8 / 12 / 15 / 17…, yếu hơn);
//!    - không phải **nốt kề** (±1–2 phím) yếu hơn của nốt vừa nhận (bồi âm thấp của các nốt kề rơi vào cùng bin).
//!
//! Phổ tính trên hai độ phân giải: cửa sổ 2048 mẫu cho phím từ C5 trở lên, 4096 cho phím thấp hơn (nốt trầm và hợp âm
//! vài Hz). Gợi ý từ bản nhạc: nốt người chơi sắp phải bấm (`set_expected`) có ngưỡng thấp hơn và bỏ qua lọc bồi âm / nốt
//! kề; nốt app đang tự phát (`set_suppressed`, có thể lọt vào micro) cùng bồi âm của chúng có ngưỡng cao hơn hẳn.
//! Độ lệch chuẩn của đàn (A4) được ước lượng dần từ các nốt nhận chắc chắn.

mod fft;
#[cfg(test)]
mod tests;

use fft::Fft;
use serde::Serialize;

const FIRST: u8 = 21;
const KEYS: usize = 88;
const MAX_PARTIALS: usize = 10;
/// Nén log: c = ln(1 + GAMMA·biên độ).
const GAMMA: f32 = 1000.0;
/// Sàn tuyệt đối của biên độ (~ −80 dBFS) và sàn động (dưới đỉnh của khung, đơn vị log ≈ 45 dB): nén log khuếch đại
/// các mức rất nhỏ (rò phổ của cửa sổ) thành đỉnh giả nếu không có sàn.
const MAG_FLOOR: f32 = 1e-4;
const DYN_RANGE: f32 = 5.2;
/// Phím thấp hơn mức này (C5) dùng cửa sổ dài: ở cửa sổ ngắn (~21 Hz/bin) các nốt của hợp âm quãng giữa chỉ cách nhau
/// vài bin, thuỳ chính chồng nhau.
const LONG_BELOW: u8 = 72;
/// Dưới mức này (C4) bồi âm gốc của piano yếu / tăng chậm hơn các bồi âm trên lúc mới đánh (hoặc nốt kề còn vang làm
/// bin gốc không tăng nhiều): nếu ĐỈNH GỐC CÓ MẶT thì chấp nhận bồi âm 2 thay cho bồi âm gốc. Nốt gốc ảo của hợp âm
/// (Đô–Mi–Sol → Đô 3) không có năng lượng ở tần số gốc → không được nới.
const BASS_BELOW: u8 = 60;
const HOP_SECONDS: f32 = 0.010;
/// Lịch sử độ nổi bật (khung).
const HISTORY: usize = 32;

// ── Bước 1: khởi âm ──
/// Ngưỡng tuyệt đối của flux toàn phổ (trung bình mỗi bin, đơn vị phổ nén log).
const ONSET_ABS: f32 = 0.06;
/// Ngưỡng tương đối so với trung vị flux gần đây.
const ONSET_REL: f32 = 2.5;
/// Hai khởi âm cách nhau ít nhất (giây): một cú đánh thật thường cho 2 đỉnh flux cách nhau ~40 ms.
const ONSET_GAP: f64 = 0.07;
/// Số khung flux giữ để lấy trung vị.
const FLUX_HISTORY: usize = 64;
/// Bù thêm (giây) cho thời điểm khởi âm báo ra (đo trên mẫu âm piano thật).
const ONSET_EXTRA_LAG: f64 = 0.02;
/// Nhiễu nền từng bin (đường bao dưới của phổ nén log): giảm nhanh, tăng chậm. Flux chỉ tính phần vượt nhiễu nền +
/// NOISE_MARGIN, để tiếng ồn đều (đã bị tự chỉnh mức khuếch đại lên) không làm ngưỡng khởi âm tăng.
const NOISE_DOWN: f32 = 0.1;
const NOISE_UP: f32 = 0.004;
const NOISE_MARGIN: f32 = 0.7;
/// Thời gian đầu (giây) chỉ học nhiễu nền, chưa nhận khởi âm.
const WARMUP_SECONDS: f32 = 0.5;

// ── Bước 2: nốt ──
/// Xác định nốt sau khởi âm bao nhiêu khung (cửa sổ dài ~93 ms cần chứa đủ tiếng mới).
const EVAL_DELAY: u64 = 8;
/// So với độ nổi bật bao nhiêu khung trước khởi âm.
const PRE_FRAMES: u64 = 2;
/// Ngưỡng tuyệt đối của độ tăng độ nổi bật.
const NOTE_ABS: f32 = 0.45;
/// Ngưỡng tương đối: độ tăng phải ≥ SAL_NOISE_K × độ dao động bình thường của phím (đo khi không có khởi âm) — phím
/// đang chịu nhiễu mạnh (vd. tiếng ồn đã được tự chỉnh mức khuếch đại lên) cần độ tăng lớn hơn.
const SAL_NOISE_K: f32 = 3.0;
const SAL_NOISE_FLOOR: f32 = 0.02;
const EXPECTED_FACTOR: f32 = 0.45;
/// Đang có gợi ý từ bản nhạc (luyện tập / chờ phím) mà nốt không nằm trong gợi ý → cần bằng chứng mạnh hơn: một nốt
/// thừa bị chấm "sai" khó chịu hơn nhiều so với một nốt đúng bị nhận chậm (cộng hưởng dây đàn, tiếng ồn…).
const UNEXPECTED_FACTOR: f32 = 1.8;
/// Số bồi âm đầu xét độ phủ, và tỉ lệ tối thiểu phải cùng tăng.
const COVER_PARTIALS: usize = 5;
const COVER_MIN: f32 = 0.6;
const COVER_MIN_EXPECTED: f32 = 0.4;
/// Bồi âm "cùng tăng" khi mức tăng ≥ tỉ lệ này của bồi âm tăng mạnh nhất (và ≥ COVER_ABS).
const COVER_REL: f32 = 0.2;
const COVER_ABS: f32 = 0.08;
/// Số bin hai bên đỉnh dùng làm nền (độ nổi của đỉnh = đỉnh − trung bình nền).
const BASE_BINS: usize = 3;
/// Độ nổi tối thiểu (đơn vị log ≈ 8,7 dB/1) để một đỉnh được tính là bồi âm: thuỳ phụ của cửa sổ (−31 dB so với đỉnh
/// chính) tạo đỉnh cục bộ nhỏ cạnh các nốt mạnh.
const CONTRAST_MIN: f32 = 1.2;
/// Quãng (nửa cung) từ một nốt tới các bồi âm 2..8 của nó.
const HARMONIC_STEPS: [u8; 7] = [12, 19, 24, 28, 31, 34, 36];
/// Nốt bị coi là bồi âm / nốt ảo của một nốt mạnh hơn khi tỉ lệ bồi âm đang tăng trùng bồi âm của nốt đó ≥ mức này.
const OVERLAP_MAX: f32 = 0.6;
/// Bồi âm gốc (từ C3 trở lên; âm trầm: bồi âm 1 hoặc 2) phải tăng ít nhất tỉ lệ này của bồi âm tăng mạnh nhất —
/// loại "nốt gốc ảo" của hợp âm (Đô–Mi–Sol trùng bồi âm 2, 3, 5 của Đô 3 dù bồi âm gốc Đô 3 không có).
const FUNDAMENTAL_MIN: f32 = 0.3;
/// Phím chỉ có ≤ 2 bồi âm để xét (âm cao) dễ trùng bồi âm cao của nốt thấp → ngưỡng cao hơn.
const FEW_PARTIALS_FACTOR: f32 = 1.6;
/// Phím đang ngân bị đánh lại: tiếng cũ chưa tắt nên độ tăng nhỏ hơn → ngưỡng thấp hơn.
const RESTRIKE_FACTOR: f32 = 0.6;
/// Bồi âm gốc tăng ≥ tỉ lệ này của bồi âm tăng mạnh nhất mà không trùng bồi âm nốt nào khác → nốt thật (vd. Sol 3 trong
/// hợp âm Sol–Si–Rê–Sol: các bồi âm cao đều trùng nốt khác nhưng bồi âm gốc 196 Hz thì không).
const ROOT_STRONG: f32 = 0.5;

// ── Tự chỉnh mức vào ──
/// Mức đỉnh mong muốn sau khuếch đại (≈ −12 dBFS) và hệ số khuếch đại tối đa (+30 dB, để không phóng to nhiễu im lặng).
const AGC_TARGET: f32 = 0.25;
const AGC_MAX: f32 = 30.0;
/// Bao đỉnh giảm một nửa sau ~2 s; hệ số khuếch đại đổi chậm (~1 s) để không làm méo phép so trước / sau khởi âm.
const AGC_DECAY: f32 = 0.9965;
const AGC_SMOOTH: f32 = 0.01;

/// Số bồi âm đầu dùng làm bằng chứng theo âm vực: piano thật ở âm cao gần như chỉ còn bồi âm gốc.
fn evidence_partials(midi: u8) -> usize {
    match midi {
        0..=59 => 5,
        60..=71 => 4,
        72..=80 => 3,
        _ => 1,
    }
}
/// Hai lần đánh cùng một phím cách nhau ít nhất (giây).
const MIN_REPEAT: f64 = 0.09;
const MAX_NOTE_SECONDS: f64 = 4.0;
const A4_RANGE: (f32, f32) = (430.0, 450.0);
/// Vùng tìm đỉnh bồi âm tối thiểu (cent): đàn lệch chuẩn chưa học xong A4 vẫn nhận được; nốt kề cách 100 cent.
const TOL_CENTS: f32 = 30.0;
/// Số phép đo cent trước mỗi lần dời chuẩn A4.
const TUNING_SAMPLES: usize = 5;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ListenKind {
    On,
    Off,
}

#[derive(Clone, Debug, Serialize)]
pub struct ListenEvent {
    pub kind: ListenKind,
    pub midi: u8,
    /// 0..1, ước lượng thô từ độ tăng độ nổi bật.
    pub velocity: f32,
    /// Thời điểm ước lượng phím được đánh / nhả (giây, theo đồng hồ truyền vào `push`).
    pub time: f64,
    /// Độ tăng / ngưỡng (≥ 1).
    pub strength: f32,
    /// Nốt nằm trong gợi ý từ bản nhạc.
    pub expected: bool,
}

struct Partial {
    /// Vùng quét đỉnh cục bộ (bin).
    lo: usize,
    hi: usize,
    w: f32,
    freq: f32,
    /// Đỉnh được chấp nhận khi tần số nội suy cách `freq` ≤ `tol` (Hz).
    tol: f32,
}

struct KeyInfo {
    res: usize,
    partials: Vec<Partial>,
    /// Số bồi âm đầu dùng làm bằng chứng (độ tăng, độ phủ).
    k_ev: usize,
    /// Tổng trọng số của k_ev bồi âm đầu.
    wsum: f32,
}

struct Resolution {
    n: usize,
    fft: Fft,
    window: Vec<f32>,
    spec: Vec<f32>,
    re: Vec<f32>,
    im: Vec<f32>,
    bin_hz: f32,
    norm: f32,
}

impl Resolution {
    fn new(n: usize, sr: f32) -> Self {
        let window: Vec<f32> =
            (0..n).map(|i| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / n as f32).cos()).collect();
        let norm = window.iter().sum::<f32>() / 2.0;
        Self {
            n,
            fft: Fft::new(n),
            window,
            spec: vec![0.0; n / 2 + 1],
            re: vec![0.0; n],
            im: vec![0.0; n],
            bin_hz: sr / n as f32,
            norm,
        }
    }

    /// Phổ nén log của `n` mẫu cuối của `buf`.
    fn analyze(&mut self, buf: &[f32]) {
        let start = buf.len() - self.n;
        for i in 0..self.n {
            self.re[i] = buf[start + i] * self.window[i];
            self.im[i] = 0.0;
        }
        self.fft.run(&mut self.re, &mut self.im);
        let mut top = 0.0f32;
        for k in 0..self.spec.len() {
            let mag = (self.re[k] * self.re[k] + self.im[k] * self.im[k]).sqrt() / self.norm;
            let c = (1.0 + GAMMA * (mag - MAG_FLOOR).max(0.0)).ln();
            self.spec[k] = c;
            top = top.max(c);
        }
        // Chỉ chặn dưới (không trừ): trừ đi sẽ chuẩn hoá mỗi khung về cùng mức đỉnh, phép so trước / sau khởi âm mất ý nghĩa.
        let floor = top - DYN_RANGE;
        if floor > 0.0 {
            for c in &mut self.spec {
                *c = c.max(floor);
            }
        }
    }
}

/// Độ nổi của bồi âm (đỉnh tốt nhất, xem `best_peak`), 0 nếu không có.
fn peak_contrast(spec: &[f32], part: &Partial, bin_hz: f32) -> f32 {
    best_peak(spec, part, bin_hz).map_or(0.0, |(_, c)| c)
}

/// Đỉnh của bồi âm: đỉnh cục bộ thật (≥ hai bin kề — sườn thuỳ chính của một đỉnh mạnh gần đó không tính) có tần số nội
/// suy (parabol trên phổ log) cách tần số dự kiến ≤ `part.tol`, độ nổi lớn nhất: (bin, độ nổi).
fn best_peak(spec: &[f32], part: &Partial, bin_hz: f32) -> Option<(usize, f32)> {
    let last = spec.len() - 1;
    (part.lo..=part.hi)
        .filter(|&k| k > 0 && k < last && spec[k] >= spec[k - 1] && spec[k] >= spec[k + 1])
        .filter(|&k| {
            let (a, b, c) = (spec[k - 1], spec[k], spec[k + 1]);
            let d = a - 2.0 * b + c;
            let delta = if d.abs() > 1e-9 { (0.5 * (a - c) / d).clamp(-0.5, 0.5) } else { 0.0 };
            ((k as f32 + delta) * bin_hz - part.freq).abs() <= part.tol
        })
        .map(|k| (k, contrast_at(spec, k, part.lo, part.hi)))
        .max_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal))
}

/// Độ nổi của bin `k` so với nền ngoài [lo, hi].
fn contrast_at(spec: &[f32], k: usize, lo: usize, hi: usize) -> f32 {
    let peak = spec[k];
    // Nền = phía thấp hơn trong hai phía: một phía có thể dính đỉnh của nốt khác ở gần (hợp âm).
    let mean = |s: &[f32]| if s.is_empty() { f32::INFINITY } else { s.iter().sum::<f32>() / s.len() as f32 };
    let left = mean(&spec[lo.saturating_sub(BASE_BINS)..lo]);
    let right = mean(&spec[(hi + 1).min(spec.len())..(hi + 1 + BASE_BINS).min(spec.len())]);
    let base = left.min(right);
    if !base.is_finite() {
        return peak;
    }
    (peak - base).max(0.0)
}

#[derive(Clone, Copy)]
struct Active {
    peak: f32,
    time: f64,
}

/// Khởi âm chờ xác định nốt.
struct PendingOnset {
    /// Khung khởi âm.
    frame: u64,
    /// Thời điểm ước lượng phím được đánh.
    time: f64,
}

pub struct Listener {
    sr: f32,
    hop: usize,
    res: [Resolution; 2],
    /// `res[1].n` mẫu gần nhất.
    buf: Vec<f32>,
    /// Mẫu chưa đủ một bước.
    pending: Vec<f32>,
    /// Thời điểm (giây) của mẫu đầu tiên trong `pending`.
    pending_time: f64,
    /// Số khung đã xử lý.
    frames: u64,
    keys: Vec<KeyInfo>,
    /// Độ nổi bật [khung % HISTORY][phím] (để nhả nốt) và phổ của hai độ phân giải [khung % HISTORY].
    sal_hist: Vec<[f32; KEYS]>,
    /// Độ dao động bình thường của độ nổi bật từng phím (|thay đổi trong 8 khung|, trung bình trượt).
    sal_noise: [f32; KEYS],
    spec_hist: [Vec<Vec<f32>>; 2],
    /// Phổ ngắn (đã trừ nhiễu nền) của khung trước, và nhiễu nền từng bin — cho flux toàn phổ.
    prev_spec: Vec<f32>,
    noise_floor: Vec<f32>,
    flux: [f32; 3],
    flux_hist: Vec<f32>,
    last_onset: f64,
    onsets: Vec<PendingOnset>,
    last_on: [f64; KEYS],
    active: [Option<Active>; KEYS],
    expected: [bool; 128],
    suppressed: [bool; 128],
    sensitivity: f32,
    a4: f32,
    cents: Vec<f32>,
    level_db: f32,
    /// Bao đỉnh của tín hiệu vào và hệ số khuếch đại (tự chỉnh mức vào).
    agc_env: f32,
    agc_gain: f32,
}

impl Listener {
    pub fn new(sample_rate: f32) -> Self {
        let sr = sample_rate.clamp(8000.0, 192_000.0);
        let short = if sr > 60_000.0 { 4096 } else { 2048 };
        let res = [Resolution::new(short, sr), Resolution::new(short * 2, sr)];
        let mut l = Self {
            sr,
            hop: (sr * HOP_SECONDS).round() as usize,
            buf: vec![0.0; short * 2],
            prev_spec: vec![0.0; short / 2 + 1],
            noise_floor: vec![0.0; short / 2 + 1],
            res,
            pending: Vec::new(),
            pending_time: 0.0,
            frames: 0,
            keys: Vec::new(),
            sal_hist: vec![[0.0; KEYS]; HISTORY],
            sal_noise: [SAL_NOISE_FLOOR; KEYS],
            spec_hist: [vec![vec![0.0; short / 2 + 1]; HISTORY], vec![vec![0.0; short + 1]; HISTORY]],
            flux: [0.0; 3],
            flux_hist: Vec::with_capacity(FLUX_HISTORY),
            last_onset: f64::NEG_INFINITY,
            onsets: Vec::new(),
            last_on: [f64::NEG_INFINITY; KEYS],
            active: [None; KEYS],
            expected: [false; 128],
            suppressed: [false; 128],
            sensitivity: 1.0,
            a4: 440.0,
            cents: Vec::new(),
            level_db: -120.0,
            agc_env: 0.0,
            agc_gain: 1.0,
        };
        l.build_keys();
        l
    }

    /// Đưa thêm mẫu (mono, −1..1). `time` = thời điểm (giây, đồng hồ tuỳ ý của nơi gọi) của `samples[0]`.
    pub fn push(&mut self, samples: &[f32], time: f64) -> Vec<ListenEvent> {
        if self.pending.is_empty() {
            self.pending_time = time;
        }
        self.pending.extend_from_slice(samples);
        let mut out = Vec::new();
        let hop = self.hop;
        let mut used = 0;
        while self.pending.len() - used >= hop {
            let chunk_start = used;
            used += hop;
            self.buf.copy_within(hop.., 0);
            let n = self.buf.len();
            // Mức vào (chưa khuếch đại) cho đồng hồ mức âm; tự chỉnh mức: micro xa đàn / đàn nhỏ tiếng vẫn nghe được.
            let raw = &self.pending[chunk_start..used];
            let rms = (raw.iter().map(|v| v * v).sum::<f32>() / hop as f32).sqrt();
            self.level_db = 20.0 * rms.max(1e-6).log10();
            let peak = raw.iter().fold(0.0f32, |m, v| m.max(v.abs()));
            self.agc_env = (self.agc_env * AGC_DECAY).max(peak);
            let want = (AGC_TARGET / self.agc_env.max(1e-6)).clamp(1.0, AGC_MAX);
            self.agc_gain += AGC_SMOOTH * (want - self.agc_gain);
            let g = self.agc_gain;
            for (d, s) in self.buf[n - hop..].iter_mut().zip(raw) {
                *d = s * g;
            }
            let end = self.pending_time + used as f64 / self.sr as f64;
            self.frame(end, &mut out);
        }
        self.pending.drain(..used);
        self.pending_time += used as f64 / self.sr as f64;
        out
    }

    /// Nốt người chơi sắp phải bấm (gợi ý từ bản nhạc): ngưỡng thấp hơn. Rỗng = nghe tự do.
    pub fn set_expected(&mut self, midis: &[u8]) {
        self.expected = [false; 128];
        for &m in midis {
            if m < 128 {
                self.expected[m as usize] = true;
            }
        }
    }

    /// Nốt app đang tự phát (có thể lọt vào micro): ngưỡng cao cho nốt đó và các bồi âm của nó.
    pub fn set_suppressed(&mut self, midis: &[u8]) {
        self.suppressed = [false; 128];
        for &m in midis {
            for step in std::iter::once(0).chain(HARMONIC_STEPS) {
                let k = m as usize + step as usize;
                if k < 128 {
                    self.suppressed[k] = true;
                }
            }
        }
    }

    /// Độ nhạy: 1 = mặc định, > 1 nhạy hơn (ngưỡng thấp hơn).
    pub fn set_sensitivity(&mut self, s: f32) {
        self.sensitivity = s.clamp(0.3, 3.0);
    }

    /// Hệ số khuếch đại đang dùng (tự chỉnh mức vào).
    pub fn gain(&self) -> f32 {
        self.agc_gain
    }

    /// Mức âm của bước gần nhất (dBFS).
    pub fn level_db(&self) -> f32 {
        self.level_db
    }

    /// Chuẩn A4 đang dùng (Hz).
    pub fn a4(&self) -> f32 {
        self.a4
    }

    /// Đặt lại chuẩn A4 (vd. 440) và bỏ các phép đo cũ.
    pub fn set_a4(&mut self, a4: f32) {
        self.a4 = a4.clamp(A4_RANGE.0, A4_RANGE.1);
        self.cents.clear();
        self.build_keys();
    }

    /// Xoá trạng thái nghe (giữ chuẩn A4, độ nhạy): dùng sau khi tạm dừng micro.
    pub fn reset(&mut self) {
        self.buf.fill(0.0);
        self.pending.clear();
        self.frames = 0;
        self.prev_spec.fill(0.0);
        self.noise_floor.fill(0.0);
        self.flux = [0.0; 3];
        self.flux_hist.clear();
        self.last_onset = f64::NEG_INFINITY;
        self.onsets.clear();
        self.last_on = [f64::NEG_INFINITY; KEYS];
        self.active = [None; KEYS];
    }

    fn build_keys(&mut self) {
        let fmax = (0.45 * self.sr).min(6000.0);
        self.keys = (0..KEYS)
            .map(|j| {
                let m = FIRST as f32 + j as f32;
                let f0 = self.a4 * 2f32.powf((m - 69.0) / 12.0);
                let res = if (m as u8) < LONG_BELOW { 1 } else { 0 };
                let bin_hz = self.res[res].bin_hz;
                let nyq_bin = self.res[res].spec.len() - 1;
                let b = 10f32.powf((-3.6 + 0.017 * (m - 60.0)).clamp(-4.2, -2.3));
                let mut partials = Vec::new();
                for h in 1..=MAX_PARTIALS {
                    let hf = h as f32;
                    let f = hf * f0 * (1.0 + b * hf * hf).sqrt();
                    if f > fmax {
                        break;
                    }
                    // Chấp nhận đỉnh theo tần số nội suy (±TOL_CENTS + sai số nội suy), quét rộng hơn 1 bin mỗi bên: ở âm
                    // trầm 1 bin rộng hơn cả nửa cung, chọn theo bin sẽ với tới đỉnh của nốt khác hoặc trượt đỉnh lệch chuẩn.
                    let tol = f * (2f32.powf(TOL_CENTS / 1200.0) - 1.0) + 0.35 * bin_hz;
                    let lo = (((f - tol) / bin_hz).floor() as usize).saturating_sub(1).clamp(1, nyq_bin);
                    let hi = ((((f + tol) / bin_hz).ceil() as usize) + 1).clamp(lo, nyq_bin);
                    partials.push(Partial { lo, hi, w: 0.85f32.powi(h as i32 - 1), freq: f, tol });
                }
                let k_ev = evidence_partials(m as u8).min(partials.len());
                let wsum = partials.iter().take(k_ev).map(|p| p.w).sum::<f32>().max(1e-6);
                KeyInfo { res, partials, k_ev, wsum }
            })
            .collect();
    }

    fn frame(&mut self, end: f64, out: &mut Vec<ListenEvent>) {
        let f = self.frames;
        self.frames += 1;
        let (short, long) = self.res.split_at_mut(1);
        short[0].analyze(&self.buf);
        long[0].analyze(&self.buf);

        // Phổ + độ nổi bật từng phím → lịch sử.
        let slot = (f % HISTORY as u64) as usize;
        for r in 0..2 {
            self.spec_hist[r][slot].copy_from_slice(&self.res[r].spec);
        }
        for (j, key) in self.keys.iter().enumerate() {
            let (spec, bin_hz) = (&self.res[key.res].spec, self.res[key.res].bin_hz);
            let sal: f32 = key.partials.iter().take(key.k_ev).map(|part| part.w * peak_contrast(spec, part, bin_hz)).sum();
            self.sal_hist[slot][j] = sal / key.wsum;
        }

        // Độ dao động bình thường của từng phím (khởi âm chỉ đẩy lên có giới hạn).
        if f >= EVAL_DELAY {
            let old = ((f - EVAL_DELAY) % HISTORY as u64) as usize;
            for j in 0..KEYS {
                let n = self.sal_noise[j];
                let v = (self.sal_hist[slot][j] - self.sal_hist[old][j]).abs().min(3.0 * n + 0.05);
                let rate = if f < 50 { 0.2 } else { 0.02 };
                self.sal_noise[j] = (n + rate * (v - n)).max(SAL_NOISE_FLOOR);
            }
        }

        // Bước 1: flux toàn phổ (cửa sổ ngắn), 30 Hz–5 kHz.
        let spec = &self.res[0].spec;
        let bin_hz = self.res[0].bin_hz;
        let (lo, hi) = (((30.0 / bin_hz) as usize).max(1), ((5000.0 / bin_hz) as usize).min(spec.len() - 1));
        let mut flux = 0.0f32;
        for k in lo..=hi {
            let c = spec[k];
            let nf = &mut self.noise_floor[k];
            // Mới bật micro: học nhiễu nền nhanh (chưa nhận khởi âm trong lúc này, xem `warm`).
            let up = if (f as f32) * HOP_SECONDS < WARMUP_SECONDS { 0.2 } else { NOISE_UP };
            *nf += if c < *nf { NOISE_DOWN } else { up } * (c - *nf);
            let clean = (c - *nf - NOISE_MARGIN).max(0.0);
            flux += (clean - self.prev_spec[k]).max(0.0);
            self.prev_spec[k] = clean;
        }
        flux /= (hi - lo + 1) as f32;
        self.flux = [self.flux[1], self.flux[2], flux];

        let hop_s = self.hop as f64 / self.sr as f64;
        let warm = f as usize * self.hop > self.buf.len() && (f as f32) * HOP_SECONDS >= WARMUP_SECONDS;
        let t_prev = end - hop_s;
        let [f2, f1, f0] = self.flux;
        if warm && f1 > f2 && f1 >= f0 && t_prev - self.last_onset > ONSET_GAP {
            let median = median(&self.flux_hist);
            let thr = ONSET_ABS.max(ONSET_REL * median) / self.sensitivity.sqrt();
            #[cfg(test)]
            if std::env::var("LISTEN_DEBUG_ONSET").is_ok() && f1 > 0.5 * thr {
                eprintln!("flux t={t_prev:.3} f1 {f1:.3} thr {thr:.3} median {median:.3} {}", if f1 > thr { "ONSET" } else { "" });
            }
            if f1 > thr {
                // Flux đạt đỉnh khi tiếng mới đã vào phần giữa cửa sổ ngắn → lùi thời điểm cho đúng lúc đánh.
                let time = t_prev - 0.3 * self.res[0].n as f64 / self.sr as f64 - ONSET_EXTRA_LAG;
                self.last_onset = t_prev;
                self.onsets.push(PendingOnset { frame: f - 1, time });
            }
        }
        if self.flux_hist.len() == FLUX_HISTORY {
            self.flux_hist.remove(0);
        }
        self.flux_hist.push(flux);

        // Bước 2: khởi âm đủ cũ → xác định nốt.
        let due: Vec<PendingOnset> = {
            let (ready, wait): (Vec<_>, Vec<_>) = self.onsets.drain(..).partition(|o| f >= o.frame + EVAL_DELAY);
            self.onsets = wait;
            ready
        };
        for onset in due {
            self.identify(&onset, f, out);
        }

        // Nhả: độ nổi bật giảm còn một nửa đỉnh, hoặc ngân quá lâu.
        let sal = self.sal_hist[slot];
        for j in 0..KEYS {
            let Some(mut a) = self.active[j] else { continue };
            let age = end - a.time;
            if age < 0.12 {
                a.peak = a.peak.max(sal[j]);
                self.active[j] = Some(a);
                continue;
            }
            if sal[j] < 0.5 * a.peak || age > MAX_NOTE_SECONDS {
                self.active[j] = None;
                out.push(ListenEvent {
                    kind: ListenKind::Off,
                    midi: FIRST + j as u8,
                    velocity: 0.0,
                    time: end,
                    strength: 0.0,
                    expected: false,
                });
            }
        }
    }

    /// Xác định các nốt của một khởi âm: so độ nổi bật ở khung `now` với trước khởi âm.
    fn identify(&mut self, onset: &PendingOnset, now: u64, out: &mut Vec<ListenEvent>) {
        if onset.frame < PRE_FRAMES || now - onset.frame + PRE_FRAMES >= HISTORY as u64 {
            return;
        }
        let pre = ((onset.frame - PRE_FRAMES) % HISTORY as u64) as usize;
        let cur = (now % HISTORY as u64) as usize;
        let mut delta = [0.0f32; KEYS];
        // Tổng mức tăng (không chia trung bình): thứ tự xét mạnh → yếu. Nốt gốc chứa mọi bồi âm của quãng 8 trên nó cộng
        // bồi âm lẻ → tổng lớn hơn; nốt ảo / phím ít bồi âm có tổng nhỏ hơn.
        let mut total = [0.0f32; KEYS];
        let mut ok = [false; KEYS];
        let mut all_rises = [0.0f32; MAX_PARTIALS];
        // Bồi âm đang tăng (trong COVER_PARTIALS bồi âm đầu) của từng phím, cho phép thử trùng bồi âm.
        let mut rising = [[false; COVER_PARTIALS]; KEYS];
        let mut accepted_order: Vec<usize> = Vec::new();
        let mut root = [false; KEYS];
        let hinted = self.expected.iter().any(|&e| e);
        // Đỉnh gốc có mặt trong khung hiện tại (dù tăng ít hay nhiều).
        let mut fund_present = [false; KEYS];
        for j in 0..KEYS {
            let key = &self.keys[j];
            // Mức tăng của từng bồi âm: tìm đỉnh trong khung hiện tại, đo tăng TẠI ĐÚNG BIN ĐÓ so với trước khởi âm —
            // nốt kề đang ngân (đỉnh của nó lọt vào vùng tìm) không làm bin đó tăng thêm.
            let (now_spec, pre_spec) = (&self.spec_hist[key.res][cur], &self.spec_hist[key.res][pre]);
            let bin_hz = self.res[key.res].bin_hz;
            let mut sum = 0.0f32;
            for (p, part) in key.partials.iter().enumerate() {
                all_rises[p] = match best_peak(now_spec, part, bin_hz) {
                    Some((k, c)) if c >= CONTRAST_MIN => {
                        if p == 0 {
                            fund_present[j] = true;
                        }
                        (now_spec[k] - pre_spec[k]).clamp(0.0, c)
                    }
                    _ => 0.0,
                };
                if p < key.k_ev {
                    sum += part.w * all_rises[p];
                }
                total[j] += all_rises[p];
            }
            delta[j] = sum / key.wsum;
            let k = key.k_ev.min(COVER_PARTIALS);
            if k == 0 {
                continue;
            }
            let rises = &all_rises[..k];
            let maxr = rises.iter().copied().fold(0.0f32, f32::max);
            let cover_thr = (COVER_REL * maxr).max(COVER_ABS);
            for (p, &r) in rises.iter().enumerate() {
                rising[j][p] = r >= cover_thr;
            }
            let covered = rising[j][..k].iter().filter(|&&x| x).count() as f32 / k as f32;
            let m = FIRST as usize + j;
            let cover_min = if self.expected[m] { COVER_MIN_EXPECTED } else { COVER_MIN };
            let mut factor = if self.expected[m] {
                EXPECTED_FACTOR
            } else if hinted {
                UNEXPECTED_FACTOR
            } else {
                1.0
            };
            if key.k_ev <= 2 {
                factor *= FEW_PARTIALS_FACTOR;
            }
            if self.active[j].is_some() {
                factor *= RESTRIKE_FACTOR;
            }
            root[j] = rising[j][0] && rises[0] >= ROOT_STRONG * maxr;
            let fundamental = if (m as u8) < BASS_BELOW && fund_present[j] {
                rises[0].max(rises.get(1).copied().unwrap_or(0.0))
            } else {
                rises[0]
            };
            let thr = (NOTE_ABS * factor).max(SAL_NOISE_K * self.sal_noise[j] * factor.max(1.0)) / self.sensitivity;
            ok[j] = delta[j] > thr
                && covered >= cover_min
                && fundamental >= FUNDAMENTAL_MIN * maxr;
            if ok[j] {
                accepted_order.push(j);
            }
            #[cfg(test)]
            if std::env::var("LISTEN_DEBUG").is_ok() && delta[j] > 0.25 {
                let rs: Vec<String> = rises.iter().map(|r| format!("{r:.2}")).collect();
                eprintln!(
                    "t={:.3} key {m} delta {:.2} cover {:.2} ok {} rises [{}]",
                    onset.time, delta[j], covered, ok[j], rs.join(" ")
                );
            }
        }

        // Mạnh → yếu: một nốt (không có trong gợi ý) bị loại nếu phần lớn bồi âm đang tăng của nó trùng bồi âm của một nốt
        // mạnh hơn đã nhận — bắt được bồi âm (nốt cao hơn), "nốt gốc ảo" (thấp hơn) và nốt kề ở âm trầm (chuỗi bồi âm
        // dày). "Nguồn" gồm cả nốt app đang tự phát (bị chặn nhưng vẫn sinh bồi âm, rò phổ sang phím bên cạnh).
        // Phím có đỉnh gốc thật xét trước (nốt ảo không có năng lượng ở tần số gốc), rồi theo tổng mức tăng.
        accepted_order.sort_by(|&a, &b| {
            fund_present[b]
                .cmp(&fund_present[a])
                .then(total[b].partial_cmp(&total[a]).unwrap_or(std::cmp::Ordering::Equal))
        });
        let mut accepted: Vec<usize> = Vec::new();
        // Nốt đang ngân cũng sinh bồi âm (khởi âm thứ hai ngay trong lúc hợp âm còn vang).
        let mut sources: Vec<usize> = (0..KEYS).filter(|&j| self.active[j].is_some()).collect();
        for &j in &accepted_order {
            let m = FIRST as usize + j;
            if !self.expected[m] {
                if self.suppressed[m] {
                    sources.push(j);
                    continue;
                }
                let near_suppressed = (1..=2).any(|d| {
                    [j.checked_sub(d), Some(j + d).filter(|&x| x < KEYS)]
                        .into_iter()
                        .flatten()
                        .any(|n| self.suppressed[FIRST as usize + n] && ok[n])
                });
                // Phím ít bồi âm (âm cao): chỉ cần 1/2 bồi âm trùng là bỏ. Bồi âm gốc mạnh mà không trùng nốt nào → giữ.
                let limit = if self.keys[j].k_ev <= 2 { 0.5 } else { OVERLAP_MAX };
                let root_alone = root[j] && !self.partial_explained(j, 0, &sources);
                let explained = !root_alone && self.overlap(j, &sources, &rising[j]) >= limit;
                if near_suppressed || explained {
                    continue;
                }
            }
            sources.push(j);
            if onset.time - self.last_on[j] < MIN_REPEAT {
                continue;
            }
            accepted.push(j);
        }
        accepted.sort_unstable();

        for &j in &accepted {
            let m = FIRST + j as u8;
            let expected = self.expected[m as usize];
            if self.active[j].take().is_some() {
                out.push(ListenEvent { kind: ListenKind::Off, midi: m, velocity: 0.0, time: onset.time, strength: 0.0, expected });
            }
            let factor = if expected { EXPECTED_FACTOR } else { 1.0 };
            let strength = delta[j] / (NOTE_ABS * factor / self.sensitivity);
            out.push(ListenEvent {
                kind: ListenKind::On,
                midi: m,
                velocity: (delta[j] / 3.0).clamp(0.12, 1.0),
                time: onset.time,
                strength,
                expected,
            });
            self.last_on[j] = onset.time;
            self.active[j] = Some(Active { peak: self.sal_hist[cur][j], time: onset.time });
            if strength > 2.0 && !self.suppressed[m as usize] {
                self.learn_tuning(j);
            }
        }
    }

    /// Bồi âm `p` của phím `j` có trùng một bồi âm bậc 1..20 của một trong các phím `sources` không.
    fn partial_explained(&self, j: usize, p: usize, sources: &[usize]) -> bool {
        let mut rising = [false; COVER_PARTIALS];
        rising[p] = true;
        self.overlap(j, sources, &rising) > 0.0
    }

    /// Tỉ lệ bồi âm đang tăng của phím `j` trùng một bồi âm bậc 1..20 của một trong các phím `sources` (gộp lại:
    /// mỗi bồi âm của một nốt ảo có thể đến từ một nốt khác của hợp âm).
    fn overlap(&self, j: usize, sources: &[usize], rising: &[bool; COVER_PARTIALS]) -> f32 {
        let key = &self.keys[j];
        let bin_hz = self.res[key.res].bin_hz;
        let src: Vec<(f32, f32)> = sources
            .iter()
            .map(|&a| {
                let ma = FIRST as f32 + a as f32;
                (self.a4 * 2f32.powf((ma - 69.0) / 12.0), 10f32.powf((-3.6 + 0.017 * (ma - 60.0)).clamp(-4.2, -2.3)))
            })
            .collect();
        let (mut total, mut hit) = (0, 0);
        for (p, part) in key.partials.iter().take(COVER_PARTIALS).enumerate() {
            if !rising[p] {
                continue;
            }
            total += 1;
            // Cùng dung sai với vùng tìm đỉnh (±TOL_CENTS) + 1 bin: đỉnh ở mép vùng tìm vẫn được tính là trùng.
            let tol = part.freq * (2f32.powf(TOL_CENTS / 1200.0) - 1.0) + bin_hz;
            if src.iter().any(|&(fa, ba)| {
                (1..=20).any(|n| {
                    let nf = n as f32;
                    (nf * fa * (1.0 + ba * nf * nf).sqrt() - part.freq).abs() <= tol
                })
            }) {
                hit += 1;
            }
        }
        if total == 0 { 0.0 } else { hit as f32 / total as f32 }
    }

    /// Đo độ lệch (cent) của một bồi âm đủ cao của phím vừa nhận chắc chắn; đủ mẫu thì dời chuẩn A4.
    fn learn_tuning(&mut self, j: usize) {
        let key = &self.keys[j];
        let res = &self.res[key.res];
        let Some(part) = key.partials.iter().find(|p| p.freq >= 350.0).or(key.partials.last()) else { return };
        let spec = &res.spec;
        let (mut kmax, mut vmax) = (part.lo, f32::MIN);
        for (k, &v) in spec.iter().enumerate().take(part.hi + 1).skip(part.lo) {
            if v > vmax {
                vmax = v;
                kmax = k;
            }
        }
        if kmax == 0 || kmax + 1 >= spec.len() {
            return;
        }
        let (a, b, c) = (spec[kmax - 1], spec[kmax], spec[kmax + 1]);
        let denom = a - 2.0 * b + c;
        let delta = if denom.abs() > 1e-9 { 0.5 * (a - c) / denom } else { 0.0 };
        let f = (kmax as f32 + delta.clamp(-0.5, 0.5)) * res.bin_hz;
        let cents = 1200.0 * (f / part.freq).log2();
        if cents.abs() > 60.0 {
            return;
        }
        self.cents.push(cents);
        if self.cents.len() >= TUNING_SAMPLES {
            let mut v = std::mem::take(&mut self.cents);
            v.sort_by(|x, y| x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal));
            let med = v[v.len() / 2];
            if med.abs() > 2.0 {
                self.a4 = (self.a4 * 2f32.powf(med / 1200.0)).clamp(A4_RANGE.0, A4_RANGE.1);
                self.build_keys();
            }
        }
    }
}

fn median(v: &[f32]) -> f32 {
    if v.is_empty() {
        return 0.0;
    }
    let mut s = v.to_vec();
    s.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    s[s.len() / 2]
}
