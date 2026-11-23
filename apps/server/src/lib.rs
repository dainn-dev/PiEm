//! Thư viện của `piem-server`: OMR (`jobs`) + tài khoản / bài sáng tác / chia sẻ / tiến độ học (`account`).
//! `main.rs` chỉ đọc biến môi trường, dựng hai router rồi gộp lại; test tích hợp (`tests/`) dựng router y như vậy
//! với DB tạm.

pub mod account;
pub mod ai;
pub mod jobs;

use axum::Router;
use axum::extract::DefaultBodyLimit;
use axum::routing::{get, post};

/// Giới hạn kích thước file vào (OMR).
pub const MAX_FILE_BYTES: usize = 30 * 1024 * 1024;

/// Router OMR (giữ nguyên API cũ: `/api/omr…`).
pub fn omr_router(state: jobs::AppState) -> Router {
    Router::new()
        .route("/api/omr", post(jobs::create))
        .route("/api/omr/health", get(jobs::health))
        .route("/api/omr/{id}", get(jobs::status).delete(jobs::cancel))
        .route("/api/omr/{id}/result", get(jobs::result))
        // Phần đầu multipart + tên file chiếm thêm vài KB.
        .layer(DefaultBodyLimit::max(MAX_FILE_BYTES + 64 * 1024))
        .with_state(state)
}
