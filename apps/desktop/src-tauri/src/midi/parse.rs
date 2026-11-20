//! Đọc thông điệp MIDI từ đàn: chỉ giữ note on/off và pedal giữ tiếng (CC64).

use serde::Serialize;

/// Sự kiện gửi lên frontend (event `midi:input`). Frontend tự gắn `time = performance.now()`.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum MidiInputEvent {
    /// `velocity` 0..1 (> 0).
    On { midi: u8, velocity: f32 },
    /// `velocity` = release velocity 0..1 (0 nếu là note-on velocity 0).
    Off { midi: u8, velocity: f32 },
    /// CC64 >= 64.
    Pedal { down: bool },
}

const NOTE_OFF: u8 = 0x80;
const NOTE_ON: u8 = 0x90;
const CONTROL_CHANGE: u8 = 0xB0;
const CC_SUSTAIN: u8 = 64;

/// Nhận một thông điệp MIDI hoàn chỉnh (có status byte, mọi kênh). Bỏ qua mọi thứ khác: system
/// (clock 0xF8, active sensing 0xFE, sysex…), CC khác 64, pitch bend, aftertouch, byte sai.
pub fn parse_message(bytes: &[u8]) -> Option<MidiInputEvent> {
    let (&status, data) = bytes.split_first()?;
    if !(0x80..0xF0).contains(&status) {
        return None;
    }
    let &[d1, d2] = data.get(..2)? else {
        return None;
    };
    if d1 >= 0x80 || d2 >= 0x80 {
        return None;
    }
    let vel = f32::from(d2) / 127.0;
    match status & 0xF0 {
        NOTE_ON if d2 > 0 => Some(MidiInputEvent::On {
            midi: d1,
            velocity: vel,
        }),
        NOTE_ON => Some(MidiInputEvent::Off {
            midi: d1,
            velocity: 0.0,
        }),
        NOTE_OFF => Some(MidiInputEvent::Off {
            midi: d1,
            velocity: vel,
        }),
        CONTROL_CHANGE if d1 == CC_SUSTAIN => Some(MidiInputEvent::Pedal { down: d2 >= 64 }),
        _ => None,
    }
}

/// Đàn có pedal nửa (half-pedal) gửi CC64 liên tục 0..127; chỉ báo khi trạng thái lên/xuống đổi.
#[derive(Debug, Default)]
pub struct PedalFilter {
    last: Option<bool>,
}

impl PedalFilter {
    pub fn filter(&mut self, e: MidiInputEvent) -> Option<MidiInputEvent> {
        if let MidiInputEvent::Pedal { down } = e {
            if self.last == Some(down) {
                return None;
            }
            self.last = Some(down);
        }
        Some(e)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use MidiInputEvent::*;

    #[test]
    fn note_on_off() {
        assert_eq!(
            parse_message(&[0x90, 60, 127]),
            Some(On {
                midi: 60,
                velocity: 1.0
            })
        );
        // Kênh khác vẫn nhận.
        assert_eq!(
            parse_message(&[0x93, 21, 64]),
            Some(On {
                midi: 21,
                velocity: 64.0 / 127.0
            })
        );
        assert_eq!(
            parse_message(&[0x80, 60, 0]),
            Some(Off {
                midi: 60,
                velocity: 0.0
            })
        );
        assert_eq!(
            parse_message(&[0x8F, 108, 127]),
            Some(Off {
                midi: 108,
                velocity: 1.0
            })
        );
    }

    #[test]
    fn velocity_zero_note_on_is_off() {
        assert_eq!(
            parse_message(&[0x90, 64, 0]),
            Some(Off {
                midi: 64,
                velocity: 0.0
            })
        );
    }

    #[test]
    fn sustain_pedal() {
        assert_eq!(parse_message(&[0xB0, 64, 127]), Some(Pedal { down: true }));
        assert_eq!(parse_message(&[0xB0, 64, 64]), Some(Pedal { down: true }));
        assert_eq!(parse_message(&[0xB0, 64, 63]), Some(Pedal { down: false }));
        assert_eq!(parse_message(&[0xB0, 7, 100]), None); // volume
        assert_eq!(parse_message(&[0xB0, 67, 127]), None); // soft pedal
    }

    #[test]
    fn ignores_system_and_garbage() {
        assert_eq!(parse_message(&[0xFE]), None); // active sensing
        assert_eq!(parse_message(&[0xF8]), None); // clock
        assert_eq!(parse_message(&[0xF0, 0x7E, 0x7F, 0xF7]), None); // sysex
        assert_eq!(parse_message(&[]), None);
        assert_eq!(parse_message(&[0x90, 60]), None); // thiếu byte
        assert_eq!(parse_message(&[60, 100]), None); // không có status
        assert_eq!(parse_message(&[0x90, 0x90, 10]), None); // data byte sai
        assert_eq!(parse_message(&[0xE0, 0, 64]), None); // pitch bend
        assert_eq!(parse_message(&[0xA0, 60, 10]), None); // aftertouch
    }

    #[test]
    fn pedal_filter_dedupes_half_pedal() {
        let mut f = PedalFilter::default();
        let evs: Vec<_> = [0u8, 10, 70, 90, 127, 50, 20, 80]
            .iter()
            .filter_map(|&v| parse_message(&[0xB0, 64, v]).and_then(|e| f.filter(e)))
            .collect();
        assert_eq!(
            evs,
            vec![
                Pedal { down: false },
                Pedal { down: true },
                Pedal { down: false },
                Pedal { down: true }
            ]
        );
        // Note không bị lọc.
        assert!(
            f.filter(On {
                midi: 60,
                velocity: 0.5
            })
            .is_some()
        );
    }

    #[test]
    fn serializes_for_frontend() {
        let s = serde_json::to_string(&On {
            midi: 60,
            velocity: 0.5,
        })
        .unwrap();
        assert_eq!(s, r#"{"type":"on","midi":60,"velocity":0.5}"#);
        let s = serde_json::to_string(&Pedal { down: true }).unwrap();
        assert_eq!(s, r#"{"type":"pedal","down":true}"#);
    }
}
