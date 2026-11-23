use super::*;

const EPS: f64 = 1e-6;

fn approx(a: f64, b: f64) -> bool {
    (a - b).abs() < EPS
}

/// Bản nhạc partwise từ các part (tên, nội dung các `<measure>`).
fn score(parts: &[(&str, &str)]) -> String {
    let mut list = String::new();
    let mut body = String::new();
    for (i, (name, measures)) in parts.iter().enumerate() {
        list.push_str(&format!(
            r#"<score-part id="P{i}"><part-name>{name}</part-name></score-part>"#
        ));
        body.push_str(&format!(r#"<part id="P{i}">{measures}</part>"#));
    }
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0"><part-list>{list}</part-list>{body}</score-partwise>"#
    )
}

/// Note có cao độ; `extra` chèn vào trong `<note>` (chord, tie, staff, notations…).
fn n(step: &str, octave: i32, dur: u32, extra: &str) -> String {
    format!(
        "<note>{}<pitch><step>{step}</step><octave>{octave}</octave></pitch><duration>{dur}</duration>{}</note>",
        if extra.contains("<chord/>") {
            "<chord/>"
        } else {
            ""
        },
        extra.replace("<chord/>", "")
    )
}

fn rest(dur: u32, extra: &str) -> String {
    format!("<note><rest/><duration>{dur}</duration>{extra}</note>")
}

/// Thuộc tính đầu bài: divisions, nhịp, số khuông.
fn attrs(div: u32, beats: u32, beat_type: u32, staves: u32) -> String {
    format!(
        "<attributes><divisions>{div}</divisions><time><beats>{beats}</beats><beat-type>{beat_type}</beat-type></time><staves>{staves}</staves></attributes>"
    )
}

fn tempo(bpm: f64) -> String {
    format!(
        r#"<direction><direction-type><words>T</words></direction-type><sound tempo="{bpm}"/></direction>"#
    )
}

fn measure(number: u32, content: &str) -> String {
    format!(r#"<measure number="{number}">{content}</measure>"#)
}

fn parse(xml: &str) -> Song {
    parse_musicxml(xml, "test").unwrap()
}

fn starts(song: &Song) -> Vec<(u8, f64, f64)> {
    song.notes
        .iter()
        .map(|n| (n.midi, n.start, n.end))
        .collect()
}

fn warnings(song: &Song, kind: SongWarningKind) -> Vec<&SongWarning> {
    song.warnings
        .as_ref()
        .unwrap()
        .iter()
        .filter(|w| w.kind == kind)
        .collect()
}

#[test]
fn chords_staff_hands_and_default_tempo() {
    // 4/4, divisions 1, không ghi tempo → 100 bpm (0.6 s mỗi phách đen).
    let m1 = format!(
        "{}{}{}{}{}{}",
        attrs(1, 4, 4, 2),
        n("C", 4, 2, "<staff>1</staff>"),
        n("E", 4, 2, "<chord/><staff>1</staff>"),
        n("G", 4, 2, "<chord/><staff>1</staff>"),
        n("D", 4, 2, "<staff>1</staff>"),
        "<backup><duration>4</duration></backup>",
    ) + &n("C", 3, 4, "<staff>2</staff>");
    let song = parse(&score(&[("Piano", &measure(1, &m1))]));
    let got = starts(&song);
    assert_eq!(
        got.iter()
            .map(|&(m, s, _)| (m, (s * 10.0).round() / 10.0))
            .collect::<Vec<_>>(),
        vec![(48, 0.0), (60, 0.0), (64, 0.0), (67, 0.0), (62, 1.2)]
    );
    assert!(approx(got[0].2, 2.4) && approx(got[1].2, 1.2));
    let hands: Vec<Hand> = song.notes.iter().map(|n| n.hand).collect();
    assert_eq!(hands, vec![Hand::L, Hand::R, Hand::R, Hand::R, Hand::R]);
    assert_eq!(song.source, Some(SongSource::Musicxml));
    assert_eq!(song.tracks.len(), 1);
    assert_eq!(song.tracks[0].hand, TrackHand::Both);
    assert_eq!(song.tracks[0].note_count, 5);
    assert_eq!(song.range, (48, 67));
    assert!(approx(song.duration, 2.4));
    let ms = song.measures.as_ref().unwrap();
    assert_eq!(ms.len(), 1);
    assert_eq!(
        (ms[0].beats, ms[0].beat_type, ms[0].number.as_str()),
        (4, 4, "1")
    );
    assert!(approx(ms[0].end, 2.4));
    assert!(
        song.warnings.as_ref().unwrap().is_empty(),
        "{:?}",
        song.warnings
    );
    assert!(
        song.notes
            .iter()
            .all(|n| n.velocity == DEFAULT_VELOCITY && n.measure == Some(0))
    );
}

#[test]
fn backup_forward_and_voices() {
    // Voice 1: nốt tròn; voice 2 (khuông 2): forward 2 phách rồi nốt trắng. 120 bpm.
    let m1 = format!(
        "{}{}{}{}{}{}",
        attrs(2, 4, 4, 2),
        tempo(120.0),
        n("C", 5, 8, "<voice>1</voice><staff>1</staff>"),
        "<backup><duration>8</duration></backup>",
        "<forward><duration>4</duration><voice>2</voice><staff>2</staff></forward>",
        n("C", 3, 4, "<voice>2</voice><staff>2</staff>"),
    );
    let song = parse(&score(&[("Piano", &measure(1, &m1))]));
    let got = starts(&song);
    assert_eq!(got.len(), 2);
    assert_eq!((got[0].0, got[1].0), (72, 48));
    assert!(approx(got[0].1, 0.0) && approx(got[0].2, 2.0));
    assert!(approx(got[1].1, 1.0) && approx(got[1].2, 2.0));
    assert_eq!((song.notes[0].hand, song.notes[1].hand), (Hand::R, Hand::L));
}

#[test]
fn ties_merge_across_measures_and_divisions_change() {
    // Ô 1: divisions 1, C4 trắng (nối) + E4 trắng. Ô 2: divisions 4, C4 đen (hết nối), D4 đen.
    let m1 = format!(
        "{}{}{}",
        attrs(1, 2, 4, 1),
        tempo(60.0),
        n("C", 4, 2, r#"<tie type="start"/>"#),
    );
    let m2 = format!(
        "<attributes><divisions>4</divisions></attributes>{}{}",
        n("C", 4, 4, r#"<tie type="stop"/>"#),
        n("D", 4, 4, ""),
    );
    let song = parse(&score(&[("Piano", &(measure(1, &m1) + &measure(2, &m2)))]));
    let got = starts(&song);
    assert_eq!(got.len(), 2, "{got:?}");
    assert_eq!(got[0].0, 60);
    assert!(approx(got[0].1, 0.0) && approx(got[0].2, 3.0));
    assert_eq!(got[1].0, 62);
    assert!(approx(got[1].1, 3.0) && approx(got[1].2, 4.0));
    assert_eq!(song.notes[0].measure, Some(0));
    assert_eq!(song.notes[1].measure, Some(1));
    // Chỉ dùng <tied> (không có <tie>) cũng gộp được.
    let m = format!(
        "{}{}{}",
        attrs(1, 4, 4, 1),
        n("A", 4, 2, r#"<notations><tied type="start"/></notations>"#),
        n("A", 4, 2, r#"<notations><tied type="stop"/></notations>"#),
    );
    let song = parse(&score(&[("Piano", &measure(1, &m))]));
    assert_eq!(song.notes.len(), 1);
    assert!(approx(song.notes[0].end, 2.4));
}

#[test]
fn tempo_changes_sound_and_metronome() {
    // Ô 1: 60 bpm (4 s). Ô 2: 120 bpm từ đầu ô, rồi giữa ô metronome đen chấm = 40 (= 60 đen/phút).
    let metronome = r#"<direction><direction-type><metronome><beat-unit>quarter</beat-unit><beat-unit-dot/><per-minute>40</per-minute></metronome></direction-type></direction>"#;
    let m1 = format!("{}{}{}", attrs(1, 4, 4, 1), tempo(60.0), n("C", 4, 4, ""));
    let m2 = format!(
        "{}{}{}{}",
        tempo(120.0),
        n("D", 4, 2, ""),
        metronome,
        n("E", 4, 2, ""),
    );
    let song = parse(&score(&[("Piano", &(measure(1, &m1) + &measure(2, &m2)))]));
    let got = starts(&song);
    assert!(approx(got[1].1, 4.0) && approx(got[1].2, 5.0), "{got:?}");
    assert!(approx(got[2].1, 5.0) && approx(got[2].2, 7.0), "{got:?}");
    let ms = song.measures.as_ref().unwrap();
    assert!(approx(ms[1].start, 4.0) && approx(ms[1].end, 7.0));
}

#[test]
fn repeats_and_volta_endings_expand() {
    // 1 |: 2 |1. 3 :|2. 4 |
    let m = |num: u32, step: &str, bar: &str| measure(num, &format!("{bar}{}", n(step, 4, 4, "")));
    let body = format!(
        "{}{}{}{}",
        measure(
            1,
            &format!("{}{}{}", attrs(1, 4, 4, 1), tempo(60.0), n("C", 4, 4, ""))
        ),
        m(
            2,
            "D",
            r#"<barline location="left"><repeat direction="forward"/></barline>"#
        ),
        m(
            3,
            "E",
            r#"<barline location="left"><ending number="1" type="start"/></barline><barline location="right"><ending number="1" type="stop"/><repeat direction="backward"/></barline>"#
        ),
        m(
            4,
            "F",
            r#"<barline location="left"><ending number="2" type="start"/></barline><barline location="right"><ending number="2" type="discontinue"/></barline>"#
        ),
    );
    let song = parse(&score(&[("Piano", &body)]));
    let ms = song.measures.as_ref().unwrap();
    let order: Vec<u32> = ms.iter().map(|m| m.score_index).collect();
    assert_eq!(order, vec![0, 1, 2, 1, 3]);
    let labels: Vec<&str> = ms.iter().map(|m| m.number.as_str()).collect();
    assert_eq!(labels, vec!["1", "2", "3", "2", "4"]);
    let pitches: Vec<u8> = song.notes.iter().map(|n| n.midi).collect();
    assert_eq!(pitches, vec![60, 62, 64, 62, 65]);
    let measure_of: Vec<u32> = song.notes.iter().map(|n| n.measure.unwrap()).collect();
    assert_eq!(measure_of, vec![0, 1, 2, 3, 4]);
    assert!(approx(song.notes[3].start, 12.0) && approx(song.duration, 20.0));
    assert!(
        ms.iter()
            .enumerate()
            .all(|(k, m)| m.index == k as u32 && approx(m.start, 4.0 * k as f64))
    );
}

#[test]
fn da_capo_al_fine_from_sound() {
    let body = format!(
        "{}{}{}",
        measure(
            1,
            &format!("{}{}{}", attrs(1, 4, 4, 1), tempo(60.0), n("C", 4, 4, ""))
        ),
        measure(2, &format!(r#"{}<sound fine="yes"/>"#, n("D", 4, 4, ""))),
        measure(
            3,
            &format!(
                r#"{}<direction><direction-type><words>D.C. al Fine</words></direction-type><sound dacapo="yes"/></direction>"#,
                n("E", 4, 4, "")
            )
        ),
    );
    let song = parse(&score(&[("Piano", &body)]));
    let pitches: Vec<u8> = song.notes.iter().map(|n| n.midi).collect();
    assert_eq!(pitches, vec![60, 62, 64, 60, 62]);
    assert!(warnings(&song, SongWarningKind::Other).is_empty());
}

#[test]
fn text_only_da_capo_warns() {
    let body = measure(
        1,
        &format!(
            "{}{}<direction><direction-type><words>D.C. al Fine</words></direction-type></direction>",
            attrs(1, 4, 4, 1),
            n("C", 4, 4, "")
        ),
    );
    let song = parse(&score(&[("Piano", &body)]));
    let w = warnings(&song, SongWarningKind::Other);
    assert_eq!(w.len(), 1);
    assert_eq!(w[0].score_index, Some(0));
}

#[test]
fn fingering_pedal_dynamics_and_grace() {
    let pedal = |t: &str| {
        format!(r#"<direction><direction-type><pedal type="{t}"/></direction-type></direction>"#)
    };
    let m1 = format!(
        "{}{}{}{}{}{}{}{}{}{}",
        attrs(1, 4, 4, 1),
        tempo(60.0),
        r#"<direction><direction-type><dynamics><p/></dynamics></direction-type></direction>"#,
        pedal("start"),
        // Grace note: bỏ, không chiếm thời gian.
        r#"<note><grace/><pitch><step>B</step><octave>3</octave></pitch></note>"#,
        n(
            "C",
            4,
            1,
            r#"<notations><technical><fingering>1</fingering><fingering substitution="yes">2</fingering></technical></notations>"#
        ),
        n(
            "D",
            4,
            1,
            "<notations><technical><fingering>7</fingering></technical></notations>"
        ),
        pedal("change"),
        r#"<direction><direction-type><dynamics><f/></dynamics></direction-type><sound dynamics="100"/></direction>"#,
        n("E", 4, 1, ""),
    ) + &pedal("stop")
        + &n(
            "F",
            4,
            1,
            r#"<notations><technical><fingering>4</fingering></technical></notations>"#,
        )
        + r#"<note><cue/><pitch><step>G</step><octave>4</octave></pitch><duration>0</duration></note>"#;
    let song = parse(&score(&[("Piano", &measure(1, &m1))]));
    let pitches: Vec<u8> = song.notes.iter().map(|n| n.midi).collect();
    assert_eq!(pitches, vec![60, 62, 64, 65]);
    assert!(
        approx(song.notes[0].start, 0.0),
        "grace không được chiếm thời gian"
    );
    let fingers: Vec<Option<u8>> = song.notes.iter().map(|n| n.finger).collect();
    assert_eq!(fingers, vec![Some(1), None, None, Some(4)]);
    assert!(approx(song.notes[0].velocity, 49.0 / 127.0));
    assert!(
        approx(song.notes[2].velocity, 90.0 / 127.0),
        "sound dynamics thắng ký hiệu f"
    );
    let pedal: Vec<(f64, bool)> = song.pedal.iter().map(|p| (p.time, p.down)).collect();
    assert_eq!(pedal.len(), 4, "{pedal:?}");
    assert!(approx(pedal[0].0, 0.0) && pedal[0].1);
    assert!(approx(pedal[1].0, 2.0) && !pedal[1].1);
    assert!(approx(pedal[2].0, 2.0 + PEDAL_CHANGE_GAP) && pedal[2].1);
    assert!(approx(pedal[3].0, 3.0) && !pedal[3].1);
}

#[test]
fn pickup_measure_and_duration_warning() {
    let pickup = format!(
        r#"<measure number="0" implicit="yes">{}{}{}</measure>"#,
        attrs(1, 3, 4, 1),
        tempo(60.0),
        n("G", 4, 1, "")
    );
    let full = measure(1, &(n("C", 5, 2, "") + &n("E", 5, 1, "")));
    let short = measure(2, &n("D", 5, 2, "")); // thiếu 1 phách
    let last = measure(3, &n("C", 5, 1, "")); // ô cuối: không kiểm tra
    let song = parse(&score(&[("Piano", &(pickup + &full + &short + &last))]));
    let ms = song.measures.as_ref().unwrap();
    assert!(approx(ms[0].end, 1.0) && approx(ms[1].start, 1.0) && approx(ms[2].start, 4.0));
    assert!(approx(ms[3].start, 6.0), "ô thiếu phách dài theo nội dung");
    let w = warnings(&song, SongWarningKind::MeasureDuration);
    assert_eq!(w.len(), 1, "{w:?}");
    assert_eq!(w[0].score_index, Some(2));
    assert_eq!(w[0].part.as_deref(), Some("Piano"));
    assert!(w[0].message.contains("3/4"), "{}", w[0].message);
}

#[test]
fn chooses_two_staff_piano_part_and_warns_measure_count() {
    let voice = format!(
        "{}{}{}",
        measure(1, &format!("{}{}", attrs(1, 4, 4, 1), n("A", 4, 4, ""))),
        measure(2, &n("B", 4, 4, "")),
        measure(3, &n("C", 5, 4, "")),
    );
    let piano = format!(
        "{}{}",
        measure(
            1,
            &format!("{}{}", attrs(1, 4, 4, 2), n("C", 4, 4, "<staff>1</staff>"))
        ),
        measure(3, &n("C", 2, 4, "<staff>2</staff>")),
    );
    let song = parse(&score(&[("Voice", &voice), ("Piano", &piano)]));
    assert!(song.notes.iter().all(|n| n.track == 1));
    assert_eq!(song.tracks.len(), 1);
    assert_eq!(
        (song.tracks[0].index, song.tracks[0].name.as_str()),
        (1, "Piano")
    );
    assert_eq!(song.tracks[0].hand, TrackHand::Both);
    let w = warnings(&song, SongWarningKind::MeasureCount);
    assert_eq!(w.len(), 1);
    assert_eq!(w[0].part.as_deref(), Some("Piano"));
    assert!(w[0].message.contains("thiếu ô số 2"), "{}", w[0].message);
    assert!(warnings(&song, SongWarningKind::NoPianoPart).is_empty());
}

#[test]
fn tempo_from_other_part_by_measure_number() {
    // Tempo chỉ ghi ở part Voice (thường gặp); vẫn áp cho part piano.
    let voice = measure(
        1,
        &format!("{}{}{}", attrs(1, 4, 4, 1), tempo(60.0), rest(4, "")),
    );
    let piano = measure(
        1,
        &format!("{}{}", attrs(1, 4, 4, 2), n("C", 4, 4, "<staff>1</staff>")),
    );
    let song = parse(&score(&[("Voice", &voice), ("Piano", &piano)]));
    assert!(approx(song.duration, 4.0));
}

#[test]
fn single_staff_without_piano_part_splits_hands_and_warns() {
    // Một part 1 khuông, tên không phải piano, chứa cả bass lẫn giai điệu.
    let mut content = attrs(1, 4, 4, 1);
    for (step, oct) in [("C", 5), ("E", 5), ("G", 5), ("C", 6)] {
        content += &n("C", 2, 1, "");
        content += &n(step, oct, 1, "<chord/>");
    }
    let song = parse(&score(&[("Flute", &measure(1, &content))]));
    assert_eq!(warnings(&song, SongWarningKind::NoPianoPart).len(), 1);
    for n in &song.notes {
        assert_eq!(n.hand, if n.midi < 60 { Hand::L } else { Hand::R }, "{n:?}");
    }
    assert_eq!(song.tracks[0].hand, TrackHand::Both);
}

#[test]
fn work_title_timewise_and_errors() {
    let xml = r#"<score-timewise><work><work-title>Bài thử</work-title></work>
        <part-list><score-part id="A"><part-name>Piano</part-name></score-part></part-list>
        <measure number="1"><part id="A"><attributes><divisions>1</divisions></attributes>
          <note><pitch><step>C</step><alter>1</alter><octave>4</octave></pitch><duration>1</duration></note></part></measure>
        <measure number="2"><part id="A"><note><pitch><step>B</step><alter>-1</alter><octave>3</octave></pitch><duration>1</duration></note></part></measure>
    </score-timewise>"#;
    let song = parse(xml);
    assert_eq!(song.name, "Bài thử");
    assert_eq!(
        song.notes.iter().map(|n| n.midi).collect::<Vec<_>>(),
        vec![61, 58]
    );
    assert_eq!(song.measures.as_ref().unwrap().len(), 2);

    assert!(matches!(
        parse_musicxml("<html/>", "x"),
        Err(MusicXmlError::NotMusicXml(_))
    ));
    assert!(matches!(
        parse_musicxml("<score-partwise><part", "x"),
        Err(MusicXmlError::Xml(_))
    ));
    let empty = score(&[(
        "Piano",
        &measure(1, &format!("{}{}", attrs(1, 4, 4, 1), rest(4, ""))),
    )]);
    assert!(matches!(
        parse_musicxml(&empty, "x"),
        Err(MusicXmlError::NoNotes)
    ));
    let untitled = score(&[("Piano", &measure(1, &n("C", 4, 1, "")))]);
    assert_eq!(parse_musicxml(&untitled, "Bài.MXL").unwrap().name, "Bài");
    let msg = parse_musicxml("<html/>", "x").unwrap_err().to_string();
    assert!(msg.contains("MusicXML"), "{msg}");
}

#[test]
fn serializes_like_typescript_contract() {
    let xml = score(&[(
        "Piano",
        &measure(
            1,
            &format!(
                "{}{}",
                attrs(1, 3, 4, 2),
                n(
                    "C",
                    4,
                    3,
                    "<notations><technical><fingering>2</fingering></technical></notations>"
                )
            ),
        ),
    )]);
    let song = parse(&xml);
    let json = serde_json::to_value(&song).unwrap();
    assert_eq!(json["source"], "musicxml");
    assert_eq!(json["measures"][0]["scoreIndex"], 0);
    assert_eq!(json["measures"][0]["beatType"], 4);
    assert_eq!(json["notes"][0]["finger"], 2);
    assert_eq!(json["notes"][0]["measure"], 0);
    assert_eq!(json["tracks"][0]["hand"], "both");
    assert!(json["warnings"].as_array().unwrap().is_empty());
    // Đọc ngược lại (matcher nhận Song từ JS), kể cả khi thiếu các trường tuỳ chọn.
    let back: Song = serde_json::from_value(json).unwrap();
    assert_eq!(back, song);
    let mut minimal = serde_json::to_value(&song).unwrap();
    for key in ["source", "measures", "warnings"] {
        minimal.as_object_mut().unwrap().remove(key);
    }
    minimal["notes"][0]
        .as_object_mut()
        .unwrap()
        .remove("finger");
    let back: Song = serde_json::from_value(minimal).unwrap();
    assert_eq!(back.source, None);
    assert_eq!(back.notes[0].finger, None);
    // Cảnh báo: kind kebab-case, scoreIndex camelCase.
    let w = SongWarning {
        kind: SongWarningKind::MeasureDuration,
        message: "x".into(),
        score_index: Some(3),
        part: None,
    };
    assert_eq!(
        serde_json::to_string(&w).unwrap(),
        r#"{"kind":"measure-duration","message":"x","scoreIndex":3}"#
    );
}

#[test]
fn part_without_divisions_or_time_infers_them() {
    // Như Audiveris với Ave Maria: part piano không ghi <divisions>/<time>.
    let voice = measure(
        1,
        &format!("{}{}{}", attrs(24, 3, 4, 1), tempo(60.0), rest(72, "")),
    );
    let piano = measure(
        1,
        &(n("C", 4, 48, "<type>half</type><staff>1</staff>")
            + &n("D", 4, 24, "<type>quarter</type><staff>1</staff>")),
    ) + &measure(2, &n("E", 4, 72, "<type>half</type><dot/><staff>2</staff>"));
    let song = parse(&score(&[("Voice", &voice), ("Piano", &piano)]));
    let got = starts(&song);
    assert!(
        approx(got[1].1, 2.0) && approx(got[2].1, 3.0) && approx(got[2].2, 6.0),
        "{got:?}"
    );
    let ms = song.measures.as_ref().unwrap();
    assert_eq!((ms[0].beats, ms[0].beat_type), (3, 4));
    assert!(warnings(&song, SongWarningKind::MeasureDuration).is_empty());
}

/// Như [`score`] nhưng ghi là do Audiveris xuất.
fn omr_score(parts: &[(&str, &str)]) -> String {
    score(parts).replace(
        "<part-list>",
        "<identification><encoding><software>Audiveris 5.11.0</software></encoding></identification><part-list>",
    )
}

fn shift(kind: &str, staff: u32) -> String {
    format!(
        r#"<direction><direction-type><octave-shift type="{kind}" number="1" size="8"/></direction-type><staff>{staff}</staff></direction>"#
    )
}

fn midis(song: &Song) -> Vec<u8> {
    let mut v: Vec<u8> = song.notes.iter().map(|n| n.midi).collect();
    v.sort_unstable();
    v
}

#[test]
fn omr_open_ottava_is_applied_to_end_of_measure_and_bogus_bassa_ignored() {
    // Khuông 1: C4, rồi 8va (không có stop) trên E5 G5 → nâng E5 G5. Khuông 2: 8vb (không stop) trên E3 ở vùng giữa
    // → không hạ. Ô 2 không bị ảnh hưởng.
    let m1 = format!(
        "{}{}{}{}{}<backup><duration>4</duration></backup>{}{}",
        attrs(1, 4, 4, 2),
        n("C", 4, 1, "<staff>1</staff>"),
        shift("down", 1),
        n("E", 5, 1, "<staff>1</staff>"),
        n("G", 5, 2, "<staff>1</staff>"),
        shift("up", 2),
        n("E", 3, 4, "<staff>2</staff>"),
    );
    let m2 = n("C", 5, 4, "<staff>1</staff>");
    let parts = [("Piano", format!("{}{}", measure(1, &m1), measure(2, &m2)))];
    let parts: Vec<(&str, &str)> = parts.iter().map(|(a, b)| (*a, b.as_str())).collect();

    let song = parse(&omr_score(&parts));
    assert_eq!(midis(&song), vec![52, 60, 72, 88, 91]);
    let w = warnings(&song, SongWarningKind::OctaveShift);
    assert_eq!(w.len(), 2, "{w:?}");
    assert!(
        w.iter()
            .any(|w| w.message.contains("không đổi cao độ") && w.message.contains("8vb"))
    );
    assert!(w.iter().any(|w| w.message.contains("đã nâng 2 nốt")));
    assert!(w.iter().all(|w| w.score_index == Some(0)));

    // Cùng nội dung nhưng không phải file OMR: cao độ đã là tiếng thật, không đụng tới.
    let song = parse(&score(&parts));
    assert_eq!(midis(&song), vec![52, 60, 72, 76, 79]);
    assert!(warnings(&song, SongWarningKind::OctaveShift).is_empty());
}

#[test]
fn omr_closed_ottava_is_left_alone() {
    let m1 = format!(
        "{}{}{}{}{}",
        attrs(1, 4, 4, 1),
        shift("down", 1),
        n("E", 5, 2, ""),
        shift("stop", 1),
        n("G", 5, 2, ""),
    );
    let song = parse(&omr_score(&[("Piano", &measure(1, &m1))]));
    assert_eq!(midis(&song), vec![76, 79]);
    assert!(warnings(&song, SongWarningKind::OctaveShift).is_empty());
}

#[test]
fn omr_left_hand_above_right_hand_warns_per_run() {
    let bar = |rh: i32, lh: i32| {
        format!(
            "{}{}<backup><duration>4</duration></backup>{}{}",
            n("C", rh, 2, "<staff>1</staff>"),
            n("E", rh, 2, "<staff>1</staff>"),
            n("C", lh, 2, "<staff>2</staff>"),
            n("G", lh, 2, "<staff>2</staff>"),
        )
    };
    let body = [
        measure(1, &(attrs(1, 4, 4, 2) + &bar(5, 3))),
        measure(2, &bar(4, 5)),
        measure(3, &bar(4, 5)),
        measure(4, &bar(5, 3)),
        measure(5, &bar(3, 5)),
    ]
    .concat();
    let song = parse(&omr_score(&[("Piano", &body)]));
    let w = warnings(&song, SongWarningKind::HandCrossing);
    assert_eq!(w.len(), 2, "{w:?}");
    assert!(w[0].message.starts_with("Ô nhịp 2–3:") && w[0].score_index == Some(1));
    assert!(w[1].message.starts_with("Ô nhịp 5:") && w[1].score_index == Some(4));
    // File không phải OMR: bắt chéo tay là chuyện của bản phối, không cảnh báo.
    assert!(
        warnings(
            &parse(&score(&[("Piano", &body)])),
            SongWarningKind::HandCrossing
        )
        .is_empty()
    );
}

#[test]
fn omr_unplayable_chord_warns_per_run() {
    // Tay phải: hợp âm 2 nốt `lo`–`hi` (phách 1, nốt trắng) + nốt trắng; tay trái: `lh` (các nốt cùng lúc).
    let bar = |lo: (&str, i32), hi: (&str, i32), lh: &[(&str, i32)]| {
        let mut x = n(lo.0, lo.1, 2, "<staff>1</staff>")
            + &n(hi.0, hi.1, 2, "<chord/><staff>1</staff>")
            + &n("G", 4, 2, "<staff>1</staff>")
            + "<backup><duration>4</duration></backup>";
        for (k, &(step, oct)) in lh.iter().enumerate() {
            x += &n(
                step,
                oct,
                4,
                if k == 0 {
                    "<staff>2</staff>"
                } else {
                    "<chord/><staff>2</staff>"
                },
            );
        }
        x
    };
    let lh = [("C", 3), ("G", 3)];
    let six = [("C", 3), ("D", 3), ("E", 3), ("F", 3), ("G", 3), ("A", 3)];
    let body = [
        measure(1, &(attrs(1, 4, 4, 2) + &bar(("C", 4), ("E", 5), &lh))), // quãng 10 = 16: được
        measure(2, &bar(("C", 4), ("F", 5), &lh)),                        // 17 nửa cung
        measure(3, &bar(("C", 4), ("A", 5), &lh)),                        // 21
        measure(4, &bar(("C", 4), ("C", 5), &lh)),
        measure(5, &bar(("C", 4), ("C", 5), &six)), // tay trái 6 nốt
    ]
    .concat();
    let song = parse(&omr_score(&[("Piano", &body)]));
    let w = warnings(&song, SongWarningKind::HandSpan);
    assert_eq!(w.len(), 2, "{w:?}");
    assert!(
        w[0].message.starts_with("Ô nhịp 2–3: tay phải") && w[0].score_index == Some(1),
        "{w:?}"
    );
    assert!(w[0].message.contains("21 nửa cung"), "{w:?}");
    assert!(
        w[1].message.starts_with("Ô nhịp 5: tay trái") && w[1].message.contains("6 nốt"),
        "{w:?}"
    );
    // File không phải OMR: không kiểm.
    assert!(
        warnings(
            &parse(&score(&[("Piano", &body)])),
            SongWarningKind::HandSpan
        )
        .is_empty()
    );
}

#[test]
fn omr_unusually_wide_measure_warns() {
    let four = [
        n("C", 5, 1, ""),
        n("D", 5, 1, ""),
        n("E", 5, 1, ""),
        n("F", 5, 1, ""),
    ]
    .concat();
    let wide = |num: u32, width: u32, content: &str| {
        format!(r#"<measure number="{num}" width="{width}">{content}</measure>"#)
    };
    let body = [
        wide(1, 300, &(attrs(1, 4, 4, 1) + &four)), // ô đầu (khoá, số chỉ nhịp) không xét
        wide(2, 200, &four),
        wide(3, 200, &four),
        wide(4, 800, &(n("C", 5, 1, "") + &n("D", 5, 1, ""))), // 2 phách mà rộng gấp 4 ô thường
        wide(5, 200, &four),
        wide(6, 400, &[four.clone(), four.clone()].concat()), // dày nốt: rộng nhưng không báo
    ]
    .concat();
    let song = parse(&omr_score(&[("Piano", &body)]));
    let w = warnings(&song, SongWarningKind::MeasureWidth);
    assert_eq!(w.len(), 1, "{w:?}");
    assert_eq!(w[0].score_index, Some(3));
    assert!(w[0].message.contains("(2 phách đen)"));
}
