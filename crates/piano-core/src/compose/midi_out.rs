//! Bài sáng tác → Standard MIDI File type 1 (PPQ 480, tick giữ nguyên).
//!
//! - **Dấu lặp**: bài có `bars` được trải ra theo thứ tự PHÁT ([`super::play::unrolled`]) trước
//!   khi ghi — tempo / nhịp / hoá biểu / pedal / chú thích theo ô phát, lượt thứ k của một ô
//!   dùng lời dòng k (nếu có). Bài không có `bars`: tick giữ nguyên.
//!
//! - Track 0 (track nhạc trưởng): tên = tên bài, tempo, số chỉ nhịp, hoá biểu, chú thích —
//!   chữ đoạn = meta `Marker`, hợp âm = meta `CuePoint`, chữ = meta `Text` (đọc lại đúng loại
//!   bằng [`super::import_midi_composition`]).
//! - Mỗi bè một track, tên track = tên bè; **mọi bè** đều được xuất (kể cả bè tắt tiếng / solo).
//!   Bè piano 2 khuông → 2 track cùng kênh: "<tên> (tay phải)" (khuông 1) và "<tên> (tay trái)"
//!   (khuông 2, mang pedal).
//! - Kênh: [`super::instruments::assign_channels`] (trống = kênh 10, tức chỉ số 9). Đầu track:
//!   program change (trừ trống), CC7 âm lượng, CC10 pan. Pedal = CC64 (127 / 0).
//! - Lời 1 của mỗi nốt = meta `Lyric` ngay trước nốt; âm tiết `begin` / `middle` thêm "-" ở cuối
//!   (quy ước karaoke). Lời 2+ không có chỗ trong MIDI nên bỏ.
//! - Hai nốt cùng phím chồng nhau trong một kênh: nốt trước bị cắt tại đầu nốt sau (MIDI không
//!   phân biệt được); trùng đầu thì giữ nốt đầu tiên.

use midly::num::{u4, u7, u15, u24, u28};
use midly::{Format, Header, MetaMessage, MidiMessage, Smf, Timing, TrackEvent, TrackEventKind};

use super::instruments::{assign_channels, part_program};
use super::model::{CNote, Composition, MarkKind, Mode, PPQ, Syllabic};
use super::play::unrolled;

/// Sự kiện sở hữu dữ liệu (chuỗi) trước khi đổi sang `midly` (mượn `&[u8]`).
enum Ev {
    NoteOff(u8, u8),
    NoteOn(u8, u8, u8),
    Control(u8, u8, u8),
    Program(u8, u8),
    Tempo(u32),
    TimeSig(u8, u8),
    Key(i8, bool),
    Name(String),
    Lyric(String),
    Marker(String),
    Cue(String),
    Text(String),
}

impl Ev {
    /// Thứ tự trong cùng một tick: meta → nhả nốt → điều khiển → lời → bấm nốt.
    fn order(&self) -> u8 {
        match self {
            Ev::Name(_)
            | Ev::Tempo(_)
            | Ev::TimeSig(..)
            | Ev::Key(..)
            | Ev::Marker(_)
            | Ev::Cue(_)
            | Ev::Text(_) => 0,
            Ev::NoteOff(..) => 1,
            Ev::Program(..) | Ev::Control(..) => 2,
            Ev::Lyric(_) => 3,
            Ev::NoteOn(..) => 4,
        }
    }

    fn kind(&self) -> TrackEventKind<'_> {
        let ch = |c: u8| u4::new(c.min(15));
        let v = |x: u8| u7::new(x.min(127));
        match self {
            Ev::NoteOff(c, k) => TrackEventKind::Midi {
                channel: ch(*c),
                message: MidiMessage::NoteOff {
                    key: v(*k),
                    vel: v(64),
                },
            },
            Ev::NoteOn(c, k, vel) => TrackEventKind::Midi {
                channel: ch(*c),
                message: MidiMessage::NoteOn {
                    key: v(*k),
                    vel: v((*vel).max(1)),
                },
            },
            Ev::Control(c, ctl, val) => TrackEventKind::Midi {
                channel: ch(*c),
                message: MidiMessage::Controller {
                    controller: v(*ctl),
                    value: v(*val),
                },
            },
            Ev::Program(c, p) => TrackEventKind::Midi {
                channel: ch(*c),
                message: MidiMessage::ProgramChange { program: v(*p) },
            },
            Ev::Tempo(us) => {
                TrackEventKind::Meta(MetaMessage::Tempo(u24::new((*us).clamp(1, 0xFF_FFFF))))
            }
            Ev::TimeSig(n, d) => TrackEventKind::Meta(MetaMessage::TimeSignature(*n, *d, 24, 8)),
            Ev::Key(f, minor) => TrackEventKind::Meta(MetaMessage::KeySignature(*f, *minor)),
            Ev::Name(s) => TrackEventKind::Meta(MetaMessage::TrackName(s.as_bytes())),
            Ev::Lyric(s) => TrackEventKind::Meta(MetaMessage::Lyric(s.as_bytes())),
            Ev::Marker(s) => TrackEventKind::Meta(MetaMessage::Marker(s.as_bytes())),
            Ev::Cue(s) => TrackEventKind::Meta(MetaMessage::CuePoint(s.as_bytes())),
            Ev::Text(s) => TrackEventKind::Meta(MetaMessage::Text(s.as_bytes())),
        }
    }
}

type RawTrack = Vec<(i64, Ev)>;

/// Nốt của một kênh sau khi cắt chồng cùng phím: (đầu, cuối, phím, cường độ, chỉ số nốt gốc).
fn trim_same_key(notes: &[(usize, &CNote)]) -> Vec<(i64, i64, u8, u8, usize)> {
    let mut v: Vec<(i64, i64, u8, u8, usize)> = notes
        .iter()
        .filter(|(_, n)| n.dur > 0)
        .map(|&(i, n)| {
            (
                n.tick.max(0),
                n.end().max(1),
                n.midi.clamp(0, 127) as u8,
                n.vel.clamp(1, 127) as u8,
                i,
            )
        })
        .collect();
    v.sort_by_key(|x| (x.2, x.0, x.4));
    let mut out: Vec<(i64, i64, u8, u8, usize)> = Vec::with_capacity(v.len());
    for x in v {
        if let Some(last) = out.last_mut()
            && last.2 == x.2
        {
            if last.0 == x.0 {
                continue;
            }
            if last.1 > x.0 {
                last.1 = x.0;
            }
        }
        out.push(x);
    }
    out
}

fn lyric_text(n: &CNote) -> Option<String> {
    let l = n.lyrics.as_ref()?.first()?.as_ref()?;
    let text = l.text.trim();
    if text.is_empty() {
        return None;
    }
    Some(match l.syllabic {
        Syllabic::Begin | Syllabic::Middle => format!("{text}-"),
        Syllabic::Single | Syllabic::End => text.to_string(),
    })
}

/// File MIDI (SMF type 1, PPQ 480) của bài, theo thứ tự PHÁT (dấu lặp được trải ra bằng
/// [`super::play::unrolled`]). Không kiểm tra hợp lệ (giá trị lạ được kẹp về miền đúng).
pub fn composition_to_midi(c: &Composition) -> Vec<u8> {
    if c.bars.is_empty() {
        write_midi(c)
    } else {
        write_midi(&unrolled(c))
    }
}

fn write_midi(c: &Composition) -> Vec<u8> {
    let mut tracks: Vec<RawTrack> = Vec::new();

    // Track nhạc trưởng.
    let mut conductor: RawTrack = vec![(0, Ev::Name(c.title.trim().to_string()))];
    let mut tempos = c.tempos.clone();
    tempos.sort_by_key(|t| t.tick);
    for t in &tempos {
        if t.bpm.is_finite() && t.bpm > 0.0 {
            conductor.push((
                t.tick.max(0),
                Ev::Tempo((60_000_000.0 / t.bpm).round() as u32),
            ));
        }
    }
    let mut meters = c.meters.clone();
    meters.sort_by_key(|m| m.tick);
    for m in &meters {
        let bt = m.beat_type.clamp(1, 128) as u32;
        conductor.push((
            m.tick.max(0),
            Ev::TimeSig(m.beats.clamp(1, 255) as u8, bt.ilog2() as u8),
        ));
    }
    let mut keys = c.keys.clone();
    keys.sort_by_key(|k| k.tick);
    for k in &keys {
        conductor.push((
            k.tick.max(0),
            Ev::Key(k.fifths.clamp(-7, 7) as i8, k.mode == Mode::Minor),
        ));
    }
    for m in &c.marks {
        let text = m.text.trim().to_string();
        if text.is_empty() {
            continue;
        }
        let ev = match m.kind {
            MarkKind::Section => Ev::Marker(text),
            MarkKind::Chord => Ev::Cue(text),
            MarkKind::Text => Ev::Text(text),
        };
        conductor.push((m.tick.max(0), ev));
    }
    tracks.push(conductor);

    // Bè.
    let channels = assign_channels(c);
    for (p, &ch) in c.parts.iter().zip(&channels) {
        let drums = p.is_drums();
        let split = p.staves >= 2 && !drums;
        let base_name = if p.name.trim().is_empty() {
            p.instrument.clone()
        } else {
            p.name.trim().to_string()
        };
        let mut part_tracks: Vec<RawTrack> = if split {
            vec![
                vec![(0, Ev::Name(format!("{base_name} (tay phải)")))],
                vec![(0, Ev::Name(format!("{base_name} (tay trái)")))],
            ]
        } else {
            vec![vec![(0, Ev::Name(base_name))]]
        };
        for t in part_tracks.iter_mut() {
            if !drums {
                t.push((0, Ev::Program(ch, part_program(p))));
            }
            t.push((
                0,
                Ev::Control(ch, 7, (p.volume.clamp(0.0, 1.0) * 127.0).round() as u8),
            ));
            t.push((
                0,
                Ev::Control(ch, 10, (64.0 + p.pan.clamp(-1.0, 1.0) * 63.0).round() as u8),
            ));
        }
        let indexed: Vec<(usize, &CNote)> = p.notes.iter().enumerate().collect();
        for (start, end, key, vel, i) in trim_same_key(&indexed) {
            let n = &p.notes[i];
            let t = if split && n.staff >= 2 { 1 } else { 0 };
            if let Some(text) = lyric_text(n) {
                part_tracks[t].push((start, Ev::Lyric(text)));
            }
            part_tracks[t].push((start, Ev::NoteOn(ch, key, vel)));
            part_tracks[t].push((end, Ev::NoteOff(ch, key)));
        }
        let pedal_track = part_tracks.len() - 1;
        let mut pedal = p.pedal.clone().unwrap_or_default();
        pedal.sort_by_key(|x| x.tick);
        let mut down = false;
        for x in pedal {
            if x.down != down {
                down = x.down;
                part_tracks[pedal_track].push((
                    x.tick.max(0),
                    Ev::Control(ch, 64, if down { 127 } else { 0 }),
                ));
            }
        }
        tracks.extend(part_tracks);
    }

    let header = Header::new(Format::Parallel, Timing::Metrical(u15::new(PPQ as u16)));
    let mut smf = Smf::new(header);
    // Sắp trước rồi mới mượn chuỗi để dựng sự kiện `midly`.
    for t in tracks.iter_mut() {
        t.sort_by_key(|(tick, ev)| (*tick, ev.order()));
    }
    for t in &tracks {
        let mut events: Vec<TrackEvent> = Vec::with_capacity(t.len() + 1);
        let mut last = 0i64;
        for (tick, ev) in t {
            let delta = (tick - last).clamp(0, 0x0FFF_FFFF) as u32;
            last = *tick;
            events.push(TrackEvent {
                delta: u28::new(delta),
                kind: ev.kind(),
            });
        }
        events.push(TrackEvent {
            delta: u28::new(0),
            kind: TrackEventKind::Meta(MetaMessage::EndOfTrack),
        });
        smf.tracks.push(events);
    }
    let mut out = Vec::new();
    smf.write_std(&mut out)
        .expect("ghi MIDI vào bộ nhớ không lỗi");
    out
}
