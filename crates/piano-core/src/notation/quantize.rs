//! Tầng trên của ghi khuông cho bài tính bằng giây ([`Song`], chủ yếu bài MIDI): lượng tử hoá
//! giây → tick ([`DIV`] tick mỗi phách đen) rồi gọi [`super::engrave`].
//!
//! - **Khung**: một part "Piano", 2 khuông (khuông 1 khoá Sol = tay phải, khuông 2 khoá Fa =
//!   tay trái). Mỗi phần tử của `Song::measures` thành đúng một `<measure>` theo thứ tự (nên con
//!   trỏ bản nhạc, vốn tra thời gian → `measures[i].score_index`, chạy được không cần đổi gì);
//!   bài không có `measures` thì dựng lưới 4/4, 120 bpm.
//! - **Tempo**: `<sound tempo>` + metronome ở ô đầu (tính từ độ dài ô đầu); ô nào tempo lệch quá
//!   1% thì thêm `<sound tempo>`, lệch quá 10% so với lần hiện gần nhất thì hiện cả metronome.
//! - **Giọng**: đoán bằng Krumhansl–Schmuckler ([`super::key`]).
//! - **Giây → phách**: nội suy tuyến tính trong từng ô của `Song::measures` (ô dài đúng
//!   `beats × 4 / beat_type` phách đen), nên tempo đổi theo từng ô được theo đúng.
//! - **Liên ba**: xét từng phách đen trọn vẹn — phách nào các onset bên trong khớp lưới 1/3 hoặc 1/6
//!   phách tốt hơn hẳn lưới 1/16 thì bắt vào lưới 1/6 phách (móc đơn / móc kép liên ba); cả bài
//!   cần ít nhất 2 phách như vậy. Các phách còn lại: lưới 1/16, hoặc 1/32 nếu nhiều onset rơi
//!   đúng móc ba lẻ.
//! - **Bắt lưới**: đầu và cuối note bắt vào lưới, note dài ít nhất một bước lưới; note chồng lên
//!   onset kế tiếp (cùng khuông) không quá một móc kép thì cắt cho liền (legato của người chơi),
//!   2 note cùng phím chồng nhau thì luôn cắt; thả phím sớm một chút thì kéo cho liền.

use crate::song::{Hand, Song, SongMeasure};

use super::engrave::{Bars, ENote, EPart, ETempo, Score, StaffClef, engrave};
pub use super::engrave::{DIV, TRIPLET_STEP};
use super::key::estimate_key;

/// Note (trước khi bắt lưới) chồng lên onset kế tiếp không quá ngần này tick (1/8 phách) thì bị
/// cắt cho liền: kiểu legato của người chơi. Chồng nhiều hơn = note ngân thật (bè khác).
const LEGATO_OVERLAP: f64 = (DIV / 8) as f64;
/// Note phủ ít nhất ngần này phần khoảng tới onset kế tiếp (cùng khuông) thì được kéo tới đó:
/// người chơi (và file MIDI) thường thả phím sớm một chút, ghi thêm dấu lặng ngắn chỉ làm rối mắt.
const SUSTAIN_FILL: f64 = 0.8;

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

/// Note đã lượng tử hoá (tick tuyệt đối).
#[derive(Clone, Debug)]
struct QNote {
    staff: usize,
    start: i64,
    end: i64,
    midi: u8,
    finger: Option<u8>,
    /// Cuối note trước khi bắt lưới (tick).
    raw_end: f64,
}

/// Dựng chuỗi MusicXML (score-partwise 4.0) cho `song`. Xem mô tả module và [`super::engrave`].
pub fn song_to_musicxml(song: &Song) -> String {
    let measures = song
        .measures
        .clone()
        .filter(|m| !m.is_empty())
        .unwrap_or_else(|| default_measures(song.duration));
    let onsets: Vec<f64> = song.notes.iter().map(|n| n.start).collect();
    let grid = Grid::new(&measures, &onsets);
    let key = estimate_key(&song.notes);

    let notes: Vec<ENote> = quantize_notes(song, &grid)
        .into_iter()
        .map(|q| ENote {
            finger: q.finger,
            ..ENote::new(q.staff, q.start, q.end, q.midi)
        })
        .collect();
    // Nhả pedal đúng cuối bài thì không ghi (OSMD vẽ nó đè lên dấu nhấn ở nốt cuối).
    let pedals: Vec<(i64, bool)> = song
        .pedal
        .iter()
        .map(|p| (grid.snap(p.time), p.down))
        .filter(|&(t, down)| down || t < grid.total())
        .collect();

    // Tempo của từng ô (phách đen mỗi phút).
    let mut tempos = Vec::new();
    let mut last_tempo: Option<f64> = None;
    let mut shown_tempo: Option<f64> = None;
    for (i, m) in measures.iter().enumerate() {
        let secs = m.end - m.start;
        if secs <= 1e-6 {
            continue;
        }
        let bpm = grid.len(i) as f64 / DIV as f64 * 60.0 / secs;
        let changed = |prev: Option<f64>, tol: f64| prev.is_none_or(|p| (bpm - p).abs() > p * tol);
        let tick = grid.starts[i];
        if changed(shown_tempo, 0.10) {
            tempos.push(ETempo {
                tick,
                bpm,
                show: true,
            });
            shown_tempo = Some(bpm);
            last_tempo = Some(bpm);
        } else if changed(last_tempo, 0.01) {
            tempos.push(ETempo {
                tick,
                bpm,
                show: false,
            });
            last_tempo = Some(bpm);
        }
    }

    let bars = Bars {
        starts: grid.starts.clone(),
        numbers: measures
            .iter()
            .enumerate()
            .map(|(i, m)| {
                if m.number.trim().is_empty() {
                    (i + 1).to_string()
                } else {
                    m.number.clone()
                }
            })
            .collect(),
        times: measures
            .iter()
            .map(|m| (m.beats.max(1), m.beat_type.clamp(1, 32)))
            .collect(),
    };
    let score = Score {
        title: song.name.clone(),
        composer: None,
        bars,
        keys: vec![(0, key)],
        tempos,
        marks: Vec::new(),
        parts: vec![EPart {
            name: "Piano".into(),
            clefs: vec![StaffClef::Treble, StaffClef::Bass],
            transpose: 0,
            percussion: false,
            midi: None,
            triplet: grid.triplet.clone(),
            notes,
            pedals,
            dynamics: Vec::new(),
        }],
    };
    engrave(&score)
}

/// Lưới 4/4, 120 bpm (2 giây mỗi ô) phủ hết bài, khi bài không có ô nhịp.
fn default_measures(duration: f64) -> Vec<SongMeasure> {
    let count = ((duration / 2.0).ceil() as usize).max(1);
    (0..count)
        .map(|i| SongMeasure {
            index: i as u32,
            score_index: i as u32,
            number: (i + 1).to_string(),
            start: i as f64 * 2.0,
            end: (i + 1) as f64 * 2.0,
            beats: 4,
            beat_type: 4,
        })
        .collect()
}

fn quantize_notes(song: &Song, grid: &Grid) -> Vec<QNote> {
    let total = grid.total();
    let mut notes: Vec<QNote> = song
        .notes
        .iter()
        .map(|n| {
            let mut start = grid.snap(n.start);
            let i = grid.measure_of(start);
            let step = grid.step_at(i, start - grid.starts[i]);
            if start >= total {
                start = (total - step).max(0);
            }
            let mut end = grid.snap(n.end).min(total);
            if end <= start {
                end = (start + step).min(total.max(start + 1));
            }
            QNote {
                staff: if n.hand == Hand::L { 1 } else { 0 },
                start,
                end,
                midi: n.midi,
                finger: n.finger.filter(|f| (1..=5).contains(f)),
                raw_end: grid.ticks(n.end),
            }
        })
        .collect();

    // Cùng khuông, cùng phím, cùng lúc: giữ một (dài hơn).
    notes.sort_by_key(|n| (n.staff, n.midi, n.start, std::cmp::Reverse(n.end)));
    notes.dedup_by(|b, a| a.staff == b.staff && a.midi == b.midi && a.start == b.start);

    // Cùng phím chồng nhau → cắt (đang sắp theo khuông, phím, đầu nên note sau đứng kề).
    for k in 1..notes.len() {
        let (a, b) = (&notes[k - 1], &notes[k]);
        if a.staff == b.staff && a.midi == b.midi && a.end > b.start {
            notes[k - 1].end = notes[k].start;
        }
    }
    // Chồng onset kế tiếp (cùng khuông) một chút → cắt cho liền; thả sớm một chút → kéo cho liền.
    for s in 0..2 {
        let mut onsets: Vec<i64> = notes
            .iter()
            .filter(|n| n.staff == s)
            .map(|n| n.start)
            .collect();
        onsets.sort_unstable();
        onsets.dedup();
        for n in notes.iter_mut().filter(|n| n.staff == s) {
            let next = onsets
                .get(onsets.partition_point(|&o| o <= n.start))
                .copied();
            if let Some(next) = next
                && n.end > next
                && n.raw_end - next as f64 <= LEGATO_OVERLAP
            {
                n.end = next;
            }
            // Thả phím hơi sớm → kéo tới onset kế tiếp sau cuối note (không còn: tới vạch nhịp
            // sau), nếu khoảng trống ngắn (≤ nửa phách và ≤ 20% độ dài note).
            let target = onsets
                .get(onsets.partition_point(|&o| o < n.end))
                .copied()
                .unwrap_or_else(|| grid.starts[grid.measure_of(n.end - 1) + 1]);
            let gap = target as f64 - n.raw_end;
            if n.end < target
                && gap <= (DIV / 2) as f64
                && gap < (1.0 - SUSTAIN_FILL) * (target - n.start) as f64
            {
                n.end = target;
            }
        }
    }
    notes.sort_by_key(|n| (n.start, n.staff, n.midi));
    notes
}
