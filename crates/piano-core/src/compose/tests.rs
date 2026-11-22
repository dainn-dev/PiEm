use super::model::{Extra, content_end, measures};
use super::*;
use crate::song::Hand;

fn note(id: &str, tick: i64, dur: i64, midi: i32, staff: i32) -> CNote {
    CNote {
        id: id.to_string(),
        tick,
        dur,
        midi,
        vel: 80,
        staff,
        voice: None,
        finger: None,
        spell: None,
        lyrics: None,
    }
}

fn part(id: &str, name: &str, instrument: &str, staves: i32, notes: Vec<CNote>) -> Part {
    Part {
        id: id.to_string(),
        name: name.to_string(),
        instrument: instrument.to_string(),
        program: None,
        staves,
        clef: None,
        transpose: None,
        volume: 0.8,
        pan: 0.0,
        muted: false,
        solo: false,
        notes,
        pedal: None,
        dynamics: None,
        extra: Extra::new(),
    }
}

fn lyric(text: &str, syllabic: Syllabic) -> Option<Vec<Option<Lyric>>> {
    Some(vec![Some(Lyric {
        text: text.to_string(),
        syllabic,
        extend: None,
    })])
}

/// Bài piano 2 tay: 4/4 → 3/4 ở ô 3, tempo 90 → 120 ở ô 2, Sol trưởng → Mi giáng trưởng ở ô 3.
fn piano_piece() -> Composition {
    let mut c = Composition::empty("c1", "Thử nghiệm");
    c.meters = vec![
        MeterChange {
            tick: 0,
            beats: 4,
            beat_type: 4,
        },
        MeterChange {
            tick: 3840,
            beats: 3,
            beat_type: 4,
        },
    ];
    c.tempos = vec![
        TempoChange { tick: 0, bpm: 90.0 },
        TempoChange {
            tick: 1920,
            bpm: 120.0,
        },
    ];
    c.keys = vec![
        KeyChange {
            tick: 0,
            fifths: 1,
            mode: Mode::Major,
        },
        KeyChange {
            tick: 3840,
            fifths: -3,
            mode: Mode::Major,
        },
    ];
    let mut notes = Vec::new();
    let mut id = 0;
    let mut add = |tick: i64, dur: i64, midi: i32, staff: i32| {
        id += 1;
        notes.push(note(&format!("n{id}"), tick, dur, midi, staff));
    };
    // Ô 1–2 (4/4): giai điệu móc đơn + hợp âm tay trái nốt trắng.
    for k in 0..16 {
        add(k * 240, 240, [67, 69, 71, 72][(k % 4) as usize], 1);
    }
    for k in 0..4 {
        add(k * 960, 960, 43, 2);
        add(k * 960, 960, 50, 2);
    }
    // Ô 3–4 (3/4): nốt đen, nốt vắt qua vạch nhịp, liên ba.
    add(3840, 480, 75, 1);
    add(4320, 480, 70, 1);
    add(4800, 960, 67, 1); // vắt qua vạch nhịp (ô 3 kết thúc ở 5280)
    add(5760, 160, 63, 1);
    add(5920, 160, 65, 1);
    add(6080, 160, 67, 1);
    add(3840, 1440, 39, 2);
    add(5280, 1440, 46, 2);
    let mut piano = part("p1", "Piano", "piano", 2, notes);
    piano.pedal = Some(vec![
        PedalMark {
            tick: 0,
            down: true,
        },
        PedalMark {
            tick: 1920,
            down: false,
        },
    ]);
    c.parts = vec![piano];
    c
}

#[test]
fn serde_matches_typescript_json() {
    let json = r#"{
      "version": 1, "id": "abc", "title": "Bài", "created": 1700000000000, "modified": 1700000000500,
      "ppq": 480,
      "meters": [{"tick": 0, "beats": 3, "beatType": 4}],
      "tempos": [{"tick": 0, "bpm": 96.5}],
      "keys": [{"tick": 0, "fifths": -2, "mode": "minor"}],
      "parts": [{
        "id": "p1", "name": "Giọng", "instrument": "voice", "program": 53, "staves": 1,
        "clef": "treble8vb", "transpose": 12, "volume": 0.8, "pan": -0.25, "muted": false, "solo": true,
        "notes": [
          {"id": "n1", "tick": 0, "dur": 480, "midi": 60, "vel": 76.8, "staff": 1, "voice": 1,
           "finger": 3, "spell": -1,
           "lyrics": [{"text": "Đêm", "syllabic": "single", "extend": true}, null]}
        ],
        "pedal": [{"tick": 0, "down": true}],
        "dynamics": [{"tick": 0, "mark": "cresc", "staff": 1}],
        "zoom": 2
      }],
      "marks": [{"id": "m1", "tick": 0, "text": "Am7", "kind": "chord"}],
      "grid": {"division": 8}
    }"#;
    let c: Composition = serde_json::from_str(json).unwrap();
    assert_eq!(c.parts[0].notes[0].vel, 77, "số lẻ được làm tròn");
    assert_eq!(c.parts[0].clef, Some(Clef::Treble8vb));
    assert_eq!(c.parts[0].notes[0].lyrics.as_ref().unwrap().len(), 2);
    assert!(c.parts[0].notes[0].lyrics.as_ref().unwrap()[1].is_none());
    validate(&c).unwrap();
    let back = serde_json::to_value(&c).unwrap();
    let mut expected: serde_json::Value = serde_json::from_str(json).unwrap();
    expected["parts"][0]["notes"][0]["vel"] = serde_json::json!(77);
    expected["created"] = serde_json::json!(1700000000000.0);
    expected["modified"] = serde_json::json!(1700000000500.0);
    assert_eq!(back, expected);
    // Trường tuỳ chọn None không được ghi.
    let minimal = serde_json::to_string(&Composition::empty("x", "y")).unwrap();
    assert!(!minimal.contains("composer"));
    assert!(minimal.contains("\"beatType\":4"));
}

#[test]
fn validate_reports_vietnamese_errors() {
    let mut c = piano_piece();
    validate(&c).unwrap();
    c.meters[1].tick = 3000;
    let e = validate(&c).unwrap_err().to_string();
    assert!(e.contains("không nằm ở đầu ô nhịp"), "{e}");
    let mut c = piano_piece();
    c.tempos[0].tick = 10;
    assert!(validate(&c).unwrap_err().0.contains("tempo đầu tiên"));
    let mut c = piano_piece();
    c.parts[0].notes[0].dur = 0;
    assert!(validate(&c).unwrap_err().0.contains("độ dài ≤ 0"));
    let mut c = piano_piece();
    c.parts[0].notes[0].tick = -5;
    assert!(validate(&c).unwrap_err().0.contains("tick âm"));
    let mut c = piano_piece();
    c.parts[0].notes[1].id = "n1".into();
    assert!(validate(&c).unwrap_err().0.contains("trùng id"));
    let mut c = piano_piece();
    c.meters.remove(0);
    assert!(validate(&c).unwrap_err().0.contains("tick 0"));
}

#[test]
fn tempo_map_converts_both_ways() {
    let map = TempoMap::new(&[
        TempoChange { tick: 0, bpm: 60.0 },
        TempoChange {
            tick: 960,
            bpm: 120.0,
        },
    ]);
    assert!((map.seconds(480.0) - 1.0).abs() < 1e-9);
    assert!((map.seconds(960.0) - 2.0).abs() < 1e-9);
    assert!((map.seconds(1440.0) - 2.5).abs() < 1e-9);
    for t in [0.0, 100.0, 960.0, 1234.0, 5000.0] {
        assert!((map.ticks(map.seconds(t)) - t).abs() < 1e-6);
    }
}

#[test]
fn measure_grid_follows_meters() {
    let c = piano_piece();
    let m = measures(&c, content_end(&c));
    let starts: Vec<i64> = m.iter().map(|x| x.start).collect();
    assert_eq!(starts, vec![0, 1920, 3840, 5280]);
    assert_eq!((m[2].beats, m[2].beat_type), (3, 4));
}

#[test]
fn musicxml_round_trip_through_parse_musicxml() {
    let c = piano_piece();
    let xml = composition_to_musicxml(&c);
    let song = crate::parse_musicxml(&xml, "x").unwrap();
    let map = TempoMap::new(&c.tempos);
    let mut expected: Vec<(u8, f64, f64, Hand)> = c.parts[0]
        .notes
        .iter()
        .map(|n| {
            (
                n.midi as u8,
                map.seconds(n.tick as f64),
                map.seconds(n.end() as f64),
                if n.staff == 1 { Hand::R } else { Hand::L },
            )
        })
        .collect();
    expected.sort_by(|a, b| a.1.total_cmp(&b.1).then(a.0.cmp(&b.0)));
    assert_eq!(song.notes.len(), expected.len(), "{xml}");
    for (n, e) in song.notes.iter().zip(&expected) {
        assert_eq!(n.midi, e.0);
        assert!(
            (n.start - e.1).abs() < 1e-3,
            "đầu nốt {} : {} ≠ {}",
            n.midi,
            n.start,
            e.1
        );
        assert!(
            (n.end - e.2).abs() < 1e-3,
            "cuối nốt {} : {} ≠ {}",
            n.midi,
            n.end,
            e.2
        );
        assert_eq!(n.hand, e.3, "tay của nốt {}", n.midi);
    }
    let measures = song.measures.unwrap();
    assert_eq!(measures.len(), 4);
    assert_eq!((measures[2].beats, measures[2].beat_type), (3, 4));
    assert!((measures[1].start - map.seconds(1920.0)).abs() < 1e-3);
    // Pedal.
    assert_eq!(song.pedal.len(), 2);
    assert!(song.pedal[0].down && !song.pedal[1].down);
    assert!((song.pedal[1].time - map.seconds(1920.0)).abs() < 1e-3);
    // Đổi hoá biểu giữa bài: Mi giáng (Mib = 75 viết là E flat).
    assert!(xml.contains("<fifths>1</fifths>"));
    assert!(xml.contains("<fifths>-3</fifths>"));
    assert!(xml.contains("<step>E</step><alter>-1</alter><octave>5</octave>"));
    assert!(xml.contains("<time-modification>"), "liên ba");
}

/// Bài nhiều bè: piano, giọng hát có lời tiếng Việt, clarinet Si giáng, trống.
fn band_piece() -> Composition {
    let mut c = Composition::empty("c2", "Bài hát & lời");
    c.composer = Some("Nguyễn Văn A".into());
    c.tempos = vec![TempoChange {
        tick: 0,
        bpm: 100.0,
    }];
    c.keys = vec![KeyChange {
        tick: 0,
        fifths: 0,
        mode: Mode::Major,
    }];
    let mut piano = part(
        "p1",
        "Piano",
        "piano",
        2,
        vec![
            note("a1", 0, 1920, 60, 1),
            note("a2", 0, 1920, 64, 1),
            note("a3", 0, 1920, 48, 2),
            note("a4", 1920, 1920, 62, 1),
            note("a5", 1920, 1920, 43, 2),
        ],
    );
    piano.dynamics = Some(vec![
        DynamicChange {
            tick: 0,
            mark: DynamicMark::Mp,
            staff: 1,
        },
        DynamicChange {
            tick: 960,
            mark: DynamicMark::Cresc,
            staff: 1,
        },
        DynamicChange {
            tick: 1920,
            mark: DynamicMark::F,
            staff: 1,
        },
    ]);
    let words = [
        ("Đêm", Syllabic::Single),
        ("nay", Syllabic::Single),
        ("trăng", Syllabic::Single),
        ("sáng", Syllabic::Single),
        ("Hà", Syllabic::Begin),
        ("Nội", Syllabic::End),
    ];
    let mut voice_notes = Vec::new();
    for (k, (w, s)) in words.iter().enumerate() {
        let mut n = note(&format!("v{k}"), k as i64 * 480, 480, 67 + k as i32 % 3, 1);
        n.lyrics = lyric(w, *s);
        voice_notes.push(n);
    }
    // Lời 2 chỉ ở nốt đầu; melisma ở nốt cuối.
    voice_notes[0].lyrics.as_mut().unwrap().push(Some(Lyric {
        text: "Sáng".into(),
        syllabic: Syllabic::Single,
        extend: None,
    }));
    voice_notes[5].lyrics.as_mut().unwrap()[0]
        .as_mut()
        .unwrap()
        .extend = Some(true);
    let mut voice = part("p2", "Giọng hát", "voice", 1, voice_notes);
    voice.clef = Some(Clef::Treble);
    let mut clar = part(
        "p3",
        "Clarinet",
        "clarinet",
        1,
        vec![note("c1", 0, 960, 70, 1), note("c2", 960, 960, 72, 1)],
    );
    clar.transpose = Some(2);
    clar.program = Some(71);
    let drums = part(
        "p4",
        "Trống",
        "drums",
        1,
        vec![
            note("d1", 0, 240, 36, 1),
            note("d2", 0, 240, 42, 1),
            note("d3", 480, 240, 38, 1),
            note("d4", 480, 240, 42, 1),
        ],
    );
    c.parts = vec![piano, voice, clar, drums];
    c.marks = vec![
        Mark {
            id: "m1".into(),
            tick: 0,
            text: "Intro".into(),
            kind: MarkKind::Section,
        },
        Mark {
            id: "m2".into(),
            tick: 0,
            text: "C".into(),
            kind: MarkKind::Chord,
        },
        Mark {
            id: "m3".into(),
            tick: 1920,
            text: "G/B".into(),
            kind: MarkKind::Chord,
        },
        Mark {
            id: "m4".into(),
            tick: 960,
            text: "rit.".into(),
            kind: MarkKind::Text,
        },
        Mark {
            id: "m5".into(),
            tick: 1440,
            text: "F#dim".into(),
            kind: MarkKind::Chord,
        },
    ];
    c
}

#[test]
fn multi_part_musicxml_has_lyrics_and_extras() {
    let c = band_piece();
    validate(&c).unwrap();
    let xml = composition_to_musicxml(&c);
    for needle in [
        "<lyric number=\"1\"><syllabic>single</syllabic><text>Đêm</text></lyric>",
        "<lyric number=\"2\"><syllabic>single</syllabic><text>Sáng</text></lyric>",
        "<lyric number=\"1\"><syllabic>begin</syllabic><text>Hà</text></lyric>",
        "<syllabic>end</syllabic><text>Nội</text><extend/>",
        "<work-title>Bài hát &amp; lời</work-title>",
        "<creator type=\"composer\">Nguyễn Văn A</creator>",
        "<part-name>Giọng hát</part-name>",
        "<transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose>",
        "<unpitched>",
        "<midi-unpitched>37</midi-unpitched>",
        "<midi-channel>10</midi-channel>",
        "<midi-program>72</midi-program>",
        "<rehearsal",
        "<harmony>",
        "<root-step>G</root-step>",
        "<bass><bass-step>B</bass-step></bass>",
        "<root-step>F</root-step><root-alter>1</root-alter>",
        "<kind text=\"dim\">diminished</kind>",
        "rit.</words>",
        "<dynamics><mp/></dynamics>",
        "<wedge type=\"crescendo\"",
        "<sign>percussion</sign>",
    ] {
        assert!(xml.contains(needle), "thiếu {needle}\n{xml}");
    }
    assert_eq!(xml.matches("<score-part ").count(), 4);
    // Clarinet Si giáng: Si giáng thật (70) ghi thành Đô (C5).
    assert!(xml.contains("<step>C</step><octave>5</octave>"));
    // parse_musicxml vẫn đọc được (chỉ lấy part piano).
    let song = crate::parse_musicxml(&xml, "x").unwrap();
    assert_eq!(song.notes.len(), 5);
}

#[test]
fn musicxml_import_round_trip() {
    let c = band_piece();
    let xml = composition_to_musicxml(&c);
    let back = import_musicxml_composition(xml.as_bytes(), "x.musicxml").unwrap();
    validate(&back).unwrap();
    assert_eq!(back.title, c.title);
    assert_eq!(back.composer, c.composer);
    assert_eq!(back.parts.len(), 4);
    assert_eq!(back.tempos, c.tempos);
    assert_eq!(back.meters, c.meters);
    assert_eq!(back.keys, c.keys);
    for (a, b) in c.parts.iter().zip(&back.parts) {
        assert_eq!(a.name, b.name);
        assert_eq!(a.instrument, b.instrument, "nhạc cụ của {}", a.name);
        assert_eq!(a.staves, b.staves);
        assert_eq!(a.transpose, b.transpose);
        let key = |n: &CNote| (n.tick, n.dur, n.midi, n.staff, n.lyrics.clone());
        let mut x: Vec<_> = a.notes.iter().map(key).collect();
        let mut y: Vec<_> = b.notes.iter().map(key).collect();
        x.sort_by_key(|k| (k.0, k.2));
        y.sort_by_key(|k| (k.0, k.2));
        assert_eq!(x, y, "nốt của bè {}", a.name);
    }
    assert_eq!(back.parts[2].program, Some(71));
    assert_eq!(back.parts[3].clef, Some(Clef::Percussion));
    let dyn_marks: Vec<_> = back.parts[0]
        .dynamics
        .as_ref()
        .unwrap()
        .iter()
        .map(|d| (d.tick, d.mark))
        .collect();
    assert_eq!(
        dyn_marks,
        vec![
            (0, DynamicMark::Mp),
            (960, DynamicMark::Cresc),
            (1920, DynamicMark::F)
        ]
    );
    let marks: Vec<_> = back
        .marks
        .iter()
        .map(|m| (m.tick, m.kind, m.text.as_str()))
        .collect();
    for m in &c.marks {
        assert!(
            marks.contains(&(m.tick, m.kind, m.text.as_str())),
            "thiếu chú thích {:?} trong {marks:?}",
            m.text
        );
    }
    // Cường độ nốt theo ký hiệu: mp ≈ 64/127.
    assert!(back.parts[0].notes.iter().all(|n| n.vel > 1));

    // Bài piano: đổi nhịp / giọng / tempo giữa bài, dấu nối, liên ba.
    let c = piano_piece();
    let back = import_musicxml_composition(composition_to_musicxml(&c).as_bytes(), "y").unwrap();
    validate(&back).unwrap();
    assert_eq!(back.meters, c.meters);
    assert_eq!(back.keys, c.keys);
    assert_eq!(back.tempos, c.tempos);
    let key = |n: &CNote| (n.tick, n.dur, n.midi, n.staff);
    let mut x: Vec<_> = c.parts[0].notes.iter().map(key).collect();
    let mut y: Vec<_> = back.parts[0].notes.iter().map(key).collect();
    x.sort();
    y.sort();
    assert_eq!(x, y);
    assert_eq!(back.parts[0].pedal, c.parts[0].pedal);
    assert_eq!(back.parts[0].notes[0].id, "n1");
    assert_eq!(back.parts[0].id, "p1");
}

#[test]
fn musicxml_import_keeps_written_order_and_pickup() {
    // Ô lấy đà 1 phách + dấu lặp: không mở dấu lặp, ô lấy đà thành nhịp 1/4.
    let xml = r#"<?xml version="1.0"?>
<score-partwise version="3.1"><part-list><score-part id="P1"><part-name>Flute</part-name></score-part></part-list>
<part id="P1">
<measure number="0" implicit="yes"><attributes><divisions>2</divisions><key><fifths>-1</fifths></key><time><beats>3</beats><beat-type>4</beat-type></time></attributes>
<note><pitch><step>C</step><octave>5</octave></pitch><duration>2</duration><voice>1</voice><type>quarter</type>
<lyric number="1"><syllabic>single</syllabic><text>Ôi</text></lyric></note></measure>
<measure number="1"><barline location="left"><repeat direction="forward"/></barline>
<note><pitch><step>F</step><octave>5</octave></pitch><duration>6</duration><voice>1</voice><type>half</type><dot/></note>
<barline location="right"><repeat direction="backward"/></barline></measure>
</part></score-partwise>"#;
    let c = import_musicxml_composition(xml.as_bytes(), "a.xml").unwrap();
    validate(&c).unwrap();
    assert_eq!(c.title, "a");
    assert_eq!(c.parts[0].instrument, "flute");
    assert_eq!(c.parts[0].notes.len(), 2);
    assert_eq!(
        c.meters,
        vec![
            MeterChange {
                tick: 0,
                beats: 1,
                beat_type: 4
            },
            MeterChange {
                tick: 480,
                beats: 3,
                beat_type: 4
            }
        ]
    );
    assert_eq!(c.parts[0].notes[1].tick, 480);
    assert_eq!(c.parts[0].notes[1].dur, 1440);
    assert_eq!(c.keys[0].fifths, -1);
    assert_eq!(
        c.parts[0].notes[0].lyrics.as_ref().unwrap()[0]
            .as_ref()
            .unwrap()
            .text,
        "Ôi"
    );
    assert!(import_musicxml_composition(b"<html/>", "x").is_err());
}

/// (tick, dur, midi, vel, staff) của từng bè.
type NoteSet = Vec<Vec<(i64, i64, i32, i32, i32)>>;

fn note_set(c: &Composition) -> NoteSet {
    c.parts
        .iter()
        .map(|p| {
            let mut v: Vec<_> = p
                .notes
                .iter()
                .map(|n| (n.tick, n.dur, n.midi, n.vel, n.staff))
                .collect();
            v.sort();
            v
        })
        .collect()
}

#[test]
fn midi_round_trip_keeps_notes() {
    let mut c = band_piece();
    c.meters.push(MeterChange {
        tick: 3840,
        beats: 6,
        beat_type: 8,
    });
    c.keys.push(KeyChange {
        tick: 3840,
        fifths: -2,
        mode: Mode::Minor,
    });
    c.tempos.push(TempoChange {
        tick: 1000,
        bpm: 75.0,
    });
    c.parts[0].pedal = Some(vec![
        PedalMark {
            tick: 0,
            down: true,
        },
        PedalMark {
            tick: 1800,
            down: false,
        },
    ]);
    c.parts[0].notes[0].vel = 101;
    c.parts[1].pan = -0.5;
    c.parts[1].volume = 0.5;
    c.parts[0].notes.push(note("late", 4000, 333, 77, 1));
    validate(&c).unwrap();

    let bytes = composition_to_midi(&c);
    let back = import_midi_composition(&bytes, "bai.mid").unwrap();
    validate(&back).unwrap();
    assert_eq!(back.title, c.title);
    assert_eq!(back.parts.len(), c.parts.len());
    assert_eq!(note_set(&back), note_set(&c));
    assert_eq!(back.meters, c.meters);
    assert_eq!(back.keys, c.keys);
    assert_eq!(back.tempos.len(), c.tempos.len());
    for (a, b) in back.tempos.iter().zip(&c.tempos) {
        assert_eq!(a.tick, b.tick);
        assert!((a.bpm - b.bpm).abs() < 0.01);
    }
    let instruments: Vec<&str> = back.parts.iter().map(|p| p.instrument.as_str()).collect();
    assert_eq!(instruments, vec!["piano", "voice", "clarinet", "drums"]);
    assert_eq!(back.parts[0].name, "Piano");
    assert_eq!(back.parts[0].staves, 2);
    assert_eq!(back.parts[0].pedal, c.parts[0].pedal);
    assert_eq!(back.parts[1].name, "Giọng hát");
    assert!((back.parts[1].pan + 0.5).abs() < 0.02);
    assert!((back.parts[1].volume - 0.5).abs() < 0.01);
    assert_eq!(back.parts[2].program, Some(71));
    // Lời (lời 1) giữ được, kể cả âm tiết nối.
    let lyrics: Vec<(String, Syllabic)> = back.parts[1]
        .notes
        .iter()
        .filter_map(|n| n.lyrics.as_ref()?.first()?.clone())
        .map(|l| (l.text, l.syllabic))
        .collect();
    assert_eq!(lyrics.len(), 6);
    assert_eq!(lyrics[0], ("Đêm".to_string(), Syllabic::Single));
    assert_eq!(lyrics[4], ("Hà".to_string(), Syllabic::Begin));
    assert_eq!(lyrics[5], ("Nội".to_string(), Syllabic::End));
    // Chú thích đúng loại.
    let marks: Vec<_> = back
        .marks
        .iter()
        .map(|m| (m.tick, m.kind, m.text.clone()))
        .collect();
    for m in &c.marks {
        assert!(
            marks.contains(&(m.tick, m.kind, m.text.clone())),
            "{marks:?}"
        );
    }
    // MIDI → bài → MIDI: giống hệt.
    let again = composition_to_midi(&back);
    let back2 = import_midi_composition(&again, "bai.mid").unwrap();
    assert_eq!(note_set(&back2), note_set(&c));
    assert_eq!(again, composition_to_midi(&back2));
}

/// SMF tự dựng để thử đường đọc từ file ngoài.
fn smf(
    format: midly::Format,
    ppq: u16,
    tracks: Vec<Vec<(u32, midly::TrackEventKind<'static>)>>,
) -> Vec<u8> {
    use midly::num::{u15, u28};
    let mut s = midly::Smf::new(midly::Header::new(
        format,
        midly::Timing::Metrical(u15::new(ppq)),
    ));
    for t in tracks {
        let mut ev: Vec<midly::TrackEvent> = t
            .into_iter()
            .map(|(d, kind)| midly::TrackEvent {
                delta: u28::new(d),
                kind,
            })
            .collect();
        ev.push(midly::TrackEvent {
            delta: u28::new(0),
            kind: midly::TrackEventKind::Meta(midly::MetaMessage::EndOfTrack),
        });
        s.tracks.push(ev);
    }
    let mut out = Vec::new();
    s.write_std(&mut out).unwrap();
    out
}

fn on(ch: u8, key: u8, vel: u8) -> midly::TrackEventKind<'static> {
    midly::TrackEventKind::Midi {
        channel: ch.into(),
        message: midly::MidiMessage::NoteOn {
            key: key.into(),
            vel: vel.into(),
        },
    }
}

#[test]
fn midi_import_type0_splits_channels_and_scales_ppq() {
    use midly::{MetaMessage, MidiMessage, TrackEventKind};
    // PPQ 96: một phách = 96 tick → 480.
    let bytes = smf(
        midly::Format::SingleTrack,
        96,
        vec![vec![
            (
                0,
                TrackEventKind::Meta(MetaMessage::TimeSignature(3, 2, 24, 8)),
            ),
            (
                0,
                TrackEventKind::Midi {
                    channel: 1.into(),
                    message: MidiMessage::ProgramChange { program: 40.into() },
                },
            ),
            (0, on(0, 60, 90)),
            (0, on(0, 40, 70)),
            (0, on(1, 76, 80)),
            (0, on(9, 36, 100)),
            (96, on(0, 60, 0)),
            (0, on(0, 40, 0)),
            (0, on(9, 36, 0)),
            (96, on(1, 76, 0)),
            (
                96,
                TrackEventKind::Meta(MetaMessage::TimeSignature(2, 2, 24, 8)),
            ),
            (0, on(0, 64, 90)),
            (48, on(0, 64, 0)),
        ]],
    );
    let c = import_midi_composition(&bytes, "type0.mid").unwrap();
    validate(&c).unwrap();
    assert_eq!(c.title, "type0");
    let instruments: Vec<&str> = c.parts.iter().map(|p| p.instrument.as_str()).collect();
    assert_eq!(instruments, vec!["piano", "violin", "drums"]);
    assert_eq!(c.parts[0].staves, 2);
    let n: Vec<_> = c.parts[0]
        .notes
        .iter()
        .map(|n| (n.tick, n.dur, n.midi))
        .collect();
    assert_eq!(n, vec![(0, 480, 40), (0, 480, 60), (1440, 240, 64)]);
    assert_eq!(c.parts[1].notes[0].dur, 960);
    assert_eq!(c.parts[2].notes[0].midi, 36);
    // 3/4 rồi 2/4 đúng đầu ô 2 (tick 1440).
    assert_eq!(c.meters.len(), 2);
    assert_eq!((c.meters[1].tick, c.meters[1].beats), (1440, 2));
    assert_eq!(
        c.tempos,
        vec![TempoChange {
            tick: 0,
            bpm: 120.0
        }]
    );
    // Không có hoá biểu: đoán giọng.
    assert_eq!(c.keys.len(), 1);
    assert!(import_midi_composition(b"xx", "x").is_err());
}

#[test]
fn midi_import_meter_change_mid_measure_stays_on_bar() {
    use midly::{MetaMessage, TrackEventKind};
    let bytes = smf(
        midly::Format::Parallel,
        480,
        vec![
            vec![
                (
                    0,
                    TrackEventKind::Meta(MetaMessage::TimeSignature(4, 2, 24, 8)),
                ),
                // Đổi nhịp sau 1 ô + 1 phách (giữa ô 2).
                (
                    2400,
                    TrackEventKind::Meta(MetaMessage::TimeSignature(3, 2, 24, 8)),
                ),
            ],
            vec![
                (0, on(0, 60, 90)),
                (480, on(0, 60, 0)),
                (3000, on(0, 62, 80)),
                (480, on(0, 62, 0)),
            ],
        ],
    );
    let c = import_midi_composition(&bytes, "x").unwrap();
    validate(&c).unwrap();
    let m: Vec<_> = c
        .meters
        .iter()
        .map(|m| (m.tick, m.beats, m.beat_type))
        .collect();
    assert_eq!(m, vec![(0, 4, 4), (1920, 1, 4), (2400, 3, 4)]);
}

#[test]
fn import_errors_are_vietnamese() {
    let e = import_midi_composition(&[0, 1, 2], "x")
        .unwrap_err()
        .to_string();
    assert!(e.contains("File MIDI không hợp lệ"), "{e}");
    let e = import_musicxml_composition(b"<a/>", "x")
        .unwrap_err()
        .to_string();
    assert!(e.contains("Không phải bản nhạc MusicXML"), "{e}");
}

// ---------------------------------------------------------------------------------------------
// Gộp 3 chiều

fn with_modified(mut c: Composition, t: f64) -> Composition {
    c.modified = t;
    c
}

#[test]
fn merge_combines_disjoint_edits() {
    let base = band_piece();
    let mut local = base.clone();
    let mut remote = base.clone();
    local.title = "Tên mới".into();
    local.parts[0].notes.push(note("L1", 2000, 480, 70, 1));
    local.parts[1].notes.retain(|n| n.id != "v0");
    remote.parts[0].notes.push(note("R1", 2400, 480, 72, 1));
    remote.parts[0].notes[0].vel = 120; // a1
    remote.parts[2].volume = 0.3;
    remote.tempos.push(TempoChange {
        tick: 1920,
        bpm: 80.0,
    });
    let r = merge3(
        &base,
        &with_modified(local, 10.0),
        &with_modified(remote, 20.0),
    );
    assert!(!r.conflict);
    let m = r.merged;
    validate(&m).unwrap();
    assert_eq!(m.title, "Tên mới");
    assert_eq!(m.modified, 20.0);
    let ids: Vec<&str> = m.parts[0].notes.iter().map(|n| n.id.as_str()).collect();
    assert!(ids.contains(&"L1") && ids.contains(&"R1"));
    assert_eq!(
        m.parts[0].notes.iter().find(|n| n.id == "a1").unwrap().vel,
        120
    );
    assert!(!m.parts[1].notes.iter().any(|n| n.id == "v0"));
    assert_eq!(m.parts[2].volume, 0.3);
    assert_eq!(m.tempos.len(), 2);
}

#[test]
fn merge_conflicts_pick_newer_and_keep_edits_over_deletes() {
    let base = band_piece();
    let mut local = base.clone();
    let mut remote = base.clone();
    // Cùng sửa a1 khác nhau: remote mới hơn thắng.
    local.parts[0].notes[0].midi = 61;
    remote.parts[0].notes[0].midi = 59;
    let r = merge3(
        &base,
        &with_modified(local.clone(), 5.0),
        &with_modified(remote.clone(), 9.0),
    );
    assert!(r.conflict);
    assert_eq!(
        r.merged.parts[0]
            .notes
            .iter()
            .find(|n| n.id == "a1")
            .unwrap()
            .midi,
        59
    );
    let r = merge3(
        &base,
        &with_modified(local, 9.0),
        &with_modified(remote, 5.0),
    );
    assert!(r.conflict);
    assert_eq!(
        r.merged.parts[0]
            .notes
            .iter()
            .find(|n| n.id == "a1")
            .unwrap()
            .midi,
        61
    );

    // Xoá ở local, sửa ở remote → giữ bản sửa.
    let mut local = base.clone();
    let mut remote = base.clone();
    local.parts[1].notes.retain(|n| n.id != "v1");
    remote.parts[1].notes[1].vel = 30;
    let r = merge3(&base, &local, &remote);
    assert!(r.conflict);
    assert_eq!(
        r.merged.parts[1]
            .notes
            .iter()
            .find(|n| n.id == "v1")
            .unwrap()
            .vel,
        30
    );

    // Xoá cả bè ở remote, local thêm nốt vào bè đó → giữ bè.
    let mut local = base.clone();
    let mut remote = base.clone();
    local.parts[3].notes.push(note("x", 960, 240, 38, 1));
    remote.parts.remove(3);
    let r = merge3(&base, &local, &remote);
    assert!(r.conflict);
    assert_eq!(r.merged.parts.len(), 4);
    assert_eq!(r.merged.parts[3].notes.len(), 5);

    // Xoá bè ở remote, local không đổi bè đó → bè mất, không xung đột.
    let local = base.clone();
    let r = merge3(&base, &local, &remote);
    assert!(!r.conflict);
    assert_eq!(r.merged.parts.len(), 3);

    // Cùng sửa giống nhau → không xung đột.
    let mut local = base.clone();
    let mut remote = base.clone();
    local.parts[0].name = "Đàn".into();
    remote.parts[0].name = "Đàn".into();
    let r = merge3(&base, &local, &remote);
    assert!(!r.conflict);
    assert_eq!(r.merged.parts[0].name, "Đàn");
}

#[test]
fn merge_snaps_meter_off_barline() {
    let base = piano_piece();
    let mut local = base.clone();
    let mut remote = base.clone();
    local.meters[0].beats = 3; // 3/4 từ đầu: ô dài 1440
    remote.meters.push(MeterChange {
        tick: 7680,
        beats: 2,
        beat_type: 4,
    });
    remote.meters[1].tick = 1920; // 3/4 từ ô 2 (đúng với 4/4, sai với 3/4)
    let r = merge3(&base, &local, &remote);
    assert!(r.conflict);
    validate(&r.merged).unwrap();
    // Mốc nhịp lệch đầu ô được bám về đầu ô gần nhất, KHÔNG bị bỏ.
    assert_eq!(
        r.merged
            .meters
            .iter()
            .map(|m| (m.tick, m.beats, m.beat_type))
            .collect::<Vec<_>>(),
        vec![(0, 3, 4), (1440, 3, 4), (7200, 2, 4)]
    );
}

/// Trạng thái giao diện tạo ra được: đổi nhịp ở ô 1 làm các mốc nhịp sau lệch đầu ô → gộp không được làm mất chúng.
#[test]
fn merge_keeps_meter_after_meter_change_at_start() {
    let mut base = piano_piece();
    base.meters[0].beats = 7;
    base.meters[0].beat_type = 8; // ô dài 1680; mốc 3/4 ở 3840 lệch đầu ô
    let mut local = base.clone();
    let mut remote = base.clone();
    local.title = "Trên máy".into();
    remote.title = "Máy chủ".into();
    let r = merge3(&base, &local, &remote);
    assert!(r.conflict);
    validate(&r.merged).unwrap();
    assert_eq!(
        r.merged
            .meters
            .iter()
            .map(|m| (m.tick, m.beats, m.beat_type))
            .collect::<Vec<_>>(),
        vec![(0, 7, 8), (3360, 3, 4)]
    );
}

/// Bộ sinh số ngẫu nhiên có seed cố định (xorshift64*).
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        self.0.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }

    fn below(&mut self, n: u64) -> u64 {
        self.next() % n.max(1)
    }
}

#[derive(Default)]
struct Edits {
    added: Vec<String>,
    deleted: Vec<String>,
    modified: Vec<String>,
}

fn random_edit(c: &mut Composition, rng: &mut Rng, tag: &str) -> Edits {
    let mut e = Edits::default();
    let ops = 1 + rng.below(12);
    for k in 0..ops {
        let pi = rng.below(c.parts.len() as u64) as usize;
        let p = &mut c.parts[pi];
        match rng.below(3) {
            0 => {
                let id = format!("{tag}{k}");
                p.notes.push(note(
                    &id,
                    rng.below(40) as i64 * 120,
                    120 * (1 + rng.below(8) as i64),
                    40 + rng.below(50) as i32,
                    1,
                ));
                e.added.push(id);
            }
            1 if !p.notes.is_empty() => {
                let i = rng.below(p.notes.len() as u64) as usize;
                let id = p.notes.remove(i).id;
                e.added.retain(|x| *x != id);
                e.modified.retain(|x| *x != id);
                e.deleted.push(id);
            }
            _ if !p.notes.is_empty() => {
                let i = rng.below(p.notes.len() as u64) as usize;
                p.notes[i].midi = 30 + rng.below(70) as i32;
                p.notes[i].vel = 1 + rng.below(127) as i32;
                let id = p.notes[i].id.clone();
                if !e.added.contains(&id) && !e.modified.contains(&id) {
                    e.modified.push(id);
                }
            }
            _ => {}
        }
    }
    e
}

#[test]
fn merge_fuzz_never_loses_one_sided_additions() {
    let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
    for round in 0..300 {
        let mut base = band_piece();
        // Bài gốc ngẫu nhiên thêm chút.
        let _ = random_edit(&mut base, &mut rng, "B");
        let mut local = base.clone();
        let mut remote = base.clone();
        let le = random_edit(&mut local, &mut rng, "L");
        let re = random_edit(&mut remote, &mut rng, "R");
        local.modified = rng.below(3) as f64;
        remote.modified = rng.below(3) as f64;
        let r = merge3(&base, &local, &remote);
        validate(&r.merged).unwrap_or_else(|e| panic!("vòng {round}: {e}"));
        let find = |id: &str| {
            r.merged
                .parts
                .iter()
                .flat_map(|p| p.notes.iter())
                .find(|n| n.id == id)
        };
        for id in le.added.iter().chain(&re.added) {
            assert!(
                find(id).is_some(),
                "vòng {round}: mất nốt {id} chỉ một phía thêm"
            );
        }
        // Xoá ở một phía mà phía kia không đụng tới → mất.
        for (del, other) in [(&le, &re), (&re, &le)] {
            for id in &del.deleted {
                if !other.modified.contains(id) && !other.deleted.contains(id) {
                    assert!(find(id).is_none(), "vòng {round}: nốt {id} đã xoá vẫn còn");
                }
            }
        }
        // Sửa ở một phía, phía kia không đụng → giữ bản sửa.
        for (edit, side, other) in [(&le, &local, &re), (&re, &remote, &le)] {
            for id in &edit.modified {
                if other.modified.contains(id) || other.deleted.contains(id) {
                    continue;
                }
                let want = side
                    .parts
                    .iter()
                    .flat_map(|p| p.notes.iter())
                    .find(|n| n.id == *id)
                    .unwrap();
                assert_eq!(find(id), Some(want), "vòng {round}: mất bản sửa của {id}");
            }
        }
        // Không có sửa chồng nhau → không xung đột.
        let overlap = le
            .modified
            .iter()
            .chain(&le.deleted)
            .any(|id| re.modified.contains(id) || re.deleted.contains(id));
        let edit_vs_delete = le.modified.iter().any(|id| re.deleted.contains(id))
            || re.modified.iter().any(|id| le.deleted.contains(id));
        if !overlap && !edit_vs_delete {
            assert!(!r.conflict, "vòng {round}: xung đột giả");
        }
        // Gộp với chính nó / không đổi.
        let same = merge3(&base, &local, &base);
        assert!(!same.conflict);
        assert_eq!(note_set(&same.merged), note_set(&local));
    }
}

#[test]
fn real_files_import_and_export() {
    let root = env!("CARGO_MANIFEST_DIR");
    // demo.mid: thời điểm nốt khớp parse_midi (cùng tempo map), xuất / nhập lại giữ nốt.
    let bytes = std::fs::read(format!("{root}/../../assets/songs/demo.mid")).unwrap();
    let c = import_midi_composition(&bytes, "demo.mid").unwrap();
    validate(&c).unwrap();
    let song = crate::parse_midi(&bytes, "demo").unwrap();
    let map = TempoMap::new(&c.tempos);
    let mut ours: Vec<(u8, f64)> = c
        .parts
        .iter()
        .filter(|p| !p.is_drums())
        .flat_map(|p| p.notes.iter())
        .filter(|n| (21..=108).contains(&n.midi))
        .map(|n| (n.midi as u8, map.seconds(n.tick as f64)))
        .collect();
    ours.sort_by(|a, b| a.1.total_cmp(&b.1).then(a.0.cmp(&b.0)));
    assert_eq!(ours.len(), song.notes.len());
    for (a, n) in ours.iter().zip(&song.notes) {
        assert_eq!(a.0, n.midi);
        assert!((a.1 - n.start).abs() < 2e-3, "{} ≠ {}", a.1, n.start);
    }
    let again = import_midi_composition(&composition_to_midi(&c), "demo").unwrap();
    assert_eq!(note_set(&again), note_set(&c));
    let xml = composition_to_musicxml(&c);
    crate::parse_musicxml(&xml, "demo").unwrap();
    let from_xml = import_musicxml_composition(xml.as_bytes(), "demo").unwrap();
    validate(&from_xml).unwrap();
    assert_eq!(from_xml.parts.len(), c.parts.len());

    // MusicXML có dấu lặp / khung thay đổi: đọc theo thứ tự viết, hợp lệ, xuất lại được.
    let bytes = std::fs::read(format!("{root}/tests/fixtures/repeat_endings.musicxml")).unwrap();
    let c = import_musicxml_composition(&bytes, "repeat_endings.musicxml").unwrap();
    validate(&c).unwrap();
    assert!(c.parts.iter().map(|p| p.notes.len()).sum::<usize>() > 0);
    crate::parse_musicxml(&composition_to_musicxml(&c), "x").unwrap();
    import_midi_composition(&composition_to_midi(&c), "x").unwrap();
}

#[test]
fn empty_composition_exports() {
    let c = Composition::empty("e", "");
    validate(&c).unwrap();
    let xml = composition_to_musicxml(&c);
    assert!(xml.contains("<score-partwise"));
    let midi = composition_to_midi(&c);
    assert!(midly::Smf::parse(&midi).is_ok());
    // Không có nốt → lỗi tiếng Việt.
    assert!(
        import_midi_composition(&midi, "x")
            .unwrap_err()
            .0
            .contains("không có nốt")
    );
    let r = merge3(&c, &c, &c);
    assert!(!r.conflict);
    assert_eq!(r.merged, c);
}

// ---------------------------------------------------------------------------------------------
// Dấu lặp

/// Bài piano `count` ô 4/4: ô m có nốt 60+m (nửa đầu), 72+m (phách 3), bè trái 48+m (cả ô).
/// Tempo 90 → 120 ở ô 1 → 140 giữa ô 2.
fn repeat_piece(count: i64, bars: Vec<BarMarks>) -> Composition {
    let mut c = Composition::empty("r", "Lặp");
    c.tempos = vec![
        TempoChange { tick: 0, bpm: 90.0 },
        TempoChange {
            tick: 1920,
            bpm: 120.0,
        },
        TempoChange {
            tick: 3840 + 960,
            bpm: 140.0,
        },
    ];
    let mut notes = Vec::new();
    for m in 0..count {
        let t = m * 1920;
        let k = m as i32;
        notes.push(note(&format!("a{m}"), t, 960, 60 + k, 1));
        notes.push(note(&format!("b{m}"), t + 960, 480, 72 + k, 1));
        notes.push(note(&format!("c{m}"), t, 1920, 48 + k, 2));
    }
    c.parts = vec![part("p1", "Piano", "piano", 2, notes)];
    c.bars = bars;
    c
}

fn bar(id: &str, measure: i64) -> BarMarks {
    BarMarks {
        id: id.to_string(),
        tick: measure * 1920,
        ..Default::default()
    }
}

fn order_of(c: &Composition) -> Vec<usize> {
    play_order(c).order.iter().map(|m| m.measure).collect()
}

/// |: A :|1. B :|2. C | D
fn volta_piece() -> Composition {
    repeat_piece(
        4,
        vec![
            BarMarks {
                repeat_start: Some(true),
                ..bar("b1", 0)
            },
            BarMarks {
                ending: Some(vec![1]),
                repeat_end: Some(2),
                ..bar("b2", 1)
            },
            BarMarks {
                ending: Some(vec![2]),
                ..bar("b3", 2)
            },
        ],
    )
}

/// 0 | 1 (segno) | 2 (To Coda) | 3 (D.S. al Coda) | 4 (coda) | 5
fn ds_al_coda_piece() -> Composition {
    repeat_piece(
        6,
        vec![
            BarMarks {
                segno: Some(true),
                ..bar("s", 1)
            },
            BarMarks {
                to_coda: Some(true),
                ..bar("t", 2)
            },
            BarMarks {
                jump: Some(Jump::Ds),
                ..bar("j", 3)
            },
            BarMarks {
                coda: Some(true),
                ..bar("c", 4)
            },
        ],
    )
}

/// |: 0 1 :| 2 (Fine) | 3 (D.C. al Fine)
fn dc_al_fine_piece() -> Composition {
    repeat_piece(
        4,
        vec![
            BarMarks {
                repeat_end: Some(2),
                ..bar("e", 1)
            },
            BarMarks {
                fine: Some(true),
                ..bar("f", 2)
            },
            BarMarks {
                jump: Some(Jump::Dc),
                ..bar("d", 3)
            },
        ],
    )
}

/// |: 0 |1.2. 1 :|3. 2 | 3 — dấu lặp 3 lượt.
fn three_pass_piece() -> Composition {
    repeat_piece(
        4,
        vec![
            BarMarks {
                repeat_start: Some(true),
                ..bar("a", 0)
            },
            BarMarks {
                ending: Some(vec![1, 2]),
                repeat_end: Some(3),
                ..bar("b", 1)
            },
            BarMarks {
                ending: Some(vec![3]),
                ending_stop: Some(true),
                ..bar("c", 2)
            },
        ],
    )
}

#[test]
fn play_order_expands_repeats_and_voltas() {
    let c = volta_piece();
    validate(&c).unwrap();
    assert_eq!(order_of(&c), vec![0, 1, 0, 2, 3]);
    let p = play_order(&c);
    assert!(p.problems.is_empty());
    assert_eq!(
        p.order[2],
        PlayMeasure {
            measure: 0,
            start_tick: 0,
            end_tick: 1920
        }
    );
    assert_eq!(p.order[3].start_tick, 3840);
    assert_eq!(order_of(&three_pass_piece()), vec![0, 1, 0, 1, 0, 2, 3]);
    // Không có dấu lặp: mọi ô theo thứ tự viết.
    assert_eq!(order_of(&repeat_piece(3, Vec::new())), vec![0, 1, 2]);
}

#[test]
fn play_order_dal_segno_al_coda_and_da_capo_al_fine() {
    let c = ds_al_coda_piece();
    validate(&c).unwrap();
    assert_eq!(order_of(&c), vec![0, 1, 2, 3, 1, 2, 4, 5]);
    let c = dc_al_fine_piece();
    validate(&c).unwrap();
    assert_eq!(order_of(&c), vec![0, 1, 0, 1, 2, 3, 0, 1, 2]);
    // D.S. không có segno → báo vấn đề, phát tiếp.
    let mut c = repeat_piece(2, vec![bar("x", 1)]);
    c.bars[0].jump = Some(Jump::Ds);
    let p = play_order(&c);
    assert_eq!(p.order.len(), 3, "2 ô nốt + ô có đổi tempo");
    assert_eq!(p.problems.len(), 1);
    assert_eq!(p.problems[0].measure, Some(1));
    // D.C. ở ô trống sau nội dung: ô đó vẫn có trong lưới và được phát.
    let mut c = repeat_piece(2, vec![bar("x", 3)]);
    c.bars[0].jump = Some(Jump::Dc);
    validate(&c).unwrap();
    assert_eq!(order_of(&c), vec![0, 1, 2, 3, 0, 1, 2, 3]);
    let json = serde_json::to_value(play_order(&c)).unwrap();
    assert_eq!(json["order"][1]["startTick"], 1920);
    assert_eq!(json["order"][1]["endTick"], 3840);
    assert!(json["problems"].as_array().unwrap().is_empty());
}

/// Bài → MusicXML → `parse_musicxml` (bản phát): thứ tự ô, thời điểm ô và nốt khớp
/// `play_order` + tempo map của bài đã trải ra (±1 ms).
fn assert_musicxml_plays_like(c: &Composition) {
    let xml = composition_to_musicxml(c);
    let song = crate::parse_musicxml(&xml, "x").unwrap();
    let order = play_order(c).order;
    let measures = song.measures.as_ref().unwrap();
    let written: Vec<usize> = measures.iter().map(|m| m.score_index as usize).collect();
    let expected: Vec<usize> = order.iter().map(|m| m.measure).collect();
    assert_eq!(written, expected, "{xml}");
    let u = unrolled(c);
    assert!(u.bars.is_empty());
    let map = TempoMap::new(&u.tempos);
    let mut pos = 0i64;
    for (k, m) in order.iter().enumerate() {
        let want = map.seconds(pos as f64);
        assert!(
            (measures[k].start - want).abs() < 1e-3,
            "ô phát {k}: {} ≠ {want}",
            measures[k].start
        );
        pos += m.end_tick - m.start_tick;
    }
    let mut want: Vec<(u8, f64, f64)> = u.parts[0]
        .notes
        .iter()
        .map(|n| {
            (
                n.midi as u8,
                map.seconds(n.tick as f64),
                map.seconds(n.end() as f64),
            )
        })
        .collect();
    want.sort_by(|a, b| a.1.total_cmp(&b.1).then(a.0.cmp(&b.0)));
    let mut got: Vec<(u8, f64, f64)> = song
        .notes
        .iter()
        .map(|n| (n.midi, n.start, n.end))
        .collect();
    got.sort_by(|a, b| a.1.total_cmp(&b.1).then(a.0.cmp(&b.0)));
    assert_eq!(got.len(), want.len());
    for (g, w) in got.iter().zip(&want) {
        assert_eq!(g.0, w.0);
        assert!(
            (g.1 - w.1).abs() < 1e-3,
            "đầu nốt {}: {} ≠ {}",
            g.0,
            g.1,
            w.1
        );
        assert!(
            (g.2 - w.2).abs() < 1e-3,
            "cuối nốt {}: {} ≠ {}",
            g.0,
            g.2,
            w.2
        );
    }
}

#[test]
fn musicxml_with_repeats_plays_like_composition() {
    for c in [
        volta_piece(),
        three_pass_piece(),
        ds_al_coda_piece(),
        dc_al_fine_piece(),
    ] {
        assert_musicxml_plays_like(&c);
    }
    let xml = composition_to_musicxml(&volta_piece());
    assert!(xml.contains(
        "<barline location=\"left\"><bar-style>heavy-light</bar-style><repeat direction=\"forward\"/></barline>"
    ));
    assert!(xml.contains("<ending number=\"1\" type=\"start\">1.</ending>"));
    assert!(xml.contains(
        "<barline location=\"right\"><bar-style>light-heavy</bar-style><ending number=\"1\" type=\"stop\"/><repeat direction=\"backward\"/></barline>"
    ));
    assert!(xml.contains("<ending number=\"2\" type=\"discontinue\"/>"));
    let xml = composition_to_musicxml(&three_pass_piece());
    assert!(xml.contains("<ending number=\"1, 2\" type=\"start\">1, 2.</ending>"));
    assert!(xml.contains("<repeat direction=\"backward\" times=\"3\"/>"));
    assert!(xml.contains("<ending number=\"3\" type=\"stop\"/>"));
    let xml = composition_to_musicxml(&ds_al_coda_piece());
    assert!(xml.contains("<segno/></direction-type><staff>1</staff><sound segno=\"segno\"/>"));
    assert!(xml.contains("<coda/></direction-type><staff>1</staff><sound coda=\"coda\"/>"));
    assert!(xml.contains("<words>D.S. al Coda</words>"));
    assert!(xml.contains("<words>To Coda</words>"));
    let xml = composition_to_musicxml(&dc_al_fine_piece());
    assert!(xml.contains(
        "<words>D.C. al Fine</words></direction-type><staff>1</staff><sound dacapo=\"yes\"/>"
    ));
    assert!(
        xml.contains("<words>Fine</words></direction-type><staff>1</staff><sound fine=\"yes\"/>")
    );

    // `:|` 2 lượt trong nhóm khung tới số 3: phải ghi rõ times="2", không thì trình đọc suy ra 3.
    let mut c = three_pass_piece();
    c.bars[1].repeat_end = Some(2);
    assert_eq!(order_of(&c), vec![0, 1, 0, 1, 3]);
    let xml = composition_to_musicxml(&c);
    assert!(
        xml.contains("<repeat direction=\"backward\" times=\"2\"/>"),
        "{xml}"
    );
    assert_musicxml_plays_like(&c);
    let back = import_musicxml_composition(xml.as_bytes(), "x").unwrap();
    assert_eq!(order_of(&back), order_of(&c));

    // Bè piano không phải part đầu: part khác chỉ mang `<sound>` nhưng parse_musicxml (chọn
    // part piano) vẫn mở đúng dấu lặp.
    let mut c = ds_al_coda_piece();
    let voice = part("v", "Giọng", "voice", 1, vec![note("v1", 0, 480, 67, 1)]);
    c.parts.insert(0, voice);
    let xml = composition_to_musicxml(&c);
    assert!(xml.contains("<sound dalsegno=\"segno\"/>"));
    let song = crate::parse_musicxml(&xml, "x").unwrap();
    let written: Vec<u32> = song
        .measures
        .unwrap()
        .iter()
        .map(|m| m.score_index)
        .collect();
    assert_eq!(written, vec![0, 1, 2, 3, 1, 2, 4, 5]);
}

#[test]
fn musicxml_import_keeps_repeats_and_round_trips() {
    // Nhập lại bản xuất: bars giống hệt (trừ id; `endingStop` ngầm được ghi ra thành tường minh).
    for c in [
        volta_piece(),
        three_pass_piece(),
        ds_al_coda_piece(),
        dc_al_fine_piece(),
    ] {
        let back =
            import_musicxml_composition(composition_to_musicxml(&c).as_bytes(), "x").unwrap();
        validate(&back).unwrap();
        let strip = |c: &Composition| -> Vec<BarMarks> {
            c.bars
                .iter()
                .map(|b| BarMarks {
                    id: String::new(),
                    ending_stop: None,
                    ..b.clone()
                })
                .filter(|b| !b.is_blank())
                .collect()
        };
        assert_eq!(strip(&back), strip(&c));
        assert_eq!(order_of(&back), order_of(&c));
        // Chữ "D.S. al Coda"… không thành chú thích.
        assert!(back.marks.is_empty(), "{:?}", back.marks);
    }

    // File thật có khung volta: parse_musicxml(file) ≡ nhập → xuất → parse_musicxml.
    let root = env!("CARGO_MANIFEST_DIR");
    let bytes = std::fs::read(format!("{root}/tests/fixtures/repeat_endings.musicxml")).unwrap();
    let direct = crate::parse_musicxml_bytes(&bytes, "x").unwrap();
    let c = import_musicxml_composition(&bytes, "x").unwrap();
    validate(&c).unwrap();
    assert!(!c.bars.is_empty());
    let again = crate::parse_musicxml(&composition_to_musicxml(&c), "x").unwrap();
    let idx = |s: &crate::Song| -> Vec<u32> {
        s.measures
            .as_ref()
            .unwrap()
            .iter()
            .map(|m| m.score_index)
            .collect()
    };
    assert_eq!(idx(&again), idx(&direct));
    let ours: Vec<u32> = play_order(&c)
        .order
        .iter()
        .map(|m| m.measure as u32)
        .collect();
    assert_eq!(ours, idx(&direct));
    assert_eq!(again.notes.len(), direct.notes.len());
    for (a, d) in again.notes.iter().zip(&direct.notes) {
        assert_eq!(a.midi, d.midi);
        assert!(
            (a.start - d.start).abs() < 1e-3,
            "{} ≠ {}",
            a.start,
            d.start
        );
        assert!((a.end - d.end).abs() < 1e-3, "{} ≠ {}", a.end, d.end);
    }
}

#[test]
fn midi_export_follows_play_order() {
    let mut c = volta_piece();
    // Lời 2 dòng ở ô lặp: lượt 1 hát dòng 1, lượt 2 hát dòng 2.
    c.parts[0].notes[0].lyrics = Some(vec![
        Some(Lyric {
            text: "một".into(),
            syllabic: Syllabic::Single,
            extend: None,
        }),
        Some(Lyric {
            text: "hai".into(),
            syllabic: Syllabic::Single,
            extend: None,
        }),
    ]);
    let order = play_order(&c).order;
    let expected: usize = order
        .iter()
        .map(|m| {
            c.parts[0]
                .notes
                .iter()
                .filter(|n| n.tick >= m.start_tick && n.tick < m.end_tick)
                .count()
        })
        .sum();
    assert_eq!(expected, 15);
    let bytes = composition_to_midi(&c);
    let smf = midly::Smf::parse(&bytes).unwrap();
    let mut on = 0;
    let mut lyrics = Vec::new();
    for t in &smf.tracks {
        for e in t {
            match e.kind {
                midly::TrackEventKind::Midi {
                    message: midly::MidiMessage::NoteOn { vel, .. },
                    ..
                } if vel > 0 => on += 1,
                midly::TrackEventKind::Meta(midly::MetaMessage::Lyric(l)) => {
                    lyrics.push(String::from_utf8_lossy(l).to_string());
                }
                _ => {}
            }
        }
    }
    assert_eq!(on, expected);
    assert_eq!(lyrics, vec!["một", "hai"]);
    // Nhập lại: nốt theo thứ tự phát, tempo theo ô phát (ô 0 lần 2 lại là 90 bpm).
    let back = import_midi_composition(&bytes, "x").unwrap();
    assert_eq!(back.parts.iter().map(|p| p.notes.len()).sum::<usize>(), 15);
    let tempo_at = |t: i64| {
        back.tempos
            .iter()
            .rev()
            .find(|x| x.tick <= t)
            .map(|x| x.bpm.round())
    };
    assert_eq!(tempo_at(0), Some(90.0));
    assert_eq!(tempo_at(1920), Some(120.0));
    assert_eq!(tempo_at(3840), Some(90.0));
    assert_eq!(tempo_at(5760), Some(120.0));
    assert_eq!(tempo_at(5760 + 960), Some(140.0));
}

#[test]
fn merge_bars_by_tick_and_snap_to_barlines() {
    let base = repeat_piece(
        4,
        vec![BarMarks {
            repeat_start: Some(true),
            ..bar("b1", 0)
        }],
    );
    let mut local = base.clone();
    let mut remote = base.clone();
    local.bars.push(BarMarks {
        repeat_end: Some(2),
        ..bar("L", 1)
    });
    remote.bars.push(BarMarks {
        jump: Some(Jump::Dc),
        ..bar("R", 3)
    });
    let r = merge3(
        &base,
        &with_modified(local, 1.0),
        &with_modified(remote, 2.0),
    );
    assert!(!r.conflict);
    validate(&r.merged).unwrap();
    let ticks: Vec<i64> = r.merged.bars.iter().map(|b| b.tick).collect();
    assert_eq!(ticks, vec![0, 1920, 5760]);
    assert_eq!(r.merged.bars[1].id, "L");
    assert_eq!(r.merged.bars[2].id, "R");

    // Cùng ô, sửa loại dấu khác nhau → gộp từng loại; cùng thêm dấu giống nhau (id khác) →
    // không xung đột.
    let mut local = base.clone();
    let mut remote = base.clone();
    local.bars[0].repeat_end = Some(3);
    remote.bars[0].fine = Some(true);
    local.bars.push(BarMarks {
        segno: Some(true),
        ..bar("x1", 2)
    });
    remote.bars.push(BarMarks {
        segno: Some(true),
        ..bar("x2", 2)
    });
    let r = merge3(
        &base,
        &with_modified(local, 1.0),
        &with_modified(remote, 2.0),
    );
    assert!(!r.conflict);
    assert_eq!(r.merged.bars[0].repeat_end, Some(3));
    assert_eq!(r.merged.bars[0].fine, Some(true));
    assert_eq!(r.merged.bars[1].id, "x1");

    // Cùng sửa số lượt khác nhau → bên mới hơn thắng + conflict.
    let mut local = base.clone();
    let mut remote = base.clone();
    local.bars[0].repeat_end = Some(3);
    remote.bars[0].repeat_end = Some(4);
    let r = merge3(
        &base,
        &with_modified(local, 5.0),
        &with_modified(remote, 9.0),
    );
    assert!(r.conflict);
    assert_eq!(r.merged.bars[0].repeat_end, Some(4));

    // Một phía đổi nhịp 4/4 → 3/4, phía kia thêm dấu ở tick 3840 (ô 2 của 4/4): bám về vạch
    // gần nhất của lưới 3/4 (4320), conflict.
    let mut local = base.clone();
    let mut remote = base.clone();
    local.meters[0].beats = 3;
    remote.bars.push(BarMarks {
        jump: Some(Jump::Dc),
        ..bar("R", 2)
    });
    let r = merge3(
        &base,
        &with_modified(local, 1.0),
        &with_modified(remote, 2.0),
    );
    assert!(r.conflict);
    validate(&r.merged).unwrap();
    assert_eq!(r.merged.bars[1].tick, 4320);
}

#[test]
fn bars_validate_serde_and_normalize() {
    let c = volta_piece();
    validate(&c).unwrap();
    let err = |f: &dyn Fn(&mut Composition)| {
        let mut c = volta_piece();
        f(&mut c);
        validate(&c).unwrap_err().0
    };
    assert!(err(&|c| c.bars[1].tick = 2000).contains("không nằm ở đầu ô nhịp"));
    assert!(err(&|c| c.bars[0].tick = -1920).contains("tick âm"));
    assert!(err(&|c| c.bars[1].tick = 0).contains("tăng dần"));
    assert!(err(&|c| c.bars[1].repeat_end = Some(1)).contains("số lượt lặp phải trong 2..10"));
    assert!(err(&|c| c.bars[1].repeat_end = Some(11)).contains("2..10"));
    assert!(err(&|c| c.bars[1].ending = Some(vec![0])).contains("1..10"));
    assert!(err(&|c| c.bars[1].ending = Some(vec![1, 1])).contains("trùng"));
    assert!(err(&|c| c.bars[1].ending = Some(Vec::new())).contains("ít nhất"));
    assert!(err(&|c| c.bars[1].id = "b1".into()).contains("trùng id"));
    let e = err(&|c| c.bars[1].tick = 2000);
    assert!(e.starts_with("Bài sáng tác không hợp lệ: dấu lặp"), "{e}");

    // JSON của TS: đọc / ghi đúng tên trường, thiếu `bars` = rỗng và không ghi ra.
    let json = r#"{"id":"b9","tick":1920,"repeatStart":true,"repeatEnd":3,"ending":[1,2],
        "endingStop":true,"segno":true,"coda":false,"jump":"ds","toCoda":true,"fine":true}"#;
    let b: BarMarks = serde_json::from_str(json).unwrap();
    assert_eq!(b.jump, Some(Jump::Ds));
    assert_eq!(b.ending, Some(vec![1, 2]));
    let back = serde_json::to_value(&b).unwrap();
    assert_eq!(
        back,
        serde_json::from_str::<serde_json::Value>(json).unwrap()
    );
    let minimal: BarMarks = serde_json::from_str(r#"{"id":"x","tick":0,"jump":"dc"}"#).unwrap();
    assert_eq!(
        serde_json::to_string(&minimal).unwrap(),
        r#"{"id":"x","tick":0,"jump":"dc"}"#
    );
    let empty = serde_json::to_value(Composition::empty("e", "")).unwrap();
    assert!(empty.get("bars").is_none());
    let with: Composition = serde_json::from_value(serde_json::to_value(&c).unwrap()).unwrap();
    assert_eq!(with.bars, c.bars);
    assert!(with.extra.is_empty(), "bars không lọt vào extra");

    // Chuẩn hoá: lệch vạch → bám vạch gần nhất, trùng ô → gộp, sắp lại.
    let mut c = repeat_piece(4, Vec::new());
    c.bars = vec![
        BarMarks {
            jump: Some(Jump::Dc),
            ..bar("z", 3)
        },
        BarMarks {
            tick: 1900,
            repeat_end: Some(2),
            ..bar("y", 0)
        },
        BarMarks {
            tick: 2000,
            fine: Some(true),
            ..bar("w", 0)
        },
        BarMarks {
            tick: -5,
            repeat_start: Some(true),
            ..bar("v", 0)
        },
    ];
    let n = normalized_bars(&c);
    let ticks: Vec<i64> = n.iter().map(|b| b.tick).collect();
    assert_eq!(ticks, vec![0, 1920, 5760]);
    assert_eq!(n[1].repeat_end, Some(2));
    assert_eq!(n[1].fine, Some(true));
    assert_eq!(n[1].id, "y");
    // Bài lệch vạch vẫn phát / ghi được (đã chuẩn hoá): |: 0 1 :| 2 | 3 D.C. → Fine ở ô 1.
    assert_eq!(order_of(&c), vec![0, 1, 0, 1, 2, 3, 0, 1]);
    crate::parse_musicxml(&composition_to_musicxml(&c), "x").unwrap();
}
