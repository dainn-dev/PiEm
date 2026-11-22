//! Lớp mỏng xuất piano-core sang JavaScript. Build: `npm run wasm` trong web/.

use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn note_name(midi: u8) -> String {
    piano_core::note_name(midi)
}

#[wasm_bindgen]
pub fn is_black(midi: u8) -> bool {
    piano_core::is_black(midi)
}

#[wasm_bindgen]
pub fn core_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// Đọc file MIDI thành object `Song` (xem web/src/core/song.ts).
/// Lỗi (file hỏng, không có note) ném ra `Error` với thông báo tiếng Việt.
#[wasm_bindgen]
pub fn parse_midi(bytes: &[u8], name: &str) -> Result<JsValue, JsError> {
    let song = piano_core::parse_midi(bytes, name)?;
    // json_compatible: struct → object thường, tuple (`range`) → mảng, số → number.
    let serializer = serde_wasm_bindgen::Serializer::json_compatible();
    Ok(song.serialize(&serializer)?)
}

/// Đọc MusicXML (`.mxl` nén hoặc `.musicxml`/`.xml`) thành object `Song` (xem
/// web/src/core/song.ts): chọn part piano, mở dấu lặp, có `measures` và `warnings`.
/// Lỗi (file hỏng, không có note) ném ra `Error` với thông báo tiếng Việt.
#[wasm_bindgen]
pub fn parse_musicxml(bytes: &[u8], name: &str) -> Result<JsValue, JsError> {
    let song = piano_core::parse_musicxml_bytes(bytes, name)?;
    to_js(&song)
}

/// Chuỗi MusicXML (đã giải nén nếu là `.mxl`), để OSMD hiển thị.
#[wasm_bindgen]
pub fn musicxml_text(bytes: &[u8]) -> Result<String, JsError> {
    Ok(piano_core::musicxml_text(bytes)?)
}

/// Gán ngón tự động (xem `piano_core::fingering`): nhận object `Song`, trả về object `Song`
/// mới cùng dạng, note giữ nguyên thứ tự, mọi note có `finger` (ngón in sẵn được giữ).
#[wasm_bindgen]
pub fn assign_fingering(song: JsValue) -> Result<JsValue, JsError> {
    let mut song: piano_core::Song = serde_wasm_bindgen::from_value(song)
        .map_err(|e| JsError::new(&format!("Bài nhạc không hợp lệ: {e}")))?;
    piano_core::assign_fingering(&mut song);
    to_js(&song)
}

/// Dựng bản nhạc MusicXML (2 khuông, khuông trên = tay phải) từ object `Song` — dùng cho bài
/// MIDI để panel bản nhạc vẽ được khuông nhạc. Mỗi phần tử `song.measures` thành đúng một ô
/// nhịp (con trỏ bản nhạc đồng bộ như bài MusicXML). Xem `piano_core::notation`.
#[wasm_bindgen]
pub fn song_to_musicxml(song: JsValue) -> Result<String, JsError> {
    let song: piano_core::Song = serde_wasm_bindgen::from_value(song)
        .map_err(|e| JsError::new(&format!("Bài nhạc không hợp lệ: {e}")))?;
    Ok(piano_core::song_to_musicxml(&song))
}

// ---------------------------------------------------------------------------------------------
// Chế độ Sáng tác (xem `piano_core::compose` và web/src/compose/types.ts)

fn composition(value: JsValue) -> Result<piano_core::Composition, JsError> {
    serde_wasm_bindgen::from_value(value)
        .map_err(|e| JsError::new(&format!("Bài sáng tác không hợp lệ: {e}")))
}

/// Kiểm tra object `Composition` đúng hợp đồng; lỗi đầu tiên ném ra `Error` tiếng Việt.
#[wasm_bindgen]
pub fn validate_composition(c: JsValue) -> Result<(), JsError> {
    Ok(piano_core::compose::validate(&composition(c)?)?)
}

/// MusicXML (score-partwise 4.0, mọi bè, lời, hợp âm, đoạn, cường độ, dấu lặp…) của object
/// `Composition`.
/// Không kiểm tra hợp lệ (giá trị lạ được kẹp về miền đúng) để khuông nhạc vẫn vẽ được khi đang
/// sửa dở; chỉ ném `Error` khi object sai kiểu.
#[wasm_bindgen]
pub fn composition_to_musicxml(c: JsValue) -> Result<String, JsError> {
    Ok(piano_core::composition_to_musicxml(&composition(c)?))
}

/// Thứ tự phát các ô nhịp của object `Composition` (trải `bars` — dấu lặp, khung volta, D.C. /
/// D.S. / Coda / Fine — như bản phát MusicXML): `{ order: { measure, startTick, endTick }[],
/// problems: { message, measure? }[] }`. `measure` = chỉ số ô VIẾT (0-based), tick = tick viết.
/// Không kiểm tra hợp lệ (dấu lệch vạch nhịp được bám về vạch gần nhất).
#[wasm_bindgen]
pub fn composition_play_order(c: JsValue) -> Result<JsValue, JsError> {
    to_js(&piano_core::compose::play_order(&composition(c)?))
}

/// File MIDI (SMF type 1, PPQ 480, mỗi bè một track, piano 2 track tay phải / trái) của object
/// `Composition`, theo thứ tự PHÁT (dấu lặp được trải ra).
#[wasm_bindgen]
pub fn composition_to_midi(c: JsValue) -> Result<Vec<u8>, JsError> {
    Ok(piano_core::composition_to_midi(&composition(c)?))
}

/// Đọc file MIDI thành object `Composition` (mỗi track / kênh một bè). Lỗi tiếng Việt.
#[wasm_bindgen]
pub fn import_midi_composition(bytes: &[u8], name: &str) -> Result<JsValue, JsError> {
    to_js(&piano_core::import_midi_composition(bytes, name)?)
}

/// Đọc MusicXML (`.mxl` / `.musicxml` / `.xml`, mọi part, nốt theo thứ tự viết, dấu lặp giữ
/// trong `bars`) thành object `Composition`. Lỗi tiếng Việt.
#[wasm_bindgen]
pub fn import_musicxml_composition(bytes: &[u8], name: &str) -> Result<JsValue, JsError> {
    to_js(&piano_core::import_musicxml_composition(bytes, name)?)
}

/// Gộp 3 chiều theo id: trả về `{ merged: Composition, conflict: boolean }`.
#[wasm_bindgen]
pub fn merge3(base: JsValue, local: JsValue, remote: JsValue) -> Result<JsValue, JsError> {
    let (base, local, remote) = (composition(base)?, composition(local)?, composition(remote)?);
    to_js(&piano_core::merge3(&base, &local, &remote))
}

fn to_js<T: Serialize>(value: &T) -> Result<JsValue, JsError> {
    // json_compatible: Option::None → null, Vec → mảng, struct → object thường.
    Ok(value.serialize(&serde_wasm_bindgen::Serializer::json_compatible())?)
}

/// Chỉ cần `notes` của `Song` (các trường khác bị bỏ qua).
#[derive(Deserialize)]
struct SongNotes {
    notes: Vec<piano_core::SongNote>,
}

/// Bộ chấm điểm luyện tập (xem `piano_core::practice` và web/src/core/practice.ts).
/// Dùng qua lớp bọc `web/src/core/practiceMatcher.ts`; nhớ gọi `free()`.
#[wasm_bindgen]
pub struct PracticeMatcher {
    inner: piano_core::Matcher,
}

#[wasm_bindgen]
impl PracticeMatcher {
    /// `song`: object `Song`; `opts`: `PracticeOptions` ({ hands: { L, R }, wait, rate }).
    #[wasm_bindgen(constructor)]
    pub fn new(song: JsValue, opts: JsValue) -> Result<PracticeMatcher, JsError> {
        let song: SongNotes = serde_wasm_bindgen::from_value(song)
            .map_err(|e| JsError::new(&format!("Bài nhạc không hợp lệ: {e}")))?;
        let opts: piano_core::PracticeOptions = serde_wasm_bindgen::from_value(opts)
            .map_err(|e| JsError::new(&format!("Tuỳ chọn luyện tập không hợp lệ: {e}")))?;
        Ok(Self {
            inner: piano_core::Matcher::new(&song.notes, opts),
        })
    }

    pub fn reset(&mut self, time: f64, clear_stats: bool) {
        self.inner.reset(time, clear_stats);
    }

    /// `Partial<PracticeOptions>`.
    #[wasm_bindgen(js_name = setOptions)]
    pub fn set_options(&mut self, opts: JsValue) -> Result<(), JsError> {
        let patch: piano_core::practice::OptionsPatch = serde_wasm_bindgen::from_value(opts)
            .map_err(|e| JsError::new(&format!("Tuỳ chọn luyện tập không hợp lệ: {e}")))?;
        self.inner.set_options(patch);
        Ok(())
    }

    /// Trả về `NoteResult`.
    #[wasm_bindgen(js_name = noteOn)]
    pub fn note_on(&mut self, midi: u8, time: f64) -> Result<JsValue, JsError> {
        to_js(&self.inner.note_on(midi, time))
    }

    /// Trả về `NoteResult[]` (các note miss).
    pub fn advance(&mut self, time: f64) -> Result<JsValue, JsError> {
        to_js(&self.inner.advance(time))
    }

    /// Trả về `NoteGroup | null`.
    #[wasm_bindgen(js_name = currentGroup)]
    pub fn current_group(&mut self, time: f64) -> Result<JsValue, JsError> {
        match self.inner.current_group(time) {
            Some(group) => to_js(group),
            None => Ok(JsValue::NULL),
        }
    }

    /// Trả về `PracticeStats`.
    pub fn stats(&self) -> Result<JsValue, JsError> {
        to_js(self.inner.stats())
    }
}

/// Bộ nghe tiếng đàn qua micro (xem piano-core/src/listen). Mỗi lần `push` trả về mảng sự kiện
/// `{ kind: 'on' | 'off', midi, velocity, time, strength, expected }`.
#[wasm_bindgen]
pub struct NoteListener {
    inner: piano_core::listen::Listener,
}

#[wasm_bindgen]
impl NoteListener {
    #[wasm_bindgen(constructor)]
    pub fn new(sample_rate: f32) -> NoteListener {
        NoteListener { inner: piano_core::listen::Listener::new(sample_rate) }
    }

    /// `time`: thời điểm (giây, đồng hồ của nơi gọi) của mẫu đầu tiên.
    pub fn push(&mut self, samples: &[f32], time: f64) -> Result<JsValue, JsError> {
        let events = self.inner.push(samples, time);
        to_js(&events)
    }

    pub fn set_expected(&mut self, midis: &[u8]) {
        self.inner.set_expected(midis);
    }

    pub fn set_suppressed(&mut self, midis: &[u8]) {
        self.inner.set_suppressed(midis);
    }

    pub fn set_sensitivity(&mut self, s: f32) {
        self.inner.set_sensitivity(s);
    }

    pub fn level_db(&self) -> f32 {
        self.inner.level_db()
    }

    pub fn gain(&self) -> f32 {
        self.inner.gain()
    }

    pub fn a4(&self) -> f32 {
        self.inner.a4()
    }

    pub fn set_a4(&mut self, a4: f32) {
        self.inner.set_a4(a4);
    }

    pub fn reset(&mut self) {
        self.inner.reset();
    }
}
