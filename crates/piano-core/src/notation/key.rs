//! Đoán giọng (Krumhansl–Schmuckler) và đánh vần cao độ theo giọng.

use crate::song::SongNote;

/// Profile Krumhansl–Kessler (độ "hợp giọng" của 12 bậc tính từ chủ âm).
const MAJOR: [f64; 12] = [
    6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88,
];
const MINOR: [f64; 12] = [
    6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17,
];
/// Số dấu hoá (dương = thăng, âm = giáng) của giọng trưởng có chủ âm là pitch class 0..11.
const MAJOR_FIFTHS: [i32; 12] = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];
/// Một note ngân dài không được nặng hơn ngần này giây trong histogram.
const MAX_WEIGHT: f64 = 4.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Key {
    /// -7..7 (âm = giáng).
    pub fifths: i32,
    pub minor: bool,
}

fn correlation(hist: &[f64; 12], profile: &[f64; 12], tonic: usize) -> f64 {
    let mh = hist.iter().sum::<f64>() / 12.0;
    let mp = profile.iter().sum::<f64>() / 12.0;
    let (mut num, mut dh, mut dp) = (0.0, 0.0, 0.0);
    for pc in 0..12 {
        let h = hist[pc] - mh;
        let p = profile[(pc + 12 - tonic) % 12] - mp;
        num += h * p;
        dh += h * h;
        dp += p * p;
    }
    if dh <= 0.0 || dp <= 0.0 {
        0.0
    } else {
        num / (dh * dp).sqrt()
    }
}

/// Giọng có tương quan cao nhất với histogram pitch class (trọng số = độ dài note).
/// Không có note nào thì Đô trưởng.
pub fn estimate_key(notes: &[SongNote]) -> Key {
    let mut hist = [0.0f64; 12];
    for n in notes {
        hist[usize::from(n.midi % 12)] += (n.end - n.start).clamp(0.05, MAX_WEIGHT);
    }
    let mut best = (
        f64::MIN,
        Key {
            fifths: 0,
            minor: false,
        },
    );
    for tonic in 0..12 {
        for minor in [false, true] {
            let r = correlation(&hist, if minor { &MINOR } else { &MAJOR }, tonic);
            // Tương quan bằng nhau (vd không có note): giữ giọng trước (Đô trưởng trước tiên).
            if r > best.0 + 1e-12 {
                let fifths = if minor {
                    MAJOR_FIFTHS[(tonic + 3) % 12] // giọng trưởng song song
                } else {
                    MAJOR_FIFTHS[tonic]
                };
                best = (r, Key { fifths, minor });
            }
        }
    }
    best.1
}

/// Tên một cao độ trên khuông: (bậc C..B, dấu hoá -1/0/1, quãng tám).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Spelling {
    pub step: char,
    pub alter: i32,
    pub octave: i32,
}

/// Đánh vần `midi` theo giọng: chọn tên trên vòng quãng năm gần tâm giọng nhất (giọng thăng
/// ưu tiên dấu thăng khi ngang nhau, giọng giáng ưu tiên dấu giáng). Chỉ dùng dấu hoá đơn.
pub fn spell(midi: u8, key: Key) -> Spelling {
    let pc = i32::from(midi % 12);
    // Vị trí trên vòng quãng năm (C = 0, G = 1, F = -1…) của một cách gọi tên pc.
    let base = (pc * 7).rem_euclid(12);
    // Tâm của 7 nốt trong giọng (vị trí fifths-1 .. fifths+5); giọng thứ lệch về phía thăng để
    // bậc 7 nâng (vd Rê thứ: Đô thăng) đúng tên.
    let center = key.fifths + 2 + i32::from(key.minor);
    let prefer_sharp = key.fifths >= 0;
    let pos = [base - 12, base, base + 12]
        .into_iter()
        .filter(|p| (-8..=12).contains(p))
        .min_by_key(|&p| {
            let d = (p - center).abs();
            let tie = if (p > center) == prefer_sharp { 0 } else { 1 };
            (d, tie)
        })
        .unwrap_or(base);
    let alter = (pos + 1).div_euclid(7);
    let natural = pos - 7 * alter; // -1..=5: F C G D A E B
    let step = ['F', 'C', 'G', 'D', 'A', 'E', 'B'][(natural + 1) as usize];
    let octave = (i32::from(midi) - alter).div_euclid(12) - 1;
    Spelling {
        step,
        alter,
        octave,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::song::Hand;

    fn notes(pitches: &[u8]) -> Vec<SongNote> {
        pitches
            .iter()
            .enumerate()
            .map(|(i, &midi)| SongNote {
                midi,
                start: i as f64 * 0.5,
                end: i as f64 * 0.5 + 0.45,
                velocity: 0.7,
                hand: Hand::R,
                track: 0,
                finger: None,
                measure: None,
            })
            .collect()
    }

    fn name(midi: u8, key: Key) -> String {
        let s = spell(midi, key);
        let acc = match s.alter {
            1 => "#",
            -1 => "b",
            _ => "",
        };
        format!("{}{acc}{}", s.step, s.octave)
    }

    #[test]
    fn estimates_common_keys() {
        // Gam + hợp âm chủ nhấn mạnh.
        let g_major = [67, 69, 71, 72, 74, 76, 78, 79, 67, 71, 74, 79, 55, 62];
        assert_eq!(
            estimate_key(&notes(&g_major)),
            Key {
                fifths: 1,
                minor: false
            }
        );
        let f_major = [65, 67, 69, 70, 72, 74, 76, 77, 65, 69, 72, 77, 53, 60];
        assert_eq!(
            estimate_key(&notes(&f_major)),
            Key {
                fifths: -1,
                minor: false
            }
        );
        // La thứ hoà âm: A B C D E F G# A, nhấn A C E.
        let a_minor = [69, 71, 72, 74, 76, 77, 80, 81, 69, 72, 76, 69, 57, 64];
        assert_eq!(
            estimate_key(&notes(&a_minor)),
            Key {
                fifths: 0,
                minor: true
            }
        );
        assert_eq!(
            estimate_key(&[]),
            Key {
                fifths: 0,
                minor: false
            }
        );
    }

    #[test]
    fn spells_by_key() {
        let c = Key {
            fifths: 0,
            minor: false,
        };
        let f = Key {
            fifths: -1,
            minor: false,
        };
        let d_minor = Key {
            fifths: -1,
            minor: true,
        };
        let gb = Key {
            fifths: -6,
            minor: false,
        };
        let fs = Key {
            fifths: 6,
            minor: false,
        };
        assert_eq!(name(60, c), "C4");
        assert_eq!(name(61, c), "C#4");
        assert_eq!(name(63, c), "Eb4");
        assert_eq!(name(66, c), "F#4");
        assert_eq!(name(70, c), "Bb4");
        assert_eq!(name(70, f), "Bb4");
        assert_eq!(name(61, d_minor), "C#4");
        assert_eq!(name(59, gb), "Cb4"); // Cb4 = B3
        assert_eq!(name(65, fs), "E#4");
        assert_eq!(name(60, fs), "B#3"); // B#3 = C4
        assert_eq!(name(21, c), "A0");
        assert_eq!(name(108, c), "C8");
    }
}
