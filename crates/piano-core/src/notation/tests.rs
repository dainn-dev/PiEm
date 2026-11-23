use super::*;
use crate::midi::parse_midi;
use crate::musicxml::parse_musicxml;
use crate::song::{PedalEvent, SongNote, SongSource, SongTrack, TrackHand};

/// Note thử: (midi, phách bắt đầu, số phách, tay).
type Spec = (u8, f64, f64, Hand);

/// Bài `count` ô nhịp `beats`/`beat_type` ở `bpm`, note tính bằng phách đen.
fn song(specs: &[Spec], bpm: f64, count: usize, (beats, beat_type): (u32, u32)) -> Song {
    let spq = 60.0 / bpm;
    let quarters = f64::from(beats) * 4.0 / f64::from(beat_type);
    let measures: Vec<SongMeasure> = (0..count)
        .map(|i| SongMeasure {
            index: i as u32,
            score_index: i as u32,
            number: (i + 1).to_string(),
            start: i as f64 * quarters * spq,
            end: (i + 1) as f64 * quarters * spq,
            beats,
            beat_type,
        })
        .collect();
    let mut notes: Vec<SongNote> = specs
        .iter()
        .map(|&(midi, beat, len, hand)| SongNote {
            midi,
            start: beat * spq,
            end: (beat + len) * spq,
            velocity: 0.7,
            hand,
            track: 0,
            finger: None,
            measure: None,
        })
        .collect();
    notes.sort_by(|a, b| a.start.total_cmp(&b.start).then(a.midi.cmp(&b.midi)));
    Song {
        name: "Bài thử".into(),
        duration: notes.iter().map(|n| n.end).fold(0.0, f64::max),
        notes,
        pedal: Vec::new(),
        tracks: vec![SongTrack {
            index: 0,
            name: "Piano".into(),
            note_count: specs.len() as u32,
            hand: TrackHand::Both,
        }],
        range: (21, 108),
        source: Some(SongSource::Midi),
        measures: Some(measures),
        warnings: None,
    }
}

/// Dựng XML, đọc lại bằng parser MusicXML và so: cùng số ô, cùng số note, mỗi note gốc có một
/// note đọc lại cùng phím, cùng tay, đầu note lệch không quá `tol` giây.
fn round_trip(song: &Song, tol: f64) -> (String, Song) {
    let xml = song_to_musicxml(song);
    let back = parse_musicxml(&xml, "x").unwrap_or_else(|e| panic!("{e}\n{xml}"));
    let warnings = back.warnings.as_ref().unwrap();
    assert!(warnings.is_empty(), "{warnings:?}");
    assert_eq!(
        back.measures.as_ref().unwrap().len(),
        song.measures.as_ref().unwrap().len()
    );
    assert_eq!(back.notes.len(), song.notes.len(), "{xml}");
    let mut used = vec![false; back.notes.len()];
    for n in &song.notes {
        let best = back
            .notes
            .iter()
            .enumerate()
            .filter(|(k, b)| !used[*k] && b.midi == n.midi && b.hand == n.hand)
            .min_by(|a, b| {
                (a.1.start - n.start)
                    .abs()
                    .total_cmp(&(b.1.start - n.start).abs())
            })
            .unwrap_or_else(|| panic!("mất note {n:?}"));
        assert!(
            (best.1.start - n.start).abs() <= tol + 1e-6,
            "{n:?} → {:?}",
            best.1
        );
        used[best.0] = true;
    }
    (xml, back)
}

fn count(xml: &str, pat: &str) -> usize {
    xml.matches(pat).count()
}

#[test]
fn demo_round_trip() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../assets/songs/demo.mid");
    let song = parse_midi(&std::fs::read(path).unwrap(), "Ode to Joy").unwrap();
    assert_eq!(song.measures.as_ref().unwrap().len(), 16);
    let spq = 0.6; // 100 bpm
    let (xml, back) = round_trip(&song, 0.25 * spq);
    // Bài đều phách: đầu note khớp tuyệt đối, ô nhịp trùng thời gian.
    for (a, b) in song
        .measures
        .as_ref()
        .unwrap()
        .iter()
        .zip(back.measures.as_ref().unwrap())
    {
        assert!((a.start - b.start).abs() < 1e-6 && (a.end - b.end).abs() < 1e-6);
    }
    assert!(xml.contains("<work-title>Ode to Joy</work-title>"));
    assert!(xml.contains("<fifths>0</fifths><mode>major</mode>"));
    assert!(xml.contains("<per-minute>100</per-minute>"));
    assert_eq!(count(&xml, "<time>"), 1);
    // Không có liên ba, không cần bè 2, không note nào bị tách bằng dấu nối.
    assert_eq!(count(&xml, "<time-modification>"), 0);
    assert_eq!(
        count(&xml, "<voice>2</voice>") + count(&xml, "<voice>6</voice>"),
        0
    );
    assert_eq!(count(&xml, "<tie "), 0);
    // Ô 4/8/16: đen chấm + móc đơn + trắng (tay phải), hợp âm trắng tròn ở ô cuối.
    assert_eq!(count(&xml, "<type>quarter</type><dot/>"), 3);
    assert_eq!(count(&xml, "<type>half</type><staff>1</staff>"), 4);
    assert_eq!(count(&xml, "<type>whole</type><staff>2</staff>"), 3);
    // 4 lần nhấn pedal.
    assert_eq!(count(&xml, "<pedal type=\"start\""), 4);
    assert_eq!(count(&xml, "<pedal type=\"stop\""), 3); // lần nhả cuối bài không ghi
    // Trường độ sau khi đọc lại = trường độ danh nghĩa (bản MIDI thả phím sớm 5%).
    for (n, b) in song.notes.iter().zip(&back.notes) {
        let nominal = (n.end - n.start) / 0.95;
        assert!((b.end - b.start - nominal).abs() < 1e-3, "{n:?} {b:?}");
    }
}

#[test]
fn tie_across_barline() {
    // 4/4, 120 bpm: C5 từ phách 3 tới phách 6 (vắt qua vạch nhịp) → trắng + trắng nối.
    let s = song(
        &[
            (72, 0.0, 3.0, Hand::R),
            (72, 3.0, 3.0, Hand::R),
            (48, 0.0, 8.0, Hand::L),
        ],
        120.0,
        2,
        (4, 4),
    );
    let (xml, back) = round_trip(&s, 0.125);
    assert_eq!(count(&xml, "<tie type=\"start\"/>"), 2); // C5 và C3 (tròn + tròn)
    assert_eq!(count(&xml, "<tied type=\"stop\"/>"), 2);
    let c5: Vec<(f64, f64)> = back
        .notes
        .iter()
        .filter(|n| n.midi == 72)
        .map(|n| (n.start, n.end))
        .collect();
    assert_eq!(c5, vec![(0.0, 1.5), (1.5, 3.0)]);
    let c3 = back.notes.iter().find(|n| n.midi == 48).unwrap();
    assert_eq!((c3.start, c3.end), (0.0, 4.0));
}

#[test]
fn overlapping_notes_use_second_voice() {
    // Tay phải: C5 ngân cả ô trong khi E5 F5 G5 A5 đi từng phách → 2 bè trên khuông 1.
    let s = song(
        &[
            (72, 0.0, 4.0, Hand::R),
            (76, 0.0, 1.0, Hand::R),
            (77, 1.0, 1.0, Hand::R),
            (79, 2.0, 1.0, Hand::R),
            (81, 3.0, 1.0, Hand::R),
            // Tay trái: hợp âm C3–G3 cả ô, kèm E3 nửa ô (khác độ dài → bè 2).
            (48, 0.0, 4.0, Hand::L),
            (55, 0.0, 4.0, Hand::L),
            (52, 0.0, 2.0, Hand::L),
        ],
        120.0,
        1,
        (4, 4),
    );
    let (xml, back) = round_trip(&s, 0.125);
    assert!(xml.contains("<voice>2</voice>"), "{xml}");
    assert!(xml.contains("<voice>6</voice>"), "{xml}");
    assert_eq!(count(&xml, "<backup>"), 3);
    // Bè 1 (cao hơn) là giai điệu; trường độ giữ nguyên.
    for n in &s.notes {
        let b = back
            .notes
            .iter()
            .find(|b| b.midi == n.midi && (b.start - n.start).abs() < 1e-6)
            .unwrap();
        assert!((b.end - n.end).abs() < 1e-6, "{n:?} {b:?}");
    }
    let v1 = xml.find("<voice>1</voice>").unwrap();
    assert!(xml[..v1].contains("<step>E</step><octave>5</octave>"));
}

#[test]
fn triplets_are_detected() {
    // 2 ô: phách 1–2 là móc đơn liên ba, phách 3–4 là móc đơn thường; tay trái nốt đen.
    let mut specs = Vec::new();
    for m in 0..2 {
        let base = f64::from(m) * 4.0;
        for k in 0..6 {
            specs.push((72 + k as u8, base + f64::from(k) / 3.0, 1.0 / 3.0, Hand::R));
        }
        for k in 0..4 {
            specs.push((79 - k as u8, base + 2.0 + f64::from(k) * 0.5, 0.5, Hand::R));
        }
        for k in 0..4 {
            specs.push((48, base + f64::from(k), 1.0, Hand::L));
        }
    }
    let s = song(&specs, 90.0, 2, (4, 4));
    let spq = 60.0 / 90.0;
    let (xml, back) = round_trip(&s, spq / 6.0);
    assert_eq!(count(&xml, "<time-modification>"), 12, "{xml}");
    assert_eq!(count(&xml, "<tuplet type=\"start\"/>"), 4);
    assert_eq!(count(&xml, "<tuplet type=\"stop\"/>"), 4);
    // Liên ba đọc lại đúng thời điểm (tới 1/24 phách).
    for n in &s.notes {
        assert!(
            back.notes
                .iter()
                .any(|b| b.midi == n.midi && (b.start - n.start).abs() < 1e-6),
            "{n:?}"
        );
    }
}

#[test]
fn jittered_performance_snaps_to_grid() {
    // Như người chơi thật: lệch ±25 ms, thả phím sớm/muộn.
    let jitter = [0.02, -0.025, 0.01, -0.015, 0.0, 0.025, -0.02, 0.015];
    let mut specs = Vec::new();
    for k in 0..16 {
        let j = jitter[k % jitter.len()] * 2.0; // 120 bpm: 1 phách = 0.5 s
        let len = if k % 3 == 0 { 0.8 } else { 1.1 };
        specs.push((60 + (k % 8) as u8, k as f64 + j, len, Hand::R));
        if k % 2 == 0 {
            specs.push((43 + (k % 5) as u8, k as f64 - j, 1.9, Hand::L));
        }
    }
    let s = song(&specs, 120.0, 4, (4, 4));
    let (xml, back) = round_trip(&s, 0.125);
    // Đầu note về đúng phách.
    for b in &back.notes {
        let beats = b.start / 0.5;
        assert!((beats - beats.round()).abs() < 1e-6, "{b:?}");
    }
    assert_eq!(count(&xml, "<time-modification>"), 0);
}

/// Lệch phách giả ngẫu nhiên (giây), phân bố gần chuẩn với độ lệch chuẩn `sd`.
fn gauss(rng: &mut Lcg, sd: f64) -> f64 {
    ((0..6).map(|_| rng.next()).sum::<f64>() - 3.0) * sd * std::f64::consts::SQRT_2
}

/// Note (midi, phách, độ dài) của tay phải, lệch phách `sd` giây ở `bpm`.
fn jittered(beats: &[(u8, f64, f64)], bpm: f64, sd: f64, seed: u64) -> Vec<Spec> {
    let mut rng = Lcg(seed);
    let spq = 60.0 / bpm;
    beats
        .iter()
        .map(|&(m, b, len)| {
            (
                m,
                (b + gauss(&mut rng, sd) / spq).max(0.0),
                len * 0.9,
                Hand::R,
            )
        })
        .collect()
}

/// Số note của `truth` (midi, phách) không có note đọc lại cùng phím đúng chỗ.
fn misplaced(truth: &[(u8, f64, f64)], xml: &str, bpm: f64) -> usize {
    let back = parse_musicxml(xml, "x").unwrap();
    let spq = 60.0 / bpm;
    truth
        .iter()
        .filter(|t| {
            !back
                .notes
                .iter()
                .any(|b| b.midi == t.0 && (b.start - t.1 * spq).abs() < 1e-3)
        })
        .count()
}

#[test]
fn sloppy_straight_rhythms_are_not_triplets() {
    // Móc kép và móc đơn chấm + móc kép, lệch ±25 ms ở 120 bpm (người chơi thường). Lưới 1/6 phách
    // dày hơn 1/16 nên từng onset lệch hay "khớp" liên ba hơn: luật cũ (so sai số bắt lưới thô)
    // ghi 418 / 1920 note thành liên ba, luật hiện tại ~74. ~1 % note lệch quá nửa ô lưới — không
    // lưới nào cứu được.
    let (mut notes, mut tuplets, mut wrong) = (0, 0, 0);
    for seed in 1..=10u64 {
        let mut sixteenths = Vec::new();
        let mut dotted = Vec::new();
        for b in 0..32 {
            for k in 0..4 {
                sixteenths.push((60 + (k * 2) as u8, f64::from(b) + f64::from(k) * 0.25, 0.25));
            }
            dotted.push((64, f64::from(b), 0.75));
            dotted.push((62, f64::from(b) + 0.75, 0.25));
        }
        for specs in [sixteenths, dotted] {
            let s = song(&jittered(&specs, 120.0, 0.025, seed), 120.0, 8, (4, 4));
            let xml = song_to_musicxml(&s);
            notes += specs.len();
            tuplets += count(&xml, "<time-modification>");
            wrong += misplaced(&specs, &xml, 120.0);
        }
    }
    assert!(
        tuplets * 100 <= 6 * notes,
        "{tuplets} note liên ba / {notes}"
    );
    assert!(wrong * 100 <= 3 * notes, "{wrong} note sai chỗ / {notes}");
}

#[test]
fn sloppy_quarter_triplets_and_swing_are_triplets() {
    // Đen liên ba (mỗi phách chỉ một onset lệch 1/3) và swing (phách + 2/3 phách), lệch ±20 ms ở
    // 90 bpm, xen ô móc đơn: vẫn nhận liên ba và bắt về đúng vị trí (hiện ~24 / 580 note sai, chủ
    // yếu đen liên ba giữa bài — đoạn liên ba chỉ 2 phách, phải trả 2 lần chi phí đổi kiểu).
    let (mut notes, mut wrong) = (0, 0);
    for seed in 1..=10u64 {
        let mut specs = Vec::new();
        for m in 0..8 {
            let base = f64::from(m) * 4.0;
            match m % 4 {
                0 => {
                    for k in 0..3 {
                        specs.push((67 + k as u8, base + f64::from(k) * 2.0 / 3.0, 2.0 / 3.0));
                    }
                    specs.push((72, base + 2.0, 1.0));
                    specs.push((71, base + 3.0, 1.0));
                }
                2 => {
                    for b in 0..4 {
                        specs.push((64, base + f64::from(b), 2.0 / 3.0));
                        specs.push((65, base + f64::from(b) + 2.0 / 3.0, 1.0 / 3.0));
                    }
                }
                _ => {
                    for b in 0..8 {
                        specs.push((60 + b as u8, base + f64::from(b) * 0.5, 0.5));
                    }
                }
            }
        }
        let s = song(&jittered(&specs, 90.0, 0.02, seed), 90.0, 8, (4, 4));
        let xml = song_to_musicxml(&s);
        notes += specs.len();
        wrong += misplaced(&specs, &xml, 90.0);
        assert!(
            count(&xml, "<time-modification>") >= 12,
            "seed {seed}
{xml}"
        );
    }
    assert!(wrong * 100 <= 5 * notes, "{wrong} note sai chỗ / {notes}");
}

#[test]
fn key_spelling_fingering_and_title() {
    // Fa trưởng: Si giáng; ngón tay giữ nguyên; tên bài có ký tự đặc biệt.
    let pitches = [65u8, 67, 69, 70, 72, 74, 76, 77, 72, 69, 65, 70];
    let specs: Vec<Spec> = pitches
        .iter()
        .enumerate()
        .map(|(k, &m)| (m, k as f64, 1.0, Hand::R))
        .chain([
            (53, 0.0, 4.0, Hand::L),
            (48, 4.0, 4.0, Hand::L),
            (53, 8.0, 4.0, Hand::L),
        ])
        .collect();
    let mut s = song(&specs, 100.0, 3, (4, 4));
    s.name = "A & <B>".into();
    for n in &mut s.notes {
        if n.midi == 70 {
            n.finger = Some(4);
        }
    }
    let (xml, back) = round_trip(&s, 0.15);
    assert!(xml.contains("<fifths>-1</fifths>"), "{xml}");
    assert!(xml.contains("<step>B</step><alter>-1</alter><octave>4</octave>"));
    assert!(!xml.contains("<alter>1</alter>"));
    assert_eq!(count(&xml, "<fingering>4</fingering>"), 2);
    assert!(xml.contains("<work-title>A &amp; &lt;B&gt;</work-title>"));
    assert_eq!(back.name, "A & <B>");
    assert!(
        back.notes
            .iter()
            .filter(|n| n.midi == 70)
            .all(|n| n.finger == Some(4))
    );
}

#[test]
fn time_signature_changes_and_pedal() {
    // 3/4 rồi 6/8 (dựng qua MIDI); pedal nhấn/nhả.
    let mut s = song(
        &[
            (72, 0.0, 3.0, Hand::R),
            (74, 3.0, 1.5, Hand::R),
            (76, 4.5, 1.5, Hand::R),
            (48, 0.0, 1.0, Hand::L),
        ],
        60.0,
        2,
        (3, 4),
    );
    let ms = s.measures.as_mut().unwrap();
    (ms[1].beats, ms[1].beat_type) = (6, 8);
    s.pedal = vec![
        PedalEvent {
            time: 0.1,
            down: true,
        },
        PedalEvent {
            time: 2.95,
            down: false,
        },
    ];
    let (xml, back) = round_trip(&s, 0.25);
    assert_eq!(count(&xml, "<time>"), 2);
    assert!(xml.contains("<beats>6</beats><beat-type>8</beat-type>"));
    // 6/8: hai nốt đen chấm, không tách.
    assert_eq!(count(&xml, "<type>quarter</type><dot/>"), 2, "{xml}");
    assert_eq!(count(&xml, "<pedal type=\"start\""), 1);
    let bm = back.measures.as_ref().unwrap();
    assert_eq!((bm[1].beats, bm[1].beat_type), (6, 8));
    assert!(back.pedal.len() == 2 && back.pedal[0].down && !back.pedal[1].down);
}

#[test]
fn song_without_measures_gets_default_grid() {
    let mut s = song(
        &[(60, 0.0, 1.0, Hand::R), (64, 9.0, 1.0, Hand::R)],
        120.0,
        1,
        (4, 4),
    );
    s.measures = None;
    let xml = song_to_musicxml(&s);
    let back = parse_musicxml(&xml, "x").unwrap();
    // 5 giây ở 4/4, 120 bpm → 3 ô.
    assert_eq!(back.measures.as_ref().unwrap().len(), 3);
    assert_eq!(back.notes.len(), 2);
    assert!((back.notes[1].start - 4.5).abs() < 1e-6);
}

/// Sinh số giả ngẫu nhiên (LCG) cho test, không cần thêm crate.
struct Lcg(u64);

impl Lcg {
    fn next(&mut self) -> f64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }
}

#[test]
fn dense_random_performance_round_trips() {
    // Bài dày: hợp âm, note ngân chồng nhau (nhiều bè), nhịp đổi, tempo đổi theo ô, lệch phách.
    for seed in 1..=20u64 {
        let mut rng = Lcg(seed);
        let mut measures = Vec::new();
        let mut t = 0.0;
        for i in 0..12u32 {
            let (beats, beat_type) =
                [(4, 4), (3, 4), (6, 8), (2, 4)][(i as usize / 4 + seed as usize) % 4];
            let bpm = 70.0 + 80.0 * rng.next();
            let secs = f64::from(beats) * 4.0 / f64::from(beat_type) * 60.0 / bpm;
            measures.push(SongMeasure {
                index: i,
                score_index: i,
                number: (i + 1).to_string(),
                start: t,
                end: t + secs,
                beats,
                beat_type,
            });
            t += secs;
        }
        // Vị trí (phách đen trong ô) → giây.
        let at = |m: &SongMeasure, q: f64| {
            let len = f64::from(m.beats) * 4.0 / f64::from(m.beat_type);
            m.start + (m.end - m.start) * q / len
        };
        let mut notes = Vec::new();
        // (tay, phím) → lúc có thể bấm lại (tránh 2 note cùng phím quá sát, vốn bị gộp).
        let mut busy: std::collections::HashMap<(u8, u8), f64> = Default::default();
        for m in &measures {
            let len = f64::from(m.beats) * 4.0 / f64::from(m.beat_type);
            let mut q = 0.0;
            while q < len - 1e-9 {
                let hand = if rng.next() < 0.5 { Hand::R } else { Hand::L };
                let low = if hand == Hand::R { 60.0 } else { 36.0 };
                let size = 1 + (rng.next() * 3.0) as usize;
                let hold = [0.25, 0.5, 1.0, 1.5, 2.0, 3.0][(rng.next() * 6.0) as usize];
                let jitter = (rng.next() - 0.5) * 0.03;
                for _ in 0..size {
                    let midi = (low + rng.next() * 24.0) as u8;
                    let start = (at(m, q) + jitter).max(0.0);
                    let key = (hand as u8, midi);
                    if busy.get(&key).is_some_and(|&b| start < b) {
                        continue;
                    }
                    let end = start + hold * (m.end - m.start) / len * (0.85 + 0.2 * rng.next());
                    busy.insert(key, end + 0.3);
                    notes.push(SongNote {
                        midi,
                        start,
                        end,
                        velocity: 0.7,
                        hand,
                        track: 0,
                        finger: Some(1 + (rng.next() * 5.0) as u8),
                        measure: None,
                    });
                }
                q += [0.25, 0.5, 0.5, 1.0][(rng.next() * 4.0) as usize];
            }
        }
        notes.sort_by(|a, b| a.start.total_cmp(&b.start).then(a.midi.cmp(&b.midi)));
        let duration = notes.iter().map(|n| n.end).fold(0.0, f64::max);
        let s = Song {
            name: format!("seed {seed}"),
            duration,
            notes,
            pedal: Vec::new(),
            tracks: Vec::new(),
            range: (21, 108),
            source: Some(SongSource::Midi),
            measures: Some(measures),
            warnings: None,
        };
        // Đầu note lệch tối đa nửa bước lưới 1/16 cộng độ lệch phách (~15 ms) ở tempo chậm nhất.
        round_trip(&s, 0.125 * 60.0 / 70.0 + 0.016);
    }
}

#[test]
fn human_like_voicing_is_clean() {
    // 90 bpm, 3 ô 4/4.
    // Ô 1: giai điệu legato (chồng 8%), bass C3 ngân cả ô (thả sớm 3%), G3 C4 G3 ở phách 2–4.
    // Ô 2: tay phải móc đơn liên ba cả ô, tay trái 2 nốt trắng (không được tách vì liên ba).
    // Ô 3: F5 2.5 phách + E5, nốt trong F4 ngân 0.85 phách dưới E5 (không bị cắt cho "liền").
    let mut specs: Vec<Spec> = Vec::new();
    for (k, m) in [72u8, 74, 76, 77].into_iter().enumerate() {
        specs.push((m, k as f64, 1.08, Hand::R));
    }
    specs.push((48, 0.0, 3.88, Hand::L));
    for (k, m) in [55u8, 60, 55].into_iter().enumerate() {
        specs.push((m, 1.0 + k as f64, 0.9, Hand::L));
    }
    for b in 0..4 {
        for k in 0..3 {
            specs.push((
                72 + 2 * k as u8,
                4.0 + f64::from(b) + f64::from(k) / 3.0,
                0.3,
                Hand::R,
            ));
        }
    }
    specs.push((48, 4.0, 1.9, Hand::L));
    specs.push((43, 6.0, 1.9, Hand::L));
    specs.extend([
        (77, 8.0, 2.45, Hand::R),
        (76, 10.5, 0.45, Hand::R),
        (65, 9.0, 0.85, Hand::R),
        (65, 10.0, 0.85, Hand::R),
    ]);
    specs.push((41, 8.0, 3.8, Hand::L));
    let s = song(&specs, 90.0, 3, (4, 4));
    let (xml, back) = round_trip(&s, 0.125 * 60.0 / 90.0);
    let m1 = &xml
        [xml.find("<measure number=\"1\"").unwrap()..xml.find("<measure number=\"2\"").unwrap()];
    let m2 = &xml
        [xml.find("<measure number=\"2\"").unwrap()..xml.find("<measure number=\"3\"").unwrap()];
    let m3 = &xml[xml.find("<measure number=\"3\"").unwrap()..];
    // Ô 1: giai điệu 4 nốt đen (không dấu nối), C3 nốt tròn ở bè riêng.
    assert_eq!(count(m1, "<type>quarter</type><staff>1</staff>"), 4, "{m1}");
    assert_eq!(count(m1, "<type>whole</type><staff>2</staff>"), 1, "{m1}");
    assert_eq!(count(m1, "<tie "), 0);
    // Ô 2: 12 móc đơn liên ba, tay trái 2 nốt trắng.
    assert_eq!(count(m2, "<time-modification>"), 12, "{m2}");
    assert_eq!(count(m2, "<type>half</type><staff>2</staff>"), 2, "{m2}");
    // Ô 3: F4 đầu kéo tới onset sau (nốt đen); F4 thứ hai ngân dưới E5 giữ móc đơn chấm (0.75
    // phách), không bị cắt thành móc đơn cho "liền" với E5.
    let f4 = |d: u32| format!("<step>F</step><octave>4</octave></pitch><duration>{d}</duration>");
    assert_eq!(count(m3, &f4(24)), 1, "{m3}");
    assert_eq!(count(m3, &f4(18)), 1, "{m3}");
    let short = back
        .notes
        .iter()
        .filter(|n| n.midi == 65 && n.end - n.start < 0.7 * 60.0 / 90.0);
    assert_eq!(short.count(), 0);
}
