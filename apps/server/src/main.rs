//! Server OMR cho bản web: nhận PDF/ảnh, chạy Audiveris (crate `omr`), trả MusicXML (.mxl).
//!
//!     cargo run -p piem-server --release        (hoặc `npm run server`)
//!
//! API (JSON lỗi: `{ "error": "…" }`, tiếng Việt):
//! - `POST   /api/omr`             multipart, trường `file` (PDF/PNG/JPEG/TIFF, ≤ 30 MB) → `{ jobId }`
//! - `GET    /api/omr/{id}`        → `OmrProgress` (`{stage, message, fraction?, elapsed}`) + `error?`, `name?`, `cached?`
//! - `GET    /api/omr/{id}/result` → byte .mxl (`application/vnd.recordare.musicxml`), header `X-Omr-Cached`,
//!   `X-Omr-Name` (percent-encoded), `X-Omr-Elapsed`; 409 nếu chưa xong
//! - `DELETE /api/omr/{id}`        huỷ (giết Audiveris nếu đang chạy) → 204
//! - `GET    /api/omr/health`      → `{ ok, reason?, engine?, queued, running }`
//!
//! Một Audiveris tại một thời điểm (hàng đợi FIFO); job xong hết hạn sau `PIEM_OMR_TTL_MIN` phút.
//!
//! Biến môi trường: `PIEM_OMR_ADDR` (mặc định `127.0.0.1:8787`), `PIEM_OMR_CACHE` (thư mục cache .mxl),
//! `PIEM_OMR_WORK` (thư mục tạm), `PIEM_OMR_TTL_MIN` (mặc định 15), `AUDIVERIS` (đường dẫn Audiveris).

mod jobs;

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use axum::extract::DefaultBodyLimit;
use axum::routing::{get, post};

use jobs::AppState;

/// Giới hạn kích thước file vào.
pub const MAX_FILE_BYTES: usize = 30 * 1024 * 1024;

fn env_path(name: &str, default: &str) -> PathBuf {
    std::env::var_os(name).map(PathBuf::from).unwrap_or_else(|| std::env::temp_dir().join(default))
}

#[tokio::main]
async fn main() {
    let addr: SocketAddr = std::env::var("PIEM_OMR_ADDR")
        .ok()
        .and_then(|a| a.parse().ok())
        .unwrap_or_else(|| SocketAddr::from(([127, 0, 0, 1], 8787)));
    let ttl_min: u64 = std::env::var("PIEM_OMR_TTL_MIN").ok().and_then(|v| v.parse().ok()).unwrap_or(15);
    let cache_dir = env_path("PIEM_OMR_CACHE", "piem-omr-cache");
    let work_root = env_path("PIEM_OMR_WORK", "piem-omr-server");
    // File tạm còn sót từ lần chạy trước (bị tắt ngang).
    let _ = std::fs::remove_dir_all(&work_root);

    // Đọc phiên bản Audiveris ngay (~1 s) để job đầu không phải chờ.
    let engine = tokio::task::spawn_blocking(|| {
        omr::Audiveris::locate().map(|a| {
            let _ = a.version();
            Arc::new(a)
        })
    })
    .await
    .expect("luồng tìm Audiveris lỗi");
    match &engine {
        Ok(a) => eprintln!("Audiveris {} — {}", a.version(), a.exe().display()),
        Err(e) => eprintln!("CẢNH BÁO: {e} (server vẫn chạy, /api/omr/health báo không dùng được)"),
    }
    eprintln!("cache: {}", cache_dir.display());

    let state = AppState::new(engine.map_err(|e| e.to_string()), omr::Cache::new(cache_dir), work_root, Duration::from_secs(ttl_min * 60));
    state.clone().spawn_expiry();

    let app = Router::new()
        .route("/api/omr", post(jobs::create))
        .route("/api/omr/health", get(jobs::health))
        .route("/api/omr/{id}", get(jobs::status).delete(jobs::cancel))
        .route("/api/omr/{id}/result", get(jobs::result))
        // Phần đầu multipart + tên file chiếm thêm vài KB.
        .layer(DefaultBodyLimit::max(MAX_FILE_BYTES + 64 * 1024))
        .with_state(state.clone());

    let listener = tokio::net::TcpListener::bind(addr).await.unwrap_or_else(|e| {
        eprintln!("Không mở được cổng {addr}: {e}");
        std::process::exit(1)
    });
    eprintln!("PiEm OMR server: http://{addr}/api/omr/health");
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .expect("server lỗi");

    // Dừng Audiveris đang chạy trước khi thoát.
    state.cancel_all();
    tokio::time::sleep(Duration::from_millis(500)).await;
}
