//! Sinh `assets/songs/demo.mid`: "Ode to Joy" (Beethoven, giao hưởng số 9 — public domain),
//! Đô trưởng, 100 bpm, 16 ô nhịp 4/4 (~38 s). Track "Right Hand" chơi giai điệu (G4–G5),
//! track "Left Hand" chơi bass rải (C3–B3), nhấn pedal ở ô nhịp cuối mỗi câu.
//!
//! Chạy lại: `cargo run -p piano-core --example make_demo`

use midly::num::{u4, u7, u15, u24, u28};
use midly::{Format, Header, MetaMessage, MidiMessage, Smf, Timing, TrackEvent, TrackEventKind};

const PPQ: u32 = 480;
const BPM: u32 = 100;
const BEATS_PER_BAR: f64 = 4.0;

type Events = Vec<(u32, TrackEventKind<'static>)>;

fn tick(beat: f64) -> u32 {
    (beat * f64::from(PPQ)).round() as u32
}

fn midi(channel: u8, message: MidiMessage) -> TrackEventKind<'static> {
    TrackEventKind::Midi {
        channel: u4::new(channel),
        message,
    }
}

/// Thêm một note; thả phím sớm 5% độ dài để các note liền nhau tách bạch.
fn note(events: &mut Events, channel: u8, key: u8, beat: f64, beats: f64, vel: u8) {
    events.push((
        tick(beat),
        midi(
            channel,
            MidiMessage::NoteOn {
                key: u7::new(key),
                vel: u7::new(vel),
            },
        ),
    ));
    let end = beat + beats * 0.95;
    events.push((
        tick(end),
        midi(
            channel,
            MidiMessage::NoteOff {
                key: u7::new(key),
                vel: u7::new(0),
            },
        ),
    ));
}

fn pedal(events: &mut Events, channel: u8, beat: f64, down: bool) {
    let value = if down { 127 } else { 0 };
    events.push((
        tick(beat),
        midi(
            channel,
            MidiMessage::Controller {
                controller: u7::new(64),
                value: u7::new(value),
            },
        ),
    ));
}

fn finish(name: &'static str, mut events: Events) -> Vec<TrackEvent<'static>> {
    events.insert(
        0,
        (
            0,
            TrackEventKind::Meta(MetaMessage::TrackName(name.as_bytes())),
        ),
    );
    events.sort_by_key(|e| e.0); // ổn định: giữ thứ tự chèn trong cùng tick
    let end = events.last().map_or(0, |e| e.0);
    events.push((end, TrackEventKind::Meta(MetaMessage::EndOfTrack)));
    let mut last = 0;
    events
        .into_iter()
        .map(|(t, kind)| {
            let delta = u28::new(t - last);
            last = t;
            TrackEvent { delta, kind }
        })
        .collect()
}

fn main() {
    // Cao độ tay phải.
    const G4: u8 = 67;
    const C5: u8 = 72;
    const D5: u8 = 74;
    const E5: u8 = 76;
    const F5: u8 = 77;
    const G5: u8 = 79;

    // Giai điệu: (cao độ, số phách), mỗi dòng một ô nhịp.
    let a1: &[(u8, f64)] = &[(E5, 1.), (E5, 1.), (F5, 1.), (G5, 1.)];
    let a2: &[(u8, f64)] = &[(G5, 1.), (F5, 1.), (E5, 1.), (D5, 1.)];
    let a3: &[(u8, f64)] = &[(C5, 1.), (C5, 1.), (D5, 1.), (E5, 1.)];
    let half_cadence: &[(u8, f64)] = &[(E5, 1.5), (D5, 0.5), (D5, 2.)];
    let full_cadence: &[(u8, f64)] = &[(D5, 1.5), (C5, 0.5), (C5, 2.)];
    let b1: &[(u8, f64)] = &[(D5, 1.), (D5, 1.), (E5, 1.), (C5, 1.)];
    let b2: &[(u8, f64)] = &[(D5, 1.), (E5, 0.5), (F5, 0.5), (E5, 1.), (C5, 1.)];
    let b3: &[(u8, f64)] = &[(D5, 1.), (E5, 0.5), (F5, 0.5), (E5, 1.), (D5, 1.)];
    let b4: &[(u8, f64)] = &[(C5, 1.), (D5, 1.), (G4, 2.)];
    let melody = [
        a1,
        a2,
        a3,
        half_cadence,
        a1,
        a2,
        a3,
        full_cadence, // A A'
        b1,
        b2,
        b3,
        b4,
        a1,
        a2,
        a3,
        full_cadence, // B A'
    ];

    // Hợp âm tay trái mỗi ô nhịp, rải 4 phách: gốc – năm – tám/ba – năm.
    const C: [u8; 4] = [48, 55, 60, 55]; // C3 G3 C4 G3
    const G: [u8; 4] = [50, 55, 59, 55]; // D3 G3 B3 G3 (G đảo 2)
    let harmony = [C, G, C, G, C, G, C, C, G, G, G, C, C, G, C, C];

    let mut rh = Events::new();
    let mut lh = Events::new();
    for (bar, (notes, chord)) in melody.iter().zip(harmony).enumerate() {
        let bar_start = bar as f64 * BEATS_PER_BAR;
        let mut beat = bar_start;
        for &(key, beats) in *notes {
            // Phách mạnh đầu ô nhịp nhấn hơn một chút.
            let vel = if beat == bar_start { 92 } else { 80 };
            note(&mut rh, 0, key, beat, beats, vel);
            beat += beats;
        }
        if bar == melody.len() - 1 {
            // Ô nhịp cuối: hợp âm C3–G3–C4 ngân cả ô.
            for key in [48, 55, 60] {
                note(&mut lh, 1, key, bar_start, BEATS_PER_BAR, 70);
            }
        } else {
            for (i, &key) in chord.iter().enumerate() {
                note(
                    &mut lh,
                    1,
                    key,
                    bar_start + i as f64,
                    1.0,
                    if i == 0 { 68 } else { 56 },
                );
            }
        }
        // Pedal ở ô nhịp cuối mỗi câu (4, 8, 12, 16): nhấn ngay sau phách 1, nhả trước ô sau.
        if bar % 4 == 3 {
            pedal(&mut lh, 1, bar_start + 0.25, true);
            pedal(&mut lh, 1, bar_start + BEATS_PER_BAR - 0.1, false);
        }
    }

    let conductor = vec![
        (
            0,
            TrackEventKind::Meta(MetaMessage::Tempo(u24::new(60_000_000 / BPM))),
        ),
        (
            0,
            TrackEventKind::Meta(MetaMessage::TimeSignature(4, 2, 24, 8)),
        ),
    ];
    let smf = Smf {
        header: Header::new(Format::Parallel, Timing::Metrical(u15::new(PPQ as u16))),
        tracks: vec![
            finish("Ode to Joy", conductor),
            finish("Right Hand", rh),
            finish("Left Hand", lh),
        ],
    };

    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../assets/songs/demo.mid");
    std::fs::create_dir_all(std::path::Path::new(path).parent().unwrap()).unwrap();
    smf.save(path).unwrap();

    // Đọc lại để kiểm tra.
    let bytes = std::fs::read(path).unwrap();
    let song = piano_core::parse_midi(&bytes, "Ode to Joy").unwrap();
    println!(
        "Đã ghi {path}: {:.1} s, {} note, range {:?}, {} sự kiện pedal",
        song.duration,
        song.notes.len(),
        song.range,
        song.pedal.len()
    );
    for t in &song.tracks {
        println!(
            "  track {} \"{}\": {} note, tay {:?}",
            t.index, t.name, t.note_count, t.hand
        );
    }
}
