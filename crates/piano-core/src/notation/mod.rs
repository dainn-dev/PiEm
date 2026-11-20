//! Dựng bản nhạc MusicXML từ [`Song`] (chủ yếu cho bài MIDI), để OSMD vẽ khuông nhạc.
//!
//! - **Khung**: một part "Piano", 2 khuông (khuông 1 khoá Sol = tay phải, khuông 2 khoá Fa =
//!   tay trái). Mỗi phần tử của `Song::measures` thành đúng một `<measure>` theo thứ tự (nên con
//!   trỏ bản nhạc, vốn tra thời gian → `measures[i].score_index`, chạy được không cần đổi gì);
//!   bài không có `measures` thì dựng lưới 4/4, 120 bpm. Số chỉ nhịp ghi ở ô đầu và khi đổi.
//! - **Tempo**: `<sound tempo>` + metronome ở ô đầu (tính từ độ dài ô đầu); ô nào tempo lệch quá
//!   1% thì thêm `<sound tempo>`, lệch quá 10% so với lần hiện gần nhất thì hiện cả metronome.
//! - **Giọng**: đoán bằng Krumhansl–Schmuckler, đánh vần dấu thăng/giáng theo giọng ([`key`]).
//! - **Lượng tử hoá**: xem [`quantize`]. Đầu và cuối note bắt vào lưới, note dài ít nhất một
//!   bước lưới; note chồng lên onset kế tiếp (cùng khuông) không quá một móc kép thì cắt cho
//!   liền (legato của người chơi), 2 note cùng phím chồng nhau thì luôn cắt.
//! - **Bè**: trên mỗi khuông, note cùng lúc bắt đầu và cùng lúc kết thúc gộp thành hợp âm; hợp
//!   âm xếp vào bè thấp nhất đang rảnh (hợp âm cao hơn được xếp trước), không rảnh thì mở bè mới
//!   (tối đa 4 bè mỗi khuông, quá thì cắt ngắn note của bè kết thúc sớm nhất). Bè 1 lấp chỗ
//!   trống bằng dấu lặng; bè 2+ chỉ xuất hiện ở ô có note và lấp bằng dấu lặng ẩn.
//! - **Trường độ**: note vắt qua vạch nhịp được tách và nối bằng dấu nối (`<tie>` + `<tied>`);
//!   trong ô, mỗi đoạn được chia thành các hình nốt tròn…móc ba (có chấm dôi) theo phách: hình
//!   nốt từ nốt đen trở lên phải bắt đầu ở đầu phách, không đoạn nào vắt qua đầu phách trừ khi bắt
//!   đầu ở đầu phách (nhịp kép x/8: phách = nốt đen chấm). Phách liên ba dùng hình nốt
//!   `<time-modification>` 3:2 kèm ngoặc `<tuplet>`. Không ghi `<beam>` (OSMD tự nối móc).
//! - **Khác**: số ngón (`<fingering>`) nếu `SongNote::finger` có, pedal (`<pedal>` ở khuông
//!   dưới, đặt vào mốc nốt gần nhất), tên bài = `Song::name`.

mod key;
mod quantize;

use std::fmt::Write as _;

use crate::song::{Hand, Song, SongMeasure};
use key::{Key, Spelling, estimate_key, spell};
use quantize::{DIV, Grid, TRIPLET_STEP};

/// Số bè tối đa mỗi khuông.
const MAX_VOICES: usize = 4;
/// Note (trước khi bắt lưới) chồng lên onset kế tiếp không quá ngần này tick (1/8 phách) thì bị
/// cắt cho liền: kiểu legato của người chơi. Chồng nhiều hơn = note ngân thật (bè khác).
const LEGATO_OVERLAP: f64 = (DIV / 8) as f64;
/// Note phủ ít nhất ngần này phần khoảng tới onset kế tiếp (cùng khuông) thì được kéo tới đó:
/// người chơi (và file MIDI) thường thả phím sớm một chút, ghi thêm dấu lặng ngắn chỉ làm rối mắt.
const SUSTAIN_FILL: f64 = 0.8;

/// Note đã lượng tử hoá (tick tuyệt đối).
#[derive(Clone, Debug)]
struct QNote {
    staff: usize,
    start: i64,
    end: i64,
    midi: u8,
    finger: Option<u8>,
    /// Cuối note trước khi bắt lưới (tick).
    raw_end: f64,
}

/// Hợp âm trong một bè: các note cùng đầu, cùng cuối.
#[derive(Clone, Debug)]
struct Chord {
    start: i64,
    end: i64,
    /// (midi, ngón), cao độ tăng dần.
    notes: Vec<(u8, Option<u8>)>,
}

#[derive(Default)]
struct Voice {
    end: i64,
    chords: Vec<Chord>,
}

/// Một hình nốt / dấu lặng sẽ ghi ra (tick trong ô).
#[derive(Clone, Debug)]
struct Piece {
    start: i64,
    dur: i64,
    kind: &'static str,
    dots: u8,
    /// Thuộc phách liên ba (ghi `<time-modification>` 3:2).
    tuplet: bool,
    /// `<tuplet type>` bắt đầu / kết thúc ngoặc liên ba.
    bracket: Option<&'static str>,
    /// `None` = dấu lặng.
    chord: Option<usize>,
    tie_stop: bool,
    tie_start: bool,
    /// Ghi số ngón (đoạn đầu tiên của note).
    finger: bool,
}

/// Dựng chuỗi MusicXML (score-partwise 4.0) cho `song`. Xem mô tả module.
pub fn song_to_musicxml(song: &Song) -> String {
    let measures = song
        .measures
        .clone()
        .filter(|m| !m.is_empty())
        .unwrap_or_else(|| default_measures(song.duration));
    let onsets: Vec<f64> = song.notes.iter().map(|n| n.start).collect();
    let grid = Grid::new(&measures, &onsets);
    let key = estimate_key(&song.notes);

    let notes = quantize_notes(song, &grid);
    let staves: Vec<Vec<Voice>> = (0..2)
        .map(|s| {
            let mine: Vec<&QNote> = notes.iter().filter(|n| n.staff == s).collect();
            allocate_voices(&mine)
        })
        .collect();
    // Nhả pedal đúng cuối bài thì không ghi (OSMD vẽ nó đè lên dấu nhấn ở nốt cuối).
    let pedals: Vec<(i64, bool)> = song
        .pedal
        .iter()
        .map(|p| (grid.snap(p.time), p.down))
        .filter(|&(t, down)| down || t < grid.total())
        .collect();

    let mut xml = String::with_capacity(4096 + notes.len() * 400);
    write_header(&mut xml, &song.name);
    let mut last_time: Option<(u32, u32)> = None;
    let mut last_tempo: Option<f64> = None;
    let mut shown_tempo: Option<f64> = None;
    for (i, m) in measures.iter().enumerate() {
        let len = grid.len(i);
        let _ = write!(xml, "<measure number=\"{}\">", esc(&m.number_or(i)));
        let time = (m.beats.max(1), m.beat_type.clamp(1, 32));
        if i == 0 {
            let _ = write!(
                xml,
                "<attributes><divisions>{DIV}</divisions><key><fifths>{}</fifths><mode>{}</mode></key>\
                 <time><beats>{}</beats><beat-type>{}</beat-type></time><staves>2</staves>\
                 <clef number=\"1\"><sign>G</sign><line>2</line></clef>\
                 <clef number=\"2\"><sign>F</sign><line>4</line></clef></attributes>",
                key.fifths,
                if key.minor { "minor" } else { "major" },
                time.0,
                time.1
            );
        } else if last_time != Some(time) {
            let _ = write!(
                xml,
                "<attributes><time><beats>{}</beats><beat-type>{}</beat-type></time></attributes>",
                time.0, time.1
            );
        }
        last_time = Some(time);

        // Tempo của ô (phách đen mỗi phút).
        let secs = m.end - m.start;
        if secs > 1e-6 {
            let bpm = len as f64 / DIV as f64 * 60.0 / secs;
            let changed =
                |prev: Option<f64>, tol: f64| prev.is_none_or(|p| (bpm - p).abs() > p * tol);
            if changed(shown_tempo, 0.10) {
                let _ = write!(
                    xml,
                    "<direction placement=\"above\"><direction-type><metronome><beat-unit>quarter</beat-unit>\
                     <per-minute>{}</per-minute></metronome></direction-type><staff>1</staff>\
                     <sound tempo=\"{}\"/></direction>",
                    bpm.round(),
                    fmt_num(bpm)
                );
                shown_tempo = Some(bpm);
                last_tempo = Some(bpm);
            } else if changed(last_tempo, 0.01) {
                let _ = write!(xml, "<sound tempo=\"{}\"/>", fmt_num(bpm));
                last_tempo = Some(bpm);
            }
        }

        let range = (grid.starts[i], grid.starts[i + 1]);
        let mut blocks: Vec<String> = Vec::new();
        for (s, voices) in staves.iter().enumerate() {
            for (v, voice) in voices.iter().enumerate() {
                let chords: Vec<&Chord> = voice
                    .chords
                    .iter()
                    .filter(|c| c.start < range.1 && c.end > range.0)
                    .collect();
                if v > 0 && chords.is_empty() {
                    continue;
                }
                let pieces = voice_pieces(&grid, i, &chords, time);
                let my_pedals: Vec<(i64, bool)> = if s == 1 && v == 0 {
                    pedals
                        .iter()
                        .filter(|&&(t, _)| grid.measure_of(t) == i)
                        .map(|&(t, d)| (t - range.0, d))
                        .collect()
                } else {
                    Vec::new()
                };
                let mut out = String::new();
                write_voice(
                    &mut out,
                    &pieces,
                    &chords,
                    key,
                    s,
                    s * MAX_VOICES + v + 1,
                    v > 0,
                    len,
                    &my_pedals,
                );
                blocks.push(out);
            }
        }
        let backup = format!("<backup><duration>{len}</duration></backup>");
        xml.push_str(&blocks.join(&backup));
        xml.push_str("</measure>");
    }
    xml.push_str("</part></score-partwise>\n");
    xml
}

trait MeasureLabel {
    fn number_or(&self, i: usize) -> String;
}

impl MeasureLabel for SongMeasure {
    fn number_or(&self, i: usize) -> String {
        if self.number.trim().is_empty() {
            (i + 1).to_string()
        } else {
            self.number.clone()
        }
    }
}

/// Lưới 4/4, 120 bpm (2 giây mỗi ô) phủ hết bài, khi bài không có ô nhịp.
fn default_measures(duration: f64) -> Vec<SongMeasure> {
    let count = ((duration / 2.0).ceil() as usize).max(1);
    (0..count)
        .map(|i| SongMeasure {
            index: i as u32,
            score_index: i as u32,
            number: (i + 1).to_string(),
            start: i as f64 * 2.0,
            end: (i + 1) as f64 * 2.0,
            beats: 4,
            beat_type: 4,
        })
        .collect()
}

fn quantize_notes(song: &Song, grid: &Grid) -> Vec<QNote> {
    let total = grid.total();
    let mut notes: Vec<QNote> = song
        .notes
        .iter()
        .map(|n| {
            let mut start = grid.snap(n.start);
            let i = grid.measure_of(start);
            let step = grid.step_at(i, start - grid.starts[i]);
            if start >= total {
                start = (total - step).max(0);
            }
            let mut end = grid.snap(n.end).min(total);
            if end <= start {
                end = (start + step).min(total.max(start + 1));
            }
            QNote {
                staff: if n.hand == Hand::L { 1 } else { 0 },
                start,
                end,
                midi: n.midi,
                finger: n.finger.filter(|f| (1..=5).contains(f)),
                raw_end: grid.ticks(n.end),
            }
        })
        .collect();

    // Cùng khuông, cùng phím, cùng lúc: giữ một (dài hơn).
    notes.sort_by_key(|n| (n.staff, n.midi, n.start, std::cmp::Reverse(n.end)));
    notes.dedup_by(|b, a| a.staff == b.staff && a.midi == b.midi && a.start == b.start);

    // Cùng phím chồng nhau → cắt (đang sắp theo khuông, phím, đầu nên note sau đứng kề).
    for k in 1..notes.len() {
        let (a, b) = (&notes[k - 1], &notes[k]);
        if a.staff == b.staff && a.midi == b.midi && a.end > b.start {
            notes[k - 1].end = notes[k].start;
        }
    }
    // Chồng onset kế tiếp (cùng khuông) một chút → cắt cho liền; thả sớm một chút → kéo cho liền.
    for s in 0..2 {
        let mut onsets: Vec<i64> = notes
            .iter()
            .filter(|n| n.staff == s)
            .map(|n| n.start)
            .collect();
        onsets.sort_unstable();
        onsets.dedup();
        for n in notes.iter_mut().filter(|n| n.staff == s) {
            let next = onsets
                .get(onsets.partition_point(|&o| o <= n.start))
                .copied();
            if let Some(next) = next
                && n.end > next
                && n.raw_end - next as f64 <= LEGATO_OVERLAP
            {
                n.end = next;
            }
            // Thả phím hơi sớm → kéo tới onset kế tiếp sau cuối note (không còn: tới vạch nhịp
            // sau), nếu khoảng trống ngắn (≤ nửa phách và ≤ 20% độ dài note).
            let target = onsets
                .get(onsets.partition_point(|&o| o < n.end))
                .copied()
                .unwrap_or_else(|| grid.starts[grid.measure_of(n.end - 1) + 1]);
            let gap = target as f64 - n.raw_end;
            if n.end < target
                && gap <= (DIV / 2) as f64
                && gap < (1.0 - SUSTAIN_FILL) * (target - n.start) as f64
            {
                n.end = target;
            }
        }
    }
    notes.sort_by_key(|n| (n.start, n.staff, n.midi));
    notes
}

/// Xếp note của một khuông thành các bè (xem mô tả module).
fn allocate_voices(notes: &[&QNote]) -> Vec<Voice> {
    // Gộp hợp âm theo (đầu, cuối).
    let mut chords: Vec<Chord> = Vec::new();
    let mut sorted: Vec<&&QNote> = notes.iter().collect();
    sorted.sort_by_key(|n| (n.start, n.end, n.midi));
    for n in sorted {
        match chords.last_mut() {
            Some(c) if c.start == n.start && c.end == n.end => c.notes.push((n.midi, n.finger)),
            _ => chords.push(Chord {
                start: n.start,
                end: n.end,
                notes: vec![(n.midi, n.finger)],
            }),
        }
    }
    // Cùng lúc bắt đầu: hợp âm cao hơn xếp trước (vào bè thấp số hơn).
    chords.sort_by_key(|c| {
        let top = c.notes.iter().map(|&(m, _)| m).max().unwrap_or(0);
        (c.start, std::cmp::Reverse(top))
    });

    let mut voices: Vec<Voice> = vec![Voice::default()];
    for chord in chords {
        if let Some(v) = voices.iter_mut().find(|v| v.end <= chord.start) {
            v.end = chord.end;
            v.chords.push(chord);
            continue;
        }
        if voices.len() < MAX_VOICES {
            voices.push(Voice {
                end: chord.end,
                chords: vec![chord],
            });
            continue;
        }
        // Hết bè: bè kết thúc sớm nhất nhường chỗ (gộp nếu cùng đầu, không thì cắt ngắn).
        let v = voices.iter_mut().min_by_key(|v| v.end).expect("luôn có bè");
        let last = v.chords.last_mut().expect("bè bận thì có hợp âm");
        if last.start == chord.start {
            last.notes.extend(chord.notes);
            last.notes.sort_unstable_by_key(|&(m, _)| m);
            last.notes.dedup_by_key(|&mut (m, _)| m);
        } else {
            last.end = chord.start;
            v.end = chord.end;
            v.chords.push(chord);
        }
    }
    voices
}

/// Hình nốt nhị phân: (tick, tên, số chấm, căn đầu phách).
const VALUES: [(i64, &str, u8, i64); 10] = [
    (96, "whole", 0, 96),
    (72, "half", 1, 24),
    (48, "half", 0, 24),
    (36, "quarter", 1, 24),
    (24, "quarter", 0, 24),
    (18, "eighth", 1, 12),
    (12, "eighth", 0, 12),
    (9, "16th", 1, 6),
    (6, "16th", 0, 6),
    (3, "32nd", 0, 3),
];

/// Chia đoạn [x, x+len) (tick trong ô, nằm trong phách thường) thành hình nốt.
fn binary_pieces(
    mut x: i64,
    len: i64,
    time: (u32, u32),
    out: &mut Vec<(i64, i64, &'static str, u8, bool)>,
) {
    let compound = time.1 == 8 && time.0.is_multiple_of(3) && time.0 >= 6;
    let unit = if compound { 36 } else { DIV };
    let end = x + len;
    while x < end {
        let rem = end - x;
        let pick = VALUES.iter().copied().find(|&(v, _, _, align)| {
            let align = match (compound, v) {
                (true, 72) => 72,
                (true, 48) => return false,
                (true, 36) => 36,
                (true, 24) => 12,
                _ => align,
            };
            v <= rem && x % align == 0 && (x % unit == 0 || x / unit == (x + v - 1) / unit)
        });
        let (v, kind, dots) = match pick {
            Some((v, kind, dots, _)) => (v, kind, dots),
            None if rem >= 3 => (3, "32nd", 0),
            None => (rem, "32nd", 0),
        };
        out.push((x, v, kind, dots, false));
        x += v;
    }
}

/// Chia đoạn trong một phách liên ba (bội của 4 tick, trừ khi đủ cả phách).
fn triplet_pieces(mut x: i64, len: i64, out: &mut Vec<(i64, i64, &'static str, u8, bool)>) {
    let end = x + len;
    while x < end {
        let rem = end - x;
        let (v, kind) = if rem >= 16 {
            (16, "quarter")
        } else if rem >= 8 {
            (8, "eighth")
        } else {
            (rem.clamp(1, TRIPLET_STEP), "16th")
        };
        out.push((x, v, kind, 0, true));
        x += v;
    }
}

/// Mọi hình nốt / dấu lặng của một bè trong ô `i` (`chords` = các hợp âm chạm vào ô).
fn voice_pieces(grid: &Grid, i: usize, chords: &[&Chord], time: (u32, u32)) -> Vec<Piece> {
    let (ms, me) = (grid.starts[i], grid.starts[i + 1]);
    let len = me - ms;
    // Các đoạn (đầu, cuối, hợp âm, nối từ ô trước, nối sang ô sau), tick trong ô.
    let mut elems: Vec<(i64, i64, Option<usize>, bool, bool)> = Vec::new();
    let mut cursor = 0;
    for (ci, c) in chords.iter().enumerate() {
        let a = (c.start - ms).max(cursor);
        let b = (c.end - ms).min(len);
        if b <= a {
            continue;
        }
        if a > cursor {
            elems.push((cursor, a, None, false, false));
        }
        elems.push((a, b, Some(ci), c.start < ms, c.end > me));
        cursor = b;
    }
    if cursor < len {
        elems.push((cursor, len, None, false, false));
    }

    let mut pieces = Vec::new();
    for (a, b, chord, from_prev, to_next) in elems {
        // Phần lẻ của một phách liên ba (đầu đoạn bắt đầu giữa phách, hoặc cuối đoạn kết thúc
        // giữa phách) ghi bằng hình nốt liên ba; các phách trọn vẹn ghi như thường.
        let mut cuts = vec![a];
        if a % DIV != 0 && grid.is_triplet(i, a / DIV) && (a / DIV + 1) * DIV < b {
            cuts.push((a / DIV + 1) * DIV);
        }
        if b % DIV != 0
            && grid.is_triplet(i, b / DIV)
            && (b / DIV) * DIV > *cuts.last().unwrap_or(&a)
        {
            cuts.push((b / DIV) * DIV);
        }
        cuts.push(b);
        let mut raw = Vec::new();
        for w in cuts.windows(2) {
            let (x, y) = (w[0], w[1]);
            if grid.is_triplet(i, x / DIV) && x / DIV == (y - 1) / DIV && y - x < DIV {
                triplet_pieces(x, y - x, &mut raw);
            } else {
                binary_pieces(x, y - x, time, &mut raw);
            }
        }
        let whole_rest = chord.is_none() && a == 0 && b == len;
        if whole_rest {
            pieces.push(Piece {
                start: 0,
                dur: len,
                kind: "",
                dots: 0,
                tuplet: false,
                bracket: None,
                chord: None,
                tie_stop: false,
                tie_start: false,
                finger: false,
            });
            continue;
        }
        let n = raw.len();
        for (k, (x, dur, kind, dots, tuplet)) in raw.into_iter().enumerate() {
            pieces.push(Piece {
                start: x,
                dur,
                kind,
                dots,
                tuplet,
                bracket: None,
                chord,
                tie_stop: chord.is_some() && (k > 0 || from_prev),
                tie_start: chord.is_some() && (k + 1 < n || to_next),
                finger: chord.is_some() && k == 0 && !from_prev,
            });
        }
    }

    // Ngoặc liên ba: hình nốt liên ba đầu và cuối của từng phách.
    let mut k = 0;
    while k < pieces.len() {
        if !pieces[k].tuplet {
            k += 1;
            continue;
        }
        let beat = pieces[k].start / DIV;
        let mut j = k;
        while j + 1 < pieces.len() && pieces[j + 1].tuplet && pieces[j + 1].start / DIV == beat {
            j += 1;
        }
        if j > k {
            pieces[k].bracket = Some("start");
            pieces[j].bracket = Some("stop");
        }
        k = j + 1;
    }
    pieces
}

#[allow(clippy::too_many_arguments)]
fn write_voice(
    out: &mut String,
    pieces: &[Piece],
    chords: &[&Chord],
    key: Key,
    staff: usize,
    voice: usize,
    hidden_rests: bool,
    len: i64,
    pedals: &[(i64, bool)],
) {
    // Pedal: đặt trước hình nốt có mốc gần nhất (hoặc cuối ô).
    let mut marks: Vec<Vec<bool>> = vec![Vec::new(); pieces.len() + 1];
    for &(t, down) in pedals {
        let mut best = (pieces.len(), (len - t).abs());
        for (k, p) in pieces.iter().enumerate() {
            let d = (p.start - t).abs();
            if d < best.1 {
                best = (k, d);
            }
        }
        marks[best.0].push(down);
    }
    let pedal_xml = |out: &mut String, downs: &[bool]| {
        for &down in downs {
            let _ = write!(
                out,
                "<direction placement=\"below\"><direction-type><pedal type=\"{}\" line=\"no\" sign=\"yes\"/>\
                 </direction-type><staff>{}</staff></direction>",
                if down { "start" } else { "stop" },
                staff + 1
            );
        }
    };

    for (k, p) in pieces.iter().enumerate() {
        pedal_xml(out, &marks[k]);
        let Some(ci) = p.chord else {
            // Dấu lặng.
            let hidden = if hidden_rests {
                " print-object=\"no\""
            } else {
                ""
            };
            if p.kind.is_empty() {
                let _ = write!(
                    out,
                    "<note{hidden}><rest measure=\"yes\"/><duration>{}</duration><voice>{voice}</voice><staff>{}</staff></note>",
                    p.dur,
                    staff + 1
                );
            } else {
                let _ = write!(
                    out,
                    "<note{hidden}><rest/><duration>{}</duration><voice>{voice}</voice><type>{}</type>{}{}<staff>{}</staff>{}</note>",
                    p.dur,
                    p.kind,
                    "<dot/>".repeat(usize::from(p.dots)),
                    time_mod(p),
                    staff + 1,
                    tuplet_notation(p)
                );
            }
            continue;
        };
        for (j, &(midi, finger)) in chords[ci].notes.iter().enumerate() {
            let Spelling {
                step,
                alter,
                octave,
            } = spell(midi, key);
            out.push_str("<note>");
            if j > 0 {
                out.push_str("<chord/>");
            }
            let _ = write!(out, "<pitch><step>{step}</step>");
            if alter != 0 {
                let _ = write!(out, "<alter>{alter}</alter>");
            }
            let _ = write!(
                out,
                "<octave>{octave}</octave></pitch><duration>{}</duration>",
                p.dur
            );
            if p.tie_stop {
                out.push_str("<tie type=\"stop\"/>");
            }
            if p.tie_start {
                out.push_str("<tie type=\"start\"/>");
            }
            let _ = write!(
                out,
                "<voice>{voice}</voice><type>{}</type>{}{}<staff>{}</staff>",
                p.kind,
                "<dot/>".repeat(usize::from(p.dots)),
                time_mod(p),
                staff + 1
            );
            let mut notations = String::new();
            if p.tie_stop {
                notations.push_str("<tied type=\"stop\"/>");
            }
            if p.tie_start {
                notations.push_str("<tied type=\"start\"/>");
            }
            if j == 0
                && let Some(b) = p.bracket
            {
                let _ = write!(notations, "<tuplet type=\"{b}\"/>");
            }
            if p.finger
                && let Some(f) = finger
            {
                let _ = write!(
                    notations,
                    "<technical><fingering>{f}</fingering></technical>"
                );
            }
            if !notations.is_empty() {
                let _ = write!(out, "<notations>{notations}</notations>");
            }
            out.push_str("</note>");
        }
    }
    pedal_xml(out, &marks[pieces.len()]);
}

fn time_mod(p: &Piece) -> &'static str {
    if p.tuplet {
        "<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>"
    } else {
        ""
    }
}

fn tuplet_notation(p: &Piece) -> String {
    p.bracket
        .map(|b| format!("<notations><tuplet type=\"{b}\"/></notations>"))
        .unwrap_or_default()
}

fn write_header(xml: &mut String, name: &str) {
    let title = esc(name.trim());
    let _ = write!(
        xml,
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"no\"?>\n\
         <!DOCTYPE score-partwise PUBLIC \"-//Recordare//DTD MusicXML 4.0 Partwise//EN\" \
         \"http://www.musicxml.org/dtds/partwise.dtd\">\n\
         <score-partwise version=\"4.0\"><work><work-title>{title}</work-title></work>\
         <identification><encoding><software>PiEm</software></encoding></identification>\
         <part-list><score-part id=\"P1\"><part-name>Piano</part-name>\
         <score-instrument id=\"P1-I1\"><instrument-name>Piano</instrument-name></score-instrument>\
         </score-part></part-list><part id=\"P1\">"
    );
}

fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c if (c as u32) < 0x20 && c != '\t' && c != '\n' && c != '\r' => {}
            c => out.push(c),
        }
    }
    out
}

fn fmt_num(x: f64) -> String {
    let s = format!("{x:.2}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

#[cfg(test)]
mod tests;
