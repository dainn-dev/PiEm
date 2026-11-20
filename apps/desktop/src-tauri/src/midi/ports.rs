//! Id ổn định cho cổng MIDI.
//!
//! Trên Windows (WinMM) cổng chỉ được đánh số theo thứ tự 0..n, số này đổi mỗi khi cắm/rút bất kỳ
//! thiết bị nào; `MidiInputPort::id()` của midir là đường dẫn PnP (dài, có thể trùng giữa các cổng
//! của cùng một thiết bị, và đổi khi cắm sang cổng USB khác). Vì vậy id dùng ở frontend là
//! `"<tên>#<k>"`, với k là thứ tự (từ 0) của cổng trong số các cổng **cùng tên** theo thứ tự hệ
//! thống. Một cây đàn duy nhất luôn có id `"<tên>#0"` dù cắm vào cổng USB nào, nên lưu lại được để tự
//! kết nối lần sau. Hai thiết bị cùng tên có thể đổi chỗ cho nhau giữa các lần cắm (chấp nhận được).

use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct MidiDevice {
    pub id: String,
    pub name: String,
}

/// Danh sách thiết bị (theo đúng thứ tự cổng) từ danh sách tên cổng.
pub fn devices_from_names<S: AsRef<str>>(names: &[S]) -> Vec<MidiDevice> {
    names
        .iter()
        .enumerate()
        .map(|(i, name)| {
            let name = name.as_ref();
            let k = names[..i].iter().filter(|n| n.as_ref() == name).count();
            MidiDevice {
                id: format!("{name}#{k}"),
                name: if k == 0 {
                    name.to_owned()
                } else {
                    format!("{name} ({})", k + 1)
                },
            }
        })
        .collect()
}

/// Vị trí cổng có id cho trước.
pub fn find_index(devices: &[MidiDevice], id: &str) -> Option<usize> {
    devices.iter().position(|d| d.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_name_plus_index_among_same_name() {
        let d = devices_from_names(&["Digital Piano", "Loop A", "Digital Piano"]);
        let ids: Vec<_> = d.iter().map(|d| d.id.as_str()).collect();
        assert_eq!(ids, ["Digital Piano#0", "Loop A#0", "Digital Piano#1"]);
        assert_eq!(d[0].name, "Digital Piano");
        assert_eq!(d[2].name, "Digital Piano (2)");
    }

    #[test]
    fn id_survives_port_renumbering() {
        // Cắm thêm thiết bị khác phía trước: chỉ số cổng đổi nhưng id của đàn giữ nguyên.
        let before = devices_from_names(&["Roland FP-30"]);
        let after =
            devices_from_names(&["Microsoft GS Wavetable Synth", "USB MIDI", "Roland FP-30"]);
        assert_eq!(find_index(&before, "Roland FP-30#0"), Some(0));
        assert_eq!(find_index(&after, "Roland FP-30#0"), Some(2));
        assert_eq!(find_index(&after, "Roland FP-30#1"), None);
    }

    #[test]
    fn name_containing_hash_is_fine() {
        let d = devices_from_names(&["Port #1", "Port #1"]);
        assert_eq!(find_index(&d, "Port #1#1"), Some(1));
    }
}
