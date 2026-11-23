//! Đọc MusicXML (`score-partwise`, cả `score-timewise`; file `.mxl` nén) thành [`Song`].
//!
//! - **Chọn part piano**: ưu tiên part dùng ≥ 2 khuông (trong đó ưu tiên part có tên/nhạc cụ
//!   giống piano), nhiều note nhất. Không có part 2 khuông: lấy các part có tên giống piano,
//!   không có nữa thì gộp mọi part có note, kèm cảnh báo `no-piano-part`. Các part khác (vd
//!   Voice) không lấy note nhưng vẫn được dùng để so số ô nhịp và lấy tempo.
//! - **Tay**: part nhiều khuông thì khuông 1 → R, khuông 2 trở đi → L; part 1 khuông thì đoán
//!   như MIDI ([`crate::hands`]).
//! - **Thời gian**: `divisions` (đổi được giữa bài), `duration`, `chord`, `backup`, `forward`,
//!   nhiều voice. Bỏ grace note, cue note không kêu (nhưng vẫn chiếm thời gian). Ô nhịp dài
//!   bằng nội dung thực của nó (nên ô lấy đà ngắn đúng); ô trống dài theo số chỉ nhịp. Note
//!   nối bằng dấu nối (`<tie>`, không có thì `<tied>`) cùng cao độ được gộp thành một.
//! - **Tempo**: `<sound tempo>` (ưu tiên) hoặc `<metronome>` (beat-unit, có chấm dôi), lấy từ
//!   mọi part (căn theo số ô nhịp), áp dụng từ vị trí của nó; mặc định [`DEFAULT_BPM`].
//! - **Dấu lặp**: xem [`repeats`]. `Song::measures` theo thứ tự phát, `SongNote::measure` trỏ vào đó.
//! - **Cường độ**: `<dynamics>` (ppp..fff), `<sound dynamics>` hoặc thuộc tính `dynamics`
//!   của note (phần trăm của forte = 90/127); mặc định [`DEFAULT_VELOCITY`].
//! - **Ngón**: `<technical><fingering>` 1..5 (bỏ ngón thay thế / ngón khác).
//! - **Pedal**: `<pedal type="start|stop|change|resume|discontinue">`, không có thì
//!   `<sound damper-pedal>`.
//! - **Cảnh báo** (cho màn hình kiểm tra): số ô nhịp lệch giữa các part (OMR bỏ sót ô), ô nhịp
//!   của part piano có tổng trường độ khác số chỉ nhịp (trừ ô lấy đà đầu bài và ô cuối), chỉ
//!   dẫn D.C./D.S. chỉ có dạng chữ. File do Audiveris xuất còn được kiểm thêm (dấu 8va thiếu điểm kết thúc, tay
//!   trái cao hơn tay phải, ô rộng bất thường) — xem [`omr`].

pub(crate) mod dom;
mod file;
mod omr;
pub(crate) mod repeats;

use std::collections::HashMap;
use std::fmt;

use dom::Element;
pub use file::musicxml_text;
use repeats::Marks;

use crate::keyboard::{FIRST_KEY, LAST_KEY};
use crate::midi::{MIN_NOTE_DURATION, assign_hands};
use crate::song::{
    Hand, PedalEvent, Song, SongMeasure, SongNote, SongSource, SongTrack, SongWarning,
    SongWarningKind, TrackHand,
};

/// Tempo khi bản nhạc không ghi (phách đen mỗi phút).
pub const DEFAULT_BPM: f64 = 100.0;
/// Cường độ khi bản nhạc không ghi.
pub const DEFAULT_VELOCITY: f64 = 0.7;
/// Khoảng cách tối đa (phách đen) giữa cuối note trước và đầu note sau để gộp dấu nối.
const TIE_TOLERANCE: f64 = 0.02;
/// Sai lệch (phách đen) cho phép khi so độ dài ô nhịp với số chỉ nhịp.
const DURATION_TOLERANCE: f64 = 0.01;
/// Pedal "change": nhả rồi nhấn lại sau ngần này giây.
const PEDAL_CHANGE_GAP: f64 = 0.02;

#[derive(Debug)]
pub enum MusicXmlError {
    Xml(String),
    NotMusicXml(String),
    Zip(String),
    NoNotes,
}

impl fmt::Display for MusicXmlError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            MusicXmlError::Xml(e) => write!(f, "File MusicXML không hợp lệ: {e}"),
            MusicXmlError::NotMusicXml(root) => {
                write!(f, "Không phải bản nhạc MusicXML (phần tử gốc <{root}>)")
            }
            MusicXmlError::Zip(e) => write!(f, "File .mxl hỏng: {e}"),
            MusicXmlError::NoNotes => write!(f, "Bản nhạc không có note piano nào"),
        }
    }
}

impl std::error::Error for MusicXmlError {}

// ---------------------------------------------------------------------------------------------
// Đọc từng part

#[derive(Clone, Copy, Debug, PartialEq)]
enum Pedal {
    Down,
    Up,
    Change,
}

/// Note thô trong một ô nhịp; vị trí và độ dài tính bằng phách đen từ đầu ô.
#[derive(Clone, Debug)]
struct RawNote {
    offset: f64,
    duration: f64,
    midi: i32,
    staff: u32,
    finger: Option<u8>,
    tie_start: bool,
    tie_stop: bool,
    velocity: Option<f64>,
}

#[derive(Default, Debug)]
struct Measure {
    number: String,
    implicit: bool,
    /// Vị trí xa nhất mà nội dung ô đạt tới (phách đen).
    content: f64,
    /// Theo voice: vị trí kết thúc xa nhất của note/dấu lặng.
    voice_end: Vec<(String, f64)>,
    /// Số chỉ nhịp đổi tại ô này.
    time: Option<(u32, u32)>,
    notes: Vec<RawNote>,
    tempos: Vec<(f64, f64)>,
    dynamics: Vec<(f64, f64)>,
    pedals: Vec<(f64, Pedal)>,
    max_staff: u32,
    marks: Marks,
    /// Chữ trong `<words>` (để phát hiện D.C./D.S. chỉ ghi bằng chữ).
    words: Vec<String>,
    /// Dấu 8va / 8vb (`<octave-shift>`) trong ô, theo thứ tự xuất hiện.
    shifts: Vec<omr::ShiftMark>,
    /// Độ rộng ô trên bản in (thuộc tính `width`, đơn vị tenths).
    width: Option<f64>,
    /// Số thời điểm gõ khác nhau (note / dấu lặng, không tính hợp âm, grace).
    onsets: usize,
}

impl Measure {
    fn end_voice(&mut self, voice: &str, end: f64) {
        match self.voice_end.iter_mut().find(|(v, _)| v == voice) {
            Some((_, e)) => *e = e.max(end),
            None => self.voice_end.push((voice.to_string(), end)),
        }
        self.content = self.content.max(end);
    }

    fn voice_max(&self) -> f64 {
        self.voice_end.iter().map(|&(_, e)| e).fold(0.0, f64::max)
    }
}

struct Part {
    name: String,
    instruments: Vec<String>,
    measures: Vec<Measure>,
    staves: u32,
    note_count: usize,
}

impl Part {
    fn looks_like_piano(&self) -> bool {
        std::iter::once(&self.name)
            .chain(&self.instruments)
            .any(|s| {
                let s = s.to_lowercase();
                ["piano", "klavier", "clavier", "pno", "keyboard"]
                    .iter()
                    .any(|k| s.contains(k))
                    || s.split(|c: char| !c.is_alphanumeric()).any(|w| w == "pf")
            })
    }
}

/// Trường độ của `beat-unit` tính bằng phách đen.
pub(crate) fn unit_quarters(unit: &str) -> Option<f64> {
    Some(match unit {
        "maxima" => 32.0,
        "long" => 16.0,
        "breve" => 8.0,
        "whole" => 4.0,
        "half" => 2.0,
        "quarter" => 1.0,
        "eighth" => 0.5,
        "16th" => 0.25,
        "32nd" => 0.125,
        "64th" => 0.0625,
        "128th" => 0.03125,
        _ => return None,
    })
}

/// Số đầu tiên trong chuỗi ("ca. 60" → 60).
pub(crate) fn leading_number(s: &str) -> Option<f64> {
    let start = s.find(|c: char| c.is_ascii_digit())?;
    let rest = &s[start..];
    let end = rest
        .find(|c: char| !(c.is_ascii_digit() || c == '.'))
        .unwrap_or(rest.len());
    rest[..end].parse().ok()
}

/// Phần trăm forte (thuộc tính `dynamics`) → velocity 0..1.
pub(crate) fn percent_velocity(pct: f64) -> f64 {
    (pct / 100.0 * 90.0 / 127.0).clamp(0.05, 1.0)
}

/// Ký hiệu cường độ → velocity (gần với MuseScore: p = 49/127, f = 96/127).
pub(crate) fn mark_velocity(mark: &str) -> Option<f64> {
    let v: f64 = match mark {
        "pppppp" | "ppppp" | "pppp" => 10.0,
        "ppp" => 16.0,
        "pp" => 33.0,
        "p" => 49.0,
        "mp" => 64.0,
        "mf" => 80.0,
        "f" => 96.0,
        "ff" => 112.0,
        "fff" | "ffff" | "fffff" | "ffffff" => 126.0,
        _ => return None,
    };
    Some(v / 127.0)
}

pub(crate) fn pitch_to_midi(p: &Element) -> Option<i32> {
    let step = match p.child_text("step")?.trim() {
        "C" => 0,
        "D" => 2,
        "E" => 4,
        "F" => 5,
        "G" => 7,
        "A" => 9,
        "B" => 11,
        _ => return None,
    };
    let alter = p.child_num("alter").unwrap_or(0.0).round() as i32;
    let octave = p.child_num("octave")? as i32;
    Some((octave + 1) * 12 + step + alter)
}

pub(crate) fn read_finger(note: &Element) -> Option<u8> {
    note.path(&["notations", "technical", "fingering"])
        .into_iter()
        .filter(|f| f.attr("substitution") != Some("yes") && f.attr("alternate") != Some("yes"))
        .find_map(|f| f.text.trim().parse::<u8>().ok())
        .filter(|f| (1..=5).contains(f))
}

pub(crate) fn read_ties(note: &Element) -> (bool, bool) {
    let mut types: Vec<&str> = note
        .children_named("tie")
        .filter_map(|t| t.attr("type"))
        .collect();
    if types.is_empty() {
        types = note
            .path(&["notations", "tied"])
            .into_iter()
            .filter_map(|t| t.attr("type"))
            .collect();
    }
    let has = |t: &str| types.contains(&t) || types.contains(&"continue");
    (has("start"), has("stop"))
}

pub(crate) fn read_time(time: &Element) -> Option<(u32, u32)> {
    let beats: u32 = time
        .child_text("beats")?
        .split('+')
        .map(|b| b.trim().parse::<u32>().ok())
        .sum::<Option<u32>>()?;
    let beat_type: u32 = time.child_text("beat-type")?.trim().parse().ok()?;
    (beats > 0 && beat_type > 0).then_some((beats, beat_type))
}

/// Thuộc tính của `<sound>` dùng tới.
#[derive(Default)]
struct Sound {
    tempo: Option<f64>,
    velocity: Option<f64>,
    pedal: Option<Pedal>,
}

fn read_sound(s: &Element, marks: &mut Marks) -> Sound {
    read_sound_marks(s, marks);
    Sound {
        tempo: s
            .attr("tempo")
            .and_then(|t| t.trim().parse().ok())
            .filter(|&t: &f64| t > 0.0),
        velocity: s
            .attr("dynamics")
            .and_then(|d| d.trim().parse().ok())
            .map(percent_velocity),
        pedal: s.attr("damper-pedal").and_then(|d| match d.trim() {
            "yes" => Some(Pedal::Down),
            "no" => Some(Pedal::Up),
            n => n
                .parse::<f64>()
                .ok()
                .map(|v| if v >= 50.0 { Pedal::Down } else { Pedal::Up }),
        }),
    }
}

/// Chỉ dẫn nhảy của `<sound>` (dacapo, segno, dalsegno, coda, tocoda, fine) → `marks`.
pub(crate) fn read_sound_marks(s: &Element, marks: &mut Marks) {
    let id = |key: &str| s.attr(key).map(|v| v.trim().to_string());
    if s.attr("dacapo") == Some("yes") {
        marks.dacapo = true;
    }
    if let Some(v) = id("segno") {
        marks.segno = Some(v);
    }
    if let Some(v) = id("dalsegno") {
        marks.dalsegno = Some(v);
    }
    if let Some(v) = id("coda") {
        marks.coda = Some(v);
    }
    if let Some(v) = id("tocoda") {
        marks.tocoda = Some(v);
    }
    if s.attr("fine").is_some() {
        marks.fine = true;
    }
}

fn read_direction(dir: &Element, pos: f64, out: &mut Measure) {
    let (mut tempo, mut velocity, mut pedal) = (None, None, None);
    for dt in dir.children_named("direction-type") {
        for c in &dt.children {
            match c.name.as_str() {
                "metronome" => {
                    let units: Vec<&Element> = c.children_named("beat-unit").collect();
                    if let ([unit], Some(pm)) = (units.as_slice(), c.child_text("per-minute")) {
                        let dots = c.children_named("beat-unit-dot").count() as i32;
                        if let (Some(q), Some(pm)) =
                            (unit_quarters(unit.text.trim()), leading_number(pm))
                        {
                            let bpm = pm * q * (2.0 - 0.5f64.powi(dots));
                            if bpm > 0.0 {
                                tempo = Some(bpm);
                            }
                        }
                    }
                }
                "dynamics" => {
                    if let Some(v) = c.children.iter().find_map(|m| mark_velocity(&m.name)) {
                        velocity = Some(v);
                    }
                }
                "pedal" => {
                    pedal = match c.attr("type") {
                        Some("start" | "resume") => Some(Pedal::Down),
                        Some("stop" | "discontinue") => Some(Pedal::Up),
                        Some("change") => Some(Pedal::Change),
                        _ => pedal,
                    }
                }
                "words" => out.words.push(c.text.clone()),
                _ => {}
            }
        }
    }
    if let Some(s) = dir.child("sound") {
        let s = read_sound(s, &mut out.marks);
        tempo = s.tempo.or(tempo);
        velocity = s.velocity.or(velocity);
        pedal = pedal.or(s.pedal);
    }
    if let Some(t) = tempo {
        out.tempos.push((pos, t));
    }
    if let Some(v) = velocity {
        out.dynamics.push((pos, v));
    }
    if let Some(p) = pedal {
        out.pedals.push((pos, p));
    }
}

pub(crate) fn read_barline(b: &Element, marks: &mut Marks) {
    if let Some(r) = b.child("repeat") {
        match r.attr("direction") {
            Some("forward") => marks.forward = true,
            Some("backward") => {
                marks.backward = Some(r.attr("times").and_then(|t| t.trim().parse().ok()));
            }
            _ => {}
        }
    }
    if let Some(e) = b.child("ending") {
        match e.attr("type") {
            Some("start") => {
                let numbers: Vec<u32> = e
                    .attr("number")
                    .unwrap_or("")
                    .split(|c: char| !c.is_ascii_digit())
                    .filter_map(|n| n.parse().ok())
                    .collect();
                marks.ending_start = Some(if numbers.is_empty() { vec![1] } else { numbers });
            }
            Some("stop" | "discontinue") => marks.ending_stop = true,
            _ => {}
        }
    }
}

fn read_measure(m: &Element, divisions: &mut f64) -> Measure {
    let mut out = Measure {
        number: m.attr("number").unwrap_or("").to_string(),
        implicit: m.attr("implicit") == Some("yes"),
        max_staff: 1,
        width: m
            .attr("width")
            .and_then(|w| w.trim().parse().ok())
            .filter(|&w: &f64| w > 0.0),
        ..Default::default()
    };
    let (mut cursor, mut last_start) = (0.0f64, 0.0f64);
    let mut onsets: Vec<f64> = Vec::new();
    for c in &m.children {
        let dur = || c.child_num("duration").unwrap_or(0.0).max(0.0) / *divisions;
        match c.name.as_str() {
            "attributes" => {
                if let Some(d) = c.child_num("divisions").filter(|&d| d > 0.0) {
                    *divisions = d;
                }
                if let Some(t) = c.child("time").and_then(read_time) {
                    out.time = Some(t);
                }
                if let Some(s) = c.child_num("staves") {
                    out.max_staff = out.max_staff.max(s as u32);
                }
            }
            "note" => {
                if c.has("grace") {
                    continue;
                }
                let d = dur();
                let start = if c.has("chord") {
                    last_start
                } else {
                    last_start = cursor;
                    cursor += d;
                    onsets.push(last_start);
                    last_start
                };
                out.end_voice(c.child_text("voice").unwrap_or("1"), start + d);
                let staff = c.child_num("staff").map_or(1, |s| s.max(1.0) as u32);
                out.max_staff = out.max_staff.max(staff);
                if c.has("cue") || c.has("rest") {
                    continue;
                }
                let Some(midi) = c.child("pitch").and_then(pitch_to_midi) else {
                    continue;
                };
                let (tie_start, tie_stop) = read_ties(c);
                out.notes.push(RawNote {
                    offset: start,
                    duration: d,
                    midi,
                    staff,
                    finger: read_finger(c),
                    tie_start,
                    tie_stop,
                    velocity: c
                        .attr("dynamics")
                        .and_then(|v| v.trim().parse().ok())
                        .map(percent_velocity),
                });
            }
            "backup" => cursor = (cursor - dur()).max(0.0),
            "forward" => {
                cursor += dur();
                out.end_voice(c.child_text("voice").unwrap_or("1"), cursor);
            }
            "direction" => {
                let offset = c.child_num("offset").unwrap_or(0.0) / *divisions;
                read_direction(c, (cursor + offset).max(0.0), &mut out);
                out.shifts
                    .extend(omr::read_octave_shifts(c, (cursor + offset).max(0.0)));
            }
            "sound" => {
                let s = read_sound(c, &mut out.marks);
                if let Some(t) = s.tempo {
                    out.tempos.push((cursor, t));
                }
                if let Some(v) = s.velocity {
                    out.dynamics.push((cursor, v));
                }
                if let Some(p) = s.pedal {
                    out.pedals.push((cursor, p));
                }
            }
            "barline" => read_barline(c, &mut out.marks),
            _ => {}
        }
    }
    onsets.sort_by(f64::total_cmp);
    onsets.dedup_by(|a, b| (*a - *b).abs() < 1e-6);
    out.onsets = onsets.len();
    out
}

/// Đổi `score-timewise` thành cấu trúc `score-partwise` tương đương.
pub(crate) fn timewise_to_partwise(root: &Element) -> Element {
    let mut parts: Vec<Element> = Vec::new();
    for m in root.children_named("measure") {
        for p in m.children_named("part") {
            let id = p.attr("id").unwrap_or("");
            let idx = match parts.iter().position(|x| x.attr("id") == Some(id)) {
                Some(i) => i,
                None => {
                    parts.push(Element {
                        name: "part".into(),
                        attrs: vec![("id".into(), id.into())],
                        ..Default::default()
                    });
                    parts.len() - 1
                }
            };
            parts[idx].children.push(Element {
                name: "measure".into(),
                attrs: m.attrs.clone(),
                children: p.children.clone(),
                text: String::new(),
            });
        }
    }
    let mut children: Vec<Element> = root
        .children
        .iter()
        .filter(|c| c.name != "measure")
        .cloned()
        .collect();
    children.extend(parts);
    Element {
        name: "score-partwise".into(),
        attrs: root.attrs.clone(),
        children,
        text: String::new(),
    }
}

/// `divisions` dùng cho phần đầu part khi part không ghi (Audiveris có khi chỉ ghi ở part đầu):
/// suy từ `<type>`/`<duration>` của các note đơn giản (không chấm dôi, không liên ba) trước
/// `<divisions>` đầu tiên; không suy được thì lấy `divisions` đầu tiên của cả bản nhạc.
pub(crate) fn initial_divisions(part: &Element, score_default: f64) -> f64 {
    let mut votes: Vec<(f64, usize)> = Vec::new();
    'outer: for m in part.children_named("measure") {
        for c in &m.children {
            if c.name == "attributes" && c.has("divisions") {
                break 'outer;
            }
            if c.name != "note" || c.has("dot") || c.has("time-modification") || c.has("grace") {
                continue;
            }
            let (Some(q), Some(d)) = (
                c.child_text("type").and_then(unit_quarters),
                c.child_num("duration").filter(|&d| d > 0.0),
            ) else {
                continue;
            };
            let div = d / q;
            match votes.iter_mut().find(|(v, _)| (v - div).abs() < 1e-9) {
                Some((_, n)) => *n += 1,
                None => votes.push((div, 1)),
            }
        }
    }
    votes
        .into_iter()
        .max_by_key(|&(_, n)| n)
        .map_or(score_default, |(d, _)| d)
}

fn read_parts(root: &Element) -> Vec<Part> {
    let list: Vec<&Element> = root.path(&["part-list", "score-part"]);
    let mut all_divisions = Vec::new();
    for p in root.children_named("part") {
        for m in p.children_named("measure") {
            all_divisions.extend(
                m.children_named("attributes")
                    .filter_map(|a| a.child_num("divisions")),
            );
        }
    }
    let score_divisions = all_divisions.into_iter().find(|&d| d > 0.0).unwrap_or(1.0);
    root.children_named("part")
        .enumerate()
        .map(|(i, p)| {
            let info = p
                .attr("id")
                .and_then(|id| list.iter().find(|s| s.attr("id") == Some(id)));
            let name = info
                .and_then(|s| s.child_text("part-name"))
                .filter(|n| !n.is_empty())
                .map_or_else(|| format!("Part {}", i + 1), str::to_string);
            let instruments = info.map_or_else(Vec::new, |s| {
                let mut v: Vec<String> = s
                    .path(&["score-instrument", "instrument-name"])
                    .into_iter()
                    .map(|e| e.text.clone())
                    .collect();
                if let Some(a) = s.child_text("part-abbreviation") {
                    v.push(a.to_string());
                }
                v
            });
            let mut divisions = initial_divisions(p, score_divisions);
            let measures: Vec<Measure> = p
                .children_named("measure")
                .map(|m| read_measure(m, &mut divisions))
                .collect();
            let staves = measures.iter().map(|m| m.max_staff).max().unwrap_or(1);
            let note_count = measures.iter().map(|m| m.notes.len()).sum();
            Part {
                name,
                instruments,
                measures,
                staves,
                note_count,
            }
        })
        .collect()
}

// ---------------------------------------------------------------------------------------------
// Ghép thành Song

/// Chọn part lấy note. Trả về (các part, cảnh báo nếu không có part piano 2 khuông).
fn select_parts(parts: &[Part]) -> (Vec<usize>, Option<SongWarning>) {
    let with_notes = || (0..parts.len()).filter(|&i| parts[i].note_count > 0);
    let two_staff: Vec<usize> = with_notes().filter(|&i| parts[i].staves >= 2).collect();
    if !two_staff.is_empty() {
        let piano: Vec<usize> = two_staff
            .iter()
            .copied()
            .filter(|&i| parts[i].looks_like_piano())
            .collect();
        let pool = if piano.is_empty() { two_staff } else { piano };
        let best = pool
            .iter()
            .copied()
            .max_by_key(|&i| (parts[i].note_count, std::cmp::Reverse(i)))
            .expect("pool không rỗng");
        return (vec![best], None);
    }
    let named: Vec<usize> = with_notes()
        .filter(|&i| parts[i].looks_like_piano())
        .collect();
    let warn = |message: String, part: Option<String>| SongWarning {
        kind: SongWarningKind::NoPianoPart,
        message,
        score_index: None,
        part,
    };
    if !named.is_empty() {
        let names: Vec<&str> = named.iter().map(|&i| parts[i].name.as_str()).collect();
        let w = warn(
            format!(
                "Không có part piano 2 khuông; dùng part {} và đoán tay theo cao độ",
                names.join(", ")
            ),
            Some(names.join(", ")),
        );
        return (named, Some(w));
    }
    let all: Vec<usize> = with_notes().collect();
    let w = warn(
        "Không tìm thấy part piano; đã gộp mọi part và đoán tay theo cao độ".into(),
        None,
    );
    (all, Some(w))
}

/// Quy đổi vị trí (phách đen, theo thứ tự phát) → giây.
struct TempoLine {
    /// (vị trí, giây tại vị trí, bpm từ đó trở đi), vị trí tăng dần.
    points: Vec<(f64, f64, f64)>,
}

impl TempoLine {
    fn new(changes: &[(f64, f64)]) -> Self {
        let mut points: Vec<(f64, f64, f64)> = vec![(0.0, 0.0, DEFAULT_BPM)];
        for &(q, bpm) in changes {
            let last = *points.last().expect("luôn có mốc 0");
            if q <= last.0 + 1e-9 {
                points.last_mut().expect("luôn có mốc 0").2 = bpm;
            } else {
                let sec = last.1 + (q - last.0) * 60.0 / last.2;
                points.push((q, sec, bpm));
            }
        }
        Self { points }
    }

    fn seconds(&self, q: f64) -> f64 {
        let i = self.points.partition_point(|p| p.0 <= q).max(1) - 1;
        let (q0, s0, bpm) = self.points[i];
        s0 + (q - q0) * 60.0 / bpm
    }
}

fn fmt_beats(x: f64) -> String {
    let s = format!("{x:.3}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

fn measure_count_warnings(parts: &[Part]) -> Vec<SongWarning> {
    let Some(longest) =
        (0..parts.len()).max_by_key(|&i| (parts[i].measures.len(), std::cmp::Reverse(i)))
    else {
        return Vec::new();
    };
    let max = parts[longest].measures.len();
    parts
        .iter()
        .filter(|p| p.measures.len() < max)
        .map(|p| {
            let missing: Vec<&str> = parts[longest]
                .measures
                .iter()
                .map(|m| m.number.as_str())
                .filter(|n| !n.is_empty() && !p.measures.iter().any(|x| x.number == *n))
                .collect();
            let detail = if missing.is_empty() || missing.len() > 12 {
                String::new()
            } else {
                format!(" (thiếu ô số {})", missing.join(", "))
            };
            SongWarning {
                kind: SongWarningKind::MeasureCount,
                message: format!(
                    "Part {} có {} ô nhịp, ít hơn part {} ({} ô nhịp){detail}: OMR có thể đã bỏ sót ô nhịp",
                    p.name,
                    p.measures.len(),
                    parts[longest].name,
                    max
                ),
                score_index: None,
                part: Some(p.name.clone()),
            }
        })
        .collect()
}

/// Số chỉ nhịp có hiệu lực ở từng ô của part. Trước lần ghi đầu tiên trong part thì dùng
/// `default` (số chỉ nhịp đầu tiên của cả bản nhạc; Audiveris có khi chỉ ghi ở part đầu).
fn time_signatures(part: &Part, default: (u32, u32)) -> Vec<(u32, u32)> {
    let mut cur = default;
    part.measures
        .iter()
        .map(|m| {
            if let Some(t) = m.time {
                cur = t;
            }
            cur
        })
        .collect()
}

fn measure_duration_warnings(part: &Part, times: &[(u32, u32)]) -> Vec<SongWarning> {
    let n = part.measures.len();
    let mut out = Vec::new();
    for (s, m) in part.measures.iter().enumerate() {
        let (beats, beat_type) = times[s];
        let nominal = f64::from(beats) * 4.0 / f64::from(beat_type);
        let actual = m.voice_max();
        let pickup = s == 0 && actual < nominal;
        if s + 1 == n || m.implicit || pickup || (actual - nominal).abs() <= DURATION_TOLERANCE {
            continue;
        }
        let label = if m.number.is_empty() {
            (s + 1).to_string()
        } else {
            m.number.clone()
        };
        out.push(SongWarning {
            kind: SongWarningKind::MeasureDuration,
            message: format!(
                "Ô nhịp {label} ({}): tổng trường độ {} phách đen, nhịp {beats}/{beat_type} cần {}",
                part.name,
                fmt_beats(actual),
                fmt_beats(nominal)
            ),
            score_index: Some(s as u32),
            part: Some(part.name.clone()),
        });
    }
    out
}

/// Chỉ dẫn nhảy chỉ ghi bằng chữ (không có `<sound>` tương ứng) thì không áp dụng được.
fn text_jump_warning(parts: &[Part], master: &Part) -> Option<SongWarning> {
    let has_sound_jump = master
        .measures
        .iter()
        .any(|m| m.marks.dacapo || m.marks.dalsegno.is_some() || m.marks.tocoda.is_some());
    if has_sound_jump {
        return None;
    }
    let (s, word) = parts.iter().find_map(|p| {
        p.measures.iter().enumerate().find_map(|(s, m)| {
            m.words.iter().find_map(|w| {
                let lower = w.to_lowercase();
                let jump = [
                    "d.c.",
                    "d. c.",
                    "da capo",
                    "d.s.",
                    "d. s.",
                    "dal segno",
                    "to coda",
                ]
                .iter()
                .any(|k| lower.contains(k));
                jump.then(|| (s, w.clone()))
            })
        })
    })?;
    Some(SongWarning {
        kind: SongWarningKind::Other,
        message: format!(
            "Chỉ dẫn \"{word}\" chỉ có dạng chữ, app chưa áp dụng (phát thẳng không nhảy)"
        ),
        score_index: Some(s as u32),
        part: None,
    })
}

/// Một note trên trục phát (phách đen), trước khi gộp dấu nối và đổi sang giây.
#[derive(Clone)]
struct PlayNote {
    part: usize,
    staff: u32,
    midi: i32,
    start: f64,
    end: f64,
    velocity: f64,
    finger: Option<u8>,
    tie_start: bool,
    tie_stop: bool,
    measure: u32,
}

fn merge_ties(mut notes: Vec<PlayNote>) -> Vec<PlayNote> {
    notes.sort_by(|a, b| a.start.total_cmp(&b.start).then(a.midi.cmp(&b.midi)));
    let mut out: Vec<PlayNote> = Vec::with_capacity(notes.len());
    let mut open: HashMap<(usize, i32), usize> = HashMap::new();
    for n in notes {
        let key = (n.part, n.midi);
        if n.tie_stop
            && let Some(&j) = open.get(&key)
            && (out[j].end - n.start).abs() <= TIE_TOLERANCE
        {
            out[j].end = out[j].end.max(n.end);
            if out[j].finger.is_none() {
                out[j].finger = n.finger;
            }
            if !n.tie_start {
                open.remove(&key);
            }
            continue;
        }
        if n.tie_start {
            open.insert(key, out.len());
        } else {
            open.remove(&key);
        }
        out.push(n);
    }
    out
}

/// Bỏ đuôi file MusicXML khỏi tên (khi người gọi truyền tên file).
pub(crate) fn strip_extension(name: &str) -> &str {
    let lower = name.to_ascii_lowercase();
    [".mxl", ".musicxml", ".xml"]
        .iter()
        .find(|ext| lower.ends_with(*ext) && lower.len() > ext.len())
        .map_or(name, |ext| &name[..name.len() - ext.len()])
}

/// Đọc chuỗi MusicXML thành bản nhạc. `name` dùng khi bản nhạc không ghi tên.
pub fn parse_musicxml(xml: &str, name: &str) -> Result<Song, MusicXmlError> {
    let root = dom::parse(xml).map_err(MusicXmlError::Xml)?;
    let root = match root.name.as_str() {
        "score-partwise" => root,
        "score-timewise" => timewise_to_partwise(&root),
        other => return Err(MusicXmlError::NotMusicXml(other.to_string())),
    };
    let mut parts = read_parts(&root);
    let mut warnings = Vec::new();
    let from_omr = omr::is_audiveris(&root);

    let (selected, no_piano) = select_parts(&parts);
    if selected.is_empty() {
        return Err(MusicXmlError::NoNotes);
    }
    warnings.extend(no_piano);
    warnings.extend(measure_count_warnings(&parts));
    if from_omr {
        for &p in &selected {
            warnings.extend(omr::open_octave_shifts(&mut parts[p]));
        }
    }
    let parts = parts;

    // Part chính (nhiều ô nhịp nhất trong các part được chọn) quyết định cấu trúc ô nhịp.
    let master_idx = *selected
        .iter()
        .max_by_key(|&&i| (parts[i].measures.len(), std::cmp::Reverse(i)))
        .expect("có part được chọn");
    let master = &parts[master_idx];
    let default_time = parts
        .iter()
        .find_map(|p| p.measures.iter().find_map(|m| m.time))
        .unwrap_or((4, 4));
    let times = time_signatures(master, default_time);
    for &p in &selected {
        let t = time_signatures(&parts[p], default_time);
        warnings.extend(measure_duration_warnings(&parts[p], &t));
        if from_omr {
            warnings.extend(omr::hand_crossing_warnings(&parts[p]));
            warnings.extend(omr::measure_width_warnings(&parts[p]));
            warnings.extend(omr::chord_span_warnings(&parts[p]));
        }
    }
    warnings.extend(text_jump_warning(&parts, master));

    // Thứ tự phát.
    let marks: Vec<Marks> = master.measures.iter().map(|m| m.marks.clone()).collect();
    let expansion = repeats::expand(&marks);
    for (message, s) in expansion.problems {
        warnings.push(SongWarning {
            kind: SongWarningKind::Other,
            message,
            score_index: s.map(|s| s as u32),
            part: None,
        });
    }
    let order = expansion.order;

    // Độ dài từng ô (phách đen): nội dung dài nhất trong các part được chọn; ô trống theo số chỉ nhịp.
    let lengths: Vec<f64> = (0..master.measures.len())
        .map(|s| {
            let content = selected
                .iter()
                .filter_map(|&p| parts[p].measures.get(s))
                .map(|m| m.content)
                .fold(0.0, f64::max);
            if content > 1e-9 {
                content
            } else {
                let (b, bt) = times[s];
                f64::from(b) * 4.0 / f64::from(bt)
            }
        })
        .collect();

    // Tempo (theo vị trí trong bản nhạc) từ mọi part, căn vào ô của part chính theo nhãn số ô.
    let mut by_label: HashMap<&str, usize> = HashMap::new();
    for (s, m) in master.measures.iter().enumerate() {
        by_label.entry(m.number.as_str()).or_insert(s);
    }
    let mut tempos: Vec<(usize, f64, f64)> = Vec::new();
    for (pi, p) in parts.iter().enumerate() {
        for (s, m) in p.measures.iter().enumerate() {
            let target = if pi == master_idx {
                Some(s)
            } else {
                by_label
                    .get(m.number.as_str())
                    .copied()
                    .or((s < lengths.len()).then_some(s))
            };
            if let Some(t) = target {
                tempos.extend(m.tempos.iter().map(|&(off, bpm)| (t, off, bpm)));
            }
        }
    }
    tempos.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.total_cmp(&b.1)));
    let tempo_before = |s: usize| {
        let i = tempos.partition_point(|&(ts, off, _)| ts < s || (ts == s && off <= 1e-9));
        if i == 0 { DEFAULT_BPM } else { tempos[i - 1].2 }
    };

    // Cường độ theo từng part (vị trí trong bản nhạc).
    let dynamics: HashMap<usize, Vec<(usize, f64, f64)>> = selected
        .iter()
        .map(|&p| {
            let v = parts[p]
                .measures
                .iter()
                .enumerate()
                .flat_map(|(s, m)| m.dynamics.iter().map(move |&(off, vel)| (s, off, vel)))
                .collect();
            (p, v)
        })
        .collect();
    let velocity_at = |p: usize, s: usize, off: f64| {
        let v = &dynamics[&p];
        let i = v.partition_point(|&(ds, doff, _)| ds < s || (ds == s && doff <= off + 1e-9));
        if i == 0 { DEFAULT_VELOCITY } else { v[i - 1].2 }
    };

    // Trục phát.
    let mut starts = Vec::with_capacity(order.len());
    let mut tempo_changes: Vec<(f64, f64)> = Vec::new();
    let mut pos = 0.0;
    for &s in &order {
        starts.push(pos);
        tempo_changes.push((pos, tempo_before(s)));
        tempo_changes.extend(
            tempos
                .iter()
                .filter(|&&(ts, off, _)| ts == s && off > 1e-9 && off < lengths[s])
                .map(|&(_, off, bpm)| (pos + off, bpm)),
        );
        pos += lengths[s];
    }
    let line = TempoLine::new(&tempo_changes);

    let mut play = Vec::new();
    let mut raw_pedal: Vec<(f64, Pedal)> = Vec::new();
    for (k, &s) in order.iter().enumerate() {
        for &p in &selected {
            let Some(m) = parts[p].measures.get(s) else {
                continue;
            };
            for n in &m.notes {
                let start = starts[k] + n.offset;
                play.push(PlayNote {
                    part: p,
                    staff: n.staff,
                    midi: n.midi,
                    start,
                    end: start + n.duration,
                    velocity: n.velocity.unwrap_or_else(|| velocity_at(p, s, n.offset)),
                    finger: n.finger,
                    tie_start: n.tie_start,
                    tie_stop: n.tie_stop,
                    measure: k as u32,
                });
            }
            raw_pedal.extend(
                m.pedals
                    .iter()
                    .map(|&(off, ped)| (line.seconds(starts[k] + off), ped)),
            );
        }
    }
    let play: Vec<PlayNote> = merge_ties(play)
        .into_iter()
        .filter(|n| (i32::from(FIRST_KEY)..=i32::from(LAST_KEY)).contains(&n.midi))
        .collect();
    if play.is_empty() {
        return Err(MusicXmlError::NoNotes);
    }

    let mut notes: Vec<SongNote> = play
        .iter()
        .map(|n| {
            let start = line.seconds(n.start);
            let end = line.seconds(n.end).max(start + MIN_NOTE_DURATION);
            let hand = if parts[n.part].staves >= 2 && n.staff >= 2 {
                Hand::L
            } else {
                Hand::R
            };
            SongNote {
                midi: n.midi as u8,
                start,
                end,
                velocity: n.velocity,
                hand,
                track: n.part as u32,
                finger: n.finger,
                measure: Some(n.measure),
            }
        })
        .collect();
    notes.sort_by(|a, b| {
        a.start
            .total_cmp(&b.start)
            .then(a.midi.cmp(&b.midi))
            .then(a.track.cmp(&b.track))
    });

    // Part 1 khuông: đoán tay như MIDI.
    let units: Vec<(Option<&str>, Vec<usize>)> = selected
        .iter()
        .filter(|&&p| parts[p].staves < 2)
        .map(|&p| {
            let idx = (0..notes.len())
                .filter(|&i| notes[i].track == p as u32)
                .collect();
            (Some(parts[p].name.as_str()), idx)
        })
        .filter(|(_, idx): &(_, Vec<usize>)| !idx.is_empty())
        .collect();
    let split = if units.is_empty() {
        Vec::new()
    } else {
        assign_hands(&mut notes, &units)
    };

    let mut tracks = Vec::new();
    for &p in &selected {
        let mine: Vec<&SongNote> = notes.iter().filter(|n| n.track == p as u32).collect();
        let Some(first) = mine.first() else { continue };
        let was_split = units
            .iter()
            .zip(&split)
            .any(|((_, idx), &s)| s && idx.first().is_some_and(|&i| notes[i].track == p as u32));
        let hand = if parts[p].staves >= 2 || was_split || mine.iter().any(|n| n.hand != first.hand)
        {
            TrackHand::Both
        } else {
            TrackHand::from(first.hand)
        };
        tracks.push(SongTrack {
            index: p as u32,
            name: parts[p].name.clone(),
            note_count: mine.len() as u32,
            hand,
        });
    }

    // Pedal: sắp theo thời gian, "change" = nhả rồi nhấn lại, bỏ sự kiện không đổi trạng thái.
    raw_pedal.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut pedal: Vec<PedalEvent> = Vec::new();
    let mut down = false;
    let mut push = |time: f64, d: bool, pedal: &mut Vec<PedalEvent>| {
        if d != down {
            down = d;
            pedal.push(PedalEvent { time, down: d });
        }
    };
    for (t, p) in raw_pedal {
        match p {
            Pedal::Down => push(t, true, &mut pedal),
            Pedal::Up => push(t, false, &mut pedal),
            Pedal::Change => {
                push(t, false, &mut pedal);
                push(t + PEDAL_CHANGE_GAP, true, &mut pedal);
            }
        }
    }

    let measures: Vec<SongMeasure> = order
        .iter()
        .enumerate()
        .map(|(k, &s)| {
            let m = &master.measures[s];
            let (beats, beat_type) = times[s];
            SongMeasure {
                index: k as u32,
                score_index: s as u32,
                number: m.number.clone(),
                start: line.seconds(starts[k]),
                end: line.seconds(starts[k] + lengths[s]),
                beats,
                beat_type,
            }
        })
        .collect();

    let title = |path: &[&str]| {
        root.path(path)
            .first()
            .map(|e| e.text.trim().to_string())
            .filter(|t| !t.is_empty())
    };
    let song_name = title(&["work", "work-title"])
        .or_else(|| title(&["movement-title"]))
        .unwrap_or_else(|| strip_extension(name).to_string());

    let duration = notes.iter().map(|n| n.end).fold(0.0, f64::max);
    let lo = notes.iter().map(|n| n.midi).min().unwrap_or(FIRST_KEY);
    let hi = notes.iter().map(|n| n.midi).max().unwrap_or(LAST_KEY);
    Ok(Song {
        name: song_name,
        duration,
        notes,
        pedal,
        tracks,
        range: (lo, hi),
        source: Some(SongSource::Musicxml),
        measures: Some(measures),
        warnings: Some(warnings),
    })
}

/// Đọc bytes của file `.mxl` (zip) hoặc `.musicxml`/`.xml` thành bản nhạc.
pub fn parse_musicxml_bytes(bytes: &[u8], name: &str) -> Result<Song, MusicXmlError> {
    parse_musicxml(&musicxml_text(bytes)?, name)
}

#[cfg(test)]
mod tests;
