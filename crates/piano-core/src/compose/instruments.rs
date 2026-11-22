//! Nhạc cụ: program General MIDI ↔ khoá thư viện âm thanh (`InstrumentId` trong types.ts),
//! đoán nhạc cụ theo tên, khoá mặc định, gán kênh MIDI.

use super::model::{Clef, Composition};
use crate::notation::engrave::StaffClef;

/// Kênh trống General MIDI (kênh 10).
pub const DRUM_CHANNEL: u8 = 9;

/// Program General MIDI mặc định của một nhạc cụ.
pub fn default_program(instrument: &str) -> u8 {
    match instrument {
        "voice" => 53,
        "choir" => 52,
        "strings" => 48,
        "violin" => 40,
        "cello" => 42,
        "flute" => 73,
        "clarinet" => 71,
        "trumpet" => 56,
        "guitar" => 24,
        "bass" => 33,
        _ => 0,
    }
}

/// Nhạc cụ gần nhất cho một program General MIDI (0..127).
pub fn instrument_from_program(program: u8) -> &'static str {
    match program {
        0..=15 => "piano",
        16..=23 => "strings",
        24..=31 => "guitar",
        32..=39 => "bass",
        40 | 41 => "violin",
        42 => "cello",
        43 => "bass",
        44..=51 => "strings",
        52 => "choir",
        53 | 54 => "voice",
        55 => "strings",
        56..=63 => "trumpet",
        64..=71 => "clarinet",
        72..=79 => "flute",
        80..=87 => "flute",
        88..=103 => "strings",
        104..=111 => "guitar",
        _ => "piano",
    }
}

/// Đoán nhạc cụ từ tên part / track (không phân biệt hoa thường). `None` nếu không rõ.
pub fn instrument_from_name(name: &str) -> Option<&'static str> {
    let s = name.to_lowercase();
    let has = |keys: &[&str]| keys.iter().any(|k| s.contains(k));
    let words: Vec<&str> = s
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    let word = |keys: &[&str]| words.iter().any(|w| keys.contains(w));
    if has(&[
        "drum",
        "percussion",
        "kit",
        "trống",
        "batterie",
        "schlagzeug",
    ]) {
        return Some("drums");
    }
    if has(&["piano", "klavier", "clavier", "keyboard", "pno"]) || word(&["pf", "kbd"]) {
        return Some("piano");
    }
    if has(&["clarinet", "klarinette", "sax", "oboe", "bassoon", "fagott"]) {
        return Some("clarinet");
    }
    if has(&["flute", "flöte", "piccolo", "recorder", "sáo", "flauta"]) {
        return Some("flute");
    }
    if has(&[
        "trumpet", "trompete", "horn", "trombone", "tuba", "cornet", "kèn",
    ]) {
        return Some("trumpet");
    }
    if has(&["violin", "viola", "fiddle", "violon"]) {
        return Some("violin");
    }
    if has(&["cello", "violoncell"]) {
        return Some("cello");
    }
    if has(&[
        "contrabass",
        "double bass",
        "bass guitar",
        "electric bass",
        "e-bass",
    ]) {
        return Some("bass");
    }
    if has(&["guitar", "gitarre", "guitare", "ukulele"]) {
        return Some("guitar");
    }
    if has(&["choir", "chorus", "hợp xướng", "coro", "chor"]) || word(&["satb"]) {
        return Some("choir");
    }
    if has(&[
        "voice", "vocal", "vox", "soprano", "mezzo", "alto", "tenor", "baritone", "giọng", "hát",
        "singer", "melody",
    ]) {
        return Some("voice");
    }
    if word(&["bass", "bajo"]) {
        return Some("bass");
    }
    if has(&["string", "ensemble", "dây"]) {
        return Some("strings");
    }
    None
}

/// Khoá khuông 1 cho bè 1 khuông: theo `clef` nếu có, không thì theo nhạc cụ / cao độ trung bình.
pub fn staff_clef(clef: Option<Clef>, instrument: &str, avg_midi: Option<f64>) -> StaffClef {
    match clef {
        Some(Clef::Treble) => return StaffClef::Treble,
        Some(Clef::Bass) => return StaffClef::Bass,
        Some(Clef::Treble8vb) => return StaffClef::Treble8vb,
        Some(Clef::Percussion) => return StaffClef::Percussion,
        None => {}
    }
    match instrument {
        "drums" => StaffClef::Percussion,
        "bass" | "cello" => StaffClef::Bass,
        "guitar" => StaffClef::Treble8vb,
        _ => match avg_midi {
            Some(a) if a < 55.0 => StaffClef::Bass,
            _ => StaffClef::Treble,
        },
    }
}

/// Kênh MIDI (0..15) của từng bè: trống = 9; bè khác lần lượt 0, 1, … bỏ qua 9 (quá 15 bè thì
/// quay vòng).
pub fn assign_channels(c: &Composition) -> Vec<u8> {
    let mut next = 0u8;
    c.parts
        .iter()
        .map(|p| {
            if p.is_drums() {
                DRUM_CHANNEL
            } else {
                let ch = next;
                next = (next + 1) % 16;
                if next == DRUM_CHANNEL {
                    next += 1;
                }
                ch
            }
        })
        .collect()
}

/// Program của bè (theo `program`, không có thì mặc định của nhạc cụ).
pub fn part_program(p: &super::model::Part) -> u8 {
    p.program
        .map(|x| x.clamp(0, 127) as u8)
        .unwrap_or_else(|| default_program(&p.instrument))
}

/// Tên hiển thị mặc định của nhạc cụ (tiếng Việt, như `INSTRUMENTS` bên TS).
pub fn display_name(instrument: &str) -> &'static str {
    match instrument {
        "piano" => "Piano",
        "voice" => "Giọng hát",
        "choir" => "Hợp xướng",
        "strings" => "Dàn dây",
        "violin" => "Violin",
        "cello" => "Cello",
        "flute" => "Sáo",
        "clarinet" => "Clarinet",
        "trumpet" => "Kèn trumpet",
        "guitar" => "Guitar",
        "bass" => "Bass",
        "drums" => "Trống",
        _ => "Bè",
    }
}

/// Khoá mặc định của nhạc cụ (như `INSTRUMENTS` bên TS); `None` = theo cao độ trung bình.
pub fn default_clef(instrument: &str) -> Option<Clef> {
    match instrument {
        "cello" | "bass" => Some(Clef::Bass),
        "guitar" => Some(Clef::Treble8vb),
        "drums" => Some(Clef::Percussion),
        "piano" | "voice" | "violin" | "flute" | "clarinet" | "trumpet" => Some(Clef::Treble),
        _ => None,
    }
}

/// Dịch giọng mặc định (nửa cung khuông ghi cao hơn tiếng thật), như `INSTRUMENTS` bên TS.
pub fn default_transpose(instrument: &str) -> Option<i32> {
    match instrument {
        "clarinet" | "trumpet" => Some(2),
        "guitar" => Some(12),
        _ => None,
    }
}

/// [`StaffClef`] → [`Clef`].
pub fn clef_of(c: StaffClef) -> Clef {
    match c {
        StaffClef::Treble => Clef::Treble,
        StaffClef::Bass => Clef::Bass,
        StaffClef::Treble8vb => Clef::Treble8vb,
        StaffClef::Percussion => Clef::Percussion,
    }
}
