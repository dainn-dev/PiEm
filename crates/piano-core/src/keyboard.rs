//! Bàn phím 88 phím chuẩn: A0 (MIDI 21) đến C8 (MIDI 108).

pub const FIRST_KEY: u8 = 21;
pub const LAST_KEY: u8 = 108;
pub const KEY_COUNT: usize = (LAST_KEY - FIRST_KEY + 1) as usize;

const NAMES: [&str; 12] = [
    "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B",
];

/// Phím đen: C#, D#, F#, G#, A#.
pub fn is_black(midi: u8) -> bool {
    matches!(midi % 12, 1 | 3 | 6 | 8 | 10)
}

/// Tên note theo quy ước MIDI khoa học: 60 → "C4", 21 → "A0".
pub fn note_name(midi: u8) -> String {
    let octave = i16::from(midi / 12) - 1;
    format!("{}{}", NAMES[usize::from(midi % 12)], octave)
}

/// Thứ tự phím trắng tính từ A0 (= 0). `None` nếu là phím đen hoặc ngoài đàn.
pub fn white_index(midi: u8) -> Option<u8> {
    if !(FIRST_KEY..=LAST_KEY).contains(&midi) || is_black(midi) {
        return None;
    }
    Some((FIRST_KEY..midi).filter(|&m| !is_black(m)).count() as u8)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn has_52_white_and_36_black_keys() {
        let black = (FIRST_KEY..=LAST_KEY).filter(|&m| is_black(m)).count();
        assert_eq!(KEY_COUNT, 88);
        assert_eq!(black, 36);
        assert_eq!(KEY_COUNT - black, 52);
    }

    #[test]
    fn names_match_scientific_pitch() {
        assert_eq!(note_name(21), "A0");
        assert_eq!(note_name(22), "A#0");
        assert_eq!(note_name(60), "C4");
        assert_eq!(note_name(108), "C8");
    }

    #[test]
    fn white_index_runs_from_a0_to_c8() {
        assert_eq!(white_index(21), Some(0));
        assert_eq!(white_index(24), Some(2)); // C1
        assert_eq!(white_index(60), Some(23)); // C4
        assert_eq!(white_index(108), Some(51));
        assert_eq!(white_index(61), None);
        assert_eq!(white_index(20), None);
    }
}
