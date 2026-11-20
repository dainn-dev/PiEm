//! In tóm tắt một bản nhạc (.mxl/.musicxml/.xml/.mid) sau khi piano-core đọc xong.
//! `cargo run -p piano-core --example score_info -- <file>...`

use piano_core::{Hand, Song};

fn main() {
    let paths: Vec<String> = std::env::args().skip(1).collect();
    if paths.is_empty() {
        eprintln!("Cách dùng: score_info <file>...");
        std::process::exit(2);
    }
    for path in paths {
        let bytes = std::fs::read(&path).expect("không đọc được file");
        let name = std::path::Path::new(&path)
            .file_stem()
            .map_or_else(String::new, |s| s.to_string_lossy().into_owned());
        let lower = path.to_lowercase();
        let song: Result<Song, String> = if lower.ends_with(".mid") || lower.ends_with(".midi") {
            piano_core::parse_midi(&bytes, &name).map_err(|e| e.to_string())
        } else {
            piano_core::parse_musicxml_bytes(&bytes, &name).map_err(|e| e.to_string())
        };
        println!("== {path}");
        let song = match song {
            Ok(s) => s,
            Err(e) => {
                println!("  lỗi: {e}");
                continue;
            }
        };
        let count = |h: Hand| song.notes.iter().filter(|n| n.hand == h).count();
        let fingers = song.notes.iter().filter(|n| n.finger.is_some()).count();
        println!(
            "  tên: {} | {:.1} s | {} note (R {}, L {}, có ngón {}) | phím {}..{} | pedal {}",
            song.name,
            song.duration,
            song.notes.len(),
            count(Hand::R),
            count(Hand::L),
            fingers,
            song.range.0,
            song.range.1,
            song.pedal.len()
        );
        for t in &song.tracks {
            println!(
                "  track {} \"{}\": {} note, tay {:?}",
                t.index, t.name, t.note_count, t.hand
            );
        }
        if let Some(ms) = &song.measures {
            let labels: Vec<&str> = ms.iter().map(|m| m.number.as_str()).collect();
            println!("  {} ô nhịp (thứ tự phát): {}", ms.len(), labels.join(" "));
            if let Some(m) = ms.first() {
                println!(
                    "  nhịp {}/{}, ô đầu {:.2}..{:.2} s",
                    m.beats, m.beat_type, m.start, m.end
                );
            }
        }
        for w in song.warnings.iter().flatten() {
            println!("  ! {:?} {:?}: {}", w.kind, w.score_index, w.message);
        }
    }
}
