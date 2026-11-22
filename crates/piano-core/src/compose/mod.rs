//! Chế độ Sáng tác: bài lưu theo **tick** (PPQ 480) — hợp đồng dữ liệu khớp
//! `web/src/compose/types.ts` (định dạng `.piem`).
//!
//! - [`model`] — kiểu dữ liệu (serde camelCase), [`validate`], [`TempoMap`] tick ↔ giây, lưới ô nhịp,
//!   dấu lặp [`BarMarks`] + chuẩn hoá [`normalized_bars`].
//! - [`play`] — thứ tự phát khi có dấu lặp: [`play_order`], bài đã trải ra [`unrolled`].
//! - [`score`] — bài → MusicXML nhiều bè (qua [`crate::notation::engrave`]): [`composition_to_musicxml`].
//! - [`midi_out`] — bài → Standard MIDI File type 1 (theo thứ tự phát): [`composition_to_midi`].
//! - [`midi_in`] — MIDI → bài: [`import_midi_composition`].
//! - [`xml_in`] — MusicXML (mọi part, giữ dấu lặp) → bài: [`import_musicxml_composition`].
//! - [`merge`] — gộp 3 chiều theo id khi đồng bộ: [`merge3`].
//! - [`instruments`] — program General MIDI ↔ nhạc cụ, khoá, kênh.

pub mod instruments;
pub mod merge;
pub mod midi_in;
pub mod midi_out;
pub mod model;
pub mod play;
pub mod score;
pub mod xml_in;

pub use merge::{MergeResult, merge3};
pub use midi_in::import_midi_composition;
pub use midi_out::composition_to_midi;
pub use model::{
    BarMarks, CNote, COMPOSITION_VERSION, Clef, ComposeError, Composition, DynamicChange,
    DynamicMark, Jump, KeyChange, Lyric, MAX_REPEAT_TIMES, Mark, MarkKind, MeterChange, Mode, PPQ,
    Part, PedalMark, Syllabic, TempoChange, TempoMap, normalized_bars, validate,
};
pub use play::{PlayMeasure, PlayOrder, PlayProblem, play_order, unrolled};
pub use score::composition_to_musicxml;
pub use xml_in::import_musicxml_composition;

#[cfg(test)]
mod tests;
