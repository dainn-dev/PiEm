//! Lượng tử hoá: giây → vị trí trên lưới ô nhịp (tick, [`DIV`] tick mỗi phách đen).
//!
//! - Giây → phách: nội suy tuyến tính trong từng ô của `Song::measures` (ô dài đúng
//!   `beats × 4 / beat_type` phách đen), nên tempo đổi theo từng ô được theo đúng.
//! - Liên ba: xét từng phách đen trọn vẹn — phách nào các onset bên trong khớp lưới 1/3 hoặc 1/6
//!   phách tốt hơn hẳn lưới 1/16 thì bắt vào lưới 1/6 phách (móc đơn / móc kép liên ba); cả bài
//!   cần ít nhất 2 phách như vậy. Các phách còn lại: lưới 1/16, hoặc 1/32 nếu nhiều onset rơi
//!   đúng móc ba lẻ.

use crate::song::SongMeasure;

/// Tick mỗi phách đen (chia hết cho 8 = móc ba và cho 6 = móc kép liên ba).
pub const DIV: i64 = 24;
/// Bước lưới trong phách liên ba (1/6 phách đen = móc kép liên ba).
pub const TRIPLET_STEP: i64 = 4;

/// Khoảng cách (phách đen) từ `x` tới bội gần nhất của `step`.
fn residual(x: f64, step: f64) -> f64 {
    (x / step - (x / step).round()).abs() * step
}

pub struct Grid {
    /// Tick bắt đầu của từng ô, thêm một phần tử cuối = tổng độ dài.
    pub starts: Vec<i64>,
    /// Bước lưới nhị phân (tick): 6 (1/16) hoặc 3 (1/32).
    pub step: i64,
    /// `triplet[ô][phách]`: phách đen đó chia 3.
    pub triplet: Vec<Vec<bool>>,
    /// Bản sao thời gian các ô (giây) để quy đổi.
    measures: Vec<(f64, f64)>,
}

impl Grid {
    /// Dựng lưới cho các ô `measures` và các onset (giây) của bài.
    pub fn new(measures: &[SongMeasure], onsets: &[f64]) -> Self {
        let mut starts = Vec::with_capacity(measures.len() + 1);
        let mut pos = 0i64;
        for m in measures {
            starts.push(pos);
            pos += measure_ticks(m);
        }
        starts.push(pos);
        let mut grid = Grid {
            starts,
            step: 6,
            triplet: measures
                .iter()
                .map(|m| vec![false; (measure_ticks(m) / DIV) as usize])
                .collect(),
            measures: measures.iter().map(|m| (m.start, m.end)).collect(),
        };

        // Vị trí trong ô (phách đen) của mọi onset.
        let local: Vec<(usize, f64)> = onsets.iter().map(|&t| grid.locate(t)).collect();

        // 1. Liên ba, xét từng phách đen trọn vẹn: các onset bên trong phách (bỏ onset sát đầu
        //    / cuối phách, vốn khớp mọi lưới) phải khớp lưới móc đơn liên ba (1/3) hoặc móc kép
        //    liên ba (1/6) tốt hơn hẳn lưới 1/16.
        let mut by_beat: std::collections::HashMap<(usize, usize), Vec<f64>> = Default::default();
        for &(m, x) in &local {
            let (b, frac) = (x.floor(), x - x.floor());
            if x >= 0.0 && frac > 0.06 && frac < 0.94 {
                by_beat.entry((m, b as usize)).or_default().push(x);
            }
        }
        let mut triplet_beats = 0;
        for (&(m, b), xs) in &by_beat {
            let Some(slot) = grid.triplet.get_mut(m).and_then(|v| v.get_mut(b)) else {
                continue;
            };
            let err16: f64 = xs.iter().map(|&x| residual(x, 0.25)).sum();
            let err12: f64 = xs.iter().map(|&x| residual(x, 1.0 / 3.0)).sum();
            let err24: f64 = xs.iter().map(|&x| residual(x, 1.0 / 6.0)).sum();
            if err16 > 0.04 && err12.min(err24) < 0.5 * err16 {
                *slot = true;
                triplet_beats += 1;
            }
        }
        // Một phách lẻ loi giống liên ba thường chỉ là chơi lệch: cần ít nhất 2 phách.
        if triplet_beats < 2 {
            grid.triplet.iter_mut().flatten().for_each(|t| *t = false);
        }

        // 2. Lưới 1/32 nếu nhiều onset (ngoài phách liên ba) rơi đúng móc ba lẻ.
        let binary: Vec<f64> = local
            .iter()
            .filter(|&&(m, x)| !grid.is_triplet(m, x.floor() as i64))
            .map(|&(_, x)| x)
            .collect();
        let odd_32nd = binary
            .iter()
            .filter(|&&x| residual(x, 0.125) < 0.02 && residual(x, 0.25) > 0.1)
            .count();
        if odd_32nd >= 4.max(binary.len() / 10) {
            grid.step = 3;
        }
        grid
    }

    pub fn total(&self) -> i64 {
        *self.starts.last().unwrap_or(&0)
    }

    pub fn len(&self, i: usize) -> i64 {
        self.starts[i + 1] - self.starts[i]
    }

    /// Ô chứa thời điểm `t` (giây) và vị trí trong ô (phách đen, có thể vượt độ dài ô nếu `t`
    /// nằm sau ô cuối).
    pub fn locate(&self, t: f64) -> (usize, f64) {
        let i = self.measures.partition_point(|m| m.0 <= t + 1e-9).max(1) - 1;
        let (start, end) = self.measures[i];
        let quarters = self.len(i) as f64 / DIV as f64;
        (i, (t - start) / (end - start).max(1e-9) * quarters)
    }

    /// Phách `beat` của ô `i` có chia liên ba không.
    pub fn is_triplet(&self, i: usize, beat: i64) -> bool {
        beat >= 0
            && self
                .triplet
                .get(i)
                .and_then(|b| b.get(beat as usize))
                .copied()
                .unwrap_or(false)
    }

    /// Bước lưới (tick) tại vị trí `local` (tick trong ô `i`).
    pub fn step_at(&self, i: usize, local: i64) -> i64 {
        if self.is_triplet(i, local / DIV) {
            TRIPLET_STEP
        } else {
            self.step
        }
    }

    /// Thời điểm `t` (giây) → tick tuyệt đối chưa bắt lưới.
    pub fn ticks(&self, t: f64) -> f64 {
        let (i, x) = self.locate(t);
        self.starts[i] as f64 + x * DIV as f64
    }

    /// Thời điểm `t` (giây) → tick tuyệt đối đã bắt vào lưới, kẹp trong [0, tổng].
    pub fn snap(&self, t: f64) -> i64 {
        let (i, x) = self.locate(t);
        let len = self.len(i);
        let xt = (x * DIV as f64).max(0.0);
        let s = if self.is_triplet(i, x.floor() as i64) {
            TRIPLET_STEP
        } else {
            self.step
        };
        let local = (((xt / s as f64).round() as i64) * s).min(len);
        self.starts[i] + local
    }

    /// Ô chứa tick `tick` (tick ở đúng vạch nhịp thuộc ô sau).
    pub fn measure_of(&self, tick: i64) -> usize {
        let n = self.starts.len() - 1;
        (self.starts.partition_point(|&s| s <= tick).max(1) - 1).min(n.saturating_sub(1))
    }
}

/// Độ dài ô (tick) theo số chỉ nhịp; tối thiểu một móc ba.
pub fn measure_ticks(m: &SongMeasure) -> i64 {
    let beat_type = i64::from(m.beat_type.clamp(1, 32));
    (i64::from(m.beats.max(1)) * 4 * DIV / beat_type).max(3)
}
