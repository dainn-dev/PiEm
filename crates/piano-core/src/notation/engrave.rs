//! Tầng dưới của ghi khuông: bản nhạc đã tính bằng tick ([`DIV`] tick mỗi phách đen) → chuỗi
//! MusicXML (score-partwise 4.0), **nhiều part**. Dùng chung cho [`super::quantize`] (bài MIDI /
//! `Song`, giây → tick) và [`crate::compose`] (bài sáng tác, tick sẵn).
//!
//! - **Khung**: mỗi phần tử của [`Bars`] thành đúng một `<measure>` ở mọi part. Số chỉ nhịp ghi ở
//!   ô đầu và khi đổi; hoá biểu ghi ở ô đầu, đổi ở đầu ô thì ghi cùng `<attributes>` của ô, đổi
//!   giữa ô thì chèn `<attributes>` vào giữa dòng nốt.
//! - **Part**: 1 hoặc 2 khuông, khoá theo từng khuông ([`StaffClef`]); nhạc cụ dịch giọng ghi
//!   `<transpose>` (cao độ ghi = cao độ thật + `transpose`, hoá biểu dịch theo); khuông bộ gõ ghi
//!   `<unpitched>` theo bảng trống General MIDI ([`drum_sound`]) kèm `<instrument>`.
//!   `<score-instrument>` + `<midi-instrument>` (kênh, program / `midi-unpitched`, âm lượng, pan)
//!   nếu part có [`MidiInfo`].
//! - **Bè**: trên mỗi khuông, note cùng lúc bắt đầu và cùng lúc kết thúc gộp thành hợp âm; hợp
//!   âm xếp vào bè thấp nhất đang rảnh (hợp âm cao hơn được xếp trước), không rảnh thì mở bè mới
//!   (tối đa 4 bè mỗi khuông, quá thì cắt ngắn note của bè kết thúc sớm nhất). Note có
//!   [`ENote::voice`] thì vào đúng bè đó (note chồng nhau trong bè ép bị cắt), note còn lại xếp
//!   tự động vào các bè trống. Bè 1 lấp chỗ trống bằng dấu lặng; bè 2+ chỉ xuất hiện ở ô có note
//!   và lấp bằng dấu lặng ẩn.
//! - **Trường độ**: note vắt qua vạch nhịp được tách và nối bằng dấu nối (`<tie>` + `<tied>`);
//!   trong ô, mỗi đoạn được chia thành các hình nốt tròn…móc ba (có chấm dôi) theo phách: hình
//!   nốt từ nốt đen trở lên phải bắt đầu ở đầu phách, không đoạn nào vắt qua đầu phách trừ khi bắt
//!   đầu ở đầu phách (nhịp kép x/8: phách = nốt đen chấm). Phách liên ba (bảng
//!   [`EPart::triplet`]) dùng hình nốt `<time-modification>` 3:2 kèm ngoặc `<tuplet>`. Không ghi
//!   `<beam>` (OSMD tự nối móc).
//! - **Dấu hoá**: đánh vần theo hoá biểu đang hiệu lực lúc hợp âm bắt đầu ([`super::key::spell`]),
//!   trừ khi note ép `spell` (số dấu hoá −2..2).
//! - **Lời**: `<lyric number>` + `<syllabic>` + `<text>` (+ `<extend/>`) ở note đầu tiên của hợp
//!   âm, đoạn đầu tiên (không ghi lại ở đoạn nối).
//! - **Chỉ dẫn** (chèn vào bè 1 của khuông, đặt trước hình nốt chứa thời điểm, lệch thì ghi
//!   `<offset>`): tempo (`<metronome>` + `<sound tempo>`, hoặc chỉ `<sound tempo>`), chữ đoạn
//!   `<rehearsal>`, chữ `<words>`, ký hiệu hợp âm `<harmony>` ([`parse_chord`]; không đọc được
//!   thì ghi `<words>`) — các thứ chung cho cả bài chỉ ghi ở part đầu; cường độ `<dynamics>`,
//!   `<wedge>` (cresc / dim kéo tới mốc cường độ kế tiếp cùng khuông, không có thì tới hết ô).
//! - **Khác**: số ngón (`<fingering>`), pedal (`<pedal>` ở khuông dưới cùng, đặt vào mốc nốt gần
//!   nhất), tên bài, tác giả.

use std::fmt::Write as _;

use super::key::{Key, Spelling, spell};

/// Tick mỗi phách đen (chia hết cho 8 = móc ba và cho 6 = móc kép liên ba).
pub const DIV: i64 = 24;
/// Bước lưới trong phách liên ba (1/6 phách đen = móc kép liên ba).
pub const TRIPLET_STEP: i64 = 4;
/// Bước lưới nhị phân nhỏ nhất (móc ba).
pub const BINARY_STEP: i64 = 3;
/// Số bè tối đa mỗi khuông.
const MAX_VOICES: usize = 4;

/// Lưới ô nhịp chung của cả bài.
#[derive(Clone, Debug, Default)]
pub struct Bars {
    /// Tick bắt đầu của từng ô, thêm một phần tử cuối = tổng độ dài.
    pub starts: Vec<i64>,
    /// Nhãn số ô in trên bản nhạc.
    pub numbers: Vec<String>,
    /// Số chỉ nhịp của từng ô (tử, mẫu).
    pub times: Vec<(u32, u32)>,
}

impl Bars {
    pub fn count(&self) -> usize {
        self.times.len()
    }

    pub fn total(&self) -> i64 {
        *self.starts.last().unwrap_or(&0)
    }

    pub fn len(&self, i: usize) -> i64 {
        self.starts[i + 1] - self.starts[i]
    }

    /// Ô chứa tick `tick` (tick ở đúng vạch nhịp thuộc ô sau; sau ô cuối thì là ô cuối).
    pub fn measure_of(&self, tick: i64) -> usize {
        let n = self.starts.len() - 1;
        (self.starts.partition_point(|&s| s <= tick).max(1) - 1).min(n.saturating_sub(1))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StaffClef {
    Treble,
    Bass,
    /// Khoá Sol thấp quãng 8 (guitar, giọng nam).
    Treble8vb,
    Percussion,
}

/// Thông tin phát MIDI của part (`<midi-instrument>`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MidiInfo {
    /// 0..15 (trống = 9).
    pub channel: u8,
    /// 0..127 (bỏ qua với khuông bộ gõ).
    pub program: u8,
    /// 0..1
    pub volume: f64,
    /// −1..1
    pub pan: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ELyric {
    pub text: String,
    /// "single" | "begin" | "middle" | "end".
    pub syllabic: &'static str,
    pub extend: bool,
}

/// Note đã tính bằng tick tuyệt đối (đã nằm trên lưới của part).
#[derive(Clone, Debug, PartialEq)]
pub struct ENote {
    /// 0 = khuông 1.
    pub staff: usize,
    pub start: i64,
    pub end: i64,
    /// Cao độ thật (âm thanh nghe được); bộ gõ: số trống General MIDI.
    pub midi: u8,
    pub finger: Option<u8>,
    /// Ép số dấu hoá khi ghi (−2..2).
    pub spell: Option<i8>,
    /// Ép bè 1..4 trên khuông.
    pub voice: Option<u8>,
    /// lyrics[k] = lời k+1.
    pub lyrics: Vec<Option<ELyric>>,
}

impl ENote {
    pub fn new(staff: usize, start: i64, end: i64, midi: u8) -> Self {
        ENote {
            staff,
            start,
            end,
            midi,
            finger: None,
            spell: None,
            voice: None,
            lyrics: Vec::new(),
        }
    }
}

/// Cường độ: "pp" | "p" | "mp" | "mf" | "f" | "ff" | "cresc" | "dim".
#[derive(Clone, Debug, PartialEq)]
pub struct EDynamic {
    pub tick: i64,
    pub staff: usize,
    pub mark: &'static str,
}

#[derive(Clone, Debug)]
pub struct EPart {
    pub name: String,
    /// Một phần tử mỗi khuông (1 hoặc 2).
    pub clefs: Vec<StaffClef>,
    /// Khuông ghi cao hơn tiếng thật bao nhiêu nửa cung (kèn Si giáng = 2).
    pub transpose: i32,
    pub percussion: bool,
    pub midi: Option<MidiInfo>,
    /// `triplet[ô][phách đen]`: phách đó chia 3.
    pub triplet: Vec<Vec<bool>>,
    pub notes: Vec<ENote>,
    /// (tick, nhấn). Ghi ở khuông dưới cùng.
    pub pedals: Vec<(i64, bool)>,
    pub dynamics: Vec<EDynamic>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ETempo {
    pub tick: i64,
    /// Phách đen mỗi phút.
    pub bpm: f64,
    /// Hiện số metronome (không thì chỉ `<sound tempo>`).
    pub show: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub enum EMarkKind {
    Section,
    Chord,
    Text,
}

#[derive(Clone, Debug, PartialEq)]
pub struct EMark {
    pub tick: i64,
    pub kind: EMarkKind,
    pub text: String,
}

/// Chỉ dẫn nhảy ở cuối ô.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EJump {
    /// `<sound dacapo="yes"/>`
    DaCapo,
    /// `<sound dalsegno="segno"/>`
    DalSegno,
}

/// Dấu lặp / khung volta / chỉ dẫn nhảy của một ô (xem [`engrave_with_repeats`]). Nhãn segno /
/// coda luôn là "segno" / "coda".
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ERepeat {
    /// `|:` (barline trái).
    pub forward: bool,
    /// `:|` (barline phải) với tổng số lượt (`times` chỉ ghi khi ≠ 2 hoặc khi [`Self::force_times`]).
    pub backward: Option<u32>,
    /// Ghi `times` cả khi bằng 2 (khi thiếu `times`, trình đọc sẽ suy số lượt khác 2 từ nhóm khung volta).
    pub force_times: bool,
    /// Khung volta bắt đầu ở ô này (barline trái).
    pub ending_start: Option<Vec<u32>>,
    /// Khung volta kết thúc ở cuối ô này: số của khung (barline phải).
    pub ending_stop: Option<Vec<u32>>,
    /// Khung kết thúc dạng mở (`discontinue`) thay vì đóng (`stop`).
    pub ending_discontinue: bool,
    /// Mốc segno ở đầu ô.
    pub segno: bool,
    /// Mốc coda ở đầu ô.
    pub coda: bool,
    /// D.C. / D.S. ở cuối ô kèm chữ hiển thị ("D.C. al Fine"…).
    pub jump: Option<(EJump, String)>,
    /// "To Coda" ở cuối ô.
    pub to_coda: bool,
    /// "Fine" ở cuối ô.
    pub fine: bool,
}

#[derive(Clone, Debug)]
pub struct Score {
    pub title: String,
    pub composer: Option<String>,
    pub bars: Bars,
    /// Hoá biểu (theo cao độ thật), sắp theo tick; phần tử đầu ở tick 0.
    pub keys: Vec<(i64, Key)>,
    /// Ghi ở part đầu.
    pub tempos: Vec<ETempo>,
    /// Chung cho cả bài, ghi ở part đầu.
    pub marks: Vec<EMark>,
    pub parts: Vec<EPart>,
}

// ---------------------------------------------------------------------------------------------
// Bắt note vào lưới ký âm

/// Bắt note (tick có thể lệch lưới) vào lưới ghi được của một part, trả về bảng liên ba
/// `[ô][phách đen]`. Phách nào có nhiều biên note (đầu / cuối) rơi đúng lưới liên ba (1/6 phách,
/// không trùng lưới móc ba) hơn lưới móc ba thì chia ba và bắt vào lưới 1/6 phách; phách khác
/// bắt vào lưới móc ba. Note bị bắt về độ dài 0 được kéo dài một bước lưới; cùng khuông, cùng
/// phím: trùng đầu thì giữ note dài hơn, chồng nhau thì cắt note trước.
pub fn fit_notes(bars: &Bars, notes: &mut Vec<ENote>) -> Vec<Vec<bool>> {
    let n = bars.count();
    let mut triplet: Vec<Vec<bool>> = (0..n)
        .map(|i| vec![false; (bars.len(i) / DIV).max(0) as usize])
        .collect();
    if n == 0 {
        notes.clear();
        return triplet;
    }
    let total = bars.total();
    let mut votes: std::collections::HashMap<(usize, usize), (u32, u32)> = Default::default();
    for note in notes.iter() {
        for t in [note.start, note.end] {
            if t <= 0 || t >= total {
                continue;
            }
            let m = bars.measure_of(t);
            let local = t - bars.starts[m];
            let frac = local % DIV;
            if frac == 0 {
                continue;
            }
            let entry = votes.entry((m, (local / DIV) as usize)).or_default();
            if frac % 4 == 0 && frac % 3 != 0 {
                entry.0 += 1;
            } else if frac % 3 == 0 && frac % 4 != 0 {
                entry.1 += 1;
            }
        }
    }
    for ((m, b), (tri, bin)) in votes {
        if tri > bin
            && let Some(slot) = triplet[m].get_mut(b)
        {
            *slot = true;
        }
    }
    let is_tri = |m: usize, local: i64| {
        local >= 0
            && triplet[m]
                .get((local / DIV) as usize)
                .copied()
                .unwrap_or(false)
    };
    let step_at = |t: i64| {
        let m = bars.measure_of(t);
        if is_tri(m, t - bars.starts[m]) {
            TRIPLET_STEP
        } else {
            BINARY_STEP
        }
    };
    let snap = |t: i64| {
        let t = t.clamp(0, total);
        let m = bars.measure_of(t);
        let local = t - bars.starts[m];
        let s = if is_tri(m, local) {
            TRIPLET_STEP
        } else {
            BINARY_STEP
        };
        let beat0 = local - local % DIV;
        let q = beat0 + ((local - beat0) as f64 / s as f64).round() as i64 * s;
        bars.starts[m] + q.min(bars.len(m))
    };
    for note in notes.iter_mut() {
        let mut start = snap(note.start);
        if start >= total {
            start = (total - step_at(total - 1)).max(0);
        }
        let mut end = snap(note.end).min(total);
        if end <= start {
            end = (start + step_at(start)).min(total.max(start + 1));
        }
        note.start = start;
        note.end = end;
    }
    resolve_same_key(notes);
    triplet
}

/// Cùng khuông, cùng phím: trùng đầu thì giữ note dài hơn (lời / ngón của note bị bỏ được giữ
/// nếu note còn lại không có), chồng nhau thì cắt note trước. Kết quả sắp theo (đầu, khuông, phím).
pub fn resolve_same_key(notes: &mut Vec<ENote>) {
    notes.sort_by_key(|n| (n.staff, n.midi, n.start, std::cmp::Reverse(n.end)));
    notes.dedup_by(|b, a| {
        let same = a.staff == b.staff && a.midi == b.midi && a.start == b.start;
        if same {
            if a.finger.is_none() {
                a.finger = b.finger;
            }
            if a.lyrics.iter().all(Option::is_none) && !b.lyrics.is_empty() {
                a.lyrics = std::mem::take(&mut b.lyrics);
            }
        }
        same
    });
    for k in 1..notes.len() {
        let (a, b) = (&notes[k - 1], &notes[k]);
        if a.staff == b.staff && a.midi == b.midi && a.end > b.start {
            notes[k - 1].end = notes[k].start;
        }
    }
    notes.sort_by_key(|n| (n.start, n.staff, n.midi));
}

// ---------------------------------------------------------------------------------------------
// Bè

/// Đầu nốt trong hợp âm.
#[derive(Clone, Copy, Debug)]
struct Head {
    midi: u8,
    finger: Option<u8>,
    spell: Option<i8>,
}

/// Hợp âm trong một bè: các note cùng đầu, cùng cuối.
#[derive(Clone, Debug)]
struct Chord {
    start: i64,
    end: i64,
    /// Cao độ tăng dần.
    notes: Vec<Head>,
    /// Lời ghi ở hợp âm (lấy lời đầu tiên có ở từng dòng).
    lyrics: Vec<Option<ELyric>>,
}

impl Chord {
    fn add_lyrics(&mut self, lyrics: &[Option<ELyric>]) {
        for (k, l) in lyrics.iter().enumerate() {
            if let Some(l) = l {
                if self.lyrics.len() <= k {
                    self.lyrics.resize(k + 1, None);
                }
                if self.lyrics[k].is_none() {
                    self.lyrics[k] = Some(l.clone());
                }
            }
        }
    }
}

#[derive(Default)]
struct Voice {
    end: i64,
    chords: Vec<Chord>,
}

/// Gộp note thành hợp âm theo (đầu, cuối).
fn group_chords(notes: &[&ENote]) -> Vec<Chord> {
    let mut chords: Vec<Chord> = Vec::new();
    let mut sorted: Vec<&&ENote> = notes.iter().collect();
    sorted.sort_by_key(|n| (n.start, n.end, n.midi));
    for n in sorted {
        let head = Head {
            midi: n.midi,
            finger: n.finger,
            spell: n.spell,
        };
        match chords.last_mut() {
            Some(c) if c.start == n.start && c.end == n.end => {
                c.notes.push(head);
                c.add_lyrics(&n.lyrics);
            }
            _ => {
                let mut c = Chord {
                    start: n.start,
                    end: n.end,
                    notes: vec![head],
                    lyrics: Vec::new(),
                };
                c.add_lyrics(&n.lyrics);
                chords.push(c);
            }
        }
    }
    chords
}

/// Gộp hợp âm `chord` vào hợp âm cuối của bè `v` khi cùng đầu, không thì cắt hợp âm cuối tại đầu
/// `chord` và nối `chord` vào bè.
fn squeeze(v: &mut Voice, chord: Chord) {
    let last = v.chords.last_mut().expect("bè bận thì có hợp âm");
    if last.start == chord.start {
        last.notes.extend(chord.notes);
        last.notes.sort_unstable_by_key(|h| h.midi);
        last.notes.dedup_by_key(|h| h.midi);
        let lyrics = chord.lyrics;
        last.add_lyrics(&lyrics);
    } else {
        last.end = chord.start;
        v.end = chord.end;
        v.chords.push(chord);
    }
}

/// Xếp hợp âm vào tối đa `max` bè (xem mô tả module).
fn auto_voices(notes: &[&ENote], max: usize) -> Vec<Voice> {
    let mut chords = group_chords(notes);
    // Cùng lúc bắt đầu: hợp âm cao hơn xếp trước (vào bè thấp số hơn).
    chords.sort_by_key(|c| {
        let top = c.notes.iter().map(|h| h.midi).max().unwrap_or(0);
        (c.start, std::cmp::Reverse(top))
    });

    let mut voices: Vec<Voice> = vec![Voice::default()];
    for chord in chords {
        if let Some(v) = voices.iter_mut().find(|v| v.end <= chord.start) {
            v.end = chord.end;
            v.chords.push(chord);
            continue;
        }
        if voices.len() < max {
            voices.push(Voice {
                end: chord.end,
                chords: vec![chord],
            });
            continue;
        }
        // Hết bè: bè kết thúc sớm nhất nhường chỗ (gộp nếu cùng đầu, không thì cắt ngắn).
        let v = voices.iter_mut().min_by_key(|v| v.end).expect("luôn có bè");
        squeeze(v, chord);
    }
    voices
}

/// Một bè ép: hợp âm nối tiếp nhau, chồng thì cắt (cùng đầu thì gộp).
fn fixed_voice(notes: &[&ENote]) -> Voice {
    let mut v = Voice::default();
    for chord in group_chords(notes) {
        if v.chords.is_empty() || v.end <= chord.start {
            v.end = chord.end;
            v.chords.push(chord);
        } else {
            squeeze(&mut v, chord);
        }
    }
    v
}

/// Xếp note của một khuông thành các bè. Kết quả: phần tử k = bè k+1 (có thể rỗng).
fn allocate_voices(notes: &[&ENote]) -> Vec<Voice> {
    if notes.iter().all(|n| n.voice.is_none()) {
        return auto_voices(notes, MAX_VOICES);
    }
    let mut slots: Vec<Option<Voice>> = (0..MAX_VOICES).map(|_| None).collect();
    for (k, slot) in slots.iter_mut().enumerate() {
        let mine: Vec<&ENote> = notes
            .iter()
            .copied()
            .filter(|n| n.voice.map(|v| usize::from(v.clamp(1, 4)) - 1) == Some(k))
            .collect();
        if !mine.is_empty() {
            *slot = Some(fixed_voice(&mine));
        }
    }
    let free: Vec<&ENote> = notes
        .iter()
        .copied()
        .filter(|n| n.voice.is_none())
        .collect();
    let empty = slots.iter().filter(|s| s.is_none()).count();
    if !free.is_empty() {
        if empty == 0 {
            // Không còn bè trống: dồn vào bè 1.
            let mut all: Vec<&ENote> = free;
            all.extend(
                notes
                    .iter()
                    .copied()
                    .filter(|n| n.voice.map(|v| v.clamp(1, 4)) == Some(1)),
            );
            slots[0] = Some(fixed_voice(&all));
        } else {
            let mut autos = auto_voices(&free, empty).into_iter();
            for slot in slots.iter_mut().filter(|s| s.is_none()) {
                match autos.next() {
                    Some(v) => *slot = Some(v),
                    None => break,
                }
            }
        }
    }
    let used = slots.iter().rposition(Option::is_some).map_or(1, |k| k + 1);
    slots
        .into_iter()
        .take(used)
        .map(Option::unwrap_or_default)
        .collect()
}

// ---------------------------------------------------------------------------------------------
// Hình nốt

/// Một hình nốt / dấu lặng sẽ ghi ra (tick trong ô).
#[derive(Clone, Debug)]
struct Piece {
    start: i64,
    dur: i64,
    kind: &'static str,
    dots: u8,
    /// Thuộc phách liên ba (ghi `<time-modification>` 3:2).
    tuplet: bool,
    /// `<tuplet type>` bắt đầu / kết thúc ngoặc liên ba.
    bracket: Option<&'static str>,
    /// `None` = dấu lặng.
    chord: Option<usize>,
    tie_stop: bool,
    tie_start: bool,
    /// Đoạn đầu tiên của note (ghi số ngón, lời).
    first: bool,
}

/// Hình nốt nhị phân: (tick, tên, số chấm, căn đầu phách).
const VALUES: [(i64, &str, u8, i64); 10] = [
    (96, "whole", 0, 96),
    (72, "half", 1, 24),
    (48, "half", 0, 24),
    (36, "quarter", 1, 24),
    (24, "quarter", 0, 24),
    (18, "eighth", 1, 12),
    (12, "eighth", 0, 12),
    (9, "16th", 1, 6),
    (6, "16th", 0, 6),
    (3, "32nd", 0, 3),
];

/// Chia đoạn [x, x+len) (tick trong ô, nằm trong phách thường) thành hình nốt.
fn binary_pieces(
    mut x: i64,
    len: i64,
    time: (u32, u32),
    out: &mut Vec<(i64, i64, &'static str, u8, bool)>,
) {
    let compound = time.1 == 8 && time.0.is_multiple_of(3) && time.0 >= 6;
    let unit = if compound { 36 } else { DIV };
    let end = x + len;
    while x < end {
        let rem = end - x;
        let pick = VALUES.iter().copied().find(|&(v, _, _, align)| {
            let align = match (compound, v) {
                (true, 72) => 72,
                (true, 48) => return false,
                (true, 36) => 36,
                (true, 24) => 12,
                _ => align,
            };
            v <= rem && x % align == 0 && (x % unit == 0 || x / unit == (x + v - 1) / unit)
        });
        let (v, kind, dots) = match pick {
            Some((v, kind, dots, _)) => (v, kind, dots),
            None if rem >= 3 => (3, "32nd", 0),
            None => (rem, "32nd", 0),
        };
        out.push((x, v, kind, dots, false));
        x += v;
    }
}

/// Chia đoạn trong một phách liên ba (bội của 4 tick, trừ khi đủ cả phách).
fn triplet_pieces(mut x: i64, len: i64, out: &mut Vec<(i64, i64, &'static str, u8, bool)>) {
    let end = x + len;
    while x < end {
        let rem = end - x;
        let (v, kind) = if rem >= 16 {
            (16, "quarter")
        } else if rem >= 8 {
            (8, "eighth")
        } else {
            (rem.clamp(1, TRIPLET_STEP), "16th")
        };
        out.push((x, v, kind, 0, true));
        x += v;
    }
}

/// Lưới của một part: ô nhịp chung + bảng liên ba riêng.
struct PartGrid<'a> {
    bars: &'a Bars,
    triplet: &'a [Vec<bool>],
}

impl PartGrid<'_> {
    fn is_triplet(&self, i: usize, beat: i64) -> bool {
        beat >= 0
            && self
                .triplet
                .get(i)
                .and_then(|b| b.get(beat as usize))
                .copied()
                .unwrap_or(false)
    }
}

/// Mọi hình nốt / dấu lặng của một bè trong ô `i` (`chords` = các hợp âm chạm vào ô).
fn voice_pieces(grid: &PartGrid, i: usize, chords: &[&Chord], time: (u32, u32)) -> Vec<Piece> {
    let (ms, me) = (grid.bars.starts[i], grid.bars.starts[i + 1]);
    let len = me - ms;
    // Các đoạn (đầu, cuối, hợp âm, nối từ ô trước, nối sang ô sau), tick trong ô.
    let mut elems: Vec<(i64, i64, Option<usize>, bool, bool)> = Vec::new();
    let mut cursor = 0;
    for (ci, c) in chords.iter().enumerate() {
        let a = (c.start - ms).max(cursor);
        let b = (c.end - ms).min(len);
        if b <= a {
            continue;
        }
        if a > cursor {
            elems.push((cursor, a, None, false, false));
        }
        elems.push((a, b, Some(ci), c.start < ms, c.end > me));
        cursor = b;
    }
    if cursor < len {
        elems.push((cursor, len, None, false, false));
    }

    let mut pieces = Vec::new();
    for (a, b, chord, from_prev, to_next) in elems {
        // Phần lẻ của một phách liên ba (đầu đoạn bắt đầu giữa phách, hoặc cuối đoạn kết thúc
        // giữa phách) ghi bằng hình nốt liên ba; các phách trọn vẹn ghi như thường.
        let mut cuts = vec![a];
        if a % DIV != 0 && grid.is_triplet(i, a / DIV) && (a / DIV + 1) * DIV < b {
            cuts.push((a / DIV + 1) * DIV);
        }
        if b % DIV != 0
            && grid.is_triplet(i, b / DIV)
            && (b / DIV) * DIV > *cuts.last().unwrap_or(&a)
        {
            cuts.push((b / DIV) * DIV);
        }
        cuts.push(b);
        let mut raw = Vec::new();
        for w in cuts.windows(2) {
            let (x, y) = (w[0], w[1]);
            if grid.is_triplet(i, x / DIV) && x / DIV == (y - 1) / DIV && y - x < DIV {
                triplet_pieces(x, y - x, &mut raw);
            } else {
                binary_pieces(x, y - x, time, &mut raw);
            }
        }
        let whole_rest = chord.is_none() && a == 0 && b == len;
        if whole_rest {
            pieces.push(Piece {
                start: 0,
                dur: len,
                kind: "",
                dots: 0,
                tuplet: false,
                bracket: None,
                chord: None,
                tie_stop: false,
                tie_start: false,
                first: false,
            });
            continue;
        }
        let n = raw.len();
        for (k, (x, dur, kind, dots, tuplet)) in raw.into_iter().enumerate() {
            pieces.push(Piece {
                start: x,
                dur,
                kind,
                dots,
                tuplet,
                bracket: None,
                chord,
                tie_stop: chord.is_some() && (k > 0 || from_prev),
                tie_start: chord.is_some() && (k + 1 < n || to_next),
                first: chord.is_some() && k == 0 && !from_prev,
            });
        }
    }

    // Ngoặc liên ba: hình nốt liên ba đầu và cuối của từng phách.
    let mut k = 0;
    while k < pieces.len() {
        if !pieces[k].tuplet {
            k += 1;
            continue;
        }
        let beat = pieces[k].start / DIV;
        let mut j = k;
        while j + 1 < pieces.len() && pieces[j + 1].tuplet && pieces[j + 1].start / DIV == beat {
            j += 1;
        }
        if j > k {
            pieces[k].bracket = Some("start");
            pieces[j].bracket = Some("stop");
        }
        k = j + 1;
    }
    pieces
}

// ---------------------------------------------------------------------------------------------
// Chỉ dẫn chèn vào dòng nốt

/// Một phần tử chèn vào bè 1 của khuông tại vị trí `at` (tick trong ô): `pre` + `<offset>` (nếu
/// lệch đầu hình nốt và phần tử cho phép) + `post`.
#[derive(Clone, Debug)]
struct Insert {
    at: i64,
    pre: String,
    post: String,
    offsettable: bool,
}

impl Insert {
    fn write(&self, out: &mut String, offset: i64) {
        out.push_str(&self.pre);
        if offset > 0 && self.offsettable {
            let _ = write!(out, "<offset>{offset}</offset>");
        }
        out.push_str(&self.post);
    }
}

/// Ngữ cảnh ghi một bè trong một ô.
struct VoiceCtx<'a> {
    part: &'a EPart,
    /// 1-based (cho id nhạc cụ bộ gõ).
    part_no: usize,
    staff: usize,
    voice: usize,
    hidden_rests: bool,
    len: i64,
    /// Hoá biểu ghi (đã dịch giọng) theo tick.
    keys: &'a [(i64, Key)],
}

fn key_at(keys: &[(i64, Key)], tick: i64) -> Key {
    let i = keys.partition_point(|&(t, _)| t <= tick);
    if i == 0 {
        keys.first().map_or(
            Key {
                fifths: 0,
                minor: false,
            },
            |k| k.1,
        )
    } else {
        keys[i - 1].1
    }
}

/// Đánh vần, có ép số dấu hoá `alter` (bỏ qua nếu không thành tên nốt tự nhiên).
fn spell_with(midi: u8, alter: Option<i8>, key: Key) -> Spelling {
    if let Some(a) = alter {
        let base = i32::from(midi) - i32::from(a);
        let step = match base.rem_euclid(12) {
            0 => Some('C'),
            2 => Some('D'),
            4 => Some('E'),
            5 => Some('F'),
            7 => Some('G'),
            9 => Some('A'),
            11 => Some('B'),
            _ => None,
        };
        if let Some(step) = step {
            return Spelling {
                step,
                alter: i32::from(a),
                octave: base.div_euclid(12) - 1,
            };
        }
    }
    spell(midi, key)
}

fn write_voice(
    out: &mut String,
    ctx: &VoiceCtx,
    pieces: &[Piece],
    chords: &[&Chord],
    pedals: &[(i64, bool)],
    inserts: &[Insert],
) {
    let staff = ctx.staff;
    let voice = ctx.voice;
    // Pedal: đặt trước hình nốt có mốc gần nhất (hoặc cuối ô).
    let mut marks: Vec<Vec<bool>> = vec![Vec::new(); pieces.len() + 1];
    for &(t, down) in pedals {
        let mut best = (pieces.len(), (ctx.len - t).abs());
        for (k, p) in pieces.iter().enumerate() {
            let d = (p.start - t).abs();
            if d < best.1 {
                best = (k, d);
            }
        }
        marks[best.0].push(down);
    }
    let pedal_xml = |out: &mut String, downs: &[bool]| {
        for &down in downs {
            let _ = write!(
                out,
                "<direction placement=\"below\"><direction-type><pedal type=\"{}\" line=\"no\" sign=\"yes\"/>\
                 </direction-type><staff>{}</staff></direction>",
                if down { "start" } else { "stop" },
                staff + 1
            );
        }
    };

    let mut next_insert = 0;
    for (k, p) in pieces.iter().enumerate() {
        while next_insert < inserts.len() && inserts[next_insert].at < p.start + p.dur {
            let ins = &inserts[next_insert];
            ins.write(out, ins.at - p.start);
            next_insert += 1;
        }
        pedal_xml(out, &marks[k]);
        let Some(ci) = p.chord else {
            // Dấu lặng.
            let hidden = if ctx.hidden_rests {
                " print-object=\"no\""
            } else {
                ""
            };
            if p.kind.is_empty() {
                let _ = write!(
                    out,
                    "<note{hidden}><rest measure=\"yes\"/><duration>{}</duration><voice>{voice}</voice><staff>{}</staff></note>",
                    p.dur,
                    staff + 1
                );
            } else {
                let _ = write!(
                    out,
                    "<note{hidden}><rest/><duration>{}</duration><voice>{voice}</voice><type>{}</type>{}{}<staff>{}</staff>{}</note>",
                    p.dur,
                    p.kind,
                    "<dot/>".repeat(usize::from(p.dots)),
                    time_mod(p),
                    staff + 1,
                    tuplet_notation(p)
                );
            }
            continue;
        };
        let chord = chords[ci];
        let key = key_at(ctx.keys, chord.start);
        for (j, head) in chord.notes.iter().enumerate() {
            out.push_str("<note>");
            if j > 0 {
                out.push_str("<chord/>");
            }
            let mut notehead = None;
            if ctx.part.percussion {
                let drum = drum_sound(head.midi);
                notehead = drum.notehead;
                let _ = write!(
                    out,
                    "<unpitched><display-step>{}</display-step><display-octave>{}</display-octave></unpitched>",
                    drum.step, drum.octave
                );
            } else {
                let written = (i32::from(head.midi) + ctx.part.transpose).clamp(0, 127) as u8;
                let Spelling {
                    step,
                    alter,
                    octave,
                } = spell_with(written, head.spell, key);
                let _ = write!(out, "<pitch><step>{step}</step>");
                if alter != 0 {
                    let _ = write!(out, "<alter>{alter}</alter>");
                }
                let _ = write!(out, "<octave>{octave}</octave></pitch>");
            }
            let _ = write!(out, "<duration>{}</duration>", p.dur);
            if p.tie_stop {
                out.push_str("<tie type=\"stop\"/>");
            }
            if p.tie_start {
                out.push_str("<tie type=\"start\"/>");
            }
            if ctx.part.percussion {
                let _ = write!(
                    out,
                    "<instrument id=\"P{}-I{}\"/>",
                    ctx.part_no,
                    u32::from(head.midi) + 1
                );
            }
            let _ = write!(
                out,
                "<voice>{voice}</voice><type>{}</type>{}{}",
                p.kind,
                "<dot/>".repeat(usize::from(p.dots)),
                time_mod(p),
            );
            if let Some(h) = notehead {
                let _ = write!(out, "<notehead>{h}</notehead>");
            }
            let _ = write!(out, "<staff>{}</staff>", staff + 1);
            let mut notations = String::new();
            if p.tie_stop {
                notations.push_str("<tied type=\"stop\"/>");
            }
            if p.tie_start {
                notations.push_str("<tied type=\"start\"/>");
            }
            if j == 0
                && let Some(b) = p.bracket
            {
                let _ = write!(notations, "<tuplet type=\"{b}\"/>");
            }
            if p.first
                && let Some(f) = head.finger
            {
                let _ = write!(
                    notations,
                    "<technical><fingering>{f}</fingering></technical>"
                );
            }
            if !notations.is_empty() {
                let _ = write!(out, "<notations>{notations}</notations>");
            }
            if j == 0 && p.first {
                for (k, lyric) in chord.lyrics.iter().enumerate() {
                    let Some(l) = lyric else { continue };
                    let _ = write!(
                        out,
                        "<lyric number=\"{}\"><syllabic>{}</syllabic><text>{}</text>{}</lyric>",
                        k + 1,
                        l.syllabic,
                        esc(&l.text),
                        if l.extend { "<extend/>" } else { "" }
                    );
                }
            }
            out.push_str("</note>");
        }
    }
    pedal_xml(out, &marks[pieces.len()]);
    for ins in &inserts[next_insert..] {
        ins.write(out, 0);
    }
}

fn time_mod(p: &Piece) -> &'static str {
    if p.tuplet {
        "<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>"
    } else {
        ""
    }
}

fn tuplet_notation(p: &Piece) -> String {
    p.bracket
        .map(|b| format!("<notations><tuplet type=\"{b}\"/></notations>"))
        .unwrap_or_default()
}

// ---------------------------------------------------------------------------------------------
// Hoá biểu, dịch giọng

/// Hoá biểu ghi cho nhạc cụ dịch giọng `transpose` nửa cung (cao độ ghi = thật + transpose).
pub fn transpose_key(key: Key, transpose: i32) -> Key {
    if transpose == 0 {
        return key;
    }
    let shift = (transpose * 7).rem_euclid(12);
    let shift = if shift > 6 { shift - 12 } else { shift };
    let mut fifths = key.fifths + shift;
    if fifths > 7 {
        fifths -= 12;
    } else if fifths < -7 {
        fifths += 12;
    }
    Key {
        fifths,
        minor: key.minor,
    }
}

/// Số bậc (diatonic) gần đúng của quãng `semitones` nửa cung (có dấu).
fn diatonic_steps(semitones: i32) -> i32 {
    const STEPS: [i32; 12] = [0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];
    let s = semitones.abs();
    let d = STEPS[(s % 12) as usize];
    semitones.signum() * d
}

fn key_xml(key: Key, percussion: bool) -> String {
    if percussion {
        "<key><fifths>0</fifths></key>".to_string()
    } else {
        format!(
            "<key><fifths>{}</fifths><mode>{}</mode></key>",
            key.fifths,
            if key.minor { "minor" } else { "major" }
        )
    }
}

fn clef_xml(clef: StaffClef, number: Option<usize>) -> String {
    let num = number
        .map(|n| format!(" number=\"{n}\""))
        .unwrap_or_default();
    let body = match clef {
        StaffClef::Treble => "<sign>G</sign><line>2</line>",
        StaffClef::Bass => "<sign>F</sign><line>4</line>",
        StaffClef::Treble8vb => {
            "<sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change>"
        }
        StaffClef::Percussion => "<sign>percussion</sign>",
    };
    format!("<clef{num}>{body}</clef>")
}

fn transpose_xml(transpose: i32) -> String {
    if transpose == 0 {
        return String::new();
    }
    // `<chromatic>`: cộng vào cao độ ghi để ra cao độ thật (không tính quãng 8).
    let sounding = -transpose;
    let octave = sounding / 12;
    let chromatic = sounding % 12;
    let mut s = format!(
        "<transpose><diatonic>{}</diatonic><chromatic>{chromatic}</chromatic>",
        diatonic_steps(chromatic)
    );
    if octave != 0 {
        let _ = write!(s, "<octave-change>{octave}</octave-change>");
    }
    s.push_str("</transpose>");
    s
}

// ---------------------------------------------------------------------------------------------
// Bộ gõ

/// Cách ghi một tiếng trống General MIDI trên khuông bộ gõ (5 dòng).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DrumSound {
    pub step: char,
    pub octave: i32,
    pub notehead: Option<&'static str>,
    pub name: &'static str,
}

/// Bảng trống General MIDI → vị trí trên khuông (theo quy ước thường gặp: kick F4, snare C5,
/// hi-hat G5 đầu chéo…). Số lạ ghi ở C5.
pub fn drum_sound(midi: u8) -> DrumSound {
    let d = |step, octave, notehead, name| DrumSound {
        step,
        octave,
        notehead,
        name,
    };
    match midi {
        35 => d('E', 4, None, "Acoustic Bass Drum"),
        36 => d('F', 4, None, "Bass Drum 1"),
        37 => d('C', 5, Some("x"), "Side Stick"),
        38 => d('C', 5, None, "Acoustic Snare"),
        39 => d('B', 4, Some("x"), "Hand Clap"),
        40 => d('C', 5, None, "Electric Snare"),
        41 => d('G', 4, None, "Low Floor Tom"),
        42 => d('G', 5, Some("x"), "Closed Hi-Hat"),
        43 => d('A', 4, None, "High Floor Tom"),
        44 => d('D', 4, Some("x"), "Pedal Hi-Hat"),
        45 => d('B', 4, None, "Low Tom"),
        46 => d('G', 5, Some("circle-x"), "Open Hi-Hat"),
        47 => d('D', 5, None, "Low-Mid Tom"),
        48 => d('E', 5, None, "Hi-Mid Tom"),
        49 => d('A', 5, Some("x"), "Crash Cymbal 1"),
        50 => d('F', 5, None, "High Tom"),
        51 => d('F', 5, Some("x"), "Ride Cymbal 1"),
        52 => d('B', 5, Some("x"), "Chinese Cymbal"),
        53 => d('F', 5, Some("diamond"), "Ride Bell"),
        54 => d('E', 5, Some("x"), "Tambourine"),
        55 => d('B', 5, Some("x"), "Splash Cymbal"),
        56 => d('E', 5, Some("triangle"), "Cowbell"),
        57 => d('B', 5, Some("x"), "Crash Cymbal 2"),
        59 => d('D', 6, Some("x"), "Ride Cymbal 2"),
        _ => d('C', 5, None, "Percussion"),
    }
}

// ---------------------------------------------------------------------------------------------
// Ký hiệu hợp âm

/// Ký hiệu hợp âm đã đọc: gốc (bậc, dấu hoá), loại MusicXML `<kind>`, chữ hiển thị, bass.
#[derive(Clone, Debug, PartialEq)]
pub struct ChordSymbol {
    pub root: (char, i32),
    pub kind: &'static str,
    /// Phần hậu tố đúng như người dùng gõ ("m7", "dim"…), ghi vào thuộc tính `text`.
    pub text: String,
    pub bass: Option<(char, i32)>,
}

fn parse_note_name(s: &str) -> Option<((char, i32), &str)> {
    let mut chars = s.char_indices();
    let (_, c) = chars.next()?;
    let step = c.to_ascii_uppercase();
    if !('A'..='G').contains(&step) {
        return None;
    }
    let mut rest = &s[c.len_utf8()..];
    let mut alter = 0;
    loop {
        if let Some(r) = rest.strip_prefix('#').or_else(|| rest.strip_prefix('♯')) {
            alter += 1;
            rest = r;
        } else if let Some(r) = rest.strip_prefix('♭') {
            alter -= 1;
            rest = r;
        } else if rest.starts_with('b')
            && !rest.starts_with("b5")
            && !rest.starts_with("b9")
            && !rest.starts_with("b13")
        {
            alter -= 1;
            rest = &rest[1..];
        } else {
            break;
        }
    }
    Some(((step, alter.clamp(-2, 2)), rest))
}

/// Đọc ký hiệu hợp âm kiểu "C", "Am7", "F#dim", "Bbmaj7", "G/B", "Dsus4". Hậu tố lạ vẫn đọc được
/// (loại `other`, hiện đúng chữ đã gõ); không bắt đầu bằng tên nốt A–G thì `None`.
pub fn parse_chord(text: &str) -> Option<ChordSymbol> {
    let text = text.trim();
    let (main, bass) = match text.rfind('/') {
        Some(i) if i > 0 => (&text[..i], Some(&text[i + 1..])),
        _ => (text, None),
    };
    let (root, suffix) = parse_note_name(main)?;
    let bass = match bass {
        Some(b) => {
            let (note, rest) = parse_note_name(b.trim())?;
            if !rest.trim().is_empty() {
                return None;
            }
            Some(note)
        }
        None => None,
    };
    let suffix = suffix.trim();
    let kind = match suffix {
        "" | "M" | "maj" | "Maj" => "major",
        "m" | "min" | "-" | "mi" => "minor",
        "7" | "dom7" => "dominant",
        "maj7" | "M7" | "Maj7" | "ma7" | "Δ" | "Δ7" | "j7" => "major-seventh",
        "m7" | "min7" | "-7" | "mi7" => "minor-seventh",
        "dim" | "°" | "o" => "diminished",
        "dim7" | "°7" | "o7" => "diminished-seventh",
        "m7b5" | "ø" | "ø7" | "min7b5" | "-7b5" => "half-diminished",
        "aug" | "+" => "augmented",
        "aug7" | "+7" | "7#5" | "7+5" => "augmented-seventh",
        "mM7" | "m(maj7)" | "mmaj7" | "minmaj7" | "m(M7)" => "major-minor",
        "6" | "maj6" | "M6" => "major-sixth",
        "m6" | "min6" => "minor-sixth",
        "9" => "dominant-ninth",
        "maj9" | "M9" => "major-ninth",
        "m9" | "min9" => "minor-ninth",
        "11" => "dominant-11th",
        "maj11" | "M11" => "major-11th",
        "m11" | "min11" => "minor-11th",
        "13" => "dominant-13th",
        "maj13" | "M13" => "major-13th",
        "m13" | "min13" => "minor-13th",
        "sus2" => "suspended-second",
        "sus4" | "sus" | "7sus4" | "7sus" => "suspended-fourth",
        "5" => "power",
        _ => "other",
    };
    Some(ChordSymbol {
        root,
        kind,
        text: suffix.to_string(),
        bass,
    })
}

/// Hậu tố mặc định của một loại `<kind>` (khi file không ghi thuộc tính `text`).
pub fn chord_kind_suffix(kind: &str) -> &'static str {
    match kind {
        "major" => "",
        "minor" => "m",
        "augmented" => "aug",
        "diminished" => "dim",
        "dominant" => "7",
        "major-seventh" => "maj7",
        "minor-seventh" => "m7",
        "diminished-seventh" => "dim7",
        "augmented-seventh" => "aug7",
        "half-diminished" => "m7b5",
        "major-minor" => "mM7",
        "major-sixth" => "6",
        "minor-sixth" => "m6",
        "dominant-ninth" => "9",
        "major-ninth" => "maj9",
        "minor-ninth" => "m9",
        "dominant-11th" => "11",
        "major-11th" => "maj11",
        "minor-11th" => "m11",
        "dominant-13th" => "13",
        "major-13th" => "maj13",
        "minor-13th" => "m13",
        "suspended-second" => "sus2",
        "suspended-fourth" => "sus4",
        "power" => "5",
        _ => "",
    }
}

fn harmony_xml(c: &ChordSymbol) -> String {
    let mut s = format!("<harmony><root><root-step>{}</root-step>", c.root.0);
    if c.root.1 != 0 {
        let _ = write!(s, "<root-alter>{}</root-alter>", c.root.1);
    }
    let _ = write!(
        s,
        "</root><kind text=\"{}\">{}</kind>",
        esc(&c.text),
        c.kind
    );
    if let Some((step, alter)) = c.bass {
        let _ = write!(s, "<bass><bass-step>{step}</bass-step>");
        if alter != 0 {
            let _ = write!(s, "<bass-alter>{alter}</bass-alter>");
        }
        s.push_str("</bass>");
    }
    s
}

// ---------------------------------------------------------------------------------------------
// Ghi cả bài

/// Dựng chuỗi MusicXML (score-partwise 4.0) cho `score`. Xem mô tả module.
pub fn engrave(score: &Score) -> String {
    engrave_with_repeats(score, &[])
}

/// Như [`engrave`], thêm dấu lặp theo ô (`repeats[i]` = ô `i`, thiếu = không có dấu):
/// - barline (mọi part, để OSMD vẽ đủ): trái `heavy-light` + `<ending type="start">` +
///   `<repeat direction="forward"/>`; phải `light-heavy` + `<ending type="stop|discontinue">` +
///   `<repeat direction="backward" times>`.
/// - segno / coda (đầu ô), Fine / To Coda / D.C. / D.S. (cuối ô, sau nốt cuối): part đầu ghi
///   `<direction>` có ký hiệu / chữ kèm `<sound>`; part khác chỉ ghi `<sound>` (không hiện) để
///   `parse_musicxml` dù chọn part nào làm part chính cũng mở dấu lặp đúng.
pub fn engrave_with_repeats(score: &Score, repeats: &[ERepeat]) -> String {
    let notes: usize = score.parts.iter().map(|p| p.notes.len()).sum();
    let mut xml = String::with_capacity(4096 + notes * 400);
    write_header(&mut xml, score);
    for (pi, part) in score.parts.iter().enumerate() {
        let _ = write!(xml, "<part id=\"P{}\">", pi + 1);
        write_part(&mut xml, score, pi, part, repeats);
        xml.push_str("</part>");
    }
    xml.push_str("</score-partwise>\n");
    xml
}

fn ending_numbers(numbers: &[u32]) -> String {
    numbers
        .iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(", ")
}

/// Barline trái (`|:`, đầu khung volta).
fn left_barline(r: &ERepeat) -> String {
    if !r.forward && r.ending_start.is_none() {
        return String::new();
    }
    let mut s = String::from("<barline location=\"left\">");
    if r.forward {
        s.push_str("<bar-style>heavy-light</bar-style>");
    }
    if let Some(n) = &r.ending_start {
        let n = ending_numbers(n);
        let _ = write!(s, "<ending number=\"{n}\" type=\"start\">{n}.</ending>");
    }
    if r.forward {
        s.push_str("<repeat direction=\"forward\"/>");
    }
    s.push_str("</barline>");
    s
}

/// Barline phải (`:|`, cuối khung volta).
fn right_barline(r: &ERepeat) -> String {
    if r.backward.is_none() && r.ending_stop.is_none() {
        return String::new();
    }
    let mut s = String::from("<barline location=\"right\">");
    if r.backward.is_some() {
        s.push_str("<bar-style>light-heavy</bar-style>");
    }
    if let Some(n) = &r.ending_stop {
        let kind = if r.ending_discontinue {
            "discontinue"
        } else {
            "stop"
        };
        let _ = write!(
            s,
            "<ending number=\"{}\" type=\"{kind}\"/>",
            ending_numbers(n)
        );
    }
    if let Some(times) = r.backward {
        if times == 2 && !r.force_times {
            s.push_str("<repeat direction=\"backward\"/>");
        } else {
            let _ = write!(s, "<repeat direction=\"backward\" times=\"{times}\"/>");
        }
    }
    s.push_str("</barline>");
    s
}

/// Một chỉ dẫn lặp: part đầu = `<direction>` (ký hiệu / chữ + `<sound>`), part khác = `<sound>`.
fn repeat_direction(first_part: bool, body: &str, sound: &str) -> String {
    if first_part {
        format!(
            "<direction placement=\"above\"><direction-type>{body}</direction-type>\
             <staff>1</staff><sound {sound}/></direction>"
        )
    } else {
        format!("<sound {sound}/>")
    }
}

/// Chỉ dẫn ở đầu ô (segno, coda).
fn start_directions(r: &ERepeat, first_part: bool) -> String {
    let mut s = String::new();
    if r.segno {
        s.push_str(&repeat_direction(first_part, "<segno/>", "segno=\"segno\""));
    }
    if r.coda {
        s.push_str(&repeat_direction(first_part, "<coda/>", "coda=\"coda\""));
    }
    s
}

/// Chỉ dẫn ở cuối ô (Fine, To Coda, D.C. / D.S.).
fn end_directions(r: &ERepeat, first_part: bool) -> String {
    let mut s = String::new();
    if r.fine {
        s.push_str(&repeat_direction(
            first_part,
            "<words>Fine</words>",
            "fine=\"yes\"",
        ));
    }
    if r.to_coda {
        s.push_str(&repeat_direction(
            first_part,
            "<words>To Coda</words>",
            "tocoda=\"coda\"",
        ));
    }
    if let Some((jump, text)) = &r.jump {
        let sound = match jump {
            EJump::DaCapo => "dacapo=\"yes\"",
            EJump::DalSegno => "dalsegno=\"segno\"",
        };
        s.push_str(&repeat_direction(
            first_part,
            &format!("<words>{}</words>", esc(text)),
            sound,
        ));
    }
    s
}

/// Chèn phần tử vào ô chứa `tick` (`at_end`: tick đúng vạch nhịp thì thuộc cuối ô trước).
#[allow(clippy::too_many_arguments)]
fn place(
    bars: &Bars,
    inserts: &mut [Vec<Vec<Insert>>],
    staff: usize,
    tick: i64,
    at_end: bool,
    pre: String,
    post: String,
    offsettable: bool,
) {
    if bars.count() == 0 {
        return;
    }
    let tick = tick.clamp(0, bars.total());
    let m = if at_end && tick > 0 {
        bars.measure_of(tick - 1)
    } else {
        bars.measure_of(tick)
    };
    let staff = staff.min(inserts[m].len() - 1);
    inserts[m][staff].push(Insert {
        at: tick - bars.starts[m],
        pre,
        post,
        offsettable,
    });
}

fn write_part(xml: &mut String, score: &Score, pi: usize, part: &EPart, repeats: &[ERepeat]) {
    let bars = &score.bars;
    let n = bars.count();
    let staves = part.clefs.len().clamp(1, 2);
    let grid = PartGrid {
        bars,
        triplet: &part.triplet,
    };
    let voices: Vec<Vec<Voice>> = (0..staves)
        .map(|s| {
            let mine: Vec<&ENote> = part
                .notes
                .iter()
                .filter(|n| n.staff.min(staves - 1) == s)
                .collect();
            allocate_voices(&mine)
        })
        .collect();
    let keys: Vec<(i64, Key)> = score
        .keys
        .iter()
        .map(|&(t, k)| {
            (
                t,
                if part.percussion {
                    k
                } else {
                    transpose_key(k, part.transpose)
                },
            )
        })
        .collect();
    let first_key = key_at(&keys, 0);

    // Chỉ dẫn chèn vào bè 1 của từng khuông, theo ô.
    let mut inserts: Vec<Vec<Vec<Insert>>> = vec![vec![Vec::new(); staves]; n];
    // Hoá biểu đổi giữa ô.
    if !part.percussion {
        for &(t, k) in keys.iter().skip(1) {
            if n == 0 || t >= bars.total() {
                continue;
            }
            let m = bars.measure_of(t);
            if t != bars.starts[m] {
                place(
                    bars,
                    &mut inserts,
                    0,
                    t,
                    false,
                    format!("<attributes>{}</attributes>", key_xml(k, false)),
                    String::new(),
                    false,
                );
            }
        }
    }
    if pi == 0 {
        for t in &score.tempos {
            if t.show {
                place(
                    bars,
                    &mut inserts,
                    0,
                    t.tick,
                    false,
                    format!(
                        "<direction placement=\"above\"><direction-type><metronome><beat-unit>quarter</beat-unit>\
                         <per-minute>{}</per-minute></metronome></direction-type>",
                        t.bpm.round()
                    ),
                    format!(
                        "<staff>1</staff><sound tempo=\"{}\"/></direction>",
                        fmt_num(t.bpm)
                    ),
                    true,
                );
            } else {
                place(
                    bars,
                    &mut inserts,
                    0,
                    t.tick,
                    false,
                    format!("<sound tempo=\"{}\"/>", fmt_num(t.bpm)),
                    String::new(),
                    false,
                );
            }
        }
        for m in &score.marks {
            let text = m.text.trim();
            if text.is_empty() {
                continue;
            }
            let words = |inner: &str, tag: &str| {
                (
                    format!(
                        "<direction placement=\"above\"><direction-type><{tag}>{}</{tag}></direction-type>",
                        esc(inner)
                    ),
                    "<staff>1</staff></direction>".to_string(),
                )
            };
            let (pre, post) = match m.kind {
                EMarkKind::Section => words(text, "rehearsal"),
                EMarkKind::Text => words(text, "words"),
                EMarkKind::Chord => match parse_chord(text) {
                    Some(c) => (harmony_xml(&c), "<staff>1</staff></harmony>".to_string()),
                    None => words(text, "words"),
                },
            };
            place(bars, &mut inserts, 0, m.tick, false, pre, post, true);
        }
    }
    // Cường độ; cresc / dim kéo tới mốc kế tiếp cùng khuông (không có thì hết ô).
    let mut dynamics: Vec<&EDynamic> = part.dynamics.iter().collect();
    dynamics.sort_by_key(|d| (d.staff, d.tick));
    for (k, d) in dynamics.iter().enumerate() {
        let staff = d.staff.min(staves - 1);
        let below = |body: String| {
            (
                format!("<direction placement=\"below\"><direction-type>{body}</direction-type>"),
                format!("<staff>{}</staff></direction>", staff + 1),
            )
        };
        match d.mark {
            "cresc" | "dim" => {
                let wedge = if d.mark == "cresc" {
                    "crescendo"
                } else {
                    "diminuendo"
                };
                let (pre, post) = below(format!(
                    "<wedge type=\"{wedge}\" number=\"{}\"/>",
                    staff + 1
                ));
                place(bars, &mut inserts, staff, d.tick, false, pre, post, true);
                let stop = dynamics
                    .get(k + 1)
                    .filter(|e| e.staff.min(staves - 1) == staff && e.tick > d.tick)
                    .map(|e| e.tick)
                    .unwrap_or_else(|| {
                        let m = bars.measure_of(d.tick);
                        bars.starts.get(m + 1).copied().unwrap_or(d.tick)
                    });
                let (pre, post) = below(format!("<wedge type=\"stop\" number=\"{}\"/>", staff + 1));
                place(bars, &mut inserts, staff, stop, true, pre, post, true);
            }
            mark => {
                let (pre, post) = below(format!("<dynamics><{mark}/></dynamics>"));
                place(bars, &mut inserts, staff, d.tick, false, pre, post, true);
            }
        }
    }
    for per_measure in &mut inserts {
        for list in per_measure.iter_mut() {
            list.sort_by_key(|i| i.at);
        }
    }

    let pedal_staff = staves - 1;
    let mut last_time: Option<(u32, u32)> = None;
    let mut cur_key = first_key;
    for i in 0..n {
        let len = bars.len(i);
        let label = &bars.numbers[i];
        let _ = write!(xml, "<measure number=\"{}\">", esc(label));
        let repeat = repeats.get(i);
        if let Some(r) = repeat {
            xml.push_str(&left_barline(r));
        }
        let time = bars.times[i];
        if i == 0 {
            let _ = write!(
                xml,
                "<attributes><divisions>{DIV}</divisions>{}<time><beats>{}</beats><beat-type>{}</beat-type></time>",
                key_xml(first_key, part.percussion),
                time.0,
                time.1
            );
            if staves == 2 {
                xml.push_str("<staves>2</staves>");
                for (s, &c) in part.clefs.iter().take(2).enumerate() {
                    xml.push_str(&clef_xml(c, Some(s + 1)));
                }
            } else {
                xml.push_str(&clef_xml(
                    part.clefs.first().copied().unwrap_or(StaffClef::Treble),
                    None,
                ));
            }
            if !part.percussion {
                xml.push_str(&transpose_xml(part.transpose));
            }
            xml.push_str("</attributes>");
        } else {
            // Hoá biểu đổi đúng đầu ô.
            let new_key = keys
                .iter()
                .rev()
                .find(|&&(t, _)| t == bars.starts[i])
                .map(|&(_, k)| k)
                .filter(|&k| k != cur_key && !part.percussion);
            let time_changed = last_time != Some(time);
            if new_key.is_some() || time_changed {
                xml.push_str("<attributes>");
                if let Some(k) = new_key {
                    xml.push_str(&key_xml(k, false));
                }
                if time_changed {
                    let _ = write!(
                        xml,
                        "<time><beats>{}</beats><beat-type>{}</beat-type></time>",
                        time.0, time.1
                    );
                }
                xml.push_str("</attributes>");
            }
        }
        last_time = Some(time);
        cur_key = key_at(&keys, bars.starts[i + 1] - 1);

        let range = (bars.starts[i], bars.starts[i + 1]);
        let mut blocks: Vec<String> = Vec::new();
        for (s, staff_voices) in voices.iter().enumerate() {
            for (v, voice) in staff_voices.iter().enumerate() {
                let chords: Vec<&Chord> = voice
                    .chords
                    .iter()
                    .filter(|c| c.start < range.1 && c.end > range.0)
                    .collect();
                if v > 0 && chords.is_empty() {
                    continue;
                }
                let pieces = voice_pieces(&grid, i, &chords, time);
                let my_pedals: Vec<(i64, bool)> = if s == pedal_staff && v == 0 {
                    part.pedals
                        .iter()
                        .filter(|&&(t, _)| bars.measure_of(t) == i)
                        .map(|&(t, d)| (t - range.0, d))
                        .collect()
                } else {
                    Vec::new()
                };
                let my_inserts: &[Insert] = if v == 0 { &inserts[i][s] } else { &[] };
                let ctx = VoiceCtx {
                    part,
                    part_no: pi + 1,
                    staff: s,
                    voice: s * MAX_VOICES + v + 1,
                    hidden_rests: v > 0,
                    len,
                    keys: &keys,
                };
                let mut out = String::new();
                write_voice(&mut out, &ctx, &pieces, &chords, &my_pedals, my_inserts);
                blocks.push(out);
            }
        }
        if let Some(r) = repeat {
            xml.push_str(&start_directions(r, pi == 0));
        }
        let backup = format!("<backup><duration>{len}</duration></backup>");
        xml.push_str(&blocks.join(&backup));
        // Mọi bè đều phủ hết ô nên con trỏ đang ở cuối ô: chỉ dẫn cuối ô rồi barline phải.
        if let Some(r) = repeat {
            xml.push_str(&end_directions(r, pi == 0));
            xml.push_str(&right_barline(r));
        }
        xml.push_str("</measure>");
    }
}

fn write_header(xml: &mut String, score: &Score) {
    let title = esc(score.title.trim());
    let _ = write!(
        xml,
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"no\"?>\n\
         <!DOCTYPE score-partwise PUBLIC \"-//Recordare//DTD MusicXML 4.0 Partwise//EN\" \
         \"http://www.musicxml.org/dtds/partwise.dtd\">\n\
         <score-partwise version=\"4.0\"><work><work-title>{title}</work-title></work>\
         <identification>"
    );
    if let Some(c) = score
        .composer
        .as_deref()
        .map(str::trim)
        .filter(|c| !c.is_empty())
    {
        let _ = write!(xml, "<creator type=\"composer\">{}</creator>", esc(c));
    }
    xml.push_str("<encoding><software>PiEm</software></encoding></identification><part-list>");
    for (pi, part) in score.parts.iter().enumerate() {
        let id = pi + 1;
        let name = esc(part.name.trim());
        let _ = write!(
            xml,
            "<score-part id=\"P{id}\"><part-name>{name}</part-name>"
        );
        // Nhạc cụ: bộ gõ mỗi tiếng trống một nhạc cụ (id theo số trống + 1).
        let mut instruments: Vec<(u32, String, Option<u8>)> = Vec::new();
        if part.percussion {
            let mut drums: Vec<u8> = part.notes.iter().map(|n| n.midi).collect();
            drums.sort_unstable();
            drums.dedup();
            for d in drums {
                instruments.push((u32::from(d) + 1, esc(drum_sound(d).name), Some(d)));
            }
        }
        if instruments.is_empty() {
            instruments.push((1, name.clone(), None));
        }
        for (iid, iname, _) in &instruments {
            let _ = write!(
                xml,
                "<score-instrument id=\"P{id}-I{iid}\"><instrument-name>{iname}</instrument-name></score-instrument>"
            );
        }
        if let Some(midi) = part.midi {
            for (iid, _, drum) in &instruments {
                let _ = write!(
                    xml,
                    "<midi-instrument id=\"P{id}-I{iid}\"><midi-channel>{}</midi-channel>",
                    u32::from(midi.channel.min(15)) + 1
                );
                match (part.percussion, drum) {
                    (true, Some(d)) => {
                        let _ = write!(
                            xml,
                            "<midi-unpitched>{}</midi-unpitched>",
                            u32::from(*d) + 1
                        );
                    }
                    (true, None) => {}
                    (false, _) => {
                        let _ = write!(
                            xml,
                            "<midi-program>{}</midi-program>",
                            u32::from(midi.program.min(127)) + 1
                        );
                    }
                }
                let _ = write!(
                    xml,
                    "<volume>{}</volume><pan>{}</pan></midi-instrument>",
                    fmt_num((midi.volume * 100.0).clamp(0.0, 100.0)),
                    fmt_num((midi.pan * 90.0).clamp(-90.0, 90.0))
                );
            }
        }
        xml.push_str("</score-part>");
    }
    xml.push_str("</part-list>");
}

pub(crate) fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c if (c as u32) < 0x20 && c != '\t' && c != '\n' && c != '\r' => {}
            c => out.push(c),
        }
    }
    out
}

pub(crate) fn fmt_num(x: f64) -> String {
    let s = format!("{x:.2}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}
