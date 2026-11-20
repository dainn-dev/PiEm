//! Kiểm tra end-to-end: nhận dạng mỗi file 2 lần qua cache; lần 2 phải lấy từ cache và gần như tức thì.
//!
//!     cargo run -p omr --example omr_cache --release -- <file.pdf>... [--cache <thư-mục>]
//!
//! Mặc định cache ở thư mục tạm mới (xoá trước khi chạy) để lần 1 chắc chắn chạy Audiveris.

use std::path::PathBuf;
use std::time::Instant;

use omr::{Audiveris, Cache, RunOptions};

fn main() {
    let mut files = Vec::new();
    let mut cache_dir = None;
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        if a == "--cache" {
            cache_dir = args.next().map(PathBuf::from);
        } else {
            files.push(PathBuf::from(a));
        }
    }
    if files.is_empty() {
        eprintln!("cách dùng: omr_cache <file.pdf>... [--cache <thư-mục>]");
        std::process::exit(2);
    }
    let fresh = cache_dir.is_none();
    let cache_dir = cache_dir.unwrap_or_else(|| std::env::temp_dir().join("piem-omr-example-cache"));
    if fresh {
        let _ = std::fs::remove_dir_all(&cache_dir);
    }
    let work = std::env::temp_dir().join("piem-omr-example-work");

    let audiveris = Audiveris::locate().unwrap_or_else(|e| {
        eprintln!("{e}");
        std::process::exit(1)
    });
    let t = Instant::now();
    println!("Audiveris {} ({}), đọc phiên bản mất {:.1} s", audiveris.version(), audiveris.exe().display(), t.elapsed().as_secs_f32());
    let cache = Cache::new(&cache_dir);

    let mut ok = true;
    for file in &files {
        let bytes = std::fs::read(file).expect("không đọc được file");
        let name = file.file_name().unwrap_or_default().to_string_lossy().to_string();
        for round in 1..=2 {
            let mut last_msg = String::new();
            let mut updates = 0;
            let res = audiveris.transcribe_bytes(&bytes, &name, &cache, &work, &RunOptions::default(), &mut |p| {
                updates += 1;
                if p.message != last_msg {
                    println!("  [{:>5.1}s] {:<11} {:>4.0}%  {}", p.elapsed, format!("{:?}", p.stage), p.fraction.unwrap_or(0.0) * 100.0, p.message);
                    last_msg = p.message.clone();
                }
            });
            match res {
                Ok(out) => {
                    println!(
                        "{name} lần {round}: {} byte → {}, cached={}, {:.2} s, {updates} cập nhật, khoá {}…",
                        out.mxl.len(),
                        out.name,
                        out.cached,
                        out.elapsed.as_secs_f64(),
                        &out.key[..12]
                    );
                    if round == 2 && (!out.cached || out.elapsed.as_secs_f64() > 2.0) {
                        println!("  ✗ lần 2 phải lấy từ cache và nhanh");
                        ok = false;
                    }
                    if !out.mxl.starts_with(b"PK") {
                        println!("  ✗ .mxl không phải zip");
                        ok = false;
                    }
                }
                Err(e) => {
                    println!("{name} lần {round}: LỖI {e}");
                    ok = false;
                }
            }
        }
    }
    println!("cache: {}", cache_dir.display());
    if !ok {
        std::process::exit(1);
    }
}
