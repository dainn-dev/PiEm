//! Dựng bản nhạc MusicXML từ file MIDI (như panel bản nhạc của app làm cho bài MIDI).
//!
//! `cargo run -p piano-core --example to_musicxml -- <bài.mid> [ra.musicxml]`
//! (không có đường dẫn ra thì in ra stdout).

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(input) = args.first() else {
        eprintln!("Cách dùng: to_musicxml <bài.mid> [ra.musicxml]");
        std::process::exit(2);
    };
    let bytes = std::fs::read(input).expect("không đọc được file MIDI");
    let name = std::path::Path::new(input)
        .file_stem()
        .map_or_else(|| "bai".into(), |s| s.to_string_lossy().into_owned());
    let song = piano_core::parse_midi(&bytes, &name).expect("file MIDI hỏng");
    let xml = piano_core::song_to_musicxml(&song);
    match args.get(1) {
        Some(out) => {
            std::fs::write(out, &xml).expect("không ghi được file");
            eprintln!(
                "Đã ghi {out}: {} ô nhịp, {} note",
                song.measures.as_ref().map_or(0, Vec::len),
                song.notes.len()
            );
        }
        None => print!("{xml}"),
    }
}
