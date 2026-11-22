//! Bài sáng tác → MusicXML (qua [`crate::notation::engrave`]).
//!
//! Tick PPQ 480 đổi sang lưới ghi khuông 24 tick / phách đen (làm tròn), rồi bắt vào lưới móc ba
//! hoặc móc kép liên ba theo từng phách ([`fit_notes`]). Mọi bè đều được ghi (kể cả bè tắt
//! tiếng); bè 2 khuông dùng khoá Sol + Fa; tempo, chữ đoạn, hợp âm, chữ ghi ở part đầu. Dấu lặp
//! ([`composition_repeats`]) giữ nguyên thứ tự viết, ghi bằng barline / `<sound>` để
//! `parse_musicxml` mở lại đúng thứ tự phát.

use super::instruments::{assign_channels, part_program, staff_clef};
use super::model::{
    Composition, MarkKind, MeasureSpan, Mode, PPQ, content_end, measures, normalized_bars,
};
use super::play::bar_marks;
use crate::musicxml::repeats::{self, Marks};
use crate::notation::engrave::{
    Bars, DIV, EDynamic, EJump, ELyric, EMark, EMarkKind, ENote, EPart, ERepeat, ETempo, MidiInfo,
    Score, StaffClef, engrave_with_repeats, fit_notes,
};
use crate::notation::key::Key;

/// Tick PPQ 480 → tick ghi khuông (24 / phách đen).
pub(crate) fn to_div(tick: i64) -> i64 {
    (tick as f64 * DIV as f64 / PPQ as f64).round() as i64
}

/// Dựng bản nhạc trung gian (tick ghi khuông) cho `c`.
pub fn composition_score(c: &Composition) -> Score {
    let spans = measures(c, content_end(c));
    let mut starts: Vec<i64> = spans.iter().map(|m| to_div(m.start)).collect();
    starts.push(spans.last().map_or(0, |m| to_div(m.start + m.len)));
    let bars = Bars {
        starts,
        numbers: (1..=spans.len()).map(|i| i.to_string()).collect(),
        times: spans
            .iter()
            .map(|m| (m.beats.max(1) as u32, m.beat_type.clamp(1, 32) as u32))
            .collect(),
    };
    let total = bars.total();

    let mut keys: Vec<(i64, Key)> = Vec::new();
    let mut sorted_keys = c.keys.clone();
    sorted_keys.sort_by_key(|k| k.tick);
    for k in &sorted_keys {
        let key = Key {
            fifths: k.fifths.clamp(-7, 7),
            minor: k.mode == Mode::Minor,
        };
        let t = to_div(k.tick.max(0));
        match keys.last_mut() {
            Some(last) if last.0 == t => last.1 = key,
            _ => keys.push((t, key)),
        }
    }
    if keys.first().is_none_or(|k| k.0 > 0) {
        keys.insert(
            0,
            (
                0,
                Key {
                    fifths: 0,
                    minor: false,
                },
            ),
        );
    }

    let mut tempos: Vec<ETempo> = Vec::new();
    let mut sorted_tempos = c.tempos.clone();
    sorted_tempos.sort_by_key(|t| t.tick);
    for t in &sorted_tempos {
        if !(t.bpm.is_finite() && t.bpm > 0.0) {
            continue;
        }
        let tick = to_div(t.tick.max(0));
        match tempos.last_mut() {
            Some(last) if last.tick == tick => last.bpm = t.bpm,
            Some(last) if (last.bpm - t.bpm).abs() < 1e-9 => {}
            _ => tempos.push(ETempo {
                tick,
                bpm: t.bpm,
                show: true,
            }),
        }
    }

    let mut marks: Vec<EMark> = c
        .marks
        .iter()
        .map(|m| EMark {
            tick: to_div(m.tick.max(0)),
            kind: match m.kind {
                MarkKind::Section => EMarkKind::Section,
                MarkKind::Chord => EMarkKind::Chord,
                MarkKind::Text => EMarkKind::Text,
            },
            text: m.text.clone(),
        })
        .collect();
    marks.sort_by_key(|m| m.tick);

    let channels = assign_channels(c);
    let parts = c
        .parts
        .iter()
        .zip(&channels)
        .map(|(p, &channel)| {
            let staves = p.staves.clamp(1, 2) as usize;
            let percussion = p.is_drums();
            let avg = (!p.notes.is_empty()).then(|| {
                p.notes.iter().map(|n| f64::from(n.midi)).sum::<f64>() / p.notes.len() as f64
            });
            let clefs = if staves == 2 {
                vec![StaffClef::Treble, StaffClef::Bass]
            } else if percussion {
                vec![StaffClef::Percussion]
            } else {
                vec![staff_clef(p.clef, &p.instrument, avg)]
            };
            let mut notes: Vec<ENote> = p
                .notes
                .iter()
                .filter(|n| n.dur > 0)
                .map(|n| ENote {
                    staff: (n.staff.clamp(1, staves as i32) - 1) as usize,
                    start: to_div(n.tick.max(0)),
                    end: to_div(n.end().max(0)),
                    midi: n.midi.clamp(0, 127) as u8,
                    finger: n.finger.filter(|f| (1..=5).contains(f)).map(|f| f as u8),
                    spell: n.spell.filter(|s| (-2..=2).contains(s)).map(|s| s as i8),
                    voice: n.voice.filter(|v| (1..=4).contains(v)).map(|v| v as u8),
                    lyrics: n
                        .lyrics
                        .iter()
                        .flatten()
                        .map(|l| {
                            l.as_ref()
                                .filter(|l| !l.text.trim().is_empty())
                                .map(|l| ELyric {
                                    text: l.text.trim().to_string(),
                                    syllabic: l.syllabic.as_str(),
                                    extend: l.extend.unwrap_or(false),
                                })
                        })
                        .collect(),
                })
                .collect();
            let triplet = fit_notes(&bars, &mut notes);
            // Pedal: bỏ sự kiện không đổi trạng thái; nhả đúng cuối bài thì không ghi.
            let mut raw_pedal = p.pedal.clone().unwrap_or_default();
            raw_pedal.sort_by_key(|x| x.tick);
            let mut pedals = Vec::new();
            let mut down = false;
            for x in raw_pedal {
                if x.down != down {
                    down = x.down;
                    let t = to_div(x.tick.max(0)).min(total);
                    if x.down || t < total {
                        pedals.push((t, x.down));
                    }
                }
            }
            let dynamics = p
                .dynamics
                .iter()
                .flatten()
                .map(|d| EDynamic {
                    tick: to_div(d.tick.max(0)),
                    staff: (d.staff.clamp(1, staves as i32) - 1) as usize,
                    mark: d.mark.as_str(),
                })
                .collect();
            EPart {
                name: if p.name.trim().is_empty() {
                    p.instrument.clone()
                } else {
                    p.name.clone()
                },
                clefs,
                transpose: if percussion {
                    0
                } else {
                    p.transpose.unwrap_or(0).clamp(-48, 48)
                },
                percussion,
                midi: Some(MidiInfo {
                    channel,
                    program: part_program(p),
                    volume: p.volume.clamp(0.0, 1.0),
                    pan: p.pan.clamp(-1.0, 1.0),
                }),
                triplet,
                notes,
                pedals,
                dynamics,
            }
        })
        .collect();

    Score {
        title: c.title.clone(),
        composer: c.composer.clone(),
        bars,
        keys,
        tempos,
        marks,
        parts,
    }
}

/// Dấu lặp theo ô của lưới `spans` (rỗng nếu bài không có dấu lặp) để ghi khuông. Ô cuối khung
/// volta xác định như khi mở dấu lặp; khung kết thúc ở dấu lặp đóng hoặc có `endingStop` thì
/// ghi `stop`, kết thúc ngầm (trước khung kế tiếp / hết bài) thì ghi `discontinue`. Chữ của
/// D.C. / D.S. thêm " al Coda" nếu bài có "To Coda", không thì " al Fine" nếu có "Fine".
pub fn composition_repeats(c: &Composition, spans: &[MeasureSpan]) -> Vec<ERepeat> {
    let bars = normalized_bars(c);
    if bars.is_empty() {
        return Vec::new();
    }
    let marks = bar_marks(&bars, spans);
    let voltas = repeats::volta_spans(&marks);
    // Số lượt mà trình đọc sẽ suy ra nếu không ghi `times` (nhóm khung volta có số > 2 → khác 2).
    let implied = repeats::backward_times(
        &marks
            .iter()
            .map(|m| Marks {
                backward: m.backward.map(|_| None),
                ..m.clone()
            })
            .collect::<Vec<_>>(),
    );
    let al = if marks.iter().any(|m| m.tocoda.is_some()) {
        " al Coda"
    } else if marks.iter().any(|m| m.fine) {
        " al Fine"
    } else {
        ""
    };
    marks
        .iter()
        .enumerate()
        .map(|(i, m)| {
            let stop = voltas.iter().find(|&&(_, end)| end == i);
            ERepeat {
                forward: m.forward,
                backward: m.backward.map(|t| t.unwrap_or(2)),
                force_times: m.backward.flatten().unwrap_or(2) == 2
                    && implied[i].is_some_and(|t| t != 2),
                ending_start: m.ending_start.clone(),
                ending_stop: stop.and_then(|&(start, _)| marks[start].ending_start.clone()),
                ending_discontinue: stop.is_some() && m.backward.is_none() && !m.ending_stop,
                segno: m.segno.is_some(),
                coda: m.coda.is_some(),
                jump: if m.dacapo {
                    Some((EJump::DaCapo, format!("D.C.{al}")))
                } else if m.dalsegno.is_some() {
                    Some((EJump::DalSegno, format!("D.S.{al}")))
                } else {
                    None
                },
                to_coda: m.tocoda.is_some(),
                fine: m.fine,
            }
        })
        .collect()
}

/// Chuỗi MusicXML (score-partwise 4.0, mọi bè, có lời, dấu lặp) của bài sáng tác. Không kiểm
/// tra hợp lệ (dữ liệu lạ được kẹp về miền đúng); gọi [`super::validate`] trước nếu cần báo lỗi.
pub fn composition_to_musicxml(c: &Composition) -> String {
    let spans = measures(c, content_end(c));
    engrave_with_repeats(&composition_score(c), &composition_repeats(c, &spans))
}
