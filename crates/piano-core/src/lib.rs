//! Logic thuần (không IO) dùng chung cho bản desktop (native) và bản web (WASM).

pub mod fingering;
pub mod hands;
pub mod keyboard;
pub mod listen;
pub mod midi;
pub mod musicxml;
pub mod notation;
pub mod practice;
pub mod song;

pub use fingering::{assign_fingering, assign_fingering_notes};
pub use keyboard::{FIRST_KEY, KEY_COUNT, LAST_KEY, is_black, note_name, white_index};
pub use midi::{MidiError, parse_midi};
pub use musicxml::{MusicXmlError, musicxml_text, parse_musicxml, parse_musicxml_bytes};
pub use notation::song_to_musicxml;
pub use practice::{
    Judgment, Matcher, MatcherConfig, NoteGroup, NoteResult, PracticeOptions, PracticeStats,
};
pub use song::{
    Hand, PedalEvent, Song, SongMeasure, SongNote, SongSource, SongTrack, SongWarning,
    SongWarningKind, TrackHand,
};
