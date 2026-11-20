//! Đọc bản nhạc mẫu viết tay `fixtures/repeat_endings.musicxml` (cả dạng `.mxl` nén).

use std::io::{Cursor, Write};

use piano_core::{Hand, Song, SongSource, TrackHand, parse_musicxml, parse_musicxml_bytes};

const XML: &str = include_str!("fixtures/repeat_endings.musicxml");
/// 90 bpm: mỗi phách đen 2/3 giây, mỗi ô 3/4 dài 2 giây.
const BEAT: f64 = 60.0 / 90.0;

fn approx(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-9
}

fn mxl(xml: &str) -> Vec<u8> {
    let mut buf = Cursor::new(Vec::new());
    let mut w = zip::ZipWriter::new(&mut buf);
    let stored =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let deflated = stored.compression_method(zip::CompressionMethod::Deflated);
    w.start_file("mimetype", stored).unwrap();
    w.write_all(b"application/vnd.recordare.musicxml").unwrap();
    w.start_file("META-INF/container.xml", deflated).unwrap();
    w.write_all(
        br#"<?xml version="1.0" encoding="UTF-8"?>
<container><rootfiles><rootfile full-path="bai.musicxml" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles></container>"#,
    )
    .unwrap();
    w.start_file("bai.musicxml", deflated).unwrap();
    w.write_all(xml.as_bytes()).unwrap();
    w.finish().unwrap();
    buf.into_inner()
}

fn check(song: &Song) {
    assert_eq!(song.name, "Bài thử lặp");
    assert_eq!(song.source, Some(SongSource::Musicxml));
    assert!(
        song.warnings.as_ref().unwrap().is_empty(),
        "{:?}",
        song.warnings
    );

    // 1 |: 1 2(volta 1) :| 1 3(volta 2) 4
    let ms = song.measures.as_ref().unwrap();
    let order: Vec<(u32, &str)> = ms
        .iter()
        .map(|m| (m.score_index, m.number.as_str()))
        .collect();
    assert_eq!(
        order,
        vec![(0, "1"), (1, "2"), (0, "1"), (2, "3"), (3, "4")]
    );
    for (k, m) in ms.iter().enumerate() {
        assert!(approx(m.start, 3.0 * BEAT * k as f64), "{m:?}");
        assert_eq!((m.beats, m.beat_type), (3, 4));
    }

    // 4 + 3 + 4 + (C5 nối sang ô 4 + C3) + C2 = 14 note.
    assert_eq!(song.notes.len(), 14);
    let rh = |n: &&piano_core::SongNote| n.hand == Hand::R;
    assert_eq!(song.notes.iter().filter(rh).count(), 9);
    assert!(
        song.notes
            .iter()
            .filter(|n| n.midi < 60)
            .all(|n| n.hand == Hand::L)
    );

    let tied = song
        .notes
        .iter()
        .find(|n| n.midi == 72 && n.measure == Some(3))
        .expect("C5 của volta 2");
    assert!(approx(tied.start, 9.0 * BEAT) && approx(tied.end, 14.0 * BEAT));
    assert!(approx(song.duration, 14.0 * BEAT));

    let fingers: Vec<(u8, Option<u8>)> =
        song.notes[..4].iter().map(|n| (n.midi, n.finger)).collect();
    assert_eq!(
        fingers,
        vec![(48, Some(5)), (76, Some(3)), (74, Some(2)), (72, Some(1))]
    );
    assert!(song.notes.iter().all(|n| approx(n.velocity, 80.0 / 127.0)));

    // Pedal: nhấn ở ô 1, đổi ở ô 2 (nhả + nhấn lại), ô 1 lần 2 đang nhấn sẵn nên bỏ, nhả cuối ô 4.
    let pedal: Vec<bool> = song.pedal.iter().map(|p| p.down).collect();
    assert_eq!(pedal, vec![true, false, true, false]);
    assert!(approx(song.pedal[1].time, 3.0 * BEAT), "{:?}", song.pedal);
    assert!(approx(song.pedal[3].time, 15.0 * BEAT), "{:?}", song.pedal);

    assert_eq!(song.tracks.len(), 1);
    assert_eq!(
        (song.tracks[0].index, song.tracks[0].hand),
        (0, TrackHand::Both)
    );
    assert_eq!(song.range, (36, 76));
}

#[test]
fn fixture_as_text() {
    check(&parse_musicxml(XML, "repeat_endings").unwrap());
}

#[test]
fn fixture_as_mxl_and_utf16() {
    check(&parse_musicxml_bytes(&mxl(XML), "repeat_endings.mxl").unwrap());
    let mut utf16 = vec![0xFF, 0xFE];
    for u in XML.encode_utf16() {
        utf16.extend(u.to_le_bytes());
    }
    check(&parse_musicxml_bytes(&utf16, "x").unwrap());
    let text = piano_core::musicxml_text(&mxl(XML)).unwrap();
    assert_eq!(text, XML);
}
