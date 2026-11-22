//! Ghi khuông nhạc (MusicXML) để OSMD vẽ, hai tầng:
//!
//! - [`engrave`] — **tick → MusicXML, nhiều part**: chia bè, nối dấu qua vạch nhịp, chia hình nốt
//!   theo phách, liên ba, hoá biểu / nhịp / tempo đổi giữa bài, khoá, nhạc cụ dịch giọng, bộ gõ,
//!   lời, hợp âm, chữ đoạn, cường độ, ngón, pedal. Dùng cho bài sáng tác ([`crate::compose`]).
//! - [`quantize`] — **giây → tick** cho [`crate::song::Song`] (bài MIDI) rồi gọi `engrave`:
//!   [`song_to_musicxml`].
//! - [`key`] — đoán giọng và đánh vần cao độ theo giọng.

pub mod engrave;
pub mod key;
pub mod quantize;

pub use quantize::song_to_musicxml;

#[cfg(test)]
use crate::song::{Hand, Song, SongMeasure};

#[cfg(test)]
mod tests;
