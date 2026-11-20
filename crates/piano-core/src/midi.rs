//! Đọc Standard MIDI File (SMF) thành [`Song`].
//!
//! - Áp đủ tempo map (nhiều lần đổi tempo, gom từ mọi track) theo PPQ; timing SMPTE thì
//!   quy đổi trực tiếp tick → giây (bỏ qua tempo). File format 2 được đọc như format 1.
//! - NoteOn velocity 0 = NoteOff. NoteOff ghép với NoteOn cũ nhất còn mở cùng phím/kênh;
//!   2 note cùng phím chồng nhau trên một kênh thì note trước bị cắt tại lúc note sau bắt
//!   đầu (đàn thật không bấm một phím 2 lần cùng lúc); 2 NoteOn trùng tick thì gộp làm một.
//! - Bỏ kênh 10 (trống) và note ngoài 88 phím (21..108). Note dài 0 được kéo thành
//!   [`MIN_NOTE_DURATION`]; note còn mở khi hết track kết thúc ở cuối track.
//! - Pedal sustain CC64 (>= 64 là nhấn) của mọi track/kênh gộp thành một danh sách theo thời
//!   gian, bỏ các sự kiện không đổi trạng thái.
//! - Tay: xem [`crate::hands`]. Đơn vị gán tay là (track, kênh).
//! - Ô nhịp: số chỉ nhịp (meta FF 58, gom từ mọi track; mặc định 4/4) dựng lưới ô nhịp từ
//!   tick 0 tới hết bài ([`Song::measures`], `score_index = index`, nhãn "1", "2"…), đổi sang
//!   giây theo tempo map; `SongNote::measure` = ô chứa lúc bắt đầu note. Số chỉ nhịp đổi giữa ô
//!   thì ô đó bị cắt ngắn và mang số chỉ nhịp đúng độ dài thật của nó (vd 4/4 cắt còn 3 phách →
//!   3/4), để mọi ô luôn dài đúng `beats × 4 / beat_type` phách đen. Timing SMPTE không có
//!   phách: coi như 120 bpm.

use std::collections::VecDeque;
use std::fmt;

use midly::{MetaMessage, MidiMessage, Smf, Timing, TrackEventKind};

use crate::hands::{NoteSpan, hand_from_name, is_two_handed, split_hands};
use crate::keyboard::{FIRST_KEY, LAST_KEY};
use crate::song::{
    Hand, PedalEvent, Song, SongMeasure, SongNote, SongSource, SongTrack, TrackHand,
};

/// Độ dài tối thiểu (giây) của một note.
pub const MIN_NOTE_DURATION: f64 = 0.03;
const DRUM_CHANNEL: u8 = 9;
const SUSTAIN_CC: u8 = 64;
const DEFAULT_TEMPO: u32 = 500_000; // µs mỗi phách = 120 bpm
/// Giới hạn số ô nhịp (phòng file hỏng có tick cuối khổng lồ).
const MAX_MEASURES: usize = 20_000;

#[derive(Debug)]
pub enum MidiError {
    Invalid(midly::Error),
    NoNotes,
}

impl fmt::Display for MidiError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            MidiError::Invalid(e) => write!(f, "File MIDI không hợp lệ: {e}"),
            MidiError::NoNotes => write!(f, "File MIDI không có note piano nào"),
        }
    }
}

impl std::error::Error for MidiError {}

impl From<midly::Error> for MidiError {
    fn from(e: midly::Error) -> Self {
        MidiError::Invalid(e)
    }
}

/// Quy đổi tick → giây.
enum TempoMap {
    /// Các mốc (tick, giây tại mốc, giây mỗi tick từ mốc trở đi), tick tăng dần, mốc đầu ở 0.
    Metrical(Vec<(u64, f64, f64)>),
    Timecode(f64),
}

impl TempoMap {
    fn new(timing: Timing, mut tempos: Vec<(u64, u32)>) -> Self {
        match timing {
            Timing::Timecode(fps, ticks_per_frame) => {
                let ticks_per_sec = f64::from(fps.as_f32()) * f64::from(ticks_per_frame.max(1));
                TempoMap::Timecode(1.0 / ticks_per_sec)
            }
            Timing::Metrical(ppq) => {
                let ppq = f64::from(ppq.as_int().max(1));
                let spt = |tempo: u32| f64::from(tempo) / 1e6 / ppq;
                tempos.sort_by_key(|&(tick, _)| tick); // ổn định: cùng tick thì cái sau thắng
                let mut points = vec![(0u64, 0.0, spt(DEFAULT_TEMPO))];
                for (tick, tempo) in tempos {
                    let last = points.last_mut().expect("luôn có mốc 0");
                    if tick == last.0 {
                        last.2 = spt(tempo);
                    } else {
                        let sec = last.1 + (tick - last.0) as f64 * last.2;
                        points.push((tick, sec, spt(tempo)));
                    }
                }
                TempoMap::Metrical(points)
            }
        }
    }

    fn seconds(&self, tick: u64) -> f64 {
        match self {
            TempoMap::Timecode(spt) => tick as f64 * spt,
            TempoMap::Metrical(points) => {
                let i = points.partition_point(|p| p.0 <= tick) - 1;
                let (t0, s0, spt) = points[i];
                s0 + (tick - t0) as f64 * spt
            }
        }
    }

    /// Như [`Self::seconds`] nhưng nhận tick lẻ (mốc ô nhịp có thể không rơi đúng tick).
    fn seconds_at(&self, tick: f64) -> f64 {
        match self {
            TempoMap::Timecode(spt) => tick * spt,
            TempoMap::Metrical(points) => {
                let i = points.partition_point(|p| p.0 as f64 <= tick).max(1) - 1;
                let (t0, s0, spt) = points[i];
                s0 + (tick - t0 as f64) * spt
            }
        }
    }
}

/// Số tick mỗi phách đen: PPQ, hoặc với SMPTE thì số tick của 0.5 giây (coi như 120 bpm).
fn ticks_per_quarter(timing: Timing) -> f64 {
    match timing {
        Timing::Metrical(ppq) => f64::from(ppq.as_int().max(1)),
        Timing::Timecode(fps, tpf) => f64::from(fps.as_f32()) * f64::from(tpf.max(1)) * 0.5,
    }
}

/// Số chỉ nhịp cho một ô dài `quarters` phách đen (ô bị cắt khi đổi nhịp giữa ô).
fn meter_for(quarters: f64) -> (u32, u32) {
    for beat_type in [4u32, 8, 16, 32] {
        let beats = quarters * f64::from(beat_type) / 4.0;
        if beats >= 0.999 && (beats - beats.round()).abs() < 1e-6 {
            return (beats.round() as u32, beat_type);
        }
    }
    (((quarters * 8.0).round() as u32).max(1), 32)
}

/// Dựng lưới ô nhịp từ các lần đổi số chỉ nhịp `(tick, tử số, mẫu số)` tới hết `duration` giây.
fn build_measures(
    map: &TempoMap,
    quarter: f64,
    mut sigs: Vec<(u64, u32, u32)>,
    duration: f64,
) -> Vec<SongMeasure> {
    sigs.sort_by_key(|s| s.0); // ổn định: cùng tick thì cái sau thắng
    let eps = quarter / 64.0;
    let (mut tick, mut sig, mut next) = (0.0f64, (4u32, 4u32), 0usize);
    let mut out: Vec<SongMeasure> = Vec::new();
    while out.len() < MAX_MEASURES {
        while next < sigs.len() && (sigs[next].0 as f64) <= tick + eps {
            sig = (sigs[next].1, sigs[next].2);
            next += 1;
        }
        let start = map.seconds_at(tick);
        if !out.is_empty() && start >= duration - 1e-6 {
            break;
        }
        let mut len = f64::from(sig.0) * 4.0 / f64::from(sig.1) * quarter;
        let (mut beats, mut beat_type) = sig;
        if let Some(&(t, ..)) = sigs.get(next)
            && (t as f64) < tick + len - eps
        {
            // Đổi nhịp giữa ô: ô này dừng tại đó, mang số chỉ nhịp theo độ dài thật.
            len = t as f64 - tick;
            (beats, beat_type) = meter_for(len / quarter);
        }
        out.push(SongMeasure {
            index: out.len() as u32,
            score_index: out.len() as u32,
            number: (out.len() + 1).to_string(),
            start,
            end: map.seconds_at(tick + len),
            beats,
            beat_type,
        });
        tick += len;
    }
    out
}

/// Note thô tính bằng tick, trước khi lọc và đổi sang giây.
#[derive(Clone, Copy)]
struct RawNote {
    track: usize,
    channel: u8,
    key: u8,
    start: u64,
    end: u64,
    vel: u8,
}

/// Một track sau khi duyệt hết sự kiện.
struct RawTrack {
    name: Option<String>,
    notes: Vec<RawNote>,
}

fn text(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).trim().to_string()
}

fn read_track(
    index: usize,
    events: &[midly::TrackEvent],
    tempos: &mut Vec<(u64, u32)>,
    sigs: &mut Vec<(u64, u32, u32)>,
    pedal: &mut Vec<(u64, bool)>,
) -> RawTrack {
    let mut name = None;
    let mut instrument = None;
    let mut notes = Vec::new();
    // Hàng đợi note đang mở cho từng (kênh, phím): (tick bắt đầu, velocity).
    let mut open: Vec<VecDeque<(u64, u8)>> = vec![VecDeque::new(); 16 * 128];
    let mut tick: u64 = 0;

    for ev in events {
        tick += u64::from(ev.delta.as_int());
        match ev.kind {
            TrackEventKind::Meta(MetaMessage::Tempo(t)) => tempos.push((tick, t.as_int())),
            TrackEventKind::Meta(MetaMessage::TimeSignature(num, pow, ..)) if num > 0 => {
                sigs.push((tick, u32::from(num), 1 << pow.min(5)));
            }
            TrackEventKind::Meta(MetaMessage::TrackName(b)) if name.is_none() => {
                name = Some(text(b)).filter(|s| !s.is_empty());
            }
            TrackEventKind::Meta(MetaMessage::InstrumentName(b)) if instrument.is_none() => {
                instrument = Some(text(b)).filter(|s| !s.is_empty());
            }
            TrackEventKind::Midi { channel, message } => {
                let channel = channel.as_int();
                if channel == DRUM_CHANNEL {
                    continue;
                }
                match message {
                    MidiMessage::NoteOn { key, vel } if vel.as_int() > 0 => {
                        let slot = usize::from(channel) * 128 + usize::from(key.as_int());
                        open[slot].push_back((tick, vel.as_int()));
                    }
                    MidiMessage::NoteOn { key, .. } | MidiMessage::NoteOff { key, .. } => {
                        let key = key.as_int();
                        let slot = usize::from(channel) * 128 + usize::from(key);
                        if let Some((start, vel)) = open[slot].pop_front() {
                            notes.push(RawNote {
                                track: index,
                                channel,
                                key,
                                start,
                                end: tick,
                                vel,
                            });
                        }
                    }
                    MidiMessage::Controller { controller, value }
                        if controller.as_int() == SUSTAIN_CC =>
                    {
                        pedal.push((tick, value.as_int() >= 64));
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    }

    // Note chưa được thả: kết thúc ở cuối track.
    for (slot, queue) in open.into_iter().enumerate() {
        for (start, vel) in queue {
            let (channel, key) = ((slot / 128) as u8, (slot % 128) as u8);
            notes.push(RawNote {
                track: index,
                channel,
                key,
                start,
                end: tick,
                vel,
            });
        }
    }

    RawTrack {
        name: name.or(instrument),
        notes,
    }
}

/// Cắt các note cùng (track, kênh, phím) chồng lên nhau; gộp các note bắt đầu cùng tick.
fn resolve_overlaps(notes: &mut Vec<RawNote>) {
    notes.sort_by_key(|n| (n.track, n.channel, n.key, n.start, n.end));
    let mut out: Vec<RawNote> = Vec::with_capacity(notes.len());
    for n in notes.drain(..) {
        if let Some(prev) = out.last_mut()
            && (prev.track, prev.channel, prev.key) == (n.track, n.channel, n.key)
        {
            if prev.start == n.start {
                prev.end = prev.end.max(n.end);
                prev.vel = prev.vel.max(n.vel);
                continue;
            }
            prev.end = prev.end.min(n.start);
        }
        out.push(n);
    }
    *notes = out;
}

/// Gộp pedal của mọi track, sắp theo thời gian, bỏ sự kiện không đổi trạng thái.
fn merge_pedal(mut raw: Vec<(u64, bool)>, map: &TempoMap) -> Vec<PedalEvent> {
    raw.sort_by_key(|&(tick, _)| tick);
    let mut down = false;
    let mut out = Vec::new();
    for (tick, d) in raw {
        if d != down {
            down = d;
            out.push(PedalEvent {
                time: map.seconds(tick),
                down,
            });
        }
    }
    out
}

/// Gán tay cho mọi note. `units` là danh sách (tên track, chỉ số các note trong `notes`).
/// Trả về, cho từng unit, có phải tách theo từng note hay không.
pub(crate) fn assign_hands(
    notes: &mut [SongNote],
    units: &[(Option<&str>, Vec<usize>)],
) -> Vec<bool> {
    let spans: Vec<Vec<NoteSpan>> = units
        .iter()
        .map(|(_, idx)| {
            idx.iter()
                .map(|&i| NoteSpan {
                    start: notes[i].start,
                    end: notes[i].end,
                    midi: notes[i].midi,
                })
                .collect()
        })
        .collect();
    let avg =
        |u: usize| spans[u].iter().map(|n| f64::from(n.midi)).sum::<f64>() / spans[u].len() as f64;

    let named: Vec<Option<Hand>> = units
        .iter()
        .map(|(name, _)| name.and_then(hand_from_name))
        .collect();
    let split: Vec<bool> = (0..units.len())
        .map(|u| named[u].is_none() && (units.len() == 1 || is_two_handed(&spans[u])))
        .collect();

    // Unit chưa có tay và chỉ 1 tay: so cao độ trung bình với một ngưỡng.
    let pooled_avg = |hand: Hand| {
        let (sum, count) = (0..units.len())
            .filter(|&u| named[u] == Some(hand))
            .flat_map(|u| spans[u].iter())
            .fold((0.0, 0usize), |(s, c), n| (s + f64::from(n.midi), c + 1));
        (count > 0).then(|| sum / count as f64)
    };
    let single: Vec<usize> = (0..units.len())
        .filter(|&u| named[u].is_none() && !split[u])
        .collect();
    let threshold = match (pooled_avg(Hand::R), pooled_avg(Hand::L)) {
        (Some(r), Some(l)) => (r + l) / 2.0,
        (Some(r), None) => r,
        (None, Some(l)) => l,
        (None, None) if single.len() >= 2 => {
            let avgs = single.iter().map(|&u| avg(u));
            let (lo, hi) = avgs.fold((f64::MAX, f64::MIN), |(lo, hi), a| (lo.min(a), hi.max(a)));
            (lo + hi) / 2.0
        }
        (None, None) => 60.0, // C4
    };

    for (u, (_, idx)) in units.iter().enumerate() {
        if split[u] {
            for (&i, hand) in idx.iter().zip(split_hands(&spans[u])) {
                notes[i].hand = hand;
            }
        } else {
            let hand = named[u].unwrap_or(if avg(u) >= threshold {
                Hand::R
            } else {
                Hand::L
            });
            for &i in idx {
                notes[i].hand = hand;
            }
        }
    }
    split
}

/// Đọc file MIDI (`bytes`) thành bản nhạc tên `name`.
pub fn parse_midi(bytes: &[u8], name: &str) -> Result<Song, MidiError> {
    let smf = Smf::parse(bytes)?;
    let mut tempos = Vec::new();
    let mut sigs = Vec::new();
    let mut raw_pedal = Vec::new();
    let tracks: Vec<RawTrack> = smf
        .tracks
        .iter()
        .enumerate()
        .map(|(i, events)| read_track(i, events, &mut tempos, &mut sigs, &mut raw_pedal))
        .collect();
    let map = TempoMap::new(smf.header.timing, tempos);

    let mut raw: Vec<RawNote> = tracks
        .iter()
        .flat_map(|t| t.notes.iter().copied())
        .collect();
    raw.retain(|n| (FIRST_KEY..=LAST_KEY).contains(&n.key));
    resolve_overlaps(&mut raw);
    if raw.is_empty() {
        return Err(MidiError::NoNotes);
    }

    // Đổi sang giây; thứ tự cuối cùng: start, midi, track.
    let mut timed: Vec<(SongNote, u8)> = raw
        .iter()
        .map(|n| {
            let start = map.seconds(n.start);
            let end = map.seconds(n.end).max(start + MIN_NOTE_DURATION);
            let note = SongNote {
                midi: n.key,
                start,
                end,
                velocity: f64::from(n.vel) / 127.0,
                hand: Hand::R,
                track: n.track as u32,
                finger: None,
                measure: None,
            };
            (note, n.channel)
        })
        .collect();
    timed.sort_by(|(a, ca), (b, cb)| {
        a.start
            .total_cmp(&b.start)
            .then(a.midi.cmp(&b.midi))
            .then(a.track.cmp(&b.track))
            .then(ca.cmp(cb))
    });
    let (mut notes, channels): (Vec<SongNote>, Vec<u8>) = timed.into_iter().unzip();

    // Đơn vị gán tay: (track, kênh).
    let mut keys: Vec<(u32, u8)> = notes
        .iter()
        .zip(&channels)
        .map(|(n, &c)| (n.track, c))
        .collect();
    keys.sort_unstable();
    keys.dedup();
    let units: Vec<(Option<&str>, Vec<usize>)> = keys
        .iter()
        .map(|&(track, channel)| {
            let idx = (0..notes.len())
                .filter(|&i| notes[i].track == track && channels[i] == channel)
                .collect();
            (tracks[track as usize].name.as_deref(), idx)
        })
        .collect();
    let split = assign_hands(&mut notes, &units);

    let mut song_tracks = Vec::new();
    for (index, track) in tracks.iter().enumerate() {
        let index = index as u32;
        let mine: Vec<&SongNote> = notes.iter().filter(|n| n.track == index).collect();
        let Some(first) = mine.first() else { continue };
        let any_split = keys.iter().zip(&split).any(|(&(t, _), &s)| t == index && s);
        let hand = if !any_split && mine.iter().all(|n| n.hand == first.hand) {
            TrackHand::from(first.hand)
        } else {
            TrackHand::Both
        };
        song_tracks.push(SongTrack {
            index,
            name: track
                .name
                .clone()
                .unwrap_or_else(|| format!("Track {index}")),
            note_count: mine.len() as u32,
            hand,
        });
    }

    let duration = notes.iter().map(|n| n.end).fold(0.0, f64::max);
    let lo = notes.iter().map(|n| n.midi).min().unwrap_or(FIRST_KEY);
    let hi = notes.iter().map(|n| n.midi).max().unwrap_or(LAST_KEY);

    let measures = build_measures(&map, ticks_per_quarter(smf.header.timing), sigs, duration);
    for n in &mut notes {
        let k = measures
            .partition_point(|m| m.start <= n.start + 1e-9)
            .max(1)
            - 1;
        n.measure = Some(k as u32);
    }

    Ok(Song {
        name: name.to_string(),
        duration,
        notes,
        pedal: merge_pedal(raw_pedal, &map),
        tracks: song_tracks,
        range: (lo, hi),
        source: Some(SongSource::Midi),
        measures: Some(measures),
        warnings: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use midly::num::{u4, u7, u15, u24, u28};
    use midly::{Format, Header, TrackEvent};

    const PPQ: u64 = 480;

    /// Sự kiện tại tick tuyệt đối → track midly (delta), thêm EndOfTrack.
    fn track(mut events: Vec<(u64, TrackEventKind<'static>)>) -> Vec<TrackEvent<'static>> {
        events.sort_by_key(|&(tick, _)| tick);
        let end = events.last().map_or(0, |e| e.0);
        events.push((end, TrackEventKind::Meta(MetaMessage::EndOfTrack)));
        let mut last = 0;
        events
            .into_iter()
            .map(|(tick, kind)| {
                let delta = u28::new((tick - last) as u32);
                last = tick;
                TrackEvent { delta, kind }
            })
            .collect()
    }

    fn midi(channel: u8, message: MidiMessage) -> TrackEventKind<'static> {
        TrackEventKind::Midi {
            channel: u4::new(channel),
            message,
        }
    }
    fn on(ch: u8, key: u8, vel: u8) -> TrackEventKind<'static> {
        midi(
            ch,
            MidiMessage::NoteOn {
                key: u7::new(key),
                vel: u7::new(vel),
            },
        )
    }
    fn off(ch: u8, key: u8) -> TrackEventKind<'static> {
        midi(
            ch,
            MidiMessage::NoteOff {
                key: u7::new(key),
                vel: u7::new(0),
            },
        )
    }
    fn cc(ch: u8, controller: u8, value: u8) -> TrackEventKind<'static> {
        midi(
            ch,
            MidiMessage::Controller {
                controller: u7::new(controller),
                value: u7::new(value),
            },
        )
    }
    fn tempo(us_per_beat: u32) -> TrackEventKind<'static> {
        TrackEventKind::Meta(MetaMessage::Tempo(u24::new(us_per_beat)))
    }
    fn time_sig(beats: u8, pow: u8) -> TrackEventKind<'static> {
        TrackEventKind::Meta(MetaMessage::TimeSignature(beats, pow, 24, 8))
    }
    fn name(s: &'static str) -> TrackEventKind<'static> {
        TrackEventKind::Meta(MetaMessage::TrackName(s.as_bytes()))
    }
    /// Note `key` từ phách `beat` dài `beats` phách.
    fn note(ch: u8, key: u8, beat: f64, beats: f64) -> [(u64, TrackEventKind<'static>); 2] {
        let start = (beat * PPQ as f64) as u64;
        let end = ((beat + beats) * PPQ as f64) as u64;
        [(start, on(ch, key, 100)), (end, off(ch, key))]
    }

    fn build(tracks: Vec<Vec<(u64, TrackEventKind<'static>)>>) -> Vec<u8> {
        let header = Header::new(Format::Parallel, Timing::Metrical(u15::new(PPQ as u16)));
        let smf = Smf {
            header,
            tracks: tracks.into_iter().map(track).collect(),
        };
        let mut bytes = Vec::new();
        smf.write_std(&mut bytes).unwrap();
        bytes
    }

    fn close(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-9
    }
    fn same(a: &[(f64, f64)], b: &[(f64, f64)]) -> bool {
        a.len() == b.len()
            && a.iter()
                .zip(b)
                .all(|(x, y)| close(x.0, y.0) && close(x.1, y.1))
    }

    #[test]
    fn tempo_change_mid_file() {
        // 120 bpm 2 phách đầu (1 s), rồi 60 bpm: phách 2 → 1 s, phách 3 → 2 s.
        let conductor = vec![(0, tempo(500_000)), (2 * PPQ, tempo(1_000_000))];
        let mut notes = Vec::new();
        notes.extend(note(0, 60, 0.0, 1.0));
        notes.extend(note(0, 62, 2.0, 1.0));
        notes.extend(note(0, 64, 1.5, 1.0)); // vắt qua lúc đổi tempo: 0.75 s → 1.5 s
        let song = parse_midi(&build(vec![conductor, notes]), "t").unwrap();
        let by_key = |k: u8| song.notes.iter().find(|n| n.midi == k).unwrap();
        assert!(close(by_key(60).start, 0.0) && close(by_key(60).end, 0.5));
        assert!(close(by_key(62).start, 1.0) && close(by_key(62).end, 2.0));
        assert!(close(by_key(64).start, 0.75) && close(by_key(64).end, 1.5));
        assert!(close(song.duration, 2.0));
        // Không có số chỉ nhịp: 4/4, ô đầu dài 4 phách = 1 s + 2 s.
        let ms = song.measures.as_ref().unwrap();
        assert_eq!(ms.len(), 1);
        assert!(close(ms[0].start, 0.0) && close(ms[0].end, 3.0));
        assert_eq!(
            (ms[0].beats, ms[0].beat_type, ms[0].number.as_str()),
            (4, 4, "1")
        );
        assert!(song.notes.iter().all(|n| n.measure == Some(0)));
        assert_eq!(song.range, (60, 64));
        assert_eq!(song.tracks.len(), 1); // track tempo không có note thì bỏ
        assert_eq!(song.tracks[0].index, 1);
        let starts: Vec<f64> = song.notes.iter().map(|n| n.start).collect();
        assert!(starts.windows(2).all(|w| w[0] <= w[1]));
    }

    #[test]
    fn smpte_timing() {
        // 25 fps × 40 tick/khung = 1000 tick mỗi giây.
        let header = Header::new(Format::SingleTrack, Timing::Timecode(midly::Fps::Fps25, 40));
        let events = track(vec![(500, on(0, 60, 64)), (1500, off(0, 60))]);
        let smf = Smf {
            header,
            tracks: vec![events],
        };
        let mut bytes = Vec::new();
        smf.write_std(&mut bytes).unwrap();
        let song = parse_midi(&bytes, "t").unwrap();
        assert!(close(song.notes[0].start, 0.5) && close(song.notes[0].end, 1.5));
    }

    #[test]
    fn velocity_zero_is_note_off_and_overlaps_are_cut() {
        let events = vec![
            (0, on(0, 60, 127)),
            (PPQ, on(0, 60, 0)), // = note-off
            // Phím 62 bấm lại khi chưa thả: note trước bị cắt.
            (2 * PPQ, on(0, 62, 80)),
            (3 * PPQ, on(0, 62, 80)),
            (4 * PPQ, off(0, 62)),
            (5 * PPQ, off(0, 62)),
            // NoteOn mới đứng trước NoteOff của note cũ ở cùng tick.
            (6 * PPQ, on(0, 64, 80)),
            (7 * PPQ, on(0, 64, 80)),
            (7 * PPQ, off(0, 64)),
            (8 * PPQ, off(0, 64)),
            // Note dài 0 → độ dài tối thiểu.
            (9 * PPQ, on(0, 65, 80)),
            (9 * PPQ, off(0, 65)),
        ];
        let song = parse_midi(&build(vec![events]), "t").unwrap();
        let spans = |k: u8| -> Vec<(f64, f64)> {
            song.notes
                .iter()
                .filter(|n| n.midi == k)
                .map(|n| (n.start, n.end))
                .collect()
        };
        assert!(same(&spans(60), &[(0.0, 0.5)]));
        assert!(close(song.notes[0].velocity, 1.0));
        assert!(same(&spans(62), &[(1.0, 1.5), (1.5, 2.5)]));
        assert!(same(&spans(64), &[(3.0, 3.5), (3.5, 4.0)]));
        let n65 = spans(65);
        assert_eq!(n65.len(), 1);
        assert!(close(n65[0].1 - n65[0].0, MIN_NOTE_DURATION));
    }

    #[test]
    fn pedal_events_are_merged_and_deduplicated() {
        let mut t1 = vec![
            (0, cc(0, 64, 0)),
            (PPQ, cc(0, 64, 127)),
            (PPQ + 10, cc(0, 64, 100)),
            (2 * PPQ, cc(0, 64, 0)),
        ];
        t1.extend(note(0, 60, 0.0, 4.0));
        t1.push((3 * PPQ, cc(0, 7, 100))); // CC khác: bỏ qua
        let t2 = vec![(3 * PPQ, cc(1, 64, 64)), (4 * PPQ, cc(1, 64, 63))];
        let song = parse_midi(&build(vec![t1, t2]), "t").unwrap();
        let pedal: Vec<(f64, bool)> = song.pedal.iter().map(|p| (p.time, p.down)).collect();
        let expect = [(0.5, true), (1.0, false), (1.5, true), (2.0, false)];
        assert_eq!(pedal.len(), expect.len());
        assert!(
            pedal
                .iter()
                .zip(&expect)
                .all(|(a, b)| close(a.0, b.0) && a.1 == b.1),
            "{pedal:?}"
        );
    }

    #[test]
    fn named_tracks_set_hands() {
        // Tên ngược với cao độ để chắc chắn tên được ưu tiên.
        let mut a = vec![(0, name("Left Hand"))];
        a.extend(note(0, 76, 0.0, 1.0));
        let mut b = vec![(0, name("Tay phải"))];
        b.extend(note(1, 48, 0.0, 1.0));
        let song = parse_midi(&build(vec![a, b]), "t").unwrap();
        assert_eq!(song.tracks[0].name, "Left Hand");
        assert_eq!(song.tracks[0].hand, TrackHand::L);
        assert_eq!(song.tracks[1].hand, TrackHand::R);
        assert_eq!(song.notes[0].hand, Hand::R); // midi 48, track "Tay phải"
        assert_eq!(song.notes[1].hand, Hand::L);
    }

    #[test]
    fn unnamed_tracks_split_by_average_pitch() {
        let mut a = vec![(0, name("Piano"))];
        let mut b = Vec::new();
        for i in 0..4 {
            a.extend(note(0, 50 + i, f64::from(i), 1.0));
            b.extend(note(1, 70 + i, f64::from(i), 1.0));
        }
        let song = parse_midi(&build(vec![a, b]), "t").unwrap();
        assert_eq!(song.tracks[0].hand, TrackHand::L);
        assert_eq!(song.tracks[1].hand, TrackHand::R);
        assert_eq!(song.tracks[1].name, "Track 1");
    }

    #[test]
    fn single_track_with_both_hands_is_split_per_note() {
        // Tay trái: bass G2–G3; tay phải: giai điệu đi xuống từ E5 tới B3 rồi đi lên lại.
        // Cắt cố định ở C4 sẽ gán nhầm B3 cho tay trái.
        let rh = [76, 72, 67, 64, 60, 59, 62, 67];
        let lh = [48, 55, 43, 55, 48, 52, 43, 50];
        let mut events = Vec::new();
        for (i, (&r, &l)) in rh.iter().zip(&lh).enumerate() {
            events.extend(note(0, r, i as f64, 1.0));
            events.extend(note(0, l, i as f64, 1.0));
        }
        let song = parse_midi(&build(vec![events]), "t").unwrap();
        assert_eq!(song.tracks.len(), 1);
        assert_eq!(song.tracks[0].hand, TrackHand::Both);
        for n in &song.notes {
            let expect = if rh.contains(&n.midi) {
                Hand::R
            } else {
                Hand::L
            };
            assert_eq!(n.hand, expect, "midi {}", n.midi);
        }
    }

    #[test]
    fn time_signatures_build_measures() {
        // 60 bpm (1 phách đen = 1 s): 3/4 từ đầu, 2/4 từ phách 3, 6/8 từ phách 4 (giữa ô 2/4 →
        // ô đó bị cắt còn 1 phách = 1/4), note cuối hết ở phách 9.5 → ô 6/8 cuối (7–10) phủ qua.
        let conductor = vec![
            (0, tempo(1_000_000)),
            (0, time_sig(3, 2)),
            (3 * PPQ, time_sig(2, 2)),
            (4 * PPQ, time_sig(6, 3)),
        ];
        let mut notes = Vec::new();
        notes.extend(note(0, 60, 0.0, 1.0));
        notes.extend(note(0, 62, 3.0, 1.0));
        notes.extend(note(0, 64, 6.9, 2.6));
        let song = parse_midi(&build(vec![conductor, notes]), "t").unwrap();
        let ms = song.measures.as_ref().unwrap();
        let got: Vec<(f64, f64, u32, u32)> = ms
            .iter()
            .map(|m| (m.start, m.end, m.beats, m.beat_type))
            .collect();
        let expect = [
            (0.0, 3.0, 3, 4),
            (3.0, 4.0, 1, 4),
            (4.0, 7.0, 6, 8),
            (7.0, 10.0, 6, 8),
        ];
        assert_eq!(got.len(), expect.len(), "{got:?}");
        for (g, e) in got.iter().zip(&expect) {
            assert!(
                close(g.0, e.0) && close(g.1, e.1) && (g.2, g.3) == (e.2, e.3),
                "{got:?}"
            );
        }
        for (i, m) in ms.iter().enumerate() {
            assert_eq!((m.index, m.score_index), (i as u32, i as u32));
            assert_eq!(m.number, (i + 1).to_string());
        }
        let measure_of = |k: u8| song.notes.iter().find(|n| n.midi == k).unwrap().measure;
        assert_eq!(measure_of(60), Some(0));
        assert_eq!(measure_of(62), Some(1));
        assert_eq!(measure_of(64), Some(2));
        assert!(ms.last().unwrap().end >= song.duration);
    }

    #[test]
    fn drums_and_out_of_range_notes_are_ignored() {
        let mut events = Vec::new();
        events.extend(note(0, 60, 0.0, 1.0));
        events.extend(note(9, 36, 0.0, 1.0)); // trống
        events.push((0, cc(9, 64, 127))); // pedal trên kênh trống cũng bỏ
        events.extend(note(0, 12, 1.0, 1.0)); // dưới A0
        events.extend(note(0, 120, 1.0, 1.0)); // trên C8
        let song = parse_midi(&build(vec![events]), "t").unwrap();
        assert_eq!(song.notes.len(), 1);
        assert_eq!(song.notes[0].midi, 60);
        assert!(song.pedal.is_empty());

        let only_drums = build(vec![note(9, 38, 0.0, 1.0).to_vec()]);
        assert!(matches!(
            parse_midi(&only_drums, "t"),
            Err(MidiError::NoNotes)
        ));
        assert!(matches!(
            parse_midi(b"not midi", "t"),
            Err(MidiError::Invalid(_))
        ));
    }

    #[test]
    fn demo_song_parses() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../assets/songs/demo.mid");
        let bytes = std::fs::read(path)
            .expect("thiếu demo.mid: cargo run -p piano-core --example make_demo");
        let song = parse_midi(&bytes, "demo").unwrap();
        assert_eq!(song.tracks.len(), 2);
        assert_eq!(song.tracks[0].hand, TrackHand::R);
        assert_eq!(song.tracks[1].hand, TrackHand::L);
        assert!(
            song.duration > 30.0 && song.duration < 45.0,
            "{}",
            song.duration
        );
        assert!(song.range.0 >= 48 && song.range.1 <= 79, "{:?}", song.range);
        assert_eq!(song.pedal.len(), 8); // 4 lần nhấn
        assert!(
            song.notes
                .iter()
                .all(|n| n.end > n.start && n.velocity > 0.0 && n.velocity <= 1.0)
        );
    }

    #[test]
    fn per_note_split_recovers_demo_hands() {
        // Bỏ tên track, gộp 2 tay làm một: tách theo từng note phải khớp gần hết với tên gốc.
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../assets/songs/demo.mid");
        let song = parse_midi(&std::fs::read(path).unwrap(), "demo").unwrap();
        let spans: Vec<NoteSpan> = song
            .notes
            .iter()
            .map(|n| NoteSpan {
                start: n.start,
                end: n.end,
                midi: n.midi,
            })
            .collect();
        assert!(is_two_handed(&spans));
        let hands = split_hands(&spans);
        let correct = song
            .notes
            .iter()
            .zip(&hands)
            .filter(|(n, h)| n.hand == **h)
            .count();
        assert!(
            correct as f64 >= 0.95 * song.notes.len() as f64,
            "{correct}/{}",
            song.notes.len()
        );
    }
}
