//! Xử lý / kiểm tra riêng cho MusicXML do Audiveris (OMR) xuất — những lỗi nhận dạng mà độ dài ô nhịp không lộ ra.
//!
//! - **8va / 8vb thiếu điểm kết thúc**: Audiveris tự đổi cao độ sang tiếng thật (đúng chuẩn MusicXML) khi thấy cả
//!   đầu lẫn cuối đường 8va, nhưng khi chỉ thấy đầu (đường kéo sang hàng sau, hoặc nhận dạng sót) thì để nguyên cao
//!   độ in. Khi đó app tự dịch các nốt từ dấu đến hết ô, nếu các nốt nằm ở vùng thật sự cần 8va (in cao) / 8vb (in
//!   thấp) — dấu nhận nhầm trên nốt ở vùng giữa thì không áp dụng. Cả hai trường hợp đều có cảnh báo.
//! - **Tay trái cao hơn tay phải** trong một ô: thường là OMR sót dấu đổi khoá (đọc khoá Fa thành khoá Sol hoặc
//!   ngược lại). Bản phối bắt chéo tay thật cũng bị báo — cảnh báo chỉ là gợi ý xem lại.
//! - **Ô rộng bất thường**: trên bản in ô chiếm chỗ nhiều hơn hẳn so với cả số phách lẫn số thời điểm gõ nhận được
//!   → OMR có thể đọc sai số chỉ nhịp hoặc bỏ sót nốt (vd ô 12/8 bị đọc thành 2/4).

use super::dom::Element;
use super::{Measure, Part, fmt_beats};
use crate::song::{SongWarning, SongWarningKind};

/// Nốt in (trung bình) từ C5 trở lên mới coi là chỗ hợp lý để có 8va.
const OTTAVA_MIN_MEAN: f64 = 72.0;
/// Nốt in (trung bình) từ C3 trở xuống mới coi là chỗ hợp lý để có 8vb.
const BASSA_MAX_MEAN: f64 = 48.0;
/// Ô rộng bất thường: độ rộng mỗi phách gấp ngần này lần trung vị của bài…
const WIDTH_PER_BEAT_RATIO: f64 = 2.5;
/// …và độ rộng mỗi thời điểm gõ cũng gấp ngần này lần (ô dày nốt rộng là bình thường).
const WIDTH_PER_ONSET_RATIO: f64 = 2.0;
/// Cần ít nhất ngần này ô có độ rộng thì mới so được.
const WIDTH_MIN_MEASURES: usize = 4;

#[derive(Clone, Debug, PartialEq)]
pub(super) enum ShiftKind {
    /// Bắt đầu: số nửa cung cần cộng vào cao độ in để ra tiếng thật (8va = +12, 8vb = −12).
    Start(i32),
    Stop,
}

#[derive(Clone, Debug)]
pub(super) struct ShiftMark {
    /// Vị trí trong ô (phách đen).
    pub pos: f64,
    pub staff: u32,
    pub number: String,
    pub kind: ShiftKind,
}

/// File do Audiveris xuất (`<identification><encoding><software>`).
pub(super) fn is_audiveris(root: &Element) -> bool {
    root.path(&["identification", "encoding", "software"])
        .iter()
        .any(|s| s.text.to_lowercase().contains("audiveris"))
}

/// Các `<octave-shift>` trong một `<direction>` ở vị trí `pos`.
pub(super) fn read_octave_shifts(dir: &Element, pos: f64) -> Vec<ShiftMark> {
    let staff = dir.child_num("staff").map_or(1, |s| s.max(1.0) as u32);
    dir.children_named("direction-type")
        .flat_map(|dt| dt.children_named("octave-shift"))
        .filter_map(|o| {
            let octaves = match o.attr("size").and_then(|s| s.trim().parse::<i32>().ok()) {
                Some(15) => 2,
                Some(22) => 3,
                _ => 1,
            };
            // MusicXML: 8va là "down" — nốt in thấp hơn tiếng thật.
            let kind = match o.attr("type")?.trim() {
                "down" => ShiftKind::Start(12 * octaves),
                "up" => ShiftKind::Start(-12 * octaves),
                "stop" => ShiftKind::Stop,
                _ => return None,
            };
            Some(ShiftMark {
                pos,
                staff,
                number: o.attr("number").unwrap_or("1").trim().to_string(),
                kind,
            })
        })
        .collect()
}

fn label(m: &Measure, s: usize) -> String {
    if m.number.is_empty() {
        (s + 1).to_string()
    } else {
        m.number.clone()
    }
}

fn shift_name(semitones: i32) -> &'static str {
    match semitones {
        12 => "8va",
        -12 => "8vb",
        24 => "15ma",
        -24 => "15mb",
        s if s > 0 => "22ma",
        _ => "22mb",
    }
}

fn median(mut v: Vec<f64>) -> Option<f64> {
    if v.is_empty() {
        return None;
    }
    v.sort_by(f64::total_cmp);
    let n = v.len();
    Some(if n % 2 == 1 {
        v[n / 2]
    } else {
        (v[n / 2 - 1] + v[n / 2]) / 2.0
    })
}

/// Dấu 8va / 8vb không có điểm kết thúc: dịch nốt từ dấu tới hết ô nếu hợp lý; luôn kèm cảnh báo.
pub(super) fn open_octave_shifts(part: &mut Part) -> Vec<SongWarning> {
    let marks: Vec<(usize, ShiftMark)> = part
        .measures
        .iter()
        .enumerate()
        .flat_map(|(s, m)| m.shifts.iter().map(move |x| (s, x.clone())))
        .collect();
    let same_line = |a: &ShiftMark, b: &ShiftMark| a.number == b.number && a.staff == b.staff;
    let mut out = Vec::new();
    for (i, (s, mark)) in marks.iter().enumerate() {
        let ShiftKind::Start(semitones) = mark.kind else {
            continue;
        };
        let closed = marks[i + 1..]
            .iter()
            .take_while(|(_, x)| !(same_line(mark, x) && matches!(x.kind, ShiftKind::Start(_))))
            .any(|(_, x)| same_line(mark, x) && x.kind == ShiftKind::Stop);
        if closed {
            continue; // Audiveris đã tự đổi sang cao độ thật.
        }
        let m = &mut part.measures[*s];
        let under: Vec<usize> = (0..m.notes.len())
            .filter(|&k| m.notes[k].staff == mark.staff && m.notes[k].offset >= mark.pos - 1e-6)
            .collect();
        let mean = under
            .iter()
            .map(|&k| f64::from(m.notes[k].midi))
            .sum::<f64>()
            / under.len().max(1) as f64;
        let plausible = !under.is_empty()
            && if semitones > 0 {
                mean >= OTTAVA_MIN_MEAN
            } else {
                mean <= BASSA_MAX_MEAN
            };
        let name = shift_name(semitones);
        let octaves = semitones.abs() / 12;
        let label = label(m, *s);
        let message = if plausible {
            for &k in &under {
                m.notes[k].midi += semitones;
            }
            let (done, wrong) = if semitones > 0 {
                ("nâng", "thấp")
            } else {
                ("hạ", "cao")
            };
            format!(
                "Ô nhịp {label}: OMR thấy dấu {name} nhưng không thấy chỗ kết thúc; app đã {done} {} nốt từ dấu \
                 {name} đến hết ô lên đúng cao độ. Nếu đường {name} kéo sang các ô sau, các ô đó đang {wrong} hơn bản \
                 gốc {octaves} quãng tám",
                under.len()
            )
        } else {
            format!(
                "Ô nhịp {label}: OMR thấy dấu {name} (không rõ chỗ kết thúc) nhưng các nốt không nằm ở vùng thường \
                 dùng {name}, nên app không đổi cao độ; hãy so với bản gốc"
            )
        };
        out.push(SongWarning {
            kind: SongWarningKind::OctaveShift,
            message,
            score_index: Some(*s as u32),
            part: Some(part.name.clone()),
        });
    }
    out
}

/// Các ô liên tiếp có tay trái (khuông 2 trở đi) nằm cao hơn tay phải (so trung vị cao độ) → một cảnh báo mỗi đoạn.
pub(super) fn hand_crossing_warnings(part: &Part) -> Vec<SongWarning> {
    if part.staves < 2 {
        return Vec::new();
    }
    let crossed: Vec<bool> = part
        .measures
        .iter()
        .map(|m| {
            let pitches = |left: bool| -> Vec<f64> {
                m.notes
                    .iter()
                    .filter(|n| (n.staff >= 2) == left)
                    .map(|n| f64::from(n.midi))
                    .collect()
            };
            let (r, l) = (pitches(false), pitches(true));
            r.len() >= 2 && l.len() >= 2 && median(l) > median(r)
        })
        .collect();
    let mut out = Vec::new();
    let mut s = 0;
    while s < crossed.len() {
        if !crossed[s] {
            s += 1;
            continue;
        }
        let first = s;
        while s < crossed.len() && crossed[s] {
            s += 1;
        }
        let (a, b) = (
            label(&part.measures[first], first),
            label(&part.measures[s - 1], s - 1),
        );
        let range = if first + 1 == s {
            format!("Ô nhịp {a}")
        } else {
            format!("Ô nhịp {a}–{b}")
        };
        out.push(SongWarning {
            kind: SongWarningKind::HandCrossing,
            message: format!(
                "{range}: tay trái nằm cao hơn tay phải. Nếu bản gốc không bắt chéo tay, có thể OMR đã đọc sai khoá \
                 nhạc (khoá Sol / khoá Fa) ở đoạn này"
            ),
            score_index: Some(first as u32),
            part: Some(part.name.clone()),
        });
    }
    out
}

/// Ô rộng bất thường trên bản in so với nội dung nhận được (bỏ ô đầu: có khoá, số chỉ nhịp, hay là ô lấy đà).
pub(super) fn measure_width_warnings(part: &Part) -> Vec<SongWarning> {
    let stats: Vec<Option<(f64, f64, f64)>> = part
        .measures
        .iter()
        .map(|m| {
            let (w, beats) = (m.width?, m.content);
            (beats > 1e-9 && m.onsets > 0).then(|| (w, w / beats, w / m.onsets as f64))
        })
        .collect();
    let valid: Vec<(f64, f64, f64)> = stats.iter().flatten().copied().collect();
    if valid.len() < WIDTH_MIN_MEASURES {
        return Vec::new();
    }
    let (Some(per_beat), Some(per_onset)) = (
        median(valid.iter().map(|v| v.1).collect()),
        median(valid.iter().map(|v| v.2).collect()),
    ) else {
        return Vec::new();
    };
    stats
        .iter()
        .enumerate()
        .skip(1)
        .filter_map(|(s, st)| {
            let (_, b, o) = (*st)?;
            (b > per_beat * WIDTH_PER_BEAT_RATIO && o > per_onset * WIDTH_PER_ONSET_RATIO).then(|| {
                let m = &part.measures[s];
                SongWarning {
                    kind: SongWarningKind::MeasureWidth,
                    message: format!(
                        "Ô nhịp {}: trên bản in ô này rộng bất thường so với nội dung nhận được ({} phách đen); OMR có \
                         thể đã đọc sai số chỉ nhịp hoặc bỏ sót nốt",
                        label(m, s),
                        fmt_beats(m.content)
                    ),
                    score_index: Some(s as u32),
                    part: Some(part.name.clone()),
                }
            })
        })
        .collect()
}
