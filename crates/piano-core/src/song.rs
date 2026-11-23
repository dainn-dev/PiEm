//! Mô hình bản nhạc dùng chung. Khớp đúng hợp đồng `web/src/core/song.ts`:
//! serialize/deserialize (serde) với object JS có cùng tên trường, thời gian tính bằng giây.

use serde::{Deserialize, Serialize};

/// Tay chơi một note.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum Hand {
    L,
    R,
}

/// Tay của cả một track; `Both` = track chứa cả 2 tay, tay được gán theo từng note.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum TrackHand {
    L,
    R,
    #[serde(rename = "both")]
    Both,
}

impl From<Hand> for TrackHand {
    fn from(hand: Hand) -> Self {
        match hand {
            Hand::L => TrackHand::L,
            Hand::R => TrackHand::R,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct SongNote {
    /// 21..108
    pub midi: u8,
    /// Giây.
    pub start: f64,
    /// Giây, luôn > `start`.
    pub end: f64,
    /// 0..1
    pub velocity: f64,
    pub hand: Hand,
    /// MIDI: chỉ số track; MusicXML: chỉ số part trong bản nhạc.
    pub track: u32,
    /// Số ngón in trên bản nhạc (1 = ngón cái, 1..5).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub finger: Option<u8>,
    /// Chỉ số ô nhịp theo thứ tự PHÁT (`Song::measures[measure]`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub measure: Option<u32>,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Debug)]
pub struct PedalEvent {
    /// Giây.
    pub time: f64,
    /// Sustain (CC64 >= 64).
    pub down: bool,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SongTrack {
    pub index: u32,
    pub name: String,
    pub note_count: u32,
    pub hand: TrackHand,
}

/// Nguồn của bản nhạc.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum SongSource {
    Midi,
    Musicxml,
}

/// Một ô nhịp theo thứ tự phát (đã mở các dấu lặp lại, nên một ô trong bản nhạc có thể
/// xuất hiện nhiều lần).
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SongMeasure {
    /// Thứ tự phát, 0..
    pub index: u32,
    /// Chỉ số ô nhịp trong bản nhạc (0-based, theo thứ tự xuất hiện trong part).
    pub score_index: u32,
    /// Nhãn ô nhịp in trên bản nhạc (thuộc tính `number` của `<measure>`).
    pub number: String,
    /// Giây.
    pub start: f64,
    /// Giây.
    pub end: f64,
    /// Nhịp: tử số (vd 3 trong 3/4).
    pub beats: u32,
    /// Nhịp: mẫu số (vd 4 trong 3/4).
    pub beat_type: u32,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "kebab-case")]
pub enum SongWarningKind {
    MeasureCount,
    MeasureDuration,
    NoPianoPart,
    /// Dấu 8va / 8vb OMR không thấy chỗ kết thúc.
    OctaveShift,
    /// Tay trái cao hơn tay phải (có thể sai khoá nhạc).
    HandCrossing,
    /// Ô rộng bất thường trên bản in (có thể sai số chỉ nhịp / sót nốt).
    MeasureWidth,
    /// Hợp âm một tay quá rộng / quá nhiều nốt (có thể OMR đọc sai nốt).
    HandSpan,
    Other,
}

/// Dấu hiệu bản nhạc (thường do OMR) có lỗi, để màn hình kiểm tra hiển thị.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SongWarning {
    pub kind: SongWarningKind,
    /// Tiếng Việt.
    pub message: String,
    /// Ô nhịp liên quan (chỉ số trong bản nhạc).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub score_index: Option<u32>,
    /// Tên part liên quan.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub part: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Song {
    pub name: String,
    /// Giây, = `end` lớn nhất.
    pub duration: f64,
    /// Sắp xếp theo `start` tăng dần, rồi theo `midi`.
    pub notes: Vec<SongNote>,
    /// Sắp xếp theo `time`, không có sự kiện thừa (2 lần liền nhau cùng trạng thái).
    pub pedal: Vec<PedalEvent>,
    /// Chỉ các track có note.
    pub tracks: Vec<SongTrack>,
    /// (midi thấp nhất, cao nhất); serialize thành mảng 2 phần tử.
    pub range: (u8, u8),
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<SongSource>,
    /// Chỉ MusicXML: các ô nhịp theo thứ tự phát.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub measures: Option<Vec<SongMeasure>>,
    /// Chỉ MusicXML: cảnh báo lỗi bản nhạc.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub warnings: Option<Vec<SongWarning>>,
}
