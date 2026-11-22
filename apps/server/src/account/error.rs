//! Lỗi API: luôn trả JSON `{ "error": "…" }` (+ trường thêm, vd 409 có `rev` / `data`).
//!
//! Lỗi về gói Free / Pro có thêm `code` (máy đọc, để app mở bảng Nâng cấp / đăng nhập thay vì chỉ hiện câu báo):
//! `pro_required` (403), `omr_quota` (403), `sign_in_required` (401). Lỗi cũ không có `code`.

use axum::Json;
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde_json::{Map, Value, json};

#[derive(Debug)]
pub struct ApiError {
    pub status: StatusCode,
    msg: String,
    extra: Option<Map<String, Value>>,
    retry_after: Option<u64>,
}

pub type ApiResult<T> = Result<T, ApiError>;

impl ApiError {
    pub fn new(status: StatusCode, msg: impl Into<String>) -> Self {
        Self { status, msg: msg.into(), extra: None, retry_after: None }
    }
    pub fn message(&self) -> &str {
        &self.msg
    }
    pub fn bad_request(msg: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, msg)
    }
    pub fn unauthorized() -> Self {
        Self::new(StatusCode::UNAUTHORIZED, "Chưa đăng nhập hoặc phiên đã hết hạn")
    }
    pub fn forbidden(msg: impl Into<String>) -> Self {
        Self::new(StatusCode::FORBIDDEN, msg)
    }
    pub fn not_found(msg: impl Into<String>) -> Self {
        Self::new(StatusCode::NOT_FOUND, msg)
    }
    pub fn too_large(msg: impl Into<String>) -> Self {
        Self::new(StatusCode::PAYLOAD_TOO_LARGE, msg)
    }
    pub fn too_many(retry_after: u64) -> Self {
        let mut e = Self::new(StatusCode::TOO_MANY_REQUESTS, "Thao tác quá nhanh, hãy thử lại sau ít phút");
        e.retry_after = Some(retry_after.max(1));
        e.extra = Some(Map::from_iter([("retryAfter".to_string(), json!(retry_after.max(1)))]));
        e
    }
    /// Lỗi nội bộ: ghi log chi tiết, trả câu chung.
    pub fn internal(detail: impl std::fmt::Display) -> Self {
        eprintln!("lỗi nội bộ: {detail}");
        Self::new(StatusCode::INTERNAL_SERVER_ERROR, "Máy chủ gặp lỗi, hãy thử lại sau")
    }
    /// Gắn mã lỗi máy đọc (`code`), vd `"omr_quota"`.
    pub fn coded(self, code: &str) -> Self {
        self.with("code", Value::String(code.to_string()))
    }
    /// Thêm trường vào thân lỗi (vd 409: `rev`, `data`).
    pub fn with(mut self, key: &str, value: Value) -> Self {
        self.extra.get_or_insert_with(Map::new).insert(key.to_string(), value);
        self
    }
}

impl From<rusqlite::Error> for ApiError {
    fn from(e: rusqlite::Error) -> Self {
        Self::internal(format!("SQLite: {e}"))
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let mut body = self.extra.unwrap_or_default();
        body.insert("error".into(), Value::String(self.msg));
        let mut res = (self.status, Json(Value::Object(body))).into_response();
        if let Some(s) = self.retry_after
            && let Ok(v) = HeaderValue::from_str(&s.to_string())
        {
            res.headers_mut().insert(header::RETRY_AFTER, v);
        }
        res
    }
}
