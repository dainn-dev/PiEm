//! Thứ tự phát của bài sáng tác có dấu lặp.
//!
//! Nốt luôn lưu theo thứ tự VIẾT; [`play_order`] trải `bars` ra thành thứ tự phát các ô nhịp
//! bằng đúng thuật toán của bản phát MusicXML (`musicxml/repeats.rs`, [`repeats::expand`]) nên
//! bài sáng tác và bản MusicXML xuất ra của nó phát giống hệt nhau. [`unrolled`] dựng bài tương
//! đương đã trải ra (dùng để xuất MIDI).

use serde::{Deserialize, Serialize};

use super::model::{
    BarMarks, CNote, Composition, Jump, KeyChange, Lyric, MAX_REPEAT_TIMES, Mark, MeasureSpan,
    MeterChange, PedalMark, TempoChange, content_end, measures, normalized_bars,
};
use crate::musicxml::repeats::{self, Marks};

/// Nhãn segno / coda khi đổi sang `Marks` / MusicXML (bài sáng tác chỉ có một segno, một coda).
pub(crate) const SEGNO: &str = "segno";
pub(crate) const CODA: &str = "coda";

/// Một ô trong thứ tự phát.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PlayMeasure {
    /// Chỉ số ô VIẾT (0-based) trong lưới [`measures`]`(c, `[`content_end`]`(c))`.
    pub measure: usize,
    /// Tick viết đầu ô.
    pub start_tick: i64,
    /// Tick viết cuối ô (không tính).
    pub end_tick: i64,
}

/// Vấn đề khi trải dấu lặp (tiếng Việt), kèm ô viết liên quan nếu có.
#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
pub struct PlayProblem {
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub measure: Option<usize>,
}

/// Kết quả [`play_order`] — JSON `{ order: [{ measure, startTick, endTick }], problems: [{ message, measure? }] }`.
#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug, Default)]
pub struct PlayOrder {
    pub order: Vec<PlayMeasure>,
    pub problems: Vec<PlayProblem>,
}

/// Dấu lặp (đã chuẩn hoá, tick ở đầu ô) → `Marks` theo chỉ số ô của `spans`. Dấu không trúng
/// đầu ô nào bị bỏ qua.
pub(crate) fn bar_marks(bars: &[BarMarks], spans: &[MeasureSpan]) -> Vec<Marks> {
    let mut out = vec![Marks::default(); spans.len()];
    let on = |x: Option<bool>| x == Some(true);
    for b in bars {
        let Ok(i) = spans.binary_search_by_key(&b.tick, |m| m.start) else {
            continue;
        };
        let m = &mut out[i];
        m.forward = on(b.repeat_start);
        m.backward = b
            .repeat_end
            .map(|n| Some(n.clamp(2, MAX_REPEAT_TIMES) as u32));
        m.ending_start = b.ending.as_ref().filter(|e| !e.is_empty()).map(|e| {
            e.iter()
                .map(|&n| n.clamp(1, MAX_REPEAT_TIMES) as u32)
                .collect()
        });
        m.ending_stop = on(b.ending_stop);
        m.segno = on(b.segno).then(|| SEGNO.to_string());
        m.coda = on(b.coda).then(|| CODA.to_string());
        match b.jump {
            Some(Jump::Dc) => m.dacapo = true,
            Some(Jump::Ds) => m.dalsegno = Some(SEGNO.to_string()),
            None => {}
        }
        m.tocoda = on(b.to_coda).then(|| CODA.to_string());
        m.fine = on(b.fine);
    }
    out
}

/// Thứ tự phát các ô của bài. Lưới ô = [`measures`]`(c, `[`content_end`]`(c))` (kéo tới hết nội
/// dung, kể cả ô mang dấu lặp); dấu lặp được chuẩn hoá ([`normalized_bars`]) trước. Bài không
/// có dấu lặp → mọi ô theo thứ tự viết. Ô trống sau dấu cuối vẫn được phát (trừ khi dừng ở Fine).
pub fn play_order(c: &Composition) -> PlayOrder {
    let spans = measures(c, content_end(c));
    let item = |i: usize| PlayMeasure {
        measure: i,
        start_tick: spans[i].start,
        end_tick: spans[i].start + spans[i].len,
    };
    if c.bars.is_empty() {
        return PlayOrder {
            order: (0..spans.len()).map(item).collect(),
            problems: Vec::new(),
        };
    }
    let marks = bar_marks(&normalized_bars(c), &spans);
    let e = repeats::expand(&marks);
    PlayOrder {
        order: e.order.into_iter().map(item).collect(),
        problems: e
            .problems
            .into_iter()
            .map(|(message, measure)| PlayProblem { message, measure })
            .collect(),
    }
}

/// Lời của nốt ở lượt thứ `pass` (1-based) phát ô chứa nó: dòng lời `pass` nếu nốt có đủ dòng,
/// không thì dòng 1. Kết quả chỉ còn một dòng.
fn lyric_for_pass(lyrics: &Option<Vec<Option<Lyric>>>, pass: usize) -> Option<Vec<Option<Lyric>>> {
    let v = lyrics.as_ref()?;
    let line = if v.len() >= pass {
        v[pass - 1].clone()
    } else {
        v.first().cloned().flatten()
    };
    line.map(|l| vec![Some(l)])
}

/// Bài tương đương đã trải dấu lặp ra theo [`play_order`] (không còn `bars`; tick = tick PHÁT).
///
/// - Mỗi ô phát chép nốt / chú thích / cường độ / pedal bắt đầu trong ô viết (id thêm
///   "~<lượt phát>"). Nốt vắt qua vạch nhịp chỉ giữ phần nằm trong đoạn ô viết liền nhau đang phát
///   (nhảy sang ô khác thì bị cắt tại vạch nhịp).
/// - Nhịp / tempo / hoá biểu / pedal của mỗi ô phát = trạng thái tại đầu ô VIẾT (cộng các lần
///   đổi giữa ô) — giống `parse_musicxml`.
/// - Lời: lượt thứ k phát một ô dùng lời dòng k nếu nốt có, không thì lời dòng 1.
pub fn unrolled(c: &Composition) -> Composition {
    let order = play_order(c).order;
    let n = order.len();
    let mut play_start = Vec::with_capacity(n);
    let mut pos = 0i64;
    for m in &order {
        play_start.push(pos);
        pos += m.end_tick - m.start_tick;
    }
    let total = pos;
    // Cuối đoạn ô viết liền nhau bắt đầu từ ô phát k.
    let mut run_end = vec![0i64; n];
    for k in (0..n).rev() {
        run_end[k] = if k + 1 < n && order[k + 1].measure == order[k].measure + 1 {
            run_end[k + 1]
        } else {
            order[k].end_tick
        };
    }
    // Lượt thứ mấy ô viết này được phát.
    let mut seen: std::collections::HashMap<usize, usize> = std::collections::HashMap::new();
    let passes: Vec<usize> = order
        .iter()
        .map(|m| {
            let p = seen.entry(m.measure).or_insert(0);
            *p += 1;
            *p
        })
        .collect();
    let map = |k: usize, t: i64| play_start[k] + (t - order[k].start_tick);
    let inside = |k: usize, t: i64| order[k].start_tick <= t && t < order[k].end_tick;

    let mut out = c.clone();
    out.bars = Vec::new();

    // Nhịp.
    let spans = measures(c, content_end(c));
    let mut meters: Vec<MeterChange> = Vec::new();
    for (k, m) in order.iter().enumerate() {
        let s = spans[m.measure];
        if meters
            .last()
            .is_none_or(|x| (x.beats, x.beat_type) != (s.beats, s.beat_type))
        {
            meters.push(MeterChange {
                tick: play_start[k],
                beats: s.beats,
                beat_type: s.beat_type,
            });
        }
    }
    if meters.is_empty() {
        meters = c.meters.clone();
    }
    out.meters = meters;

    // Tempo.
    let mut tempos_in = c.tempos.clone();
    tempos_in.sort_by_key(|t| t.tick);
    let bpm_at = |t: i64| -> Option<f64> {
        let i = tempos_in.partition_point(|x| x.tick <= t);
        if i == 0 {
            tempos_in.first().map(|x| x.bpm)
        } else {
            Some(tempos_in[i - 1].bpm)
        }
    };
    let mut tempos: Vec<TempoChange> = Vec::new();
    let mut push_tempo = |tick: i64, bpm: f64| {
        if tempos.last().is_none_or(|x| (x.bpm - bpm).abs() > 1e-9) {
            tempos.push(TempoChange { tick, bpm });
        }
    };
    for k in 0..n {
        if let Some(bpm) = bpm_at(order[k].start_tick) {
            push_tempo(play_start[k], bpm);
        }
        for t in tempos_in
            .iter()
            .filter(|t| t.tick > order[k].start_tick && t.tick < order[k].end_tick)
        {
            push_tempo(map(k, t.tick), t.bpm);
        }
    }
    if tempos.is_empty() {
        tempos = c.tempos.clone();
    }
    out.tempos = tempos;

    // Hoá biểu.
    let mut keys_in = c.keys.clone();
    keys_in.sort_by_key(|k| k.tick);
    let key_at = |t: i64| -> Option<&KeyChange> {
        let i = keys_in.partition_point(|x| x.tick <= t);
        (i > 0).then(|| &keys_in[i - 1])
    };
    let mut keys: Vec<KeyChange> = Vec::new();
    let mut push_key = |tick: i64, k: &KeyChange| {
        if keys
            .last()
            .is_none_or(|x| (x.fifths, x.mode) != (k.fifths, k.mode))
        {
            keys.push(KeyChange { tick, ..*k });
        }
    };
    for k in 0..n {
        if let Some(key) = key_at(order[k].start_tick) {
            push_key(play_start[k], key);
        }
        for key in keys_in
            .iter()
            .filter(|x| x.tick > order[k].start_tick && x.tick < order[k].end_tick)
        {
            push_key(map(k, key.tick), key);
        }
    }
    out.keys = keys;

    // Chú thích.
    let mut marks: Vec<Mark> = Vec::new();
    for k in 0..n {
        for m in c.marks.iter().filter(|m| inside(k, m.tick.max(0))) {
            marks.push(Mark {
                id: format!("{}~{}", m.id, k + 1),
                tick: map(k, m.tick.max(0)),
                ..m.clone()
            });
        }
    }
    marks.sort_by_key(|m| m.tick);
    out.marks = marks;

    // Bè.
    for (p, src) in out.parts.iter_mut().zip(&c.parts) {
        let mut notes: Vec<CNote> = Vec::new();
        for k in 0..n {
            for note in src.notes.iter().filter(|x| inside(k, x.tick.max(0))) {
                let tick = note.tick.max(0);
                let end = note.end().min(run_end[k]).max(tick + 1);
                notes.push(CNote {
                    id: format!("{}~{}", note.id, k + 1),
                    tick: map(k, tick),
                    dur: end - tick,
                    lyrics: lyric_for_pass(&note.lyrics, passes[k]),
                    ..note.clone()
                });
            }
        }
        notes.sort_by(|a, b| a.tick.cmp(&b.tick).then(a.midi.cmp(&b.midi)));
        p.notes = notes;

        p.dynamics = src.dynamics.as_ref().map(|list| {
            let mut v = Vec::new();
            for k in 0..n {
                for d in list.iter().filter(|d| inside(k, d.tick.max(0))) {
                    v.push(super::model::DynamicChange {
                        tick: map(k, d.tick.max(0)),
                        ..*d
                    });
                }
            }
            v.sort_by_key(|d| d.tick);
            v
        });

        p.pedal = src.pedal.as_ref().map(|list| {
            let mut sorted = list.clone();
            sorted.sort_by_key(|x| x.tick);
            let mut v: Vec<PedalMark> = Vec::new();
            let mut down = false;
            for k in 0..n {
                let (ws, we) = (order[k].start_tick, order[k].end_tick);
                let before = sorted
                    .iter()
                    .rev()
                    .find(|x| x.tick < ws)
                    .is_some_and(|x| x.down);
                if before != down {
                    down = before;
                    v.push(PedalMark {
                        tick: play_start[k],
                        down,
                    });
                }
                let last = k + 1 == n;
                for x in sorted
                    .iter()
                    .filter(|x| x.tick >= ws && (x.tick < we || (last && x.tick == we)))
                {
                    if x.down != down {
                        down = x.down;
                        v.push(PedalMark {
                            tick: map(k, x.tick),
                            down,
                        });
                    }
                }
            }
            if down {
                v.push(PedalMark {
                    tick: total,
                    down: false,
                });
            }
            v
        });
    }
    out
}
