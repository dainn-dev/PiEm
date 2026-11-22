//! Kiểu dữ liệu bài sáng tác — khớp đúng JSON của `web/src/compose/types.ts` (serde camelCase,
//! trường tuỳ chọn bỏ khi `None`), kiểm tra hợp lệ, tempo map tick ↔ giây, lưới ô nhịp.
//!
//! Số đọc vào được làm tròn về số nguyên (JS có thể gửi 76.8 sau khi nhân cường độ) rồi mới
//! kiểm tra miền giá trị trong [`validate`], để lỗi luôn là câu tiếng Việt dễ hiểu.
//! Trường lạ ở cấp `Composition` / `Part` (vd cài đặt lưới / zoom TS thêm sau) được giữ nguyên
//! trong `extra` khi đọc rồi ghi lại.

use std::fmt;

use serde::{Deserialize, Serialize};

/// Tick mỗi phách đen.
pub const PPQ: i64 = 480;
pub const COMPOSITION_VERSION: u32 = 1;
/// Trường lạ (giữ nguyên khi đọc / ghi).
pub type Extra = serde_json::Map<String, serde_json::Value>;

/// Đọc số (có thể lẻ) thành số nguyên làm tròn.
pub(crate) mod num {
    use serde::de::Error;
    use serde::{Deserialize, Deserializer};

    fn finite<E: Error>(x: f64) -> Result<f64, E> {
        if x.is_finite() {
            Ok(x.round())
        } else {
            Err(E::custom("số không hợp lệ"))
        }
    }

    pub fn i64<'de, D: Deserializer<'de>>(d: D) -> Result<i64, D::Error> {
        Ok(finite::<D::Error>(f64::deserialize(d)?)?.clamp(-9.0e15, 9.0e15) as i64)
    }

    pub fn i32<'de, D: Deserializer<'de>>(d: D) -> Result<i32, D::Error> {
        Ok(finite::<D::Error>(f64::deserialize(d)?)?.clamp(-2.0e9, 2.0e9) as i32)
    }

    pub fn u32<'de, D: Deserializer<'de>>(d: D) -> Result<u32, D::Error> {
        Ok(finite::<D::Error>(f64::deserialize(d)?)?.clamp(0.0, 4.0e9) as u32)
    }

    pub fn opt_i32<'de, D: Deserializer<'de>>(d: D) -> Result<Option<i32>, D::Error> {
        match Option::<f64>::deserialize(d)? {
            Some(x) => Ok(Some(finite::<D::Error>(x)?.clamp(-2.0e9, 2.0e9) as i32)),
            None => Ok(None),
        }
    }

    pub fn opt_vec_i32<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Vec<i32>>, D::Error> {
        match Option::<Vec<f64>>::deserialize(d)? {
            Some(v) => v
                .into_iter()
                .map(|x| Ok(finite::<D::Error>(x)?.clamp(-2.0e9, 2.0e9) as i32))
                .collect::<Result<Vec<i32>, D::Error>>()
                .map(Some),
            None => Ok(None),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MeterChange {
    /// Luôn ở đầu ô nhịp; phần tử đầu có tick = 0.
    #[serde(deserialize_with = "num::i64")]
    pub tick: i64,
    #[serde(deserialize_with = "num::i32")]
    pub beats: i32,
    #[serde(deserialize_with = "num::i32")]
    pub beat_type: i32,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TempoChange {
    #[serde(deserialize_with = "num::i64")]
    pub tick: i64,
    /// BPM theo phách đen.
    pub bpm: f64,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Major,
    Minor,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct KeyChange {
    #[serde(deserialize_with = "num::i64")]
    pub tick: i64,
    /// −7..7 (âm = giáng).
    #[serde(deserialize_with = "num::i32")]
    pub fifths: i32,
    pub mode: Mode,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Syllabic {
    Single,
    Begin,
    Middle,
    End,
}

impl Syllabic {
    pub fn as_str(self) -> &'static str {
        match self {
            Syllabic::Single => "single",
            Syllabic::Begin => "begin",
            Syllabic::Middle => "middle",
            Syllabic::End => "end",
        }
    }
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Lyric {
    pub text: String,
    pub syllabic: Syllabic,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extend: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CNote {
    pub id: String,
    #[serde(deserialize_with = "num::i64")]
    pub tick: i64,
    /// Độ dài (tick), > 0.
    #[serde(deserialize_with = "num::i64")]
    pub dur: i64,
    /// Cao độ thật 0..127 (trống: bảng General MIDI).
    #[serde(deserialize_with = "num::i32")]
    pub midi: i32,
    /// 1..127
    #[serde(deserialize_with = "num::i32")]
    pub vel: i32,
    /// 1 = khuông trên (tay phải), 2 = khuông dưới.
    #[serde(deserialize_with = "num::i32")]
    pub staff: i32,
    #[serde(
        default,
        deserialize_with = "num::opt_i32",
        skip_serializing_if = "Option::is_none"
    )]
    pub voice: Option<i32>,
    #[serde(
        default,
        deserialize_with = "num::opt_i32",
        skip_serializing_if = "Option::is_none"
    )]
    pub finger: Option<i32>,
    #[serde(
        default,
        deserialize_with = "num::opt_i32",
        skip_serializing_if = "Option::is_none"
    )]
    pub spell: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lyrics: Option<Vec<Option<Lyric>>>,
}

impl CNote {
    pub fn end(&self) -> i64 {
        self.tick + self.dur
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PedalMark {
    #[serde(deserialize_with = "num::i64")]
    pub tick: i64,
    pub down: bool,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum DynamicMark {
    Pp,
    P,
    Mp,
    Mf,
    F,
    Ff,
    Cresc,
    Dim,
}

impl DynamicMark {
    pub fn as_str(self) -> &'static str {
        match self {
            DynamicMark::Pp => "pp",
            DynamicMark::P => "p",
            DynamicMark::Mp => "mp",
            DynamicMark::Mf => "mf",
            DynamicMark::F => "f",
            DynamicMark::Ff => "ff",
            DynamicMark::Cresc => "cresc",
            DynamicMark::Dim => "dim",
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DynamicChange {
    #[serde(deserialize_with = "num::i64")]
    pub tick: i64,
    pub mark: DynamicMark,
    #[serde(deserialize_with = "num::i32")]
    pub staff: i32,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Clef {
    Treble,
    Bass,
    Treble8vb,
    Percussion,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Part {
    pub id: String,
    pub name: String,
    /// Khoá thư viện âm thanh ('piano' | 'voice' | … | 'drums'); giữ dạng chuỗi để TS thêm nhạc
    /// cụ mới không làm hỏng việc đọc.
    pub instrument: String,
    #[serde(
        default,
        deserialize_with = "num::opt_i32",
        skip_serializing_if = "Option::is_none"
    )]
    pub program: Option<i32>,
    #[serde(deserialize_with = "num::i32")]
    pub staves: i32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clef: Option<Clef>,
    #[serde(
        default,
        deserialize_with = "num::opt_i32",
        skip_serializing_if = "Option::is_none"
    )]
    pub transpose: Option<i32>,
    pub volume: f64,
    pub pan: f64,
    pub muted: bool,
    pub solo: bool,
    pub notes: Vec<CNote>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pedal: Option<Vec<PedalMark>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dynamics: Option<Vec<DynamicChange>>,
    #[serde(flatten)]
    pub extra: Extra,
}

impl Part {
    pub fn is_drums(&self) -> bool {
        self.instrument == "drums" || self.clef == Some(Clef::Percussion)
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum MarkKind {
    Section,
    Chord,
    Text,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Mark {
    pub id: String,
    #[serde(deserialize_with = "num::i64")]
    pub tick: i64,
    pub text: String,
    pub kind: MarkKind,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Composition {
    #[serde(deserialize_with = "num::u32")]
    pub version: u32,
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub composer: Option<String>,
    /// ms từ epoch.
    pub created: f64,
    pub modified: f64,
    #[serde(deserialize_with = "num::u32")]
    pub ppq: u32,
    pub meters: Vec<MeterChange>,
    pub tempos: Vec<TempoChange>,
    pub keys: Vec<KeyChange>,
    pub parts: Vec<Part>,
    pub marks: Vec<Mark>,
    /// Dấu lặp / khung volta / chỉ dẫn nhảy theo ô nhịp (thiếu = rỗng, rỗng thì không ghi ra).
    /// Nốt luôn theo thứ tự viết; chỉ khi phát / xuất MIDI mới trải ra (xem [`super::play`]).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub bars: Vec<BarMarks>,
    #[serde(flatten)]
    pub extra: Extra,
}

/// Chỉ dẫn nhảy ở cuối ô.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Jump {
    /// D.C. — về đầu bài.
    Dc,
    /// D.S. — về dấu segno.
    Ds,
}

/// Dấu của MỘT ô nhịp (khớp `BarMarks` trong types.ts; cùng ngữ nghĩa với `Marks` của
/// `musicxml/repeats.rs`, chỉ một segno và một coda nên không có nhãn).
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct BarMarks {
    pub id: String,
    /// Tick ĐẦU ô nhịp mang dấu.
    #[serde(deserialize_with = "num::i64")]
    pub tick: i64,
    /// `|:` ở đầu ô.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repeat_start: Option<bool>,
    /// `:|` ở cuối ô; giá trị = tổng số lượt phát (≥ 2).
    #[serde(
        default,
        deserialize_with = "num::opt_i32",
        skip_serializing_if = "Option::is_none"
    )]
    pub repeat_end: Option<i32>,
    /// Khung volta bắt đầu ở ô này, các lượt được chơi khung.
    #[serde(
        default,
        deserialize_with = "num::opt_vec_i32",
        skip_serializing_if = "Option::is_none"
    )]
    pub ending: Option<Vec<i32>>,
    /// Khung volta kết thúc ở cuối ô này.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ending_stop: Option<bool>,
    /// Mốc segno ở đầu ô.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub segno: Option<bool>,
    /// Mốc coda ở đầu ô (đích của "To Coda").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub coda: Option<bool>,
    /// D.C. / D.S. ở cuối ô.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jump: Option<Jump>,
    /// "To Coda" ở cuối ô.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to_coda: Option<bool>,
    /// "Fine" ở cuối ô.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fine: Option<bool>,
}

impl BarMarks {
    /// Ô không mang dấu nào.
    pub fn is_blank(&self) -> bool {
        let on = |b: Option<bool>| b == Some(true);
        !(on(self.repeat_start)
            || self.repeat_end.is_some()
            || self.ending.as_ref().is_some_and(|e| !e.is_empty())
            || on(self.ending_stop)
            || on(self.segno)
            || on(self.coda)
            || self.jump.is_some()
            || on(self.to_coda)
            || on(self.fine))
    }

    /// Gộp dấu của `other` (cùng ô) vào: cờ OR, số lượt lấy lớn hơn, khung / nhảy giữ cái đã có.
    pub fn absorb(&mut self, other: &BarMarks) {
        let or = |a: Option<bool>, b: Option<bool>| match (a, b) {
            (Some(true), _) | (_, Some(true)) => Some(true),
            (None, None) => None,
            _ => Some(false),
        };
        self.repeat_start = or(self.repeat_start, other.repeat_start);
        self.repeat_end = match (self.repeat_end, other.repeat_end) {
            (Some(a), Some(b)) => Some(a.max(b)),
            (a, b) => a.or(b),
        };
        if self.ending.as_ref().is_none_or(|e| e.is_empty()) {
            self.ending.clone_from(&other.ending);
        }
        self.ending_stop = or(self.ending_stop, other.ending_stop);
        self.segno = or(self.segno, other.segno);
        self.coda = or(self.coda, other.coda);
        self.jump = self.jump.or(other.jump);
        self.to_coda = or(self.to_coda, other.to_coda);
        self.fine = or(self.fine, other.fine);
    }
}

impl Composition {
    /// Bài trống: 4/4, 120 bpm, Đô trưởng, không bè.
    pub fn empty(id: &str, title: &str) -> Self {
        Composition {
            version: COMPOSITION_VERSION,
            id: id.to_string(),
            title: title.to_string(),
            composer: None,
            created: 0.0,
            modified: 0.0,
            ppq: PPQ as u32,
            meters: vec![MeterChange {
                tick: 0,
                beats: 4,
                beat_type: 4,
            }],
            tempos: vec![TempoChange {
                tick: 0,
                bpm: 120.0,
            }],
            keys: vec![KeyChange {
                tick: 0,
                fifths: 0,
                mode: Mode::Major,
            }],
            parts: Vec::new(),
            marks: Vec::new(),
            bars: Vec::new(),
            extra: Extra::new(),
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Lỗi + kiểm tra hợp lệ

/// Lỗi của phần sáng tác; thông báo tiếng Việt.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ComposeError(pub String);

impl fmt::Display for ComposeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for ComposeError {}

fn bad(msg: String) -> Result<(), ComposeError> {
    Err(ComposeError(format!("Bài sáng tác không hợp lệ: {msg}")))
}

/// Độ dài một ô (tick) theo số chỉ nhịp.
pub fn measure_len(beats: i32, beat_type: i32) -> i64 {
    i64::from(beats.max(1)) * 4 * PPQ / i64::from(beat_type.max(1))
}

fn valid_beat_type(bt: i32) -> bool {
    matches!(bt, 1 | 2 | 4 | 8 | 16 | 32)
}

/// Kiểm tra bài đúng hợp đồng (xem `types.ts`). Lỗi đầu tiên gặp được trả về bằng tiếng Việt.
pub fn validate(c: &Composition) -> Result<(), ComposeError> {
    if c.version == 0 || c.version > COMPOSITION_VERSION {
        return Err(ComposeError(format!(
            "Bài được tạo bằng phiên bản app mới hơn (định dạng {}), hãy cập nhật app",
            c.version
        )));
    }
    if i64::from(c.ppq) != PPQ {
        return bad(format!("ppq phải là {PPQ} (đang là {})", c.ppq));
    }
    // Nhịp.
    if c.meters.first().map(|m| m.tick) != Some(0) {
        return bad("số chỉ nhịp đầu tiên phải ở tick 0".into());
    }
    let mut prev: Option<&MeterChange> = None;
    for m in &c.meters {
        if !(1..=64).contains(&m.beats) || !valid_beat_type(m.beat_type) {
            return bad(format!(
                "số chỉ nhịp {}/{} ở tick {} không hợp lệ (tử 1..64, mẫu 1, 2, 4, 8, 16, 32)",
                m.beats, m.beat_type, m.tick
            ));
        }
        if let Some(p) = prev {
            if m.tick <= p.tick {
                return bad(format!(
                    "số chỉ nhịp phải sắp theo tick tăng dần (tick {})",
                    m.tick
                ));
            }
            let len = measure_len(p.beats, p.beat_type);
            if (m.tick - p.tick) % len != 0 {
                return bad(format!(
                    "số chỉ nhịp {}/{} ở tick {} không nằm ở đầu ô nhịp",
                    m.beats, m.beat_type, m.tick
                ));
            }
        }
        prev = Some(m);
    }
    // Tempo.
    if c.tempos.first().map(|t| t.tick) != Some(0) {
        return bad("tempo đầu tiên phải ở tick 0".into());
    }
    for (k, t) in c.tempos.iter().enumerate() {
        if !(t.bpm.is_finite() && t.bpm > 0.0 && t.bpm <= 1000.0) {
            return bad(format!(
                "tempo {} bpm ở tick {} không hợp lệ (0..1000)",
                t.bpm, t.tick
            ));
        }
        if k > 0 && t.tick <= c.tempos[k - 1].tick {
            return bad(format!(
                "tempo phải sắp theo tick tăng dần (tick {})",
                t.tick
            ));
        }
    }
    // Hoá biểu.
    for (k, key) in c.keys.iter().enumerate() {
        if key.tick < 0 || !(-7..=7).contains(&key.fifths) {
            return bad(format!(
                "hoá biểu {} dấu ở tick {} không hợp lệ (−7..7)",
                key.fifths, key.tick
            ));
        }
        if k > 0 && key.tick <= c.keys[k - 1].tick {
            return bad(format!(
                "hoá biểu phải sắp theo tick tăng dần (tick {})",
                key.tick
            ));
        }
    }
    // Bè.
    let mut part_ids = std::collections::HashSet::new();
    let mut note_ids = std::collections::HashSet::new();
    for p in &c.parts {
        let label = if p.name.trim().is_empty() {
            p.id.clone()
        } else {
            p.name.clone()
        };
        if p.id.is_empty() || !part_ids.insert(p.id.as_str()) {
            return bad(format!("bè \"{label}\" thiếu id hoặc trùng id"));
        }
        if !(1..=2).contains(&p.staves) {
            return bad(format!("bè \"{label}\" phải có 1 hoặc 2 khuông"));
        }
        if p.program.is_some_and(|x| !(0..=127).contains(&x)) {
            return bad(format!("bè \"{label}\": program phải trong 0..127"));
        }
        if p.transpose.is_some_and(|t| !(-48..=48).contains(&t)) {
            return bad(format!(
                "bè \"{label}\": dịch giọng phải trong −48..48 nửa cung"
            ));
        }
        if !(p.volume.is_finite() && (0.0..=1.0).contains(&p.volume)) {
            return bad(format!("bè \"{label}\": âm lượng phải trong 0..1"));
        }
        if !(p.pan.is_finite() && (-1.0..=1.0).contains(&p.pan)) {
            return bad(format!("bè \"{label}\": pan phải trong −1..1"));
        }
        for n in &p.notes {
            let what = || format!("nốt {} (bè \"{label}\", tick {})", n.id, n.tick);
            if n.id.is_empty() || !note_ids.insert(n.id.as_str()) {
                return bad(format!("{} thiếu id hoặc trùng id", what()));
            }
            if n.tick < 0 {
                return bad(format!("{} có tick âm", what()));
            }
            if n.dur <= 0 {
                return bad(format!("{} có độ dài ≤ 0", what()));
            }
            if !(0..=127).contains(&n.midi) {
                return bad(format!("{}: cao độ phải trong 0..127", what()));
            }
            if !(1..=127).contains(&n.vel) {
                return bad(format!("{}: cường độ phải trong 1..127", what()));
            }
            if !(1..=p.staves).contains(&n.staff) {
                return bad(format!(
                    "{}: khuông {} không có trong bè {} khuông",
                    what(),
                    n.staff,
                    p.staves
                ));
            }
            if n.voice.is_some_and(|v| !(1..=4).contains(&v)) {
                return bad(format!("{}: bè (voice) phải trong 1..4", what()));
            }
            if n.finger.is_some_and(|f| !(1..=5).contains(&f)) {
                return bad(format!("{}: ngón phải trong 1..5", what()));
            }
            if n.spell.is_some_and(|s| !(-2..=2).contains(&s)) {
                return bad(format!("{}: cách viết dấu hoá phải trong −2..2", what()));
            }
        }
        for ped in p.pedal.iter().flatten() {
            if ped.tick < 0 {
                return bad(format!("pedal của bè \"{label}\" có tick âm"));
            }
        }
        for d in p.dynamics.iter().flatten() {
            if d.tick < 0 || !(1..=p.staves).contains(&d.staff) {
                return bad(format!(
                    "cường độ ở tick {} của bè \"{label}\" không hợp lệ",
                    d.tick
                ));
            }
        }
    }
    let mut mark_ids = std::collections::HashSet::new();
    for m in &c.marks {
        if m.tick < 0 {
            return bad(format!("chú thích \"{}\" có tick âm", m.text));
        }
        if m.id.is_empty() || !mark_ids.insert(m.id.as_str()) {
            return bad(format!("chú thích \"{}\" thiếu id hoặc trùng id", m.text));
        }
    }
    validate_bars(c)
}

/// Số lượt lặp / số khung volta lớn nhất.
pub const MAX_REPEAT_TIMES: i32 = 10;

/// Kiểm tra dấu lặp: tick ≥ 0, ở đúng vạch nhịp, tăng dần (mỗi ô một phần tử), số lượt 2..10,
/// số khung 1..10 không trùng.
fn validate_bars(c: &Composition) -> Result<(), ComposeError> {
    if c.bars.is_empty() {
        return Ok(());
    }
    let spans = measures(c, content_end(c));
    let mut ids = std::collections::HashSet::new();
    for (k, b) in c.bars.iter().enumerate() {
        let at = || match spans.iter().position(|m| m.start == b.tick) {
            Some(i) => format!("dấu lặp ở ô {} (tick {})", i + 1, b.tick),
            None => format!("dấu lặp ở tick {}", b.tick),
        };
        if b.id.is_empty() || !ids.insert(b.id.as_str()) {
            return bad(format!("{} thiếu id hoặc trùng id", at()));
        }
        if b.tick < 0 {
            return bad(format!("{} có tick âm", at()));
        }
        if !spans.iter().any(|m| m.start == b.tick) {
            return bad(format!("{} không nằm ở đầu ô nhịp", at()));
        }
        if k > 0 && b.tick <= c.bars[k - 1].tick {
            return bad(format!(
                "dấu lặp phải sắp theo tick tăng dần, mỗi ô nhịp tối đa một phần tử (tick {})",
                b.tick
            ));
        }
        if let Some(n) = b.repeat_end
            && !(2..=MAX_REPEAT_TIMES).contains(&n)
        {
            return bad(format!(
                "{}: số lượt lặp phải trong 2..{MAX_REPEAT_TIMES} (đang là {n})",
                at()
            ));
        }
        if let Some(e) = &b.ending {
            if e.is_empty() {
                return bad(format!("{}: khung volta phải có ít nhất một số lượt", at()));
            }
            if e.iter().any(|n| !(1..=MAX_REPEAT_TIMES).contains(n)) {
                return bad(format!(
                    "{}: số của khung volta phải trong 1..{MAX_REPEAT_TIMES}",
                    at()
                ));
            }
            let mut seen = std::collections::HashSet::new();
            if !e.iter().all(|n| seen.insert(*n)) {
                return bad(format!("{}: khung volta có số lượt bị trùng", at()));
            }
        }
    }
    Ok(())
}

/// Dấu lặp đã chuẩn hoá: tick âm → 0, bám về vạch nhịp gần nhất (cách đều thì về vạch trước),
/// hai dấu rơi vào cùng ô thì gộp ([`BarMarks::absorb`]), sắp theo tick. Dùng chung cho phát,
/// ghi khuông, xuất MIDI và sau khi gộp đồng bộ; bài hợp lệ thì giữ nguyên.
pub fn normalized_bars(c: &Composition) -> Vec<BarMarks> {
    if c.bars.is_empty() {
        return Vec::new();
    }
    let raw_end = c.bars.iter().map(|b| b.tick.max(0) + 1).max().unwrap_or(0);
    let spans = measures(c, base_content_end(c).max(raw_end));
    let mut starts: Vec<i64> = spans.iter().map(|m| m.start).collect();
    if let Some(last) = spans.last() {
        starts.push(last.start + last.len);
    }
    let snap = |t: i64| -> i64 {
        let t = t.max(0);
        let i = starts.partition_point(|&s| s <= t);
        let before = starts[i.max(1) - 1];
        match starts.get(i) {
            Some(&after) if after - t < t - before => after,
            _ => before,
        }
    };
    let mut sorted: Vec<BarMarks> = c.bars.clone();
    for b in sorted.iter_mut() {
        b.tick = snap(b.tick);
    }
    sorted.sort_by_key(|b| b.tick);
    let mut out: Vec<BarMarks> = Vec::with_capacity(sorted.len());
    for b in sorted {
        match out.last_mut() {
            Some(last) if last.tick == b.tick => last.absorb(&b),
            _ => out.push(b),
        }
    }
    out
}

// ---------------------------------------------------------------------------------------------
// Tempo map

/// Quy đổi tick ↔ giây theo các lần đổi tempo.
#[derive(Clone, Debug)]
pub struct TempoMap {
    /// (tick, giây tại tick, giây mỗi tick từ đó), tick tăng dần, mốc đầu ở 0.
    points: Vec<(f64, f64, f64)>,
}

impl TempoMap {
    /// Tempo trước lần đổi đầu tiên (nếu lần đầu không ở tick 0) = tempo của lần đầu; không có
    /// lần nào thì 120 bpm.
    pub fn new(tempos: &[TempoChange]) -> Self {
        let spt = |bpm: f64| 60.0 / bpm.clamp(1e-3, 1e6) / PPQ as f64;
        let mut sorted: Vec<TempoChange> = tempos.to_vec();
        sorted.sort_by_key(|t| t.tick);
        let first = sorted.first().map_or(120.0, |t| t.bpm);
        let mut points = vec![(0.0, 0.0, spt(first))];
        for t in sorted {
            let tick = t.tick.max(0) as f64;
            let last = *points.last().expect("luôn có mốc 0");
            if tick <= last.0 {
                points.last_mut().expect("luôn có mốc 0").2 = spt(t.bpm);
            } else {
                points.push((tick, last.1 + (tick - last.0) * last.2, spt(t.bpm)));
            }
        }
        TempoMap { points }
    }

    /// Tick (có thể lẻ, ≥ 0) → giây.
    pub fn seconds(&self, tick: f64) -> f64 {
        let i = self.points.partition_point(|p| p.0 <= tick).max(1) - 1;
        let (t0, s0, spt) = self.points[i];
        s0 + (tick - t0) * spt
    }

    /// Giây → tick (lẻ).
    pub fn ticks(&self, seconds: f64) -> f64 {
        let i = self.points.partition_point(|p| p.1 <= seconds).max(1) - 1;
        let (t0, s0, spt) = self.points[i];
        t0 + (seconds - s0) / spt
    }
}

// ---------------------------------------------------------------------------------------------
// Lưới ô nhịp

/// Một ô nhịp (tick).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct MeasureSpan {
    pub start: i64,
    pub len: i64,
    pub beats: i32,
    pub beat_type: i32,
}

/// Số chỉ nhịp cho một ô dài `ticks` (ô bị cắt khi đổi nhịp giữa ô).
pub fn meter_for(ticks: i64) -> (i32, i32) {
    for bt in [4i32, 8, 16, 32] {
        let unit = 4 * PPQ / i64::from(bt);
        if ticks >= unit && ticks % unit == 0 {
            return ((ticks / unit) as i32, bt);
        }
    }
    (((ticks as f64 / 60.0).round() as i32).max(1), 32)
}

/// Tick cuối cùng có nội dung (nốt, chú thích, pedal, cường độ, đổi nhịp / tempo / giọng, ô
/// mang dấu lặp — ô đó luôn có trong lưới).
pub fn content_end(c: &Composition) -> i64 {
    normalized_bars(c)
        .iter()
        .map(|b| b.tick + 1)
        .fold(base_content_end(c), i64::max)
}

/// Như [`content_end`] nhưng không tính dấu lặp.
fn base_content_end(c: &Composition) -> i64 {
    let mut end = 0i64;
    for p in &c.parts {
        for n in &p.notes {
            end = end.max(n.end());
        }
        for x in p.pedal.iter().flatten() {
            end = end.max(x.tick);
        }
        for x in p.dynamics.iter().flatten() {
            end = end.max(x.tick + 1);
        }
    }
    for m in &c.marks {
        end = end.max(m.tick + 1);
    }
    for m in &c.meters {
        end = end.max(m.tick + 1);
    }
    for t in &c.tempos {
        end = end.max(t.tick + 1);
    }
    for k in &c.keys {
        end = end.max(k.tick + 1);
    }
    end
}

/// Các ô nhịp phủ [0, `end`) (ít nhất một ô). Số chỉ nhịp đổi giữa ô (dữ liệu sai) thì ô đó bị
/// cắt ngắn và mang số chỉ nhịp theo độ dài thật.
pub fn measures(c: &Composition, end: i64) -> Vec<MeasureSpan> {
    let mut meters: Vec<MeterChange> = c
        .meters
        .iter()
        .filter(|m| (1..=64).contains(&m.beats) && valid_beat_type(m.beat_type))
        .copied()
        .collect();
    meters.sort_by_key(|m| m.tick);
    let mut out = Vec::new();
    let (mut tick, mut next) = (0i64, 0usize);
    let mut sig = (4, 4);
    while out.is_empty() || tick < end {
        while next < meters.len() && meters[next].tick <= tick {
            sig = (meters[next].beats, meters[next].beat_type);
            next += 1;
        }
        let mut len = measure_len(sig.0, sig.1);
        let (mut beats, mut beat_type) = sig;
        if let Some(m) = meters.get(next)
            && m.tick < tick + len
        {
            len = m.tick - tick;
            (beats, beat_type) = meter_for(len);
        }
        out.push(MeasureSpan {
            start: tick,
            len,
            beats,
            beat_type,
        });
        tick += len;
        if out.len() > 100_000 {
            break;
        }
    }
    out
}

/// Sinh id xác định: "n1", "n2"… (nốt), "p1"… (bè), "m1"… (chú thích), "b1"… (dấu lặp).
#[derive(Default)]
pub struct IdGen {
    note: u32,
    part: u32,
    mark: u32,
    bar: u32,
}

impl IdGen {
    pub fn note(&mut self) -> String {
        self.note += 1;
        format!("n{}", self.note)
    }

    pub fn part(&mut self) -> String {
        self.part += 1;
        format!("p{}", self.part)
    }

    pub fn mark(&mut self) -> String {
        self.mark += 1;
        format!("m{}", self.mark)
    }

    pub fn bar(&mut self) -> String {
        self.bar += 1;
        format!("b{}", self.bar)
    }
}

/// Id bài từ nội dung file (FNV-1a 64 bit): "c" + 16 chữ số hex.
pub fn content_id(bytes: &[u8]) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    format!("c{h:016x}")
}
