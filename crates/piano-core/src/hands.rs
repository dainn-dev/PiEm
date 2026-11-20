//! Tách tay trái/phải (bản đơn giản; gán ngón + DP đầy đủ làm ở Phase 5).
//!
//! - Theo tên track: "right", "rh", "treble", "phải"… → R; "left", "lh", "bass", "trái"… → L.
//! - Theo từng note (track chứa cả 2 tay): duyệt các nhóm note cùng lúc bắt đầu (lệch
//!   ≤ [`CHORD_WINDOW`]) theo thời gian. Mỗi tay có một "tâm" là trung bình chạy (EMA) cao độ
//!   các note nó vừa chơi, khởi đầu ở C3 (tay trái) và C5 (tay phải). Với mỗi nhóm, thử mọi
//!   cách cắt nhóm (đã sắp theo cao độ) thành phần thấp → L, phần cao → R, chọn cách có chi
//!   phí nhỏ nhất:
//!   - tổng khoảng cách (nửa cung) từ mỗi note tới tâm tay được gán;
//!   - phạt nặng nếu các note gán cho một tay trong cùng nhóm vượt [`MAX_HAND_SPAN`];
//!   - phạt nhẹ nếu vượt [`MAX_HAND_SPAN`] khi tính cả các note tay đó còn đang giữ;
//!   - phạt nếu một tay nhận quá 5 note.
//!
//!   Nhờ tâm di chuyển theo bài, giai điệu tay phải xuống dưới C4 hay bass tay trái lên trên
//!   C4 vẫn được gán đúng, điều mà cách cắt cố định ở C4 không làm được. Giới hạn đã biết:
//!   khi một tay nghỉ lâu, tâm của nó đứng yên nên tay kia nhảy tới gần đó có thể bị gán nhầm.

use crate::song::Hand;

/// Các note bắt đầu cách nhau không quá ngần này (giây) được coi là cùng một hợp âm.
pub const CHORD_WINDOW: f64 = 0.03;
/// Khoảng rộng tối đa một tay bấm được: quãng 9 (1 octave + 1 cung), tính bằng nửa cung.
pub const MAX_HAND_SPAN: u8 = 14;

const SEED_L: f64 = 48.0; // C3
const SEED_R: f64 = 72.0; // C5
/// Trọng số của nhóm mới khi cập nhật tâm tay.
const SMOOTH: f64 = 0.35;
/// Hai tâm không được gần nhau hơn ngần này (nửa cung).
const MIN_CENTER_GAP: f64 = 5.0;
const MAX_NOTES_PER_HAND: usize = 5;
/// Một track là "2 tay" nếu ít nhất tỉ lệ này số nhóm note có độ rộng (gồm note đang giữ)
/// vượt quãng 10 — một tay không với tới.
const TWO_HAND_SPAN: u8 = 16;
const TWO_HAND_RATIO: f64 = 0.2;

/// Note tối giản dùng cho việc tách tay.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct NoteSpan {
    pub start: f64,
    pub end: f64,
    pub midi: u8,
}

/// Đoán tay từ tên track. `None` nếu không rõ (hoặc tên nhắc cả 2 tay).
pub fn hand_from_name(name: &str) -> Option<Hand> {
    let s = name.to_lowercase();
    let words: Vec<&str> = s
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    let matches = |parts: &[&str], whole: &[&str]| {
        parts.iter().any(|p| s.contains(p)) || words.iter().any(|w| whole.contains(w))
    };
    let right = matches(
        &["right", "treble", "phải", "rechte", "droite"],
        &["rh", "r", "phai", "upper"],
    );
    let left = matches(
        &["left", "bass", "trái", "linke", "gauche"],
        &["lh", "l", "trai", "lower"],
    );
    match (right, left) {
        (true, false) => Some(Hand::R),
        (false, true) => Some(Hand::L),
        _ => None,
    }
}

/// Thứ tự note theo (start, midi).
fn chronological(notes: &[NoteSpan]) -> Vec<usize> {
    let mut order: Vec<usize> = (0..notes.len()).collect();
    order.sort_by(|&a, &b| {
        notes[a]
            .start
            .total_cmp(&notes[b].start)
            .then(notes[a].midi.cmp(&notes[b].midi))
    });
    order
}

/// Chia `order` (đã sắp theo thời gian) thành các nhóm bắt đầu gần như cùng lúc.
fn onset_groups<'a>(notes: &[NoteSpan], order: &'a [usize]) -> Vec<&'a [usize]> {
    let mut groups = Vec::new();
    let mut i = 0;
    while i < order.len() {
        let t0 = notes[order[i]].start;
        let mut j = i + 1;
        while j < order.len() && notes[order[j]].start - t0 <= CHORD_WINDOW {
            j += 1;
        }
        groups.push(&order[i..j]);
        i = j;
    }
    groups
}

fn span(pitches: impl Iterator<Item = u8>) -> u8 {
    let (lo, hi) = pitches.fold((u8::MAX, 0), |(lo, hi), p| (lo.min(p), hi.max(p)));
    hi.saturating_sub(lo)
}

/// Track có vẻ chứa cả 2 tay không: nhiều lúc các note đang kêu trải rộng hơn một tay với tới.
pub fn is_two_handed(notes: &[NoteSpan]) -> bool {
    let order = chronological(notes);
    let groups = onset_groups(notes, &order);
    if groups.is_empty() {
        return false;
    }
    let mut active: Vec<NoteSpan> = Vec::new();
    let mut wide = 0usize;
    for group in &groups {
        let t0 = notes[group[0]].start;
        active.retain(|n| n.end > t0 + CHORD_WINDOW);
        active.extend(group.iter().map(|&k| notes[k]));
        if span(active.iter().map(|n| n.midi)) > TWO_HAND_SPAN {
            wide += 1;
        }
    }
    wide as f64 >= TWO_HAND_RATIO * groups.len() as f64
}

/// Chi phí giao `chord` (cao độ của nhóm hiện tại) cho một tay có tâm `center`
/// và đang giữ các note `held`.
fn hand_cost(chord: &[u8], center: f64, held: &[(f64, u8)]) -> f64 {
    if chord.is_empty() {
        return 0.0;
    }
    let mut cost: f64 = chord.iter().map(|&p| (f64::from(p) - center).abs()).sum();
    let inner = span(chord.iter().copied());
    if inner > MAX_HAND_SPAN {
        cost += 100.0 + 10.0 * f64::from(inner - MAX_HAND_SPAN);
    }
    let with_held = span(chord.iter().copied().chain(held.iter().map(|&(_, p)| p)));
    if with_held > MAX_HAND_SPAN {
        cost += 20.0 + 2.0 * f64::from(with_held - MAX_HAND_SPAN);
    }
    if chord.len() > MAX_NOTES_PER_HAND {
        cost += 50.0 * (chord.len() - MAX_NOTES_PER_HAND) as f64;
    }
    cost
}

/// Gán tay cho từng note của một track chứa cả 2 tay. Kết quả cùng thứ tự với `notes`.
pub fn split_hands(notes: &[NoteSpan]) -> Vec<Hand> {
    let order = chronological(notes);
    let mut hands = vec![Hand::R; notes.len()];
    let (mut center_l, mut center_r) = (SEED_L, SEED_R);
    let mut held_l: Vec<(f64, u8)> = Vec::new(); // (end, midi)
    let mut held_r: Vec<(f64, u8)> = Vec::new();

    for group in onset_groups(notes, &order) {
        let t0 = notes[group[0]].start;
        held_l.retain(|&(end, _)| end > t0 + CHORD_WINDOW);
        held_r.retain(|&(end, _)| end > t0 + CHORD_WINDOW);

        let mut idx = group.to_vec();
        idx.sort_by_key(|&k| notes[k].midi);
        let pitches: Vec<u8> = idx.iter().map(|&k| notes[k].midi).collect();

        // Cắt tại `k`: pitches[..k] → L, pitches[k..] → R. Hoà thì ưu tiên k nhỏ (tay phải).
        let cost = |k: usize| {
            hand_cost(&pitches[..k], center_l, &held_l)
                + hand_cost(&pitches[k..], center_r, &held_r)
        };
        let split = (0..=pitches.len())
            .min_by(|&a, &b| cost(a).total_cmp(&cost(b)))
            .unwrap_or(0);

        for (pos, &k) in idx.iter().enumerate() {
            let (hand, held) = if pos < split {
                (Hand::L, &mut held_l)
            } else {
                (Hand::R, &mut held_r)
            };
            hands[k] = hand;
            held.push((notes[k].end, notes[k].midi));
        }

        let mean = |ps: &[u8]| ps.iter().map(|&p| f64::from(p)).sum::<f64>() / ps.len() as f64;
        if split > 0 {
            center_l += SMOOTH * (mean(&pitches[..split]) - center_l);
        }
        if split < pitches.len() {
            center_r += SMOOTH * (mean(&pitches[split..]) - center_r);
        }
        if center_r - center_l < MIN_CENTER_GAP {
            let mid = (center_l + center_r) / 2.0;
            center_l = mid - MIN_CENTER_GAP / 2.0;
            center_r = mid + MIN_CENTER_GAP / 2.0;
        }
    }
    hands
}

#[cfg(test)]
mod tests {
    use super::*;

    fn n(start: f64, dur: f64, midi: u8) -> NoteSpan {
        NoteSpan {
            start,
            end: start + dur,
            midi,
        }
    }

    #[test]
    fn names_map_to_hands() {
        assert_eq!(hand_from_name("Right Hand"), Some(Hand::R));
        assert_eq!(hand_from_name("Piano RH"), Some(Hand::R));
        assert_eq!(hand_from_name("Treble"), Some(Hand::R));
        assert_eq!(hand_from_name("Tay phải"), Some(Hand::R));
        assert_eq!(hand_from_name("TAY TRÁI"), Some(Hand::L));
        assert_eq!(hand_from_name("left"), Some(Hand::L));
        assert_eq!(hand_from_name("Piano LH"), Some(Hand::L));
        assert_eq!(hand_from_name("Bass"), Some(Hand::L));
        assert_eq!(hand_from_name("Piano"), None);
        assert_eq!(hand_from_name("Left and right"), None);
        assert_eq!(hand_from_name(""), None);
    }

    #[test]
    fn split_follows_hands_across_middle_c() {
        // Tay phải đi xuống tới A#3 (58) trong khi tay trái chơi bass thấp (C2–G2):
        // cắt cố định ở C4 sẽ gán sai, cách theo tâm chạy thì đúng.
        let mut notes = Vec::new();
        let rh = [72, 67, 64, 60, 58, 60, 64, 67];
        let lh = [36, 43, 36, 43, 36, 43, 36, 43];
        for (i, (&r, &l)) in rh.iter().zip(&lh).enumerate() {
            let t = i as f64 * 0.5;
            notes.push(n(t, 0.45, r));
            notes.push(n(t, 0.45, l));
        }
        let hands = split_hands(&notes);
        for (note, hand) in notes.iter().zip(&hands) {
            let expect = if rh.contains(&note.midi) {
                Hand::R
            } else {
                Hand::L
            };
            assert_eq!(*hand, expect, "note {}", note.midi);
        }
    }

    #[test]
    fn wide_chord_is_split_by_span() {
        // Một hợp âm C3-E3-G3-C5-E5: không tay nào với hết, phải chia 3 + 2.
        let notes: Vec<NoteSpan> = [48, 52, 55, 72, 76]
            .iter()
            .map(|&p| n(0.0, 1.0, p))
            .collect();
        let hands = split_hands(&notes);
        assert_eq!(hands, vec![Hand::L, Hand::L, Hand::L, Hand::R, Hand::R]);
    }

    #[test]
    fn detects_two_handed_tracks() {
        let melody: Vec<NoteSpan> = (0..8).map(|i| n(i as f64 * 0.5, 0.45, 60 + i)).collect();
        assert!(!is_two_handed(&melody));
        let mut both = melody.clone();
        both.extend((0..8).map(|i| n(i as f64 * 0.5, 0.45, 36 + (i % 2) * 7)));
        assert!(is_two_handed(&both));
    }
}
