//! Thử nghiệm Phase 0: chạy Audiveris trên cả thư mục PDF và in bảng thống kê.
//!
//!     cargo run -p omr --bin omr-spike --release -- <thư-mục-pdf> [thư-mục-kết-quả]
//!
//! Sau đó mở từng file .mxl bằng MuseScore để so với PDF gốc và ghi lại số lỗi.

use std::path::PathBuf;

use omr::{Audiveris, read_musicxml, score_stats};

fn main() {
    let mut args = std::env::args().skip(1);
    let Some(input_dir) = args.next().map(PathBuf::from) else {
        eprintln!("cách dùng: omr-spike <thư-mục-pdf> [thư-mục-kết-quả]");
        std::process::exit(2);
    };
    let out_dir = args.next().map(PathBuf::from).unwrap_or_else(|| input_dir.join("omr-out"));

    let audiveris = match Audiveris::locate() {
        Ok(a) => a,
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(1);
        }
    };
    println!("Audiveris: {}", audiveris.exe().display());

    let mut pdfs: Vec<PathBuf> = std::fs::read_dir(&input_dir)
        .expect("không đọc được thư mục")
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|x| x.eq_ignore_ascii_case("pdf")))
        .collect();
    pdfs.sort();

    println!("\n{:<36} {:>7} {:>6} {:>6} {:>6} {:>6} {:>6}  kết quả", "file", "giây", "ô nhịp", "note", "hợp âm", "khuông", "ngón");
    for pdf in &pdfs {
        let name = pdf.file_name().unwrap_or_default().to_string_lossy();
        let work = out_dir.join(pdf.file_stem().unwrap_or_default());
        match audiveris.transcribe(pdf, &work) {
            Ok(t) => {
                let stats = read_musicxml(&t.mxl).and_then(|xml| score_stats(&xml));
                match stats {
                    Ok(s) => {
                        let warn = if s.measures_consistent() {
                            String::new()
                        } else {
                            format!("  ⚠ ô nhịp lệch giữa các part {:?}", s.measures_per_part)
                        };
                        println!(
                            "{:<36} {:>7.1} {:>6} {:>6} {:>6} {:>6} {:>6}  {}{}",
                            name,
                            t.elapsed.as_secs_f32(),
                            s.measures(),
                            s.notes,
                            s.chords,
                            s.staves_max,
                            s.fingerings,
                            t.mxl.display(),
                            warn
                        )
                    }
                    Err(e) => println!("{name:<36} {:>7.1}  đọc MusicXML lỗi: {e}", t.elapsed.as_secs_f32()),
                }
            }
            Err(e) => println!("{name:<36}  LỖI: {e}"),
        }
    }
}
