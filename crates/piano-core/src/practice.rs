//! Bộ chấm điểm luyện tập ("matcher"). Khớp hợp đồng `web/src/core/practice.ts`.
//!
//! # Thời gian
//! Mọi `time` là thời gian bài (giây, như `player.time`). Cửa sổ chấm tính theo thời gian THẬT
//! rồi quy đổi: cửa sổ trong thời gian bài = cửa sổ thật × `rate`. Ở tốc độ 0.5 bài chạy chậm
//! một nửa, nên 50 ms thật chỉ ứng với 25 ms thời gian bài. Độ lệch trả về là thời gian thật:
//! `offset = (time − note.start) / rate`, dương = bấm muộn.
//!
//! # Note được chờ
//! Chỉ note của tay đang bật (`hands`) được chấm; note của tay tắt bị bỏ qua (app tự phát).
//!
//! # Chế độ chấm thời gian (`wait = false`)
//! - `note_on(midi, time)`: chọn note chưa chấm cùng `midi` gần `time` nhất trong cửa sổ
//!   [`HIT_WINDOW`] (hoà thì lấy note sớm hơn). |offset| ≤ [`PERFECT_WINDOW`] → perfect,
//!   ≤ [`GOOD_WINDOW`] → good, còn lại → early (offset < 0) / late. Không có note nào → `wrong`
//!   với `note_index = None` (không gắn vào note cùng cao độ ngoài cửa sổ).
//!   Mỗi note chỉ chấm một lần; hợp âm: mỗi note chấm riêng (mỗi note cần một lần bấm).
//! - `advance(time)`: note đã qua hết cửa sổ muộn (`time − start > HIT_WINDOW × rate`) mà chưa
//!   bấm → `miss`, trả về đúng một lần, theo thứ tự `start`. `time` của kết quả là `time` truyền vào.
//!
//! # Wait mode (`wait = true`)
//! Không chấm thời gian, không có miss. Note (tay đang bật) gom thành nhóm theo onset: note bắt đầu
//! trong vòng [`CHORD_SPAN`] (thời gian bài) tính từ note đầu nhóm thì cùng nhóm.
//! - `current_group(time)`: nhóm chưa xong đầu tiên có `start ≥ time − GROUP_EPSILON`
//!   (epsilon để app dừng đúng tại `start` của nhóm vẫn thấy nhóm đó).
//! - `note_on`: `midi` thuộc nhóm hiện tại và chưa bấm → `perfect`, offset 0, thêm vào `satisfied`;
//!   ngược lại (kể cả bấm lại phím đã đủ) → `wrong`. Nhóm có 2 note trùng cao độ chỉ cần bấm một
//!   lần cho mỗi cao độ; nhóm xong khi mọi cao độ khác nhau đã bấm. `midis` song song với
//!   `note_indices` (có thể trùng); `satisfied` là các cao độ đã bấm, theo thứ tự bấm.
//! - Nhóm có `start < time − epsilon` (kể cả trước thời điểm `reset`) coi như đã qua.
//!
//! # Tay trái theo tên nốt (`loose_left`)
//! Bật khi tay trái là phần đệm sinh từ hợp âm (Đệm hát, các tầng Tutor): note tay trái khớp mọi phím
//! cùng tên (cao độ theo modulo 12), nên bấm thế đảo / quãng tám khác bản mẫu vẫn đúng. Tay phải luôn
//! khớp đúng phím. Wait mode: các note tay trái cùng tên trong một nhóm chỉ cần bấm một lần; `satisfied`
//! ghi cao độ của note trong bài (không phải phím đã bấm) để hình ảnh tô đúng note.
//!
//! # reset / set_options
//! - `reset(time, clear_stats)`: trạng thái chờ bắt đầu lại tại `time`. Note có
//!   `start < time − HIT_WINDOW × rate` coi như đã qua (không chấm, không tính miss); note trong
//!   cửa sổ muộn vẫn bấm được. Xoá `satisfied` của mọi nhóm. Thống kê chỉ xoá khi `clear_stats`.
//! - `set_options`: đổi `rate` chỉ đổi cách quy đổi cửa sổ (không reset). Đổi `hands` hoặc `wait`
//!   → `reset(thời điểm biết sau cùng, false)`: giữ thống kê. "Thời điểm biết sau cùng" là `time`
//!   của lần gọi gần nhất (reset / note_on / advance / current_group).
//!
//! # Thống kê
//! `total = perfect + good + early + late + miss` (note đã tới lượt; wrong không phải note).
//! `accuracy = (perfect + 0.8·good + 0.5·(early + late)) / (total + wrong)`: miss và wrong đều có
//! trọng số 0 nhưng tính vào mẫu số, nên bấm sai làm giảm độ chính xác. Chưa có gì → 1.
//! Combo tăng khi perfect/good/early/late, về 0 khi miss/wrong. Wait mode: mỗi lần bấm đúng một
//! cao độ tính là một perfect.
//!
//! # Hiệu năng
//! Note được chờ lưu theo `start` tăng dần; `advance` dùng con trỏ chạy một chiều, `note_on`
//! tìm nhị phân rồi chỉ duyệt các note trong cửa sổ, `current_group` tìm nhị phân trên nhóm.

use serde::{Deserialize, Serialize};

use crate::song::{Hand, SongNote};

/// Cửa sổ perfect (giây thật, mỗi phía).
pub const PERFECT_WINDOW: f64 = 0.050;
/// Cửa sổ good (giây thật, mỗi phía).
pub const GOOD_WINDOW: f64 = 0.120;
/// Cửa sổ early/late, ngoài nữa là không khớp (giây thật, mỗi phía).
pub const HIT_WINDOW: f64 = 0.250;
/// Wait mode: note bắt đầu cách note đầu nhóm không quá chừng này (giây bài) thì cùng nhóm.
pub const CHORD_SPAN: f64 = 0.040;
/// Wait mode: `current_group(time)` vẫn nhận nhóm có `start ≥ time − GROUP_EPSILON` (giây bài).
pub const GROUP_EPSILON: f64 = 0.010;
/// Trọng số độ chính xác.
pub const WEIGHT_GOOD: f64 = 0.8;
pub const WEIGHT_EARLY_LATE: f64 = 0.5;

/// Dung sai so sánh số thực ở biên cửa sổ.
const TOL: f64 = 1e-9;

/// Các ngưỡng của matcher; mặc định lấy từ các hằng ở trên.
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct MatcherConfig {
    /// Giây thật.
    pub perfect: f64,
    /// Giây thật.
    pub good: f64,
    /// Giây thật.
    pub hit: f64,
    /// Giây bài.
    pub chord_span: f64,
    /// Giây bài.
    pub group_epsilon: f64,
}

impl Default for MatcherConfig {
    fn default() -> Self {
        Self {
            perfect: PERFECT_WINDOW,
            good: GOOD_WINDOW,
            hit: HIT_WINDOW,
            chord_span: CHORD_SPAN,
            group_epsilon: GROUP_EPSILON,
        }
    }
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Judgment {
    Perfect,
    Good,
    Early,
    Late,
    Wrong,
    Miss,
}

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NoteResult {
    /// Chỉ số trong `song.notes`; `None` (→ null) với `wrong`.
    pub note_index: Option<u32>,
    pub midi: u8,
    pub judgment: Judgment,
    /// Giây thật, dương = muộn; 0 với miss / wrong / wait mode.
    pub offset: f64,
    /// Thời gian bài lúc xảy ra kết quả.
    pub time: f64,
}

/// `Record<Hand, boolean>` bên TS.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub struct HandsEnabled {
    #[serde(rename = "L")]
    pub left: bool,
    #[serde(rename = "R")]
    pub right: bool,
}

impl HandsEnabled {
    pub fn get(self, hand: Hand) -> bool {
        match hand {
            Hand::L => self.left,
            Hand::R => self.right,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
pub struct PracticeOptions {
    pub hands: HandsEnabled,
    pub wait: bool,
    pub rate: f64,
    /// Tay trái khớp theo tên nốt (quãng tám bất kỳ).
    #[serde(default, rename = "looseLeft")]
    pub loose_left: bool,
}

/// `Partial<PracticeOptions>`; cho phép cả `hands` thiếu một tay.
#[derive(Deserialize, Default, Clone, Copy, PartialEq, Debug)]
#[serde(default)]
pub struct HandsPatch {
    #[serde(rename = "L")]
    pub left: Option<bool>,
    #[serde(rename = "R")]
    pub right: Option<bool>,
}

#[derive(Deserialize, Default, Clone, Copy, PartialEq, Debug)]
#[serde(default)]
pub struct OptionsPatch {
    pub hands: Option<HandsPatch>,
    pub wait: Option<bool>,
    pub rate: Option<f64>,
    #[serde(rename = "looseLeft")]
    pub loose_left: Option<bool>,
}

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PracticeStats {
    pub total: u32,
    pub perfect: u32,
    pub good: u32,
    pub early: u32,
    pub late: u32,
    pub wrong: u32,
    pub miss: u32,
    pub accuracy: f64,
    pub combo: u32,
    pub max_combo: u32,
}

impl Default for PracticeStats {
    fn default() -> Self {
        Self {
            total: 0,
            perfect: 0,
            good: 0,
            early: 0,
            late: 0,
            wrong: 0,
            miss: 0,
            accuracy: 1.0,
            combo: 0,
            max_combo: 0,
        }
    }
}

impl PracticeStats {
    fn record(&mut self, judgment: Judgment) {
        match judgment {
            Judgment::Perfect => self.perfect += 1,
            Judgment::Good => self.good += 1,
            Judgment::Early => self.early += 1,
            Judgment::Late => self.late += 1,
            Judgment::Wrong => self.wrong += 1,
            Judgment::Miss => self.miss += 1,
        }
        match judgment {
            Judgment::Wrong | Judgment::Miss => self.combo = 0,
            _ => {
                self.combo += 1;
                self.max_combo = self.max_combo.max(self.combo);
            }
        }
        self.total = self.perfect + self.good + self.early + self.late + self.miss;
        let denom = self.total + self.wrong;
        self.accuracy = if denom == 0 {
            1.0
        } else {
            let score = self.perfect as f64
                + WEIGHT_GOOD * self.good as f64
                + WEIGHT_EARLY_LATE * (self.early + self.late) as f64;
            score / denom as f64
        };
    }
}

/// Nhóm note bắt đầu gần như cùng lúc mà wait mode phải chờ.
#[derive(Serialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NoteGroup {
    /// `start` của note đầu nhóm.
    pub start: f64,
    pub note_indices: Vec<u32>,
    /// Song song với `note_indices` (có thể trùng cao độ).
    pub midis: Vec<u8>,
    /// Cao độ đã bấm đúng, theo thứ tự bấm, không trùng.
    pub satisfied: Vec<u8>,
    /// Số cao độ khác nhau trong nhóm.
    #[serde(skip)]
    distinct: usize,
}

impl NoteGroup {
    pub fn is_done(&self) -> bool {
        self.satisfied.len() >= self.distinct
    }
}

#[derive(Clone, Copy, Debug)]
struct Note {
    midi: u8,
    start: f64,
    hand: Hand,
}

pub struct Matcher {
    cfg: MatcherConfig,
    notes: Vec<Note>,
    opts: PracticeOptions,
    /// Chỉ số (trong `notes`) của note tay đang bật, theo `start` tăng dần.
    expected: Vec<u32>,
    /// Song song với `expected`: đã chấm / đã miss / đã qua lúc reset.
    resolved: Vec<bool>,
    /// Mọi vị trí trước con trỏ này trong `expected` đã được `advance` xử lý.
    miss_ptr: usize,
    groups: Vec<NoteGroup>,
    stats: PracticeStats,
    last_time: f64,
}

fn sane_rate(rate: f64) -> f64 {
    if rate.is_finite() && rate > 0.0 {
        rate.max(0.01)
    } else {
        1.0
    }
}

impl Matcher {
    /// `notes` là `song.notes`; kết quả trả về `note_index` theo thứ tự này. Bắt đầu ở `reset(0)`.
    pub fn new(notes: &[SongNote], opts: PracticeOptions) -> Self {
        Self::with_config(notes, opts, MatcherConfig::default())
    }

    pub fn with_config(notes: &[SongNote], opts: PracticeOptions, cfg: MatcherConfig) -> Self {
        let mut matcher = Self {
            cfg,
            notes: notes
                .iter()
                .map(|n| Note {
                    midi: n.midi,
                    start: n.start,
                    hand: n.hand,
                })
                .collect(),
            opts: PracticeOptions {
                rate: sane_rate(opts.rate),
                ..opts
            },
            expected: Vec::new(),
            resolved: Vec::new(),
            miss_ptr: 0,
            groups: Vec::new(),
            stats: PracticeStats::default(),
            last_time: 0.0,
        };
        matcher.rebuild();
        matcher.reset(0.0, true);
        matcher
    }

    pub fn options(&self) -> PracticeOptions {
        self.opts
    }

    pub fn stats(&self) -> &PracticeStats {
        &self.stats
    }

    /// Dựng lại danh sách note được chờ và các nhóm (khi đổi tay).
    fn rebuild(&mut self) {
        let hands = self.opts.hands;
        self.expected = (0..self.notes.len() as u32)
            .filter(|&i| hands.get(self.notes[i as usize].hand))
            .collect();
        // song.notes đã sắp theo start; sort ổn định để chắc chắn mà không đổi thứ tự hoà.
        let notes = &self.notes;
        self.expected
            .sort_by(|&a, &b| notes[a as usize].start.total_cmp(&notes[b as usize].start));
        self.resolved = vec![false; self.expected.len()];

        self.groups.clear();
        for &i in &self.expected {
            let note = self.notes[i as usize];
            match self.groups.last_mut() {
                Some(g) if note.start - g.start <= self.cfg.chord_span + TOL => {
                    g.note_indices.push(i);
                    g.midis.push(note.midi);
                }
                _ => self.groups.push(NoteGroup {
                    start: note.start,
                    note_indices: vec![i],
                    midis: vec![note.midi],
                    satisfied: Vec::new(),
                    distinct: 0,
                }),
            }
        }
        let mut distinct = Vec::with_capacity(self.groups.len());
        for g in &self.groups {
            let mut keys: Vec<u16> = g
                .note_indices
                .iter()
                .map(|&i| self.key_of(self.notes[i as usize]))
                .collect();
            keys.sort_unstable();
            keys.dedup();
            distinct.push(keys.len());
        }
        for (g, d) in self.groups.iter_mut().zip(distinct) {
            g.distinct = d;
        }
    }

    /// Khoá so khớp của một note: tay trái khi `loose_left` → tên nốt; còn lại → đúng phím.
    fn key_of(&self, note: Note) -> u16 {
        if self.opts.loose_left && note.hand == Hand::L {
            1000 + (note.midi % 12) as u16
        } else {
            note.midi as u16
        }
    }

    /// Phím `midi` có khớp note này không.
    fn matches(&self, note: Note, midi: u8) -> bool {
        if self.opts.loose_left && note.hand == Hand::L {
            note.midi % 12 == midi % 12
        } else {
            note.midi == midi
        }
    }

    fn start_at(&self, pos: usize) -> f64 {
        self.notes[self.expected[pos] as usize].start
    }

    /// Cửa sổ early/late quy ra thời gian bài.
    fn hit_window_song(&self) -> f64 {
        self.cfg.hit * self.opts.rate
    }

    pub fn reset(&mut self, time: f64, clear_stats: bool) {
        self.last_time = time;
        let w = self.hit_window_song();
        let notes = &self.notes;
        let cutoff = self
            .expected
            .partition_point(|&i| time - notes[i as usize].start > w + TOL);
        self.resolved[..cutoff].fill(true);
        self.resolved[cutoff..].fill(false);
        self.miss_ptr = cutoff;
        for g in &mut self.groups {
            g.satisfied.clear();
        }
        if clear_stats {
            self.stats = PracticeStats::default();
        }
    }

    pub fn set_options(&mut self, patch: OptionsPatch) {
        if let Some(rate) = patch.rate {
            self.opts.rate = sane_rate(rate);
        }
        let mut restart = false;
        if let Some(h) = patch.hands {
            let hands = HandsEnabled {
                left: h.left.unwrap_or(self.opts.hands.left),
                right: h.right.unwrap_or(self.opts.hands.right),
            };
            if hands != self.opts.hands {
                self.opts.hands = hands;
                self.rebuild();
                restart = true;
            }
        }
        if let Some(loose) = patch.loose_left
            && loose != self.opts.loose_left
        {
            self.opts.loose_left = loose;
            self.rebuild();
            restart = true;
        }
        if let Some(wait) = patch.wait
            && wait != self.opts.wait
        {
            self.opts.wait = wait;
            restart = true;
        }
        if restart {
            self.reset(self.last_time, false);
        }
    }

    fn result(
        &mut self,
        note_index: Option<u32>,
        midi: u8,
        judgment: Judgment,
        offset: f64,
        time: f64,
    ) -> NoteResult {
        self.stats.record(judgment);
        NoteResult {
            note_index,
            midi,
            judgment,
            offset,
            time,
        }
    }

    pub fn note_on(&mut self, midi: u8, time: f64) -> NoteResult {
        self.last_time = time;
        if self.opts.wait {
            if let Some(gi) = self.current_group_index(time) {
                let g = &self.groups[gi];
                let done: Vec<u16> = g
                    .satisfied
                    .iter()
                    .filter_map(|&m| g.midis.iter().position(|&x| x == m))
                    .map(|p| self.key_of(self.notes[g.note_indices[p] as usize]))
                    .collect();
                let hit = g.note_indices.iter().position(|&i| {
                    let n = self.notes[i as usize];
                    self.matches(n, midi) && !done.contains(&self.key_of(n))
                });
                if let Some(pos) = hit {
                    let g = &mut self.groups[gi];
                    let expected = g.midis[pos];
                    g.satisfied.push(expected);
                    let index = g.note_indices[pos];
                    return self.result(Some(index), midi, Judgment::Perfect, 0.0, time);
                }
            }
            return self.result(None, midi, Judgment::Wrong, 0.0, time);
        }

        let w = self.hit_window_song();
        let notes = &self.notes;
        let lo = self
            .expected
            .partition_point(|&i| notes[i as usize].start < time - w - TOL);
        let mut best: Option<(usize, f64)> = None;
        for pos in lo..self.expected.len() {
            let note = notes[self.expected[pos] as usize];
            if note.start > time + w + TOL {
                break;
            }
            if self.resolved[pos] || !self.matches(note, midi) {
                continue;
            }
            let dist = (time - note.start).abs();
            if best.is_none_or(|(_, d)| dist < d) {
                best = Some((pos, dist));
            }
        }
        let Some((pos, _)) = best else {
            return self.result(None, midi, Judgment::Wrong, 0.0, time);
        };
        self.resolved[pos] = true;
        let offset = (time - self.start_at(pos)) / self.opts.rate;
        let judgment = if offset.abs() <= self.cfg.perfect + TOL {
            Judgment::Perfect
        } else if offset.abs() <= self.cfg.good + TOL {
            Judgment::Good
        } else if offset < 0.0 {
            Judgment::Early
        } else {
            Judgment::Late
        };
        let index = self.expected[pos];
        self.result(Some(index), midi, judgment, offset, time)
    }

    /// Note quá cửa sổ muộn mà chưa bấm → miss (mỗi note một lần, theo thứ tự). Wait mode: rỗng.
    pub fn advance(&mut self, time: f64) -> Vec<NoteResult> {
        self.last_time = time;
        let mut out = Vec::new();
        if self.opts.wait {
            return out;
        }
        let w = self.hit_window_song();
        while self.miss_ptr < self.expected.len() {
            let pos = self.miss_ptr;
            if time - self.start_at(pos) <= w + TOL {
                break;
            }
            if !self.resolved[pos] {
                self.resolved[pos] = true;
                let index = self.expected[pos];
                let midi = self.notes[index as usize].midi;
                out.push(self.result(Some(index), midi, Judgment::Miss, 0.0, time));
            }
            self.miss_ptr += 1;
        }
        out
    }

    fn current_group_index(&self, time: f64) -> Option<usize> {
        let from = time - self.cfg.group_epsilon - TOL;
        let lo = self.groups.partition_point(|g| g.start < from);
        (lo..self.groups.len()).find(|&i| !self.groups[i].is_done())
    }

    /// Nhóm chưa xong đầu tiên có `start ≥ time − epsilon`; `None` nếu hết bài.
    pub fn current_group(&mut self, time: f64) -> Option<&NoteGroup> {
        self.last_time = time;
        self.current_group_index(time).map(|i| &self.groups[i])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(midi: u8, start: f64, hand: Hand) -> SongNote {
        SongNote {
            midi,
            start,
            end: start + 0.4,
            velocity: 0.8,
            hand,
            track: 0,
            finger: None,
            measure: None,
        }
    }

    fn opts(left: bool, right: bool, wait: bool, rate: f64) -> PracticeOptions {
        PracticeOptions {
            hands: HandsEnabled { left, right },
            wait,
            rate,
            loose_left: false,
        }
    }

    fn timing(notes: &[SongNote]) -> Matcher {
        Matcher::new(notes, opts(true, true, false, 1.0))
    }

    fn approx(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-9
    }

    #[test]
    fn exact_hit_is_perfect() {
        let notes = [note(60, 1.0, Hand::R), note(62, 2.0, Hand::R)];
        let mut m = timing(&notes);
        let r = m.note_on(60, 1.0);
        assert_eq!(r.judgment, Judgment::Perfect);
        assert_eq!(r.note_index, Some(0));
        assert_eq!(r.midi, 60);
        assert!(approx(r.offset, 0.0) && approx(r.time, 1.0));
        // Mỗi note chỉ chấm một lần.
        assert_eq!(m.note_on(60, 1.01).judgment, Judgment::Wrong);
    }

    #[test]
    fn early_late_classification() {
        let starts = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0];
        let notes: Vec<_> = starts.iter().map(|&s| note(60, s, Hand::R)).collect();
        let mut m = timing(&notes);
        let cases = [
            (1.0 - 0.050, Judgment::Perfect), // đúng biên perfect
            (2.0 + 0.051, Judgment::Good),
            (3.0 - 0.120, Judgment::Good), // đúng biên good
            (4.0 - 0.121, Judgment::Early),
            (5.0 + 0.200, Judgment::Late),
            (6.0 + 0.250, Judgment::Late), // đúng biên hit
        ];
        for (i, &(t, j)) in cases.iter().enumerate() {
            let r = m.note_on(60, t);
            assert_eq!(r.judgment, j, "case {i} t={t}");
            assert_eq!(r.note_index, Some(i as u32));
            assert!(approx(r.offset, t - starts[i]), "offset {}", r.offset);
        }
        // Ngoài cửa sổ: wrong, không gắn note.
        let r = m.note_on(60, 7.0 + 0.26);
        assert_eq!(r.judgment, Judgment::Wrong);
        assert_eq!(r.note_index, None);
        let r = m.note_on(60, 8.0 - 0.3);
        assert_eq!(r.judgment, Judgment::Wrong);
    }

    #[test]
    fn closest_note_wins() {
        // Hai note cùng cao độ: bấm ở 1.4 gần note 1.5 hơn note 1.2.
        let notes = [note(60, 1.2, Hand::R), note(60, 1.5, Hand::R)];
        let mut m = timing(&notes);
        let r = m.note_on(60, 1.4);
        assert_eq!(r.note_index, Some(1));
        assert_eq!(r.judgment, Judgment::Good);
        // Note 1.2 vẫn còn, bấm lần nữa sẽ khớp nó (muộn).
        let r = m.note_on(60, 1.41);
        assert_eq!(r.note_index, Some(0));
        assert_eq!(r.judgment, Judgment::Late);
    }

    #[test]
    fn rate_scales_windows() {
        // Tốc độ 0.5: bài chạy chậm một nửa, 1 s thời gian bài = 2 s thật.
        // Lệch 30 ms thời gian bài = 60 ms thật → good (không còn perfect).
        let notes = [
            note(60, 1.0, Hand::R),
            note(62, 2.0, Hand::R),
            note(64, 3.0, Hand::R),
        ];
        let mut m = Matcher::new(&notes, opts(true, true, false, 0.5));
        let r = m.note_on(60, 1.03);
        assert_eq!(r.judgment, Judgment::Good);
        assert!(approx(r.offset, 0.06), "{}", r.offset);
        // Cửa sổ hit trong thời gian bài = 250 ms × 0.5 = 125 ms: lệch 130 ms bài là wrong.
        assert_eq!(m.note_on(62, 2.13).judgment, Judgment::Wrong);
        // Tốc độ 1.5: 30 ms bài = 20 ms thật → perfect; lệch 0.3 s bài (= 0.2 s thật) vẫn khớp.
        m.set_options(OptionsPatch {
            rate: Some(1.5),
            ..Default::default()
        });
        let r = m.note_on(62, 2.3);
        assert_eq!(r.judgment, Judgment::Late);
        assert!(approx(r.offset, 0.2), "{}", r.offset);
        assert_eq!(m.note_on(64, 2.97).judgment, Judgment::Perfect);
        // Miss cũng theo cửa sổ đã quy đổi.
        let notes = [note(60, 1.0, Hand::R)];
        let mut m = Matcher::new(&notes, opts(true, true, false, 0.5));
        assert!(m.advance(1.124).is_empty());
        assert_eq!(m.advance(1.126).len(), 1);
    }

    #[test]
    fn chord_notes_judged_independently() {
        let notes = [
            note(60, 1.0, Hand::R),
            note(64, 1.0, Hand::R),
            note(67, 1.0, Hand::R),
        ];
        let mut m = timing(&notes);
        assert_eq!(m.note_on(64, 1.0).note_index, Some(1));
        let r = m.note_on(67, 1.1);
        assert_eq!((r.note_index, r.judgment), (Some(2), Judgment::Good));
        let misses = m.advance(2.0);
        assert_eq!(misses.len(), 1);
        assert_eq!(misses[0].note_index, Some(0));
        assert_eq!(m.stats().total, 3);
    }

    #[test]
    fn wrong_notes() {
        let notes = [note(60, 1.0, Hand::R)];
        let mut m = timing(&notes);
        let r = m.note_on(61, 1.0);
        assert_eq!(r.judgment, Judgment::Wrong);
        assert_eq!(r.note_index, None);
        assert_eq!(r.midi, 61);
        assert!(approx(r.offset, 0.0));
        let s = m.stats();
        assert_eq!((s.wrong, s.total, s.combo), (1, 0, 0));
        assert!(approx(s.accuracy, 0.0));
        // Note đúng vẫn còn chờ.
        assert_eq!(m.note_on(60, 1.0).judgment, Judgment::Perfect);
    }

    #[test]
    fn misses_in_order_and_once() {
        let notes = [
            note(60, 1.0, Hand::R),
            note(62, 1.0, Hand::R),
            note(64, 1.5, Hand::R),
            note(65, 3.0, Hand::R),
        ];
        let mut m = timing(&notes);
        assert!(m.advance(1.25).is_empty()); // đúng biên: chưa miss
        m.note_on(62, 1.1);
        let r = m.advance(1.8);
        assert_eq!(
            r.iter().map(|r| r.note_index).collect::<Vec<_>>(),
            [Some(0), Some(2)]
        );
        assert!(
            r.iter()
                .all(|r| r.judgment == Judgment::Miss && r.offset == 0.0 && r.time == 1.8)
        );
        assert!(m.advance(1.9).is_empty());
        assert!(m.advance(2.5).is_empty());
        let r = m.advance(10.0);
        assert_eq!(r.len(), 1);
        assert_eq!(r[0].midi, 65);
        assert!(m.advance(11.0).is_empty());
        // Note đã miss không bấm được nữa.
        assert_eq!(m.note_on(60, 1.2).judgment, Judgment::Wrong);
        assert_eq!(m.stats().miss, 3);
    }

    #[test]
    fn disabled_hand_ignored() {
        let notes = [note(48, 1.0, Hand::L), note(72, 1.0, Hand::R)];
        let mut m = Matcher::new(&notes, opts(false, true, false, 1.0));
        assert_eq!(m.note_on(48, 1.0).judgment, Judgment::Wrong);
        let r = m.advance(5.0);
        assert_eq!(r.len(), 1);
        assert_eq!(r[0].midi, 72);
        // Wait mode cũng bỏ qua tay tắt.
        let mut m = Matcher::new(&notes, opts(false, true, true, 1.0));
        let g = m.current_group(0.0).unwrap();
        assert_eq!(g.note_indices, [1]);
        assert_eq!(g.midis, [72]);
    }

    #[test]
    fn wait_mode_grouping() {
        let notes = [
            note(60, 1.0, Hand::R),
            note(48, 1.02, Hand::L),
            note(64, 1.04, Hand::R), // đúng biên 40 ms: cùng nhóm
            note(67, 1.05, Hand::R), // quá 40 ms: nhóm mới
            note(60, 2.0, Hand::R),
            note(60, 2.0, Hand::L), // trùng cao độ: một lần bấm
        ];
        let mut m = Matcher::new(&notes, opts(true, true, true, 1.0));
        let g = m.current_group(0.0).unwrap().clone();
        assert!(approx(g.start, 1.0));
        assert_eq!(g.note_indices, [0, 1, 2]);
        assert_eq!(g.midis, [60, 48, 64]);
        assert!(g.satisfied.is_empty());

        // Không có miss, không chấm thời gian.
        assert!(m.advance(100.0).is_empty());
        let r = m.note_on(48, 0.5);
        assert_eq!(
            (r.judgment, r.note_index, r.offset),
            (Judgment::Perfect, Some(1), 0.0)
        );
        assert_eq!(m.note_on(48, 0.6).judgment, Judgment::Wrong); // đã bấm rồi
        assert_eq!(m.note_on(67, 0.6).judgment, Judgment::Wrong); // thuộc nhóm sau
        m.note_on(60, 1.0);
        assert_eq!(m.current_group(1.0).unwrap().satisfied, [48, 60]);
        m.note_on(64, 1.0);
        // Nhóm 1 xong → nhóm 2.
        let g = m.current_group(1.0).unwrap();
        assert_eq!(g.note_indices, [3]);
        m.note_on(67, 1.05);

        let g = m.current_group(1.05).unwrap();
        assert_eq!(g.note_indices, [4, 5]);
        assert_eq!(g.midis, [60, 60]);
        let r = m.note_on(60, 2.0);
        assert_eq!(r.note_index, Some(4));
        assert!(m.current_group(2.0).is_none()); // hết bài
        let s = m.stats();
        assert_eq!((s.perfect, s.wrong, s.miss, s.total), (5, 2, 0, 5));
    }

    #[test]
    fn wait_mode_epsilon() {
        let notes = [note(60, 1.0, Hand::R), note(62, 2.0, Hand::R)];
        let mut m = Matcher::new(&notes, opts(true, true, true, 1.0));
        // App dừng đúng (hoặc lố dưới 10 ms) tại start: vẫn là nhóm này.
        assert!(approx(m.current_group(1.0).unwrap().start, 1.0));
        assert!(approx(m.current_group(1.009).unwrap().start, 1.0));
        // Lố quá epsilon: nhóm coi như đã qua.
        assert!(approx(m.current_group(1.011).unwrap().start, 2.0));
        assert_eq!(m.note_on(60, 1.02).judgment, Judgment::Wrong);
    }

    #[test]
    fn reset_semantics() {
        let notes = [
            note(60, 1.0, Hand::R),
            note(62, 1.9, Hand::R),
            note(64, 2.5, Hand::R),
        ];
        let mut m = timing(&notes);
        m.note_on(61, 0.5); // wrong
        m.note_on(60, 1.0);
        // Tua tới 2.0: note 1.0 đã qua (không miss), note 1.9 còn trong cửa sổ muộn.
        m.reset(2.0, false);
        assert_eq!(m.stats().wrong, 1);
        assert_eq!(m.stats().perfect, 1);
        let r = m.advance(3.0);
        assert_eq!(r.iter().map(|r| r.midi).collect::<Vec<_>>(), [62, 64]);
        // Tua lùi: note được chờ lại; xoá thống kê.
        m.reset(0.0, true);
        assert_eq!(*m.stats(), PracticeStats::default());
        assert_eq!(m.note_on(60, 1.0).judgment, Judgment::Perfect);

        // Wait mode: nhóm trước thời điểm reset coi như xong; reset xoá satisfied.
        let mut m = Matcher::new(&notes, opts(true, true, true, 1.0));
        m.note_on(60, 1.0);
        m.reset(1.5, false);
        assert!(approx(m.current_group(1.5).unwrap().start, 1.9));
        m.reset(0.0, false);
        assert!(m.current_group(0.0).unwrap().satisfied.is_empty());
        assert!(approx(m.current_group(0.0).unwrap().start, 1.0));
    }

    #[test]
    fn set_options_hands_and_wait() {
        let notes = [
            note(48, 1.0, Hand::L),
            note(72, 1.0, Hand::R),
            note(74, 3.0, Hand::R),
        ];
        let mut m = Matcher::new(&notes, opts(false, true, false, 1.0));
        m.note_on(72, 1.0);
        m.advance(2.0);
        // Bật tay trái tại 2.0: note 1.0 đã qua, không miss; thống kê giữ nguyên.
        m.set_options(OptionsPatch {
            hands: Some(HandsPatch {
                left: Some(true),
                right: None,
            }),
            ..Default::default()
        });
        assert!(m.options().hands.left && m.options().hands.right);
        assert_eq!(m.stats().perfect, 1);
        let r = m.advance(4.0);
        assert_eq!(r.iter().map(|r| r.midi).collect::<Vec<_>>(), [74]);
        // Sang wait mode ở thời điểm 0.5 (reset trước đó): nhóm đầu gồm cả 2 tay.
        m.reset(0.5, false);
        m.set_options(OptionsPatch {
            wait: Some(true),
            ..Default::default()
        });
        let g = m.current_group(0.5).unwrap();
        assert_eq!(g.midis, [48, 72]);
        assert_eq!(m.stats().perfect, 1);
        assert_eq!(m.stats().miss, 1);
    }

    #[test]
    fn stats_accuracy_combo() {
        let notes: Vec<_> = (0..6)
            .map(|i| note(60 + i, 1.0 + i as f64, Hand::R))
            .collect();
        let mut m = timing(&notes);
        assert!(approx(m.stats().accuracy, 1.0));
        m.note_on(60, 1.0); // perfect
        m.note_on(61, 2.1); // good
        m.note_on(62, 2.8); // early
        assert_eq!(m.stats().combo, 3);
        m.note_on(90, 3.5); // wrong
        assert_eq!(m.stats().combo, 0);
        m.note_on(63, 4.2); // late
        m.advance(10.0); // 64, 65 miss
        let s = *m.stats();
        assert_eq!(
            (s.perfect, s.good, s.early, s.late, s.wrong, s.miss),
            (1, 1, 1, 1, 1, 2)
        );
        assert_eq!(s.total, 6);
        assert_eq!((s.combo, s.max_combo), (0, 3));
        // (1 + 0.8 + 0.5 + 0.5) / (6 + 1)
        assert!(approx(s.accuracy, 2.8 / 7.0), "{}", s.accuracy);
    }

    fn demo() -> crate::Song {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../assets/songs/demo.mid");
        let bytes = std::fs::read(path)
            .expect("thiếu demo.mid: cargo run -p piano-core --example make_demo");
        crate::parse_midi(&bytes, "demo").unwrap()
    }

    #[test]
    fn demo_right_hand_on_time_is_all_perfect() {
        let song = demo();
        for rate in [1.0, 0.5, 1.5] {
            let mut m = Matcher::new(&song.notes, opts(false, true, false, rate));
            let mut hits = 0;
            for (i, n) in song.notes.iter().enumerate() {
                if n.hand != Hand::R {
                    continue;
                }
                assert!(m.advance(n.start).is_empty());
                let r = m.note_on(n.midi, n.start);
                assert_eq!(r.judgment, Judgment::Perfect);
                assert_eq!(r.note_index, Some(i as u32));
                hits += 1;
            }
            assert!(m.advance(song.duration + 1.0).is_empty());
            let s = m.stats();
            assert!(hits > 20);
            assert_eq!((s.total, s.perfect, s.max_combo), (hits, hits, hits));
            assert!(approx(s.accuracy, 1.0));
        }
    }

    #[test]
    fn demo_skipping_left_hand_misses_every_left_note() {
        let song = demo();
        let left = song.notes.iter().filter(|n| n.hand == Hand::L).count() as u32;
        let mut m = Matcher::new(&song.notes, opts(true, true, false, 1.0));
        let mut misses = 0;
        let mut t = 0.0;
        for n in song.notes.iter().filter(|n| n.hand == Hand::R) {
            misses += m.advance(n.start).len() as u32;
            m.note_on(n.midi, n.start + 0.03);
            t = n.start;
        }
        while t < song.duration + 1.0 {
            t += 1.0 / 60.0;
            misses += m.advance(t).len() as u32;
        }
        assert_eq!(misses, left);
        assert_eq!(m.stats().miss, left);
        assert_eq!(m.stats().total as usize, song.notes.len());
    }

    #[test]
    fn demo_wait_mode_completes() {
        let song = demo();
        let mut m = Matcher::new(&song.notes, opts(true, true, true, 1.0));
        let mut groups = 0;
        while let Some(g) = m.current_group(0.0) {
            let (start, mut midis) = (g.start, g.midis.clone());
            // Mỗi cao độ bấm một lần (bấm lại cao độ trùng là wrong).
            midis.sort_unstable();
            midis.dedup();
            for midi in midis {
                assert_eq!(m.note_on(midi, start).judgment, Judgment::Perfect);
            }
            groups += 1;
            assert!(groups <= song.notes.len());
        }
        assert!(groups > 10);
        assert_eq!(m.stats().wrong, 0);
        assert_eq!(m.stats().miss, 0);
    }

    #[test]
    fn loose_left_accepts_any_octave_for_left_hand_only() {
        let notes = [
            note(48, 1.0, Hand::L),
            note(52, 1.0, Hand::L),
            note(55, 1.0, Hand::L),
            note(64, 1.0, Hand::R),
        ];
        let mut o = opts(true, true, false, 1.0);
        o.loose_left = true;
        let mut m = Matcher::new(&notes, o);
        // Thế đảo khác: Mi3 – Sol3 – Đô4 thay cho Đô3 – Mi3 – Sol3.
        assert_eq!(m.note_on(52, 1.0).judgment, Judgment::Perfect);
        assert_eq!(m.note_on(55, 1.0).judgment, Judgment::Perfect);
        assert_eq!(m.note_on(60, 1.0).note_index, Some(0));
        // Tay phải vẫn phải đúng phím.
        assert_eq!(m.note_on(76, 1.0).judgment, Judgment::Wrong);
        assert_eq!(m.note_on(64, 1.0).judgment, Judgment::Perfect);
    }

    #[test]
    fn loose_left_wait_mode_marks_song_pitch() {
        let notes = [
            note(48, 1.0, Hand::L),
            note(52, 1.0, Hand::L),
            note(55, 1.0, Hand::L),
        ];
        let mut o = opts(true, false, true, 1.0);
        o.loose_left = true;
        let mut m = Matcher::new(&notes, o);
        assert_eq!(m.note_on(60, 1.0).judgment, Judgment::Perfect);
        // Bấm Đô lần nữa (quãng tám khác) là sai: tên Đô đã đủ.
        assert_eq!(m.note_on(36, 1.0).judgment, Judgment::Wrong);
        assert_eq!(m.current_group(1.0).unwrap().satisfied, vec![48]);
        m.note_on(64, 1.0);
        m.note_on(67, 1.0);
        assert!(m.current_group(1.0).is_none());
    }

    #[test]
    fn loose_left_off_is_exact() {
        let notes = [note(48, 1.0, Hand::L)];
        let mut m = timing(&notes);
        assert_eq!(m.note_on(60, 1.0).judgment, Judgment::Wrong);
        m.set_options(OptionsPatch {
            loose_left: Some(true),
            ..Default::default()
        });
        assert_eq!(m.note_on(60, 1.0).judgment, Judgment::Perfect);
    }
}
