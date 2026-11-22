//! Standard MIDI File → bài sáng tác.
//!
//! - Tick giữ nguyên, chỉ đổi về PPQ 480 (làm tròn). Timing SMPTE (không có phách): đổi theo giây
//!   ở 120 bpm. File type 2 đọc như type 1.
//! - Tempo map, số chỉ nhịp, hoá biểu lấy từ meta của mọi track. Số chỉ nhịp đổi giữa ô thì chèn
//!   thêm một số chỉ nhịp cho phần ô bị cắt (giữ đúng thời điểm, mọi số chỉ nhịp nằm ở đầu ô).
//!   Không có hoá biểu thì đoán giọng ([`crate::notation::key::estimate_key`]).
//! - Mỗi (track, kênh) có nốt thành một bè (file type 0: tức là mỗi kênh một bè). Kênh 10 → bè
//!   trống. Track piano (program 0–7 hoặc tên có "piano"…) → bè piano 2 khuông: tay theo tên track
//!   nếu có ("right", "trái"…), không thì tách bằng [`crate::hands`]. Hai track piano liền nhau tên
//!   tay phải / tay trái (như [`super::composition_to_midi`] ghi) gộp lại thành một bè.
//! - Nốt: NoteOn vận tốc 0 = NoteOff; phím đang kêu bị bấm lại thì nốt trước kết thúc ở đó; hai
//!   NoteOn trùng tick gộp làm một; nốt còn mở khi hết track kết thúc ở cuối track.
//! - Program change đầu tiên của (track, kênh) → `program` (không có thì lấy của kênh ở track khác);
//!   CC7 / CC10 đầu tiên → âm lượng / pan; CC64 của kênh → pedal của bè piano đầu tiên dùng kênh đó.
//! - Meta `Lyric` → lời 1 của nốt bắt đầu cùng lúc (cao nhất) trong track đó; "-" ở cuối âm tiết =
//!   nối với âm tiết sau. `Marker` → chữ đoạn, `CuePoint` → hợp âm, `Text` của track đầu → chữ.

use midly::{MetaMessage, MidiMessage, Smf, Timing, TrackEventKind};

use super::instruments::{
    DRUM_CHANNEL, clef_of, default_clef, default_transpose, display_name, instrument_from_name,
    instrument_from_program, staff_clef,
};
use super::model::{
    CNote, ComposeError, Composition, Extra, IdGen, KeyChange, Lyric, Mark, MarkKind, MeterChange,
    Mode, PPQ, Part, PedalMark, Syllabic, TempoChange, TempoMap, content_id, measure_len,
    meter_for,
};
use crate::hands::{CHORD_WINDOW, NoteSpan, hand_from_name, is_two_handed, split_hands};
use crate::notation::key::estimate_key;
use crate::song::{Hand, SongNote};

/// Nốt thô: (đầu, cuối, phím, vận tốc) — tick PPQ 480.
type RawNote = (i64, i64, u8, u8);

#[derive(Default)]
struct Unit {
    track: usize,
    channel: u8,
    notes: Vec<RawNote>,
    /// Nốt đang kêu theo phím: (đầu, vận tốc).
    open: Vec<Option<(i64, u8)>>,
    program: Option<u8>,
    volume: Option<u8>,
    pan: Option<u8>,
}

#[derive(Default)]
struct TrackInfo {
    name: Option<String>,
    instrument_name: Option<String>,
    lyrics: Vec<(i64, String)>,
    units: Vec<usize>,
}

/// Chữ trong meta: UTF-8, không được thì Latin-1.
fn text(bytes: &[u8]) -> String {
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_string(),
        Err(_) => bytes.iter().map(|&b| char::from(b)).collect(),
    }
    .trim_matches(|c: char| c.is_whitespace() || c == '\0')
    .to_string()
}

fn close(unit: &mut Unit, key: u8, tick: i64) {
    if let Some((start, vel)) = unit.open[usize::from(key)].take() {
        unit.notes.push((start, tick.max(start + 1), key, vel));
    }
}

/// Bè đang dựng: nốt kèm track gốc (để gắn lời), các track gốc.
struct Build {
    part: Part,
    /// (nốt, track gốc)
    notes: Vec<(CNote, usize)>,
    channel: u8,
}

/// Đọc file MIDI thành bài sáng tác tên `name` (bỏ đuôi file). Lỗi tiếng Việt khi file hỏng
/// hoặc không có nốt.
pub fn import_midi_composition(bytes: &[u8], name: &str) -> Result<Composition, ComposeError> {
    let smf =
        Smf::parse(bytes).map_err(|e| ComposeError(format!("File MIDI không hợp lệ: {e}")))?;
    let (metrical, scale): (bool, f64) = match smf.header.timing {
        Timing::Metrical(ppq) => (true, PPQ as f64 / f64::from(ppq.as_int().max(1))),
        Timing::Timecode(fps, sub) => {
            let per_second = f64::from(fps.as_f32()) * f64::from(sub.max(1));
            // 120 bpm = 2 phách / giây.
            (false, 2.0 * PPQ as f64 / per_second.max(1.0))
        }
    };
    let to_tick = |t: u64| (t as f64 * scale).round() as i64;

    let mut tempos: Vec<(i64, f64)> = Vec::new();
    let mut sigs: Vec<(i64, i32, i32)> = Vec::new();
    let mut keys: Vec<(i64, i32, bool)> = Vec::new();
    let mut marks: Vec<(i64, MarkKind, String)> = Vec::new();
    let mut pedal: Vec<Vec<(i64, bool)>> = vec![Vec::new(); 16];
    let mut channel_program: [Option<u8>; 16] = [None; 16];
    let mut units: Vec<Unit> = Vec::new();
    let mut tracks: Vec<TrackInfo> = Vec::new();

    for (ti, events) in smf.tracks.iter().enumerate() {
        let mut info = TrackInfo::default();
        let mut abs: u64 = 0;
        let mut mine: Vec<usize> = Vec::new(); // chỉ số unit theo kênh
        let mut by_channel: [Option<usize>; 16] = [None; 16];
        for ev in events {
            abs += u64::from(ev.delta.as_int());
            let tick = to_tick(abs);
            match ev.kind {
                TrackEventKind::Meta(m) => match m {
                    MetaMessage::Tempo(us) if metrical => {
                        let us = f64::from(us.as_int().max(1));
                        tempos.push((tick, 60_000_000.0 / us));
                    }
                    MetaMessage::TimeSignature(n, d, _, _) => {
                        sigs.push((tick, i32::from(n).clamp(1, 64), 1 << d.min(5)));
                    }
                    MetaMessage::KeySignature(sf, minor) => {
                        keys.push((tick, i32::from(sf).clamp(-7, 7), minor));
                    }
                    MetaMessage::TrackName(b) => {
                        if info.name.is_none() {
                            info.name = Some(text(b)).filter(|s| !s.is_empty());
                        }
                    }
                    MetaMessage::InstrumentName(b) => {
                        if info.instrument_name.is_none() {
                            info.instrument_name = Some(text(b)).filter(|s| !s.is_empty());
                        }
                    }
                    MetaMessage::Lyric(b) => info.lyrics.push((tick, text(b))),
                    MetaMessage::Marker(b) => marks.push((tick, MarkKind::Section, text(b))),
                    MetaMessage::CuePoint(b) => marks.push((tick, MarkKind::Chord, text(b))),
                    MetaMessage::Text(b) if ti == 0 => {
                        let s = text(b);
                        if s.chars().count() <= 60 {
                            marks.push((tick, MarkKind::Text, s));
                        }
                    }
                    _ => {}
                },
                TrackEventKind::Midi { channel, message } => {
                    let ch = channel.as_int();
                    let u = *by_channel[usize::from(ch)].get_or_insert_with(|| {
                        units.push(Unit {
                            track: ti,
                            channel: ch,
                            open: vec![None; 128],
                            ..Default::default()
                        });
                        mine.push(units.len() - 1);
                        units.len() - 1
                    });
                    let unit = &mut units[u];
                    match message {
                        MidiMessage::NoteOn { key, vel } if vel.as_int() > 0 => {
                            let key = key.as_int();
                            match unit.open[usize::from(key)] {
                                Some((start, _)) if start == tick => {}
                                _ => {
                                    close(unit, key, tick);
                                    unit.open[usize::from(key)] = Some((tick, vel.as_int()));
                                }
                            }
                        }
                        MidiMessage::NoteOn { key, .. } | MidiMessage::NoteOff { key, .. } => {
                            close(unit, key.as_int(), tick);
                        }
                        MidiMessage::ProgramChange { program } => {
                            let p = program.as_int();
                            if unit.program.is_none() {
                                unit.program = Some(p);
                            }
                            channel_program[usize::from(ch)].get_or_insert(p);
                        }
                        MidiMessage::Controller { controller, value } => {
                            let v = value.as_int();
                            match controller.as_int() {
                                7 => {
                                    unit.volume.get_or_insert(v);
                                }
                                10 => {
                                    unit.pan.get_or_insert(v);
                                }
                                64 => pedal[usize::from(ch)].push((tick, v >= 64)),
                                _ => {}
                            }
                        }
                        _ => {}
                    }
                }
                _ => {}
            }
        }
        let end = to_tick(abs);
        for &u in &mine {
            for key in 0..128u8 {
                close(&mut units[u], key, end);
            }
        }
        info.units = mine;
        tracks.push(info);
    }

    // --- Tempo, nhịp, giọng.
    let mut tempo_list: Vec<TempoChange> = Vec::new();
    tempos.sort_by_key(|t| t.0);
    for (tick, bpm) in tempos {
        match tempo_list.last_mut() {
            Some(last) if last.tick == tick => last.bpm = bpm,
            Some(last) if (last.bpm - bpm).abs() < 1e-9 => {}
            _ => tempo_list.push(TempoChange { tick, bpm }),
        }
    }
    if tempo_list.first().is_none_or(|t| t.tick > 0) {
        tempo_list.insert(
            0,
            TempoChange {
                tick: 0,
                bpm: 120.0,
            },
        );
    }
    let tempo_map = TempoMap::new(&tempo_list);

    sigs.sort_by_key(|s| s.0);
    let mut meters: Vec<MeterChange> = vec![MeterChange {
        tick: 0,
        beats: 4,
        beat_type: 4,
    }];
    for (tick, beats, beat_type) in sigs {
        let last = *meters.last().expect("luôn có nhịp ở tick 0");
        if tick <= last.tick {
            *meters.last_mut().expect("có") = MeterChange {
                tick: last.tick,
                beats,
                beat_type,
            };
            continue;
        }
        let len = measure_len(last.beats, last.beat_type);
        let bar = last.tick + (tick - last.tick) / len * len;
        if bar < tick {
            // Đổi nhịp giữa ô: ô đó mang số chỉ nhịp theo phần còn lại.
            let (b, bt) = meter_for(tick - bar);
            if bar > last.tick {
                meters.push(MeterChange {
                    tick: bar,
                    beats: b.clamp(1, 64),
                    beat_type: bt,
                });
            } else {
                *meters.last_mut().expect("có") = MeterChange {
                    tick: bar,
                    beats: b.clamp(1, 64),
                    beat_type: bt,
                };
            }
        }
        meters.push(MeterChange {
            tick,
            beats,
            beat_type,
        });
    }
    // Bỏ số chỉ nhịp lặp lại.
    meters.dedup_by(|b, a| a.beats == b.beats && a.beat_type == b.beat_type);

    keys.sort_by_key(|k| k.0);
    let mut key_list: Vec<KeyChange> = Vec::new();
    for (tick, fifths, minor) in keys {
        let mode = if minor { Mode::Minor } else { Mode::Major };
        match key_list.last_mut() {
            Some(last) if last.tick == tick => {
                last.fifths = fifths;
                last.mode = mode;
            }
            Some(last) if last.fifths == fifths && last.mode == mode => {}
            _ => key_list.push(KeyChange { tick, fifths, mode }),
        }
    }
    if key_list.len() == 1 {
        key_list[0].tick = 0;
    }

    // --- Bè.
    let names: Vec<Option<String>> = tracks
        .iter()
        .map(|t| t.name.clone().or_else(|| t.instrument_name.clone()))
        .collect();
    let live: Vec<usize> = (0..units.len())
        .filter(|&u| !units[u].notes.is_empty())
        .collect();
    if live.is_empty() {
        return Err(ComposeError("File MIDI không có nốt nào".into()));
    }
    let unit_name = |u: usize| -> Option<String> {
        let t = &tracks[units[u].track];
        let base = names[units[u].track].clone()?;
        let siblings = t
            .units
            .iter()
            .filter(|&&x| !units[x].notes.is_empty())
            .count();
        Some(if siblings > 1 {
            format!("{base} (kênh {})", units[u].channel + 1)
        } else {
            base
        })
    };
    let program_of = |u: usize| {
        units[u]
            .program
            .or(channel_program[usize::from(units[u].channel)])
    };
    let instrument_of = |u: usize| -> &'static str {
        if units[u].channel == DRUM_CHANNEL {
            return "drums";
        }
        if let Some(i) = unit_name(u).as_deref().and_then(instrument_from_name)
            && i != "drums"
        {
            return i;
        }
        instrument_from_program(program_of(u).unwrap_or(0))
    };
    let two_staff_piano = |u: usize| {
        instrument_of(u) == "piano"
            && (program_of(u).unwrap_or(0) <= 7
                || unit_name(u)
                    .as_deref()
                    .and_then(instrument_from_name)
                    .is_some_and(|i| i == "piano"))
    };
    let hand_of = |u: usize| unit_name(u).as_deref().and_then(hand_from_name);
    let seconds = |tick: i64| tempo_map.seconds(tick as f64);

    let mut builds: Vec<Build> = Vec::new();
    let mut k = 0;
    while k < live.len() {
        let u = live[k];
        let unit = &units[u];
        let instrument = instrument_of(u);
        let drums = instrument == "drums";
        // Hai track piano liền nhau: tay phải + tay trái → một bè.
        let pair = live.get(k + 1).copied().filter(|&v| {
            units[v].track != unit.track
                && two_staff_piano(u)
                && two_staff_piano(v)
                && matches!(
                    (hand_of(u), hand_of(v)),
                    (Some(Hand::R), Some(Hand::L)) | (Some(Hand::L), Some(Hand::R))
                )
        });
        let staves = if two_staff_piano(u) { 2 } else { 1 };
        let mut notes: Vec<(CNote, usize)> = Vec::new();
        let mut push = |n: &RawNote, staff: i32, track: usize| {
            notes.push((
                CNote {
                    id: String::new(),
                    tick: n.0,
                    dur: (n.1 - n.0).max(1),
                    midi: i32::from(n.2),
                    vel: i32::from(n.3.max(1)),
                    staff,
                    voice: None,
                    finger: None,
                    spell: None,
                    lyrics: None,
                },
                track,
            ));
        };
        let name;
        if let Some(v) = pair {
            for &w in &[u, v] {
                let staff = if hand_of(w) == Some(Hand::L) { 2 } else { 1 };
                for n in &units[w].notes {
                    push(n, staff, units[w].track);
                }
            }
            let raw = unit_name(u).unwrap_or_default();
            let cleaned = raw
                .replace("(tay phải)", "")
                .replace("(tay trái)", "")
                .trim()
                .to_string();
            name = if cleaned.is_empty() || hand_from_name(&cleaned).is_some() {
                display_name("piano").to_string()
            } else {
                cleaned
            };
            k += 2;
        } else {
            if staves == 2 {
                let staffs: Vec<i32> = match hand_of(u) {
                    Some(h) => vec![if h == Hand::L { 2 } else { 1 }; unit.notes.len()],
                    None => {
                        let spans: Vec<NoteSpan> = unit
                            .notes
                            .iter()
                            .map(|n| NoteSpan {
                                start: seconds(n.0),
                                end: seconds(n.1).max(seconds(n.0) + CHORD_WINDOW),
                                midi: n.2,
                            })
                            .collect();
                        if is_two_handed(&spans) {
                            split_hands(&spans)
                                .into_iter()
                                .map(|h| if h == Hand::L { 2 } else { 1 })
                                .collect()
                        } else {
                            let avg = unit.notes.iter().map(|n| f64::from(n.2)).sum::<f64>()
                                / unit.notes.len() as f64;
                            vec![if avg >= 60.0 { 1 } else { 2 }; unit.notes.len()]
                        }
                    }
                };
                for (n, s) in unit.notes.iter().zip(staffs) {
                    push(n, s, unit.track);
                }
            } else {
                for n in &unit.notes {
                    push(n, 1, unit.track);
                }
            }
            name = unit_name(u).unwrap_or_else(|| display_name(instrument).to_string());
            k += 1;
        }
        let avg = notes.iter().map(|(n, _)| f64::from(n.midi)).sum::<f64>() / notes.len() as f64;
        let clef = if staves == 2 {
            None
        } else if drums {
            Some(super::model::Clef::Percussion)
        } else {
            Some(
                default_clef(instrument)
                    .unwrap_or_else(|| clef_of(staff_clef(None, instrument, Some(avg)))),
            )
        };
        builds.push(Build {
            part: Part {
                id: String::new(),
                name,
                instrument: instrument.to_string(),
                program: if drums {
                    None
                } else {
                    program_of(u).map(i32::from)
                },
                staves,
                clef,
                transpose: if drums {
                    None
                } else {
                    default_transpose(instrument)
                },
                volume: unit.volume.map_or(0.8, |v| f64::from(v) / 127.0),
                pan: unit
                    .pan
                    .map_or(0.0, |p| ((f64::from(p) - 64.0) / 63.0).clamp(-1.0, 1.0)),
                muted: false,
                solo: false,
                notes: Vec::new(),
                pedal: (instrument == "piano").then(Vec::new),
                dynamics: None,
                extra: Extra::new(),
            },
            notes,
            channel: unit.channel,
        });
    }

    // Pedal → bè piano đầu tiên dùng kênh đó.
    for (ch, events) in pedal.iter_mut().enumerate() {
        if events.is_empty() {
            continue;
        }
        let Some(b) = builds
            .iter_mut()
            .find(|b| b.part.instrument == "piano" && usize::from(b.channel) == ch)
        else {
            continue;
        };
        events.sort_by_key(|e| e.0);
        let list = b.part.pedal.get_or_insert_with(Vec::new);
        let mut down = list.last().is_some_and(|x| x.down);
        for &(tick, d) in events.iter() {
            if d != down {
                down = d;
                list.push(PedalMark { tick, down });
            }
        }
        list.sort_by_key(|x| x.tick);
    }

    // Lời → nốt cùng track bắt đầu đúng lúc (cao nhất), lệch tối đa 1/8 phách.
    for b in builds.iter_mut() {
        b.notes.sort_by(|(x, tx), (y, ty)| {
            x.tick
                .cmp(&y.tick)
                .then(x.midi.cmp(&y.midi))
                .then(tx.cmp(ty))
        });
    }
    for (ti, t) in tracks.iter().enumerate() {
        let mut hyphen_before = false;
        for (tick, raw) in &t.lyrics {
            let cleaned: String = raw
                .chars()
                .filter(|c| !matches!(c, '/' | '\\' | '\r' | '\n'))
                .collect();
            let cleaned = cleaned.trim();
            if cleaned.is_empty() {
                continue;
            }
            let hyphen_after = cleaned.ends_with('-');
            let word = cleaned.trim_end_matches('-').trim();
            if word.is_empty() {
                continue;
            }
            let syllabic = match (hyphen_before, hyphen_after) {
                (false, false) => Syllabic::Single,
                (false, true) => Syllabic::Begin,
                (true, true) => Syllabic::Middle,
                (true, false) => Syllabic::End,
            };
            let mut best: Option<(i64, i32, usize, usize)> = None; // (|dt|, -midi, bè, nốt)
            for (bi, b) in builds.iter().enumerate() {
                for (ni, (n, nt)) in b.notes.iter().enumerate() {
                    let dt = (n.tick - tick).abs();
                    if *nt != ti || dt > PPQ / 8 || n.lyrics.is_some() {
                        continue;
                    }
                    let cand = (dt, -n.midi, bi, ni);
                    if best.is_none_or(|x| cand < x) {
                        best = Some(cand);
                    }
                }
            }
            if let Some((_, _, bi, ni)) = best {
                builds[bi].notes[ni].0.lyrics = Some(vec![Some(Lyric {
                    text: word.to_string(),
                    syllabic,
                    extend: None,
                })]);
                hyphen_before = hyphen_after;
            }
        }
    }

    // Bè piano 2 khuông đầu tiên lên đầu.
    if let Some(i) = builds.iter().position(|b| b.part.staves == 2)
        && i > 0
    {
        let b = builds.remove(i);
        builds.insert(0, b);
    }

    // Giọng: không có hoá biểu thì đoán từ nốt (bỏ trống).
    if key_list.is_empty() {
        let song_notes: Vec<SongNote> = builds
            .iter()
            .filter(|b| b.part.instrument != "drums")
            .flat_map(|b| b.notes.iter())
            .map(|(n, _)| SongNote {
                midi: n.midi as u8,
                start: seconds(n.tick),
                end: seconds(n.end()),
                velocity: 0.7,
                hand: Hand::R,
                track: 0,
                finger: None,
                measure: None,
            })
            .collect();
        let key = estimate_key(&song_notes);
        key_list.push(KeyChange {
            tick: 0,
            fifths: key.fifths,
            mode: if key.minor { Mode::Minor } else { Mode::Major },
        });
    }

    // Id + kết quả.
    let mut ids = IdGen::default();
    let mut parts = Vec::with_capacity(builds.len());
    for b in builds {
        let mut part = b.part;
        part.id = ids.part();
        part.notes = b
            .notes
            .into_iter()
            .map(|(mut n, _)| {
                n.id = ids.note();
                n
            })
            .collect();
        parts.push(part);
    }
    marks.retain(|m| !m.2.is_empty());
    marks.sort_by_key(|m| m.0);
    let marks = marks
        .into_iter()
        .map(|(tick, kind, text)| Mark {
            id: ids.mark(),
            tick,
            text,
            kind,
        })
        .collect();

    let conductor_name = (tracks.len() > 1)
        .then(|| tracks.first())
        .flatten()
        .filter(|t| t.units.iter().all(|&u| units[u].notes.is_empty()))
        .and_then(|t| t.name.clone());
    let title = conductor_name.unwrap_or_else(|| strip_midi_extension(name).trim().to_string());

    let mut c = Composition::empty(&content_id(bytes), &title);
    c.meters = meters;
    c.tempos = tempo_list;
    c.keys = key_list;
    c.parts = parts;
    c.marks = marks;
    Ok(c)
}

/// Bỏ đuôi `.mid` / `.midi` / `.kar` khỏi tên (khi người gọi truyền tên file).
fn strip_midi_extension(name: &str) -> &str {
    let lower = name.to_ascii_lowercase();
    [".midi", ".mid", ".kar", ".smf"]
        .iter()
        .find(|ext| lower.ends_with(*ext))
        .map_or(name, |ext| &name[..name.len() - ext.len()])
}
