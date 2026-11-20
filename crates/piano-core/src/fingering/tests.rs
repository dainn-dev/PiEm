use std::time::Instant;

use super::*;
use crate::note_name;

/// Note của tay `hand` lần lượt cách nhau `step` giây, legato (kết thúc đúng lúc note sau bắt đầu).
fn melody(hand: Hand, midis: &[u8], step: f64) -> Vec<SongNote> {
    midis
        .iter()
        .enumerate()
        .map(|(i, &m)| note(hand, m, i as f64 * step, step))
        .collect()
}

fn note(hand: Hand, midi: u8, start: f64, len: f64) -> SongNote {
    SongNote {
        midi,
        start,
        end: start + len,
        velocity: 0.7,
        hand,
        track: 0,
        finger: None,
        measure: None,
    }
}

fn fingers(notes: &[SongNote]) -> Vec<u8> {
    notes.iter().map(|n| n.finger.unwrap()).collect()
}

fn fingered(mut notes: Vec<SongNote>) -> Vec<u8> {
    assign_fingering_notes(&mut notes);
    fingers(&notes)
}

/// Không có 2 note liên tiếp khác phím cùng ngón (cho giai điệu đơn).
fn assert_no_same_finger(midis: &[u8], f: &[u8]) {
    for k in 1..midis.len() {
        assert!(
            midis[k] == midis[k - 1] || f[k] != f[k - 1],
            "cùng ngón {} cho {} → {}: {f:?}",
            f[k],
            note_name(midis[k - 1]),
            note_name(midis[k])
        );
    }
}

/// C4 → C6 (15 note).
const C_MAJOR_2: [u8; 15] = [60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84];

#[test]
fn c_major_right_hand_two_octaves() {
    let up = fingered(melody(Hand::R, &C_MAJOR_2, 0.25));
    println!("RH lên: {up:?}");
    assert_eq!(up, vec![1, 2, 3, 1, 2, 3, 4, 1, 2, 3, 1, 2, 3, 4, 5]);
    assert_no_same_finger(&C_MAJOR_2, &up);

    let down_midis: Vec<u8> = C_MAJOR_2.iter().rev().copied().collect();
    let down = fingered(melody(Hand::R, &down_midis, 0.25));
    println!("RH xuống: {down:?}");
    assert_eq!(down, vec![5, 4, 3, 2, 1, 3, 2, 1, 4, 3, 2, 1, 3, 2, 1]);
}

#[test]
fn c_major_left_hand_mirrored() {
    let one: Vec<u8> = (0..8).map(|k| C_MAJOR_2[k] - 12).collect(); // C3..C4
    let up = fingered(melody(Hand::L, &one, 0.25));
    println!("LH lên 1 quãng 8: {up:?}");
    assert_eq!(up, vec![5, 4, 3, 2, 1, 3, 2, 1]);

    let two: Vec<u8> = C_MAJOR_2.iter().map(|m| m - 24).collect(); // C2..C4
    let up2 = fingered(melody(Hand::L, &two, 0.25));
    println!("LH lên 2 quãng 8: {up2:?}");
    assert_no_same_finger(&two, &up2);
    // Chuẩn: 5432 1 321 4321 321. Các cách chia nhóm khác cùng số lần luồn ngón có chi phí
    // ngang nhau, nên chỉ kiểm: bắt đầu bằng thế 5 ngón, kết thúc ngón cái, đúng 3 lần luồn.
    assert_eq!(&up2[..5], &[5, 4, 3, 2, 1]);
    assert_eq!(up2[14], 1);
    let crossings = up2.windows(2).filter(|w| w[0] == 1).count();
    assert_eq!(crossings, 3, "{up2:?}");

    let down: Vec<u8> = one.iter().rev().copied().collect();
    let d = fingered(melody(Hand::L, &down, 0.25));
    println!("LH xuống: {d:?}");
    assert_eq!(d, vec![1, 2, 3, 1, 2, 3, 4, 5]);
}

#[test]
fn triads() {
    let chord = |hand, base: u8| {
        [base, base + 4, base + 7]
            .iter()
            .map(|&m| note(hand, m, 0.0, 1.0))
            .collect::<Vec<_>>()
    };
    assert_eq!(fingered(chord(Hand::R, 60)), vec![1, 3, 5]);
    assert_eq!(fingered(chord(Hand::L, 48)), vec![5, 3, 1]);
    // Hai tay cùng lúc, xen kẽ trong danh sách.
    let mut both = chord(Hand::L, 48);
    both.extend(chord(Hand::R, 60));
    assert_eq!(fingered(both), vec![5, 3, 1, 1, 3, 5]);
}

#[test]
fn printed_fingers_are_kept() {
    let mut notes = melody(Hand::R, &C_MAJOR_2[..8], 0.25);
    notes[3].finger = Some(4); // F in ngón 4 → C D E F = 1 2 3 4
    notes[7].finger = Some(5);
    let f = fingered(notes);
    println!("in sẵn F=4: {f:?}");
    assert_eq!(f[3], 4);
    assert_eq!(f[7], 5);
    assert_no_same_finger(&C_MAJOR_2[..8], &f);
    assert_eq!(&f[..4], &[1, 2, 3, 4]);

    // Ngón in sai thứ tự trong hợp âm (C=3, E=1) vẫn được giữ.
    let mut chord: Vec<SongNote> = [60, 64, 67]
        .iter()
        .map(|&m| note(Hand::R, m, 0.0, 1.0))
        .collect();
    chord[0].finger = Some(3);
    chord[1].finger = Some(1);
    let f = fingered(chord);
    assert_eq!(&f[..2], &[3, 1]);
    assert!(f[2] != 3 && f[2] != 1);

    // Ngón không hợp lệ (0, 7) bị thay.
    let mut notes = melody(Hand::R, &[60, 62], 0.5);
    notes[0].finger = Some(7);
    notes[1].finger = Some(0);
    assert!(fingered(notes).iter().all(|f| (1..=5).contains(f)));
}

/// Sinh số giả ngẫu nhiên (xorshift) để test lặp lại được.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
}

#[test]
fn chords_never_repeat_a_finger() {
    let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
    let mut notes = Vec::new();
    for g in 0..300 {
        let hand = if rng.below(2) == 0 { Hand::L } else { Hand::R };
        let base = 40 + rng.below(40) as u8;
        let k = 1 + rng.below(7) as usize; // có cả nhóm > 5 note và note trùng
        for _ in 0..k {
            let m = base + rng.below(13) as u8;
            // Lệch onset ≤ 20 ms vẫn cùng hợp âm.
            let jitter = rng.below(20) as f64 / 1000.0;
            let mut n = note(hand, m, g as f64 * 0.4 + jitter, 0.35);
            n.track = g;
            notes.push(n);
        }
    }
    notes.sort_by(|a, b| a.start.total_cmp(&b.start).then(a.midi.cmp(&b.midi)));
    assign_fingering_notes(&mut notes);
    // Kiểm theo đúng cách chia nhóm: mỗi (tay, hợp âm) ≤ 5 cao độ khác nhau → ngón khác nhau.
    for g in 0..300 {
        for hand in [Hand::L, Hand::R] {
            let mut seen: Vec<(u8, u8)> = notes
                .iter()
                .filter(|n| n.hand == hand && n.track == g)
                .map(|n| (n.midi, n.finger.unwrap()))
                .collect();
            seen.sort();
            seen.dedup();
            // Note trùng cao độ → cùng ngón.
            for w in seen.windows(2) {
                assert!(w[0].0 != w[1].0, "cùng cao độ khác ngón: {seen:?}");
            }
            if seen.len() <= 5 {
                let mut fs: Vec<u8> = seen.iter().map(|s| s.1).collect();
                fs.sort();
                fs.dedup();
                assert_eq!(fs.len(), seen.len(), "trùng ngón trong hợp âm: {seen:?}");
                // Có thứ tự theo cao độ (tay phải tăng, tay trái giảm).
                let ordered = seen.windows(2).all(|w| match hand {
                    Hand::R => w[0].1 < w[1].1,
                    Hand::L => w[0].1 > w[1].1,
                });
                assert!(ordered, "{hand:?} {seen:?}");
            }
        }
    }
}

#[test]
fn black_keys_avoid_thumb() {
    // Fa trưởng tay phải: F G A Bb C D E F → 1 2 3 4 1 2 3 4, Bb không dùng ngón cái.
    let f_major = [65, 67, 69, 70, 72, 74, 76, 77];
    let f = fingered(melody(Hand::R, &f_major, 0.25));
    println!("Fa trưởng RH: {f:?}");
    assert_ne!(f[3], 1);
    assert_eq!(f, vec![1, 2, 3, 4, 1, 2, 3, 4]);

    // Đoạn nhiều phím đen (Si trưởng): ngón cái chỉ trên phím trắng B, E.
    let b_major = [59, 61, 63, 64, 66, 68, 70, 71];
    let f = fingered(melody(Hand::R, &b_major, 0.25));
    println!("Si trưởng RH: {f:?}");
    for (m, f) in b_major.iter().zip(&f) {
        assert!(
            !(crate::is_black(*m) && *f == 1),
            "ngón cái trên phím đen: {f:?}"
        );
    }
    assert_no_same_finger(&b_major, &f);

    // Tay trái Rê trưởng đi xuống... ngón cái không trên F#, C#.
    let d_major_down = [62, 61, 59, 57, 55, 54, 52, 50];
    let f = fingered(melody(Hand::L, &d_major_down, 0.25));
    println!("Rê trưởng LH xuống: {f:?}");
    for (m, f) in d_major_down.iter().zip(&f) {
        assert!(
            !(crate::is_black(*m) && *f == 1),
            "ngón cái trên phím đen: {f:?}"
        );
    }
}

#[test]
fn long_random_walk_is_fast() {
    let mut rng = Rng(12345);
    let mut notes = Vec::new();
    for hand in [Hand::L, Hand::R] {
        let mut m: i32 = if hand == Hand::R { 72 } else { 48 };
        for k in 0..5000 {
            m = (m + rng.below(9) as i32 - 4).clamp(30, 100);
            let t = k as f64 * 0.15;
            notes.push(note(hand, m as u8, t, 0.15));
            if rng.below(5) == 0 {
                notes.push(note(hand, (m + 4) as u8, t, 0.15));
                notes.push(note(hand, (m + 7) as u8, t, 0.15));
            }
        }
    }
    notes.sort_by(|a, b| a.start.total_cmp(&b.start).then(a.midi.cmp(&b.midi)));
    let n = notes.len();
    let t = Instant::now();
    assign_fingering_notes(&mut notes);
    let ms = t.elapsed().as_secs_f64() * 1000.0;
    println!("{n} note: {ms:.1} ms");
    assert!(notes.iter().all(|n| valid(n.finger)));
    // Rộng tay cho bản debug.
    assert!(ms < 3000.0, "quá chậm: {ms} ms");
    // Giai điệu bước nhỏ: hiếm khi cùng ngón khác phím liên tiếp.
    let rh: Vec<&SongNote> = notes.iter().filter(|n| n.hand == Hand::R).collect();
    let mut bad = 0;
    for w in rh.windows(2) {
        if w[0].start != w[1].start && w[0].midi != w[1].midi && w[0].finger == w[1].finger {
            bad += 1;
        }
    }
    println!("cùng ngón khác phím: {bad}/{}", rh.len());
}

fn print_hand(song: &Song, hand: Hand, count: usize) -> Vec<(u8, u8)> {
    let notes: Vec<&SongNote> = song.notes.iter().filter(|n| n.hand == hand).collect();
    let mut out = Vec::new();
    let mut line = String::new();
    for n in notes.iter().take(count) {
        line += &format!("{}:{} ", note_name(n.midi), n.finger.unwrap());
        out.push((n.midi, n.finger.unwrap()));
    }
    println!("{hand:?}: {line}");
    out
}

#[test]
fn ode_to_joy_demo() {
    let bytes = include_bytes!("../../../../assets/songs/demo.mid");
    let mut song = crate::parse_midi(bytes, "demo").unwrap();
    let before = song.notes.clone();
    let t = Instant::now();
    assign_fingering(&mut song);
    println!(
        "demo.mid: {} note, {:.2} ms",
        song.notes.len(),
        t.elapsed().as_secs_f64() * 1000.0
    );
    // Cùng thứ tự, chỉ thêm ngón.
    assert_eq!(song.notes.len(), before.len());
    for (a, b) in song.notes.iter().zip(&before) {
        assert_eq!((a.midi, a.start, a.hand), (b.midi, b.start, b.hand));
        assert!(valid(a.finger));
    }
    let rh = print_hand(&song, Hand::R, 31);
    print_hand(&song, Hand::L, 24);
    let midis: Vec<u8> = rh.iter().map(|x| x.0).collect();
    let fs: Vec<u8> = rh.iter().map(|x| x.1).collect();
    assert_no_same_finger(&midis, &fs);
    // E E F G G F E D C C D E E D D: 5 ngón trong thế C–G (hoặc dời đều theo giọng của bài).
    let first: Vec<u8> = fs[..15].to_vec();
    let lowest = midis[..15].iter().min().unwrap();
    let five_position: Vec<u8> = midis[..15]
        .iter()
        .map(|m| match m - lowest {
            0 => 1,
            2 => 2,
            3 | 4 => 3,
            5 => 4,
            _ => 5,
        })
        .collect();
    assert_eq!(first, five_position, "{:?}", &midis[..15]);
}

#[test]
fn musicxml_fixture() {
    let xml = include_str!("../../tests/fixtures/repeat_endings.musicxml");
    let mut song = crate::parse_musicxml(xml, "repeat").unwrap();
    let printed: Vec<Option<u8>> = song.notes.iter().map(|n| n.finger).collect();
    assign_fingering(&mut song);
    for (n, p) in song.notes.iter().zip(&printed) {
        if valid(*p) {
            assert_eq!(n.finger, *p);
        }
        assert!(valid(n.finger));
        println!(
            "{:6.3} {:?} {:4} ngón {}{}",
            n.start,
            n.hand,
            note_name(n.midi),
            n.finger.unwrap(),
            if valid(*p) { " (in sẵn)" } else { "" }
        );
    }
}

/// Tổng chi phí của một cách gán ngón cho giai điệu đơn (để so với kết quả của Viterbi).
fn path_cost(notes: &[SongNote], f: &[u8]) -> f32 {
    let slots: Vec<Slot> = notes
        .iter()
        .map(|n| Slot::new(n.midi, n.hand == Hand::R, n.start, n.end, None))
        .collect();
    let mut c = 0.0;
    for k in 0..slots.len() {
        c += chord_cost(&slots[k..=k], &f[k..=k]);
        if k > 0 {
            let (soft, hard) = pair_cost(&slots[k - 1], f[k - 1], &slots[k], f[k]);
            c += soft + hard;
        }
    }
    c
}

#[test]
fn viterbi_is_no_worse_than_textbook() {
    let cases: [(Hand, &[u8], &[u8]); 4] = [
        (
            Hand::R,
            &C_MAJOR_2,
            &[1, 2, 3, 1, 2, 3, 4, 1, 2, 3, 1, 2, 3, 4, 5],
        ),
        (
            Hand::L,
            &[36, 38, 40, 41, 43, 45, 47, 48, 50, 52, 53, 55, 57, 59, 60],
            &[5, 4, 3, 2, 1, 3, 2, 1, 4, 3, 2, 1, 3, 2, 1],
        ),
        (
            Hand::R,
            &[65, 67, 69, 70, 72, 74, 76, 77],
            &[1, 2, 3, 4, 1, 2, 3, 4],
        ),
        (
            Hand::R,
            &[76, 76, 77, 79, 79, 77, 76, 74, 72, 72, 74, 76, 76, 74, 74],
            &[3, 3, 4, 5, 5, 4, 3, 2, 1, 1, 2, 3, 3, 2, 2],
        ),
    ];
    for (hand, midis, textbook) in cases {
        let notes = melody(hand, midis, 0.25);
        let found = fingered(notes.clone());
        let (cf, ct) = (path_cost(&notes, &found), path_cost(&notes, textbook));
        println!("{hand:?} {found:?}: {cf:.2} (sách: {ct:.2})");
        assert!(cf <= ct + 1e-3, "{found:?} {cf} > {textbook:?} {ct}");
        // Ngón sách giáo khoa nằm trong dung sai chi phí nhỏ.
        assert!(ct - cf < 1.0, "{textbook:?} đắt hơn nhiều: {ct} vs {cf}");
    }
}
