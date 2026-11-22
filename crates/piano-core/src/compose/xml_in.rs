//! MusicXML (`.mxl` / `.musicxml` / `.xml`) → bài sáng tác, đọc **mọi part**.
//!
//! - Dùng lại [`crate::musicxml`] (cây DOM, giải nén `.mxl`, đọc cao độ / ngón / dấu nối / nhịp)
//!   nhưng là đường đọc riêng — `parse_musicxml` (chỉ lấy part piano, mở dấu lặp) không đổi.
//! - **Giữ dấu lặp, không trải ra**: ô nhịp và nốt giữ đúng thứ tự viết; dấu lặp, khung volta,
//!   segno / coda, D.C. / D.S. / To Coda / Fine (`<barline>`, `<sound>`, đọc bằng chính hàm của
//!   `parse_musicxml`) thành `bars` ([`import_bars`]) — khi phát trải ra như `parse_musicxml`. Chữ
//!   của chỉ dẫn nhảy có `<sound>` không thành chú thích chữ; chỉ dẫn chỉ có chữ thì vẫn là chữ
//!   (không có hiệu lực, giống `parse_musicxml`). Nốt hoa mỹ (grace) và nốt cue bị bỏ.
//! - Ô nhịp: độ dài = nội dung dài nhất trong mọi part (ô trống theo số chỉ nhịp), làm tròn tới
//!   bội của 1/32 nốt tròn; ô dài khác số chỉ nhịp (ô lấy đà…) thành một lần đổi nhịp riêng.
//! - Mỗi part một bè: tên, nhạc cụ (theo tên → program `<midi-program>` → khoá), program, kênh
//!   10 / khoá bộ gõ → trống (cao độ từ `<midi-unpitched>` của `<instrument>`), khoá, dịch giọng
//!   (`<transpose>`: cao độ lưu là cao độ thật), âm lượng / pan của `<midi-instrument>`. Part có từ
//!   2 khuông → 2 khuông (khuông 3+ gộp vào khuông 2).
//! - Nốt: dấu nối được gộp; bè (voice) 2..4 giữ lại (voice 5–8 → 1–4, bè 1 = tự xếp); ngón; lời (`<lyric number>`,
//!   `<syllabic>`, `<extend>`); cường độ nốt = thuộc tính `dynamics` → ký hiệu cường độ gần nhất
//!   → 80.
//! - Chung cho bài: tempo (`<metronome>` / `<sound tempo>`, mặc định 100 bpm như `parse_musicxml`),
//!   hoá biểu (của part không dịch giọng; chỉ có part dịch giọng thì quy về giọng thật), chữ đoạn
//!   `<rehearsal>`, chữ `<words>`, hợp âm `<harmony>` — gom từ mọi part, bỏ trùng.
//! - Theo bè: cường độ `<dynamics>` (pp…ff; ppp → pp, fff → ff), `<wedge>` → cresc / dim, pedal.

use super::instruments::{
    DRUM_CHANNEL, clef_of, default_program, instrument_from_name, instrument_from_program,
    staff_clef,
};
use super::model::{
    BarMarks, CNote, Clef, ComposeError, Composition, DynamicChange, DynamicMark, Extra, IdGen,
    Jump, KeyChange, Lyric, MAX_REPEAT_TIMES, Mark, MarkKind, MeterChange, Mode, PPQ, Part,
    PedalMark, Syllabic, TempoChange, content_id, measure_len, meter_for,
};
use crate::musicxml::dom::{self, Element};
use crate::musicxml::repeats::{self, Marks};
use crate::musicxml::{
    DEFAULT_BPM, initial_divisions, leading_number, mark_velocity, musicxml_text, percent_velocity,
    pitch_to_midi, read_barline, read_finger, read_sound_marks, read_ties, read_time,
    strip_extension, timewise_to_partwise, unit_quarters,
};
use crate::notation::engrave::{chord_kind_suffix, drum_sound, transpose_key};
use crate::notation::key::Key;

/// Cường độ nốt khi bản nhạc không ghi gì.
const DEFAULT_VEL: i32 = 80;
/// Sai lệch (tick) cho phép khi gộp dấu nối.
const TIE_TOLERANCE: i64 = 2;

#[derive(Clone, Debug)]
struct XNote {
    /// Phách đen từ đầu ô.
    offset: f64,
    dur: f64,
    midi: i32,
    staff: i32,
    voice: Option<i32>,
    finger: Option<u8>,
    tie_start: bool,
    tie_stop: bool,
    vel: Option<f64>,
    lyrics: Vec<Option<Lyric>>,
}

#[derive(Default)]
struct XMeasure {
    content: f64,
    time: Option<(u32, u32)>,
    keys: Vec<(f64, i32, Mode)>,
    notes: Vec<XNote>,
    tempos: Vec<(f64, f64)>,
    marks: Vec<(f64, MarkKind, String)>,
    /// (vị trí, khuông 1-based, ký hiệu)
    dynamics: Vec<(f64, i32, DynamicMark)>,
    /// (vị trí, cường độ 0..1) — để tính cường độ nốt
    levels: Vec<(f64, f64)>,
    pedals: Vec<(f64, bool)>,
    /// Dấu lặp / chỉ dẫn nhảy của ô (barline, `<sound>`).
    repeat: Marks,
}

#[derive(Default)]
struct MidiInst {
    channel: Option<u8>,
    program: Option<u8>,
    unpitched: Option<u8>,
    volume: Option<f64>,
    pan: Option<f64>,
}

struct XPart {
    name: String,
    instrument_names: Vec<String>,
    midi: Vec<(String, MidiInst)>,
    measures: Vec<XMeasure>,
    staves: i32,
    /// Khoá đầu tiên của khuông 1.
    clef: Option<Clef>,
    /// Nửa cung cộng vào cao độ ghi để ra cao độ thật (đầu tiên gặp).
    sounding: Option<i32>,
    unpitched: bool,
}

fn read_clef(c: &Element) -> Option<Clef> {
    let sign = c.child_text("sign")?.trim().to_ascii_uppercase();
    let octave = c.child_num("clef-octave-change").unwrap_or(0.0) as i32;
    match sign.as_str() {
        "G" if octave < 0 => Some(Clef::Treble8vb),
        "G" => Some(Clef::Treble),
        "F" => Some(Clef::Bass),
        "PERCUSSION" => Some(Clef::Percussion),
        _ => None,
    }
}

fn read_transpose(t: &Element) -> i32 {
    let chromatic = t.child_num("chromatic").unwrap_or(0.0) as i32;
    let octave = t.child_num("octave-change").unwrap_or(0.0) as i32;
    chromatic + 12 * octave
}

fn dynamic_mark(name: &str) -> Option<DynamicMark> {
    Some(match name {
        "pppppp" | "ppppp" | "pppp" | "ppp" | "pp" => DynamicMark::Pp,
        "p" => DynamicMark::P,
        "mp" => DynamicMark::Mp,
        "mf" => DynamicMark::Mf,
        "f" => DynamicMark::F,
        "ff" | "fff" | "ffff" | "fffff" | "ffffff" => DynamicMark::Ff,
        _ => return None,
    })
}

fn alter_text(alter: i32) -> String {
    match alter {
        a if a > 0 => "#".repeat(a as usize),
        a if a < 0 => "b".repeat((-a) as usize),
        _ => String::new(),
    }
}

/// `<harmony>` → chuỗi ký hiệu hợp âm ("F#m7", "G/B"…).
fn harmony_text(h: &Element) -> Option<String> {
    let root = h.child("root")?;
    let step = root.child_text("root-step")?.trim().to_ascii_uppercase();
    let alter = root.child_num("root-alter").unwrap_or(0.0).round() as i32;
    let mut s = format!("{step}{}", alter_text(alter));
    if let Some(kind) = h.child("kind") {
        match kind.attr("text") {
            Some(t) => s.push_str(t.trim()),
            None => s.push_str(chord_kind_suffix(kind.text.trim())),
        }
    }
    if let Some(bass) = h.child("bass")
        && let Some(step) = bass.child_text("bass-step")
    {
        let alter = bass.child_num("bass-alter").unwrap_or(0.0).round() as i32;
        s.push('/');
        s.push_str(&step.trim().to_ascii_uppercase());
        s.push_str(&alter_text(alter));
    }
    Some(s)
}

fn read_lyrics(note: &Element) -> Vec<Option<Lyric>> {
    let mut out: Vec<Option<Lyric>> = Vec::new();
    for (k, l) in note.children_named("lyric").enumerate() {
        let number = l
            .attr("number")
            .and_then(|n| n.trim().parse::<usize>().ok())
            .filter(|&n| (1..=16).contains(&n))
            .unwrap_or(k + 1);
        let text: Vec<&str> = l
            .children_named("text")
            .map(|t| t.text.as_str())
            .filter(|t| !t.is_empty())
            .collect();
        if text.is_empty() {
            continue;
        }
        let syllabic = match l.child_text("syllabic").map(str::trim) {
            Some("begin") => Syllabic::Begin,
            Some("middle") => Syllabic::Middle,
            Some("end") => Syllabic::End,
            _ => Syllabic::Single,
        };
        let extend = l
            .child("extend")
            .is_some_and(|e| e.attr("type").is_none_or(|t| t == "start"));
        if out.len() < number {
            out.resize(number, None);
        }
        out[number - 1] = Some(Lyric {
            text: text.join(" "),
            syllabic,
            extend: extend.then_some(true),
        });
    }
    out
}

fn read_direction(dir: &Element, pos: f64, out: &mut XMeasure) {
    let staff = dir.child_num("staff").map_or(1, |s| s.max(1.0) as i32);
    let mut tempo = None;
    // Chữ của chỉ dẫn nhảy có `<sound>` ("D.C. al Fine", "To Coda"…) đã thành dấu lặp, không
    // giữ thêm thành chú thích chữ.
    let jump_words = dir.child("sound").is_some_and(|s| {
        ["dacapo", "dalsegno", "segno", "coda", "tocoda", "fine"]
            .iter()
            .any(|k| s.attr(k).is_some())
    });
    for dt in dir.children_named("direction-type") {
        for c in &dt.children {
            match c.name.as_str() {
                "rehearsal" if !c.text.is_empty() => {
                    out.marks.push((pos, MarkKind::Section, c.text.clone()));
                }
                "words" if !c.text.is_empty() && !jump_words => {
                    out.marks.push((pos, MarkKind::Text, c.text.clone()));
                }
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
                    for m in &c.children {
                        if let Some(d) = dynamic_mark(&m.name) {
                            out.dynamics.push((pos, staff, d));
                        }
                        if let Some(v) = mark_velocity(&m.name) {
                            out.levels.push((pos, v));
                        }
                    }
                }
                "wedge" => match c.attr("type") {
                    Some("crescendo") => out.dynamics.push((pos, staff, DynamicMark::Cresc)),
                    Some("diminuendo") => out.dynamics.push((pos, staff, DynamicMark::Dim)),
                    _ => {}
                },
                "pedal" => match c.attr("type") {
                    Some("start" | "resume") => out.pedals.push((pos, true)),
                    Some("stop" | "discontinue") => out.pedals.push((pos, false)),
                    Some("change") => {
                        out.pedals.push((pos, false));
                        out.pedals.push((pos, true));
                    }
                    _ => {}
                },
                _ => {}
            }
        }
    }
    if let Some(s) = dir.child("sound") {
        read_sound_marks(s, &mut out.repeat);
        read_sound(s, pos, out, tempo.is_none());
    }
    if let Some(t) = tempo {
        out.tempos.push((pos, t));
    }
}

fn read_sound(s: &Element, pos: f64, out: &mut XMeasure, with_tempo: bool) {
    if with_tempo
        && let Some(t) = s
            .attr("tempo")
            .and_then(|t| t.trim().parse::<f64>().ok())
            .filter(|&t| t > 0.0)
    {
        out.tempos.push((pos, t));
    }
    if let Some(v) = s
        .attr("dynamics")
        .and_then(|d| d.trim().parse().ok())
        .map(percent_velocity)
    {
        out.levels.push((pos, v));
    }
}

fn read_part(p: &Element, info: Option<&Element>, index: usize, score_div: f64) -> XPart {
    let name = info
        .and_then(|s| s.child_text("part-name"))
        .filter(|n| !n.trim().is_empty())
        .map_or_else(|| format!("Bè {}", index + 1), |n| n.trim().to_string());
    let mut instrument_names = Vec::new();
    let mut midi: Vec<(String, MidiInst)> = Vec::new();
    if let Some(s) = info {
        for si in s.children_named("score-instrument") {
            if let Some(n) = si.child_text("instrument-name") {
                instrument_names.push(n.to_string());
            }
        }
        if let Some(a) = s.child_text("part-abbreviation") {
            instrument_names.push(a.to_string());
        }
        for mi in s.children_named("midi-instrument") {
            let num = |k: &str| mi.child_num(k);
            midi.push((
                mi.attr("id").unwrap_or("").to_string(),
                MidiInst {
                    channel: num("midi-channel")
                        .filter(|c| (1.0..=16.0).contains(c))
                        .map(|c| c as u8 - 1),
                    program: num("midi-program")
                        .filter(|c| (1.0..=128.0).contains(c))
                        .map(|c| c as u8 - 1),
                    unpitched: num("midi-unpitched")
                        .filter(|c| (1.0..=128.0).contains(c))
                        .map(|c| c as u8 - 1),
                    volume: num("volume"),
                    pan: num("pan"),
                },
            ));
        }
    }

    let mut divisions = initial_divisions(p, score_div);
    let mut staves = 1;
    let mut clef = None;
    let mut sounding: Option<i32> = None;
    let mut current_transpose = 0;
    let mut unpitched = false;
    let mut measures = Vec::new();
    for m in p.children_named("measure") {
        let mut out = XMeasure::default();
        let (mut cursor, mut last_start) = (0.0f64, 0.0f64);
        for c in &m.children {
            let dur = || c.child_num("duration").unwrap_or(0.0).max(0.0) / divisions;
            match c.name.as_str() {
                "attributes" => {
                    if let Some(d) = c.child_num("divisions").filter(|&d| d > 0.0) {
                        divisions = d;
                    }
                    if let Some(t) = c.child("time").and_then(read_time) {
                        out.time = Some(t);
                    }
                    if let Some(s) = c.child_num("staves") {
                        staves = staves.max(s as i32);
                    }
                    for k in c.children_named("key") {
                        if k.attr("number").is_some_and(|n| n.trim() != "1") {
                            continue;
                        }
                        if let Some(f) = k.child_num("fifths") {
                            let mode = match k.child_text("mode").map(str::trim) {
                                Some("minor" | "aeolian") => Mode::Minor,
                                _ => Mode::Major,
                            };
                            out.keys.push((cursor, (f as i32).clamp(-7, 7), mode));
                        }
                    }
                    for cl in c.children_named("clef") {
                        let number = cl
                            .attr("number")
                            .and_then(|n| n.trim().parse::<i32>().ok())
                            .unwrap_or(1);
                        if number == 1 && clef.is_none() {
                            clef = read_clef(cl);
                        }
                    }
                    if let Some(t) = c.child("transpose") {
                        current_transpose = read_transpose(t);
                        sounding.get_or_insert(current_transpose);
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
                        last_start
                    };
                    out.content = out.content.max(start + d);
                    let staff = c.child_num("staff").map_or(1, |s| s.max(1.0) as i32);
                    staves = staves.max(staff);
                    if c.has("cue") || c.has("rest") {
                        continue;
                    }
                    let midi = if let Some(pitch) = c.child("pitch") {
                        match pitch_to_midi(pitch) {
                            Some(m) => m + current_transpose,
                            None => continue,
                        }
                    } else if let Some(u) = c.child("unpitched") {
                        unpitched = true;
                        let by_instrument = c
                            .child("instrument")
                            .and_then(|i| i.attr("id"))
                            .and_then(|id| midi.iter().find(|(mid, _)| mid == id))
                            .and_then(|(_, mi)| mi.unpitched);
                        match by_instrument {
                            Some(m) => i32::from(m),
                            None => unpitched_guess(u, c),
                        }
                    } else {
                        continue;
                    };
                    if !(0..=127).contains(&midi) {
                        continue;
                    }
                    let (tie_start, tie_stop) = read_ties(c);
                    out.notes.push(XNote {
                        offset: start,
                        dur: d,
                        midi,
                        staff,
                        voice: c
                            .child_text("voice")
                            .and_then(|v| v.trim().parse::<i32>().ok())
                            .filter(|&v| v >= 1)
                            .map(|v| (v - 1) % 4 + 1)
                            // Bè 1 để tự xếp (ép bè 1 sẽ cắt nốt chồng nhau).
                            .filter(|&v| v != 1),
                        finger: read_finger(c),
                        tie_start,
                        tie_stop,
                        vel: c
                            .attr("dynamics")
                            .and_then(|v| v.trim().parse().ok())
                            .map(percent_velocity),
                        lyrics: read_lyrics(c),
                    });
                }
                "backup" => cursor = (cursor - dur()).max(0.0),
                "forward" => {
                    cursor += dur();
                    out.content = out.content.max(cursor);
                }
                "direction" => {
                    let offset = c.child_num("offset").unwrap_or(0.0) / divisions;
                    read_direction(c, (cursor + offset).max(0.0), &mut out);
                }
                "harmony" => {
                    let offset = c.child_num("offset").unwrap_or(0.0) / divisions;
                    if let Some(t) = harmony_text(c) {
                        out.marks
                            .push(((cursor + offset).max(0.0), MarkKind::Chord, t));
                    }
                }
                "sound" => {
                    read_sound_marks(c, &mut out.repeat);
                    read_sound(c, cursor, &mut out, true);
                }
                "barline" => read_barline(c, &mut out.repeat),
                _ => {}
            }
        }
        measures.push(out);
    }
    XPart {
        name,
        instrument_names,
        midi,
        measures,
        staves,
        clef,
        sounding,
        unpitched,
    }
}

/// Trống không có `<midi-unpitched>`: đoán theo vị trí trên khuông (bảng [`drum_sound`]).
fn unpitched_guess(u: &Element, note: &Element) -> i32 {
    let step = u
        .child_text("display-step")
        .and_then(|s| s.trim().chars().next())
        .map(|c| c.to_ascii_uppercase());
    let octave = u.child_num("display-octave").map(|o| o as i32);
    let head = note.child_text("notehead").map(str::trim);
    let mut fallback = None;
    for m in 35u8..=59 {
        let d = drum_sound(m);
        if Some(d.step) == step && Some(d.octave) == octave {
            if d.notehead == head.filter(|h| *h != "normal") {
                return i32::from(m);
            }
            fallback.get_or_insert(i32::from(m));
        }
    }
    fallback.unwrap_or(38)
}

/// Phách đen → tick.
fn q_to_tick(q: f64) -> i64 {
    (q * PPQ as f64).round() as i64
}

/// Đọc MusicXML thành bài sáng tác tên `name` (khi file không ghi tên bài). Lỗi tiếng Việt khi
/// file hỏng hoặc không có nốt.
pub fn import_musicxml_composition(bytes: &[u8], name: &str) -> Result<Composition, ComposeError> {
    let xml = musicxml_text(bytes).map_err(|e| ComposeError(e.to_string()))?;
    let root =
        dom::parse(&xml).map_err(|e| ComposeError(format!("File MusicXML không hợp lệ: {e}")))?;
    let root = match root.name.as_str() {
        "score-partwise" => root,
        "score-timewise" => timewise_to_partwise(&root),
        other => {
            return Err(ComposeError(format!(
                "Không phải bản nhạc MusicXML (phần tử gốc <{other}>)"
            )));
        }
    };

    let title = root
        .path(&["work", "work-title"])
        .into_iter()
        .chain(root.children_named("movement-title"))
        .map(|e| e.text.trim().to_string())
        .find(|t| !t.is_empty())
        .unwrap_or_else(|| strip_extension(name).trim().to_string());
    let composer = root
        .path(&["identification", "creator"])
        .into_iter()
        .find(|c| c.attr("type") == Some("composer") && !c.text.trim().is_empty())
        .map(|c| c.text.trim().to_string());

    let list: Vec<&Element> = root.path(&["part-list", "score-part"]);
    let score_div = root
        .children_named("part")
        .flat_map(|p| p.children_named("measure"))
        .flat_map(|m| m.children_named("attributes"))
        .filter_map(|a| a.child_num("divisions"))
        .find(|&d| d > 0.0)
        .unwrap_or(1.0);
    let parts: Vec<XPart> = root
        .children_named("part")
        .enumerate()
        .map(|(i, p)| {
            let info = p
                .attr("id")
                .and_then(|id| list.iter().copied().find(|s| s.attr("id") == Some(id)));
            read_part(p, info, i, score_div)
        })
        .collect();
    if parts
        .iter()
        .all(|p| p.measures.iter().all(|m| m.notes.is_empty()))
    {
        return Err(ComposeError("Bản nhạc không có nốt nào".into()));
    }

    // --- Lưới ô nhịp chung.
    let count = parts.iter().map(|p| p.measures.len()).max().unwrap_or(0);
    let mut starts: Vec<i64> = Vec::with_capacity(count + 1);
    let mut meters: Vec<MeterChange> = Vec::new();
    let mut sig = parts
        .iter()
        .find_map(|p| p.measures.iter().find_map(|m| m.time))
        .unwrap_or((4, 4));
    let mut tick = 0i64;
    for s in 0..count {
        if let Some(t) = parts
            .iter()
            .find_map(|p| p.measures.get(s).and_then(|m| m.time))
        {
            sig = t;
        }
        let (beats, beat_type) = (
            (sig.0 as i32).clamp(1, 64),
            match sig.1 {
                1 | 2 | 4 | 8 | 16 | 32 => sig.1 as i32,
                _ => 4,
            },
        );
        let content = parts
            .iter()
            .filter_map(|p| p.measures.get(s))
            .map(|m| m.content)
            .fold(0.0, f64::max);
        let nominal = measure_len(beats, beat_type);
        let len = if content > 1e-9 {
            // Bội của 1/32 nốt tròn (60 tick) để số chỉ nhịp ghi đúng độ dài.
            ((q_to_tick(content) as f64 / 60.0).round() as i64).max(1) * 60
        } else {
            nominal
        };
        let m = if len == nominal {
            (beats, beat_type)
        } else {
            let (b, bt) = meter_for(len);
            (b.clamp(1, 64), bt)
        };
        if meters.last().is_none_or(|x| (x.beats, x.beat_type) != m) {
            meters.push(MeterChange {
                tick,
                beats: m.0,
                beat_type: m.1,
            });
        }
        starts.push(tick);
        tick += len;
    }
    starts.push(tick);
    if meters.is_empty() {
        meters.push(MeterChange {
            tick: 0,
            beats: sig.0.clamp(1, 64) as i32,
            beat_type: 4,
        });
    }
    let at = |s: usize, q: f64| starts[s] + q_to_tick(q);

    // --- Tempo, giọng, chú thích (chung cho bài).
    let mut tempos: Vec<TempoChange> = Vec::new();
    for p in &parts {
        for (s, m) in p.measures.iter().enumerate() {
            for &(q, bpm) in &m.tempos {
                let t = at(s, q);
                if !tempos.iter().any(|x| x.tick == t) {
                    tempos.push(TempoChange { tick: t, bpm });
                }
            }
        }
    }
    tempos.sort_by_key(|t| t.tick);
    tempos.dedup_by(|b, a| (a.bpm - b.bpm).abs() < 1e-9);
    if tempos.first().is_none_or(|t| t.tick > 0) {
        tempos.insert(
            0,
            TempoChange {
                tick: 0,
                bpm: DEFAULT_BPM,
            },
        );
    }

    let key_part = parts
        .iter()
        .find(|p| {
            p.sounding.unwrap_or(0) == 0
                && !p.unpitched
                && p.measures.iter().any(|m| !m.keys.is_empty())
        })
        .or_else(|| {
            parts
                .iter()
                .find(|p| p.measures.iter().any(|m| !m.keys.is_empty()))
        });
    let mut keys: Vec<KeyChange> = Vec::new();
    if let Some(p) = key_part {
        let shift = p.sounding.unwrap_or(0);
        for (s, m) in p.measures.iter().enumerate() {
            for &(q, fifths, mode) in &m.keys {
                let k = transpose_key(
                    Key {
                        fifths,
                        minor: mode == Mode::Minor,
                    },
                    shift,
                );
                let t = at(s, q);
                let kc = KeyChange {
                    tick: t,
                    fifths: k.fifths.clamp(-7, 7),
                    mode,
                };
                match keys.last_mut() {
                    Some(last) if last.tick == t => *last = kc,
                    Some(last) if last.fifths == kc.fifths && last.mode == kc.mode => {}
                    _ => keys.push(kc),
                }
            }
        }
    }

    let mut raw_marks: Vec<(i64, MarkKind, String)> = Vec::new();
    for p in &parts {
        for (s, m) in p.measures.iter().enumerate() {
            for (q, kind, text) in &m.marks {
                let t = at(s, *q);
                let text = text.trim().to_string();
                if text.is_empty()
                    || raw_marks
                        .iter()
                        .any(|(x, k, tx)| *x == t && k == kind && *tx == text)
                {
                    continue;
                }
                raw_marks.push((t, *kind, text));
            }
        }
    }
    raw_marks.sort_by_key(|m| m.0);

    // --- Bè.
    let mut ids = IdGen::default();
    let mut out_parts = Vec::new();
    for xp in &parts {
        let first_midi = xp.midi.first().map(|(_, m)| m);
        let channel = first_midi.and_then(|m| m.channel);
        let program = xp.midi.iter().find_map(|(_, m)| m.program);
        let drums =
            xp.unpitched || xp.clef == Some(Clef::Percussion) || channel == Some(DRUM_CHANNEL);
        let named = std::iter::once(&xp.name)
            .chain(&xp.instrument_names)
            .find_map(|n| instrument_from_name(n));
        let instrument: &str = if drums {
            "drums"
        } else if let Some(i) = named.filter(|&i| i != "drums") {
            i
        } else if let Some(p) = program {
            instrument_from_program(p)
        } else {
            "piano"
        };
        let staves = if drums { 1 } else { xp.staves.clamp(1, 2) };

        // Nốt (gộp dấu nối).
        let mut notes: Vec<(CNote, bool, bool)> = Vec::new();
        let mut levels: Vec<(i64, f64)> = Vec::new();
        for (s, m) in xp.measures.iter().enumerate() {
            levels.extend(m.levels.iter().map(|&(q, v)| (at(s, q), v)));
        }
        levels.sort_by_key(|l| l.0);
        let level_at = |t: i64| {
            let i = levels.partition_point(|l| l.0 <= t);
            (i > 0).then(|| levels[i - 1].1)
        };
        for (s, m) in xp.measures.iter().enumerate() {
            for n in &m.notes {
                let start = at(s, n.offset);
                let end = at(s, n.offset + n.dur).max(start + 1);
                let vel = n
                    .vel
                    .or_else(|| level_at(start))
                    .map_or(DEFAULT_VEL, |v| (v * 127.0).round() as i32)
                    .clamp(1, 127);
                notes.push((
                    CNote {
                        id: String::new(),
                        tick: start,
                        dur: end - start,
                        midi: n.midi,
                        vel,
                        staff: n.staff.clamp(1, staves),
                        voice: n.voice,
                        finger: n.finger.map(i32::from),
                        spell: None,
                        lyrics: n
                            .lyrics
                            .iter()
                            .any(Option::is_some)
                            .then(|| n.lyrics.clone()),
                    },
                    n.tie_start,
                    n.tie_stop,
                ));
            }
        }
        let notes = merge_ties(notes);

        let mut dynamics: Vec<DynamicChange> = Vec::new();
        let mut pedal: Vec<PedalMark> = Vec::new();
        for (s, m) in xp.measures.iter().enumerate() {
            for &(q, staff, mark) in &m.dynamics {
                dynamics.push(DynamicChange {
                    tick: at(s, q),
                    mark,
                    staff: staff.clamp(1, staves),
                });
            }
            for &(q, down) in &m.pedals {
                pedal.push(PedalMark {
                    tick: at(s, q),
                    down,
                });
            }
        }
        dynamics.sort_by_key(|d| d.tick);
        dynamics.dedup_by(|b, a| a.tick == b.tick && a.staff == b.staff && a.mark == b.mark);
        pedal.sort_by_key(|p| p.tick);

        let avg = (!notes.is_empty())
            .then(|| notes.iter().map(|n| f64::from(n.midi)).sum::<f64>() / notes.len() as f64);
        let clef = if staves == 2 {
            None
        } else if drums {
            Some(Clef::Percussion)
        } else {
            Some(
                xp.clef
                    .filter(|&c| c != Clef::Percussion)
                    .unwrap_or_else(|| clef_of(staff_clef(None, instrument, avg))),
            )
        };
        let transpose = if drums {
            None
        } else {
            xp.sounding
                .map(|s| -s)
                .filter(|&t| t != 0 && (-48..=48).contains(&t))
        };
        let volume = first_midi
            .and_then(|m| m.volume)
            .map_or(0.8, |v| (v / 100.0).clamp(0.0, 1.0));
        let pan = first_midi
            .and_then(|m| m.pan)
            .map_or(0.0, |p| (p / 90.0).clamp(-1.0, 1.0));

        let mut part = Part {
            id: ids.part(),
            name: xp.name.clone(),
            instrument: instrument.to_string(),
            program: if drums {
                None
            } else {
                Some(i32::from(
                    program.unwrap_or_else(|| default_program(instrument)),
                ))
            },
            staves,
            clef,
            transpose,
            volume,
            pan,
            muted: false,
            solo: false,
            notes: Vec::new(),
            pedal: (!pedal.is_empty() || instrument == "piano").then_some(pedal),
            dynamics: (!dynamics.is_empty()).then_some(dynamics),
            extra: Extra::new(),
        };
        part.notes = notes
            .into_iter()
            .map(|mut n| {
                n.id = ids.note();
                n
            })
            .collect();
        out_parts.push(part);
    }

    let marks = raw_marks
        .into_iter()
        .map(|(tick, kind, text)| Mark {
            id: ids.mark(),
            tick,
            text,
            kind,
        })
        .collect();

    let mut c = Composition::empty(&content_id(bytes), &title);
    c.composer = composer;
    c.meters = meters;
    c.tempos = tempos;
    c.keys = if keys.is_empty() {
        c.keys.clone()
    } else {
        keys
    };
    c.parts = out_parts;
    c.marks = marks;
    c.bars = import_bars(&parts, &starts, &mut ids);
    Ok(c)
}

/// Dấu lặp của mọi part gộp theo ô (cờ OR, giá trị đầu tiên theo thứ tự part) → `bars` ở tick
/// đầu ô VIẾT. `times` không ghi thì suy ra như khi mở dấu lặp (số khung lớn nhất của nhóm khung,
/// tối thiểu 2). Bài sáng tác chỉ có một segno và một coda: nhiều mốc (nhãn khác nhau) thì giữ
/// mốc đầu tiên (D.S. / To Coda đều nhảy về đó). Số lượt / số khung > 10 bị kẹp / bỏ.
fn import_bars(parts: &[XPart], starts: &[i64], ids: &mut IdGen) -> Vec<BarMarks> {
    let count = starts.len().saturating_sub(1);
    let mut marks = vec![Marks::default(); count];
    for p in parts {
        for (t, r) in marks.iter_mut().zip(p.measures.iter().map(|m| &m.repeat)) {
            t.forward |= r.forward;
            t.backward = t.backward.or(r.backward);
            if t.ending_start.is_none() {
                t.ending_start.clone_from(&r.ending_start);
            }
            t.ending_stop |= r.ending_stop;
            if t.segno.is_none() {
                t.segno.clone_from(&r.segno);
            }
            if t.coda.is_none() {
                t.coda.clone_from(&r.coda);
            }
            t.dacapo |= r.dacapo;
            if t.dalsegno.is_none() {
                t.dalsegno.clone_from(&r.dalsegno);
            }
            if t.tocoda.is_none() {
                t.tocoda.clone_from(&r.tocoda);
            }
            t.fine |= r.fine;
        }
    }
    let times = repeats::backward_times(&marks);
    let first_segno = marks.iter().position(|m| m.segno.is_some());
    let first_coda = marks.iter().position(|m| m.coda.is_some());
    let mut out = Vec::new();
    for (s, m) in marks.iter().enumerate() {
        let ending = m.ending_start.as_ref().map(|e| {
            let mut v: Vec<i32> = Vec::new();
            for &n in e {
                let n = n.min(1000) as i32;
                if (1..=MAX_REPEAT_TIMES).contains(&n) && !v.contains(&n) {
                    v.push(n);
                }
            }
            v
        });
        let yes = |b: bool| b.then_some(true);
        let b = BarMarks {
            id: String::new(),
            tick: starts[s],
            repeat_start: yes(m.forward),
            repeat_end: times[s].map(|t| (t.min(1000) as i32).clamp(2, MAX_REPEAT_TIMES)),
            ending: ending.filter(|e| !e.is_empty()),
            ending_stop: yes(m.ending_stop),
            segno: yes(first_segno == Some(s)),
            coda: yes(first_coda == Some(s)),
            jump: if m.dacapo {
                Some(Jump::Dc)
            } else if m.dalsegno.is_some() {
                Some(Jump::Ds)
            } else {
                None
            },
            to_coda: yes(m.tocoda.is_some()),
            fine: yes(m.fine),
        };
        if !b.is_blank() {
            out.push(BarMarks { id: ids.bar(), ..b });
        }
    }
    out
}

/// Gộp nốt nối (cùng khuông, cùng phím, nốt trước `tie start` kết thúc đúng lúc nốt sau
/// `tie stop` bắt đầu). Kết quả sắp theo (tick, midi).
fn merge_ties(mut notes: Vec<(CNote, bool, bool)>) -> Vec<CNote> {
    notes.sort_by_key(|(n, _, _)| (n.staff, n.midi, n.tick));
    let mut out: Vec<(CNote, bool)> = Vec::with_capacity(notes.len());
    for (n, start, stop) in notes {
        if stop
            && let Some((last, open)) = out.last_mut()
            && *open
            && last.staff == n.staff
            && last.midi == n.midi
            && (last.end() - n.tick).abs() <= TIE_TOLERANCE
        {
            last.dur = (n.end() - last.tick).max(1);
            *open = start;
            if last.finger.is_none() {
                last.finger = n.finger;
            }
            continue;
        }
        out.push((n, start));
    }
    let mut v: Vec<CNote> = out.into_iter().map(|(n, _)| n).collect();
    v.sort_by_key(|n| (n.tick, n.midi, n.staff));
    v
}
