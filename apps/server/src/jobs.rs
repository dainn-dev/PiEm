//! Hàng đợi job OMR và các handler HTTP.
//!
//! Hạn mức theo gói (chỉ khi áp gói, tức `PIEM_CONTENT_OPEN` tắt — xem `account::license::enforced`):
//! `POST /api/omr` cần đăng nhập (Bearer hoặc cookie `piem_session`, như API tài khoản) → thiếu / hết phiên: 401
//! `{ error, code: "sign_in_required" }`; gói Free → 403 `{ error, code: "pro_required" }`; Pro / dùng thử 200 trang
//! mỗi tháng → vượt: 403 `{ error, code: "omr_quota", pages, used, limit, remaining, resets }`. Thứ tự kiểm khi áp gói: đăng nhập → đọc file
//! → đếm trang + trừ lượt → Audiveris sẵn sàng / hàng đợi (lỗi ở bước sau thì hoàn lượt). Quy tắc trừ / hoàn lượt:
//! `account/quota.rs`. Lượt còn lại: `GET /api/license` (`omrPagesUsed`, `omrPagesLimit`, `omrPagesResets`) và trong
//! phản hồi 202 (`pages`, `omrPagesUsed`, `omrPagesLimit`).
//! Không áp gói: như trước — không cần đăng nhập, không đếm trang.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use axum::Json;
use axum::extract::{FromRef, Multipart, Path, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use omr::{Audiveris, Cache, CancelToken, InputKind, OmrError, Progress, RunOptions, Stage};
use serde::Serialize;
use serde_json::json;
use tokio::sync::Semaphore;

use crate::MAX_FILE_BYTES;
use crate::account::{AccountState, ApiError, AuthUser, license, quota};

/// Số job tối đa đang chờ (tránh bị dồn hàng vô hạn).
const MAX_QUEUED: usize = 20;
const MXL_MIME: &str = "application/vnd.recordare.musicxml";

enum Status {
    Queued,
    Running,
    Done { mxl: Arc<Vec<u8>>, cached: bool },
    Failed(String),
    Cancelled,
}

struct Job {
    seq: u64,
    name: String,
    created: Instant,
    finished: Option<Instant>,
    progress: Progress,
    status: Status,
    cancel: CancelToken,
    /// Đã trừ lượt OMR của tài khoản (bảng `omr_usage`, khoá theo id job) → có thể phải hoàn.
    billed: bool,
}

struct Inner {
    engine: Result<Arc<Audiveris>, String>,
    cache: Cache,
    work_root: PathBuf,
    ttl: Duration,
    jobs: Mutex<HashMap<String, Job>>,
    /// Một Audiveris một lúc; Semaphore của tokio phục vụ theo thứ tự FIFO.
    turn: Semaphore,
    seq: AtomicU64,
    /// Tài khoản / DB: xác thực người gửi và đếm hạn mức trang.
    accounts: AccountState,
}

#[derive(Clone)]
pub struct AppState(Arc<Inner>);

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

fn error(status: StatusCode, msg: impl Into<String>) -> Response {
    (status, Json(json!({ "error": msg.into() }))).into_response()
}

/// Cho extractor [`AuthUser`] chạy trên router OMR.
impl FromRef<AppState> for AccountState {
    fn from_ref(s: &AppState) -> Self {
        s.0.accounts.clone()
    }
}

impl AppState {
    pub fn new(engine: Result<Arc<Audiveris>, String>, cache: Cache, work_root: PathBuf, ttl: Duration, accounts: AccountState) -> Self {
        Self(Arc::new(Inner {
            engine,
            cache,
            work_root,
            ttl,
            jobs: Mutex::default(),
            turn: Semaphore::new(1),
            seq: AtomicU64::new(0),
            accounts,
        }))
    }

    /// Hoàn lượt OMR đã trừ cho job `id` (lỗi DB chỉ ghi log).
    async fn refund(&self, id: &str) {
        let job_id = id.to_string();
        if let Err(e) = self.0.accounts.db.call(move |c| Ok(quota::refund_omr(c, &job_id)?)).await {
            eprintln!("[{id}] hoàn lượt OMR lỗi: {}", e.message());
        }
    }

    /// Xoá job đã xong quá `ttl` (kết quả nằm trong RAM; file tạm đã xoá ngay khi chạy xong).
    pub fn spawn_expiry(self) {
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(30));
            loop {
                tick.tick().await;
                let ttl = self.0.ttl;
                lock(&self.0.jobs).retain(|_, j| j.finished.is_none_or(|f| f.elapsed() < ttl));
            }
        });
    }

    pub fn cancel_all(&self) {
        for job in lock(&self.0.jobs).values() {
            job.cancel.cancel();
        }
    }

    fn update(&self, id: &str, f: impl FnOnce(&mut Job)) {
        if let Some(job) = lock(&self.0.jobs).get_mut(id) {
            f(job);
        }
    }

    async fn run(self, id: String, bytes: Vec<u8>, name: String, cancel: CancelToken) {
        let Ok(_permit) = self.0.turn.acquire().await else { return };
        if cancel.is_cancelled() {
            return; // DELETE đã đánh dấu Cancelled
        }
        let Ok(engine) = self.0.engine.clone() else { return };
        self.update(&id, |j| {
            j.status = Status::Running;
            j.progress = Progress::new(Stage::Loading, "Đang khởi động Audiveris", Some(0.0), 0.0);
        });
        eprintln!("[{id}] bắt đầu: {name} ({} byte)", bytes.len());

        let me = self.clone();
        let job_id = id.clone();
        let opts = RunOptions { cancel, ..RunOptions::default() };
        let res = tokio::task::spawn_blocking(move || {
            let inner = &me.0;
            engine.transcribe_bytes(&bytes, &name, &inner.cache, &inner.work_root, &opts, &mut |p| {
                me.update(&job_id, |j| j.progress = p)
            })
        })
        .await;

        let res = res.unwrap_or_else(|e| Err(OmrError::Failed { status: None, log: format!("luồng nhận dạng lỗi: {e}") }));
        match &res {
            Ok(out) => eprintln!("[{id}] xong: {} byte, cached={}, {:.1} s", out.mxl.len(), out.cached, out.elapsed.as_secs_f64()),
            Err(e) => eprintln!("[{id}] lỗi: {e}"),
        }
        // Kết quả từ cache không tốn Audiveris → hoàn lượt.
        let billed = lock(&self.0.jobs).get(&id).is_some_and(|j| j.billed);
        if billed && res.as_ref().is_ok_and(|out| out.cached) {
            self.refund(&id).await;
        }
        self.update(&id, |j| {
            j.finished = Some(Instant::now());
            j.status = match res {
                Ok(out) => {
                    j.name = out.name;
                    Status::Done { mxl: Arc::new(out.mxl), cached: out.cached }
                }
                Err(OmrError::Cancelled) => Status::Cancelled,
                Err(e) => Status::Failed(e.to_string()),
            };
        });
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct JobView {
    #[serde(flatten)]
    progress: Progress,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    cached: Option<bool>,
}

pub async fn health(State(state): State<AppState>) -> Response {
    let (queued, running) = {
        let jobs = lock(&state.0.jobs);
        let queued = jobs.values().filter(|j| matches!(j.status, Status::Queued)).count();
        let running = jobs.values().filter(|j| matches!(j.status, Status::Running)).count();
        (queued, running)
    };
    let body = match &state.0.engine {
        Ok(a) => json!({ "ok": true, "engine": format!("Audiveris {} (server)", a.version()), "queued": queued, "running": running }),
        Err(e) => json!({ "ok": false, "reason": format!("Server OMR chưa sẵn sàng: {e}"), "queued": 0, "running": 0 }),
    };
    Json(body).into_response()
}

fn unavailable(e: &str) -> Response {
    error(StatusCode::SERVICE_UNAVAILABLE, format!("Server OMR chưa sẵn sàng: {e}"))
}

pub async fn create(State(state): State<AppState>, user: Result<AuthUser, ApiError>, mut multipart: Multipart) -> Response {
    let accounts = state.0.accounts.clone();
    let user = if license::enforced(&accounts) {
        match user {
            Ok(u) => Some(u),
            Err(e) if e.status == StatusCode::UNAUTHORIZED => {
                return ApiError::new(StatusCode::UNAUTHORIZED, "Hãy đăng nhập để nhận dạng bản nhạc trên máy chủ.")
                    .coded("sign_in_required")
                    .into_response();
            }
            Err(e) => return e.into_response(), // 429 / 403 (nguồn gửi không được phép)
        }
    } else {
        // Không áp gói: như trước, báo ngay khi chưa có Audiveris (khỏi nhận file).
        if let Err(e) = &state.0.engine {
            return unavailable(e);
        }
        None
    };
    let mut file: Option<(String, Vec<u8>)> = None;
    loop {
        match multipart.next_field().await {
            Ok(Some(field)) if field.name() == Some("file") => {
                let name = field.file_name().unwrap_or("ban-nhac.pdf").to_string();
                match field.bytes().await {
                    Ok(b) => file = Some((name, b.to_vec())),
                    Err(e) if e.status() == StatusCode::PAYLOAD_TOO_LARGE => return too_large(),
                    Err(e) => return error(e.status(), format!("Không đọc được file gửi lên: {}", e.body_text())),
                }
            }
            Ok(Some(_)) => {} // bỏ qua trường khác
            Ok(None) => break,
            Err(e) if e.status() == StatusCode::PAYLOAD_TOO_LARGE => return too_large(),
            Err(e) => return error(e.status(), format!("Dữ liệu multipart lỗi: {}", e.body_text())),
        }
    }
    let Some((name, bytes)) = file else {
        return error(StatusCode::BAD_REQUEST, "Thiếu trường \"file\"");
    };
    if bytes.len() > MAX_FILE_BYTES {
        return too_large();
    }
    let Some(kind) = InputKind::sniff(&bytes) else {
        return error(StatusCode::UNSUPPORTED_MEDIA_TYPE, OmrError::UnsupportedInput.to_string());
    };

    let id = uuid::Uuid::new_v4().simple().to_string();
    // Áp gói: đếm trang + trừ lượt trước khi kiểm Audiveris, để báo hết lượt rõ ràng (và test được không cần Audiveris).
    let (bytes, usage) = match &user {
        None => (bytes, None),
        Some(user) => {
            let counted = tokio::task::spawn_blocking(move || {
                let pages = quota::count_pages(kind, &bytes);
                (bytes, pages)
            })
            .await;
            let (bytes, pages) = match counted {
                Ok(v) => v,
                Err(e) => return ApiError::internal(format!("luồng đếm trang lỗi: {e}")).into_response(),
            };
            let (uid, job_id, now) = (user.id.clone(), id.clone(), accounts.now());
            match accounts.db.call(move |c| quota::reserve_omr(c, &uid, &job_id, pages, now)).await {
                Ok(q) => {
                    eprintln!("[{id}] {pages} trang, tài khoản {} đã dùng {}/{}", user.id, q.used, q.limit);
                    (bytes, Some((pages, q)))
                }
                Err(e) => return e.into_response(),
            }
        }
    };
    let billed = usage.is_some();
    if let Err(e) = &state.0.engine {
        if billed {
            state.refund(&id).await;
        }
        return unavailable(e);
    }

    let cancel = CancelToken::new();
    let busy = {
        let mut jobs = lock(&state.0.jobs);
        let busy = jobs.values().filter(|j| matches!(j.status, Status::Queued)).count() >= MAX_QUEUED;
        if !busy {
            jobs.insert(
                id.clone(),
                Job {
                    seq: state.0.seq.fetch_add(1, Ordering::Relaxed),
                    name: omr::mxl_name(&name),
                    created: Instant::now(),
                    finished: None,
                    progress: Progress::new(Stage::Queued, "Đang chờ", None, 0.0),
                    status: Status::Queued,
                    cancel: cancel.clone(),
                    billed,
                },
            );
        }
        busy
    };
    if busy {
        if billed {
            state.refund(&id).await;
        }
        return error(StatusCode::SERVICE_UNAVAILABLE, "Server OMR đang bận, thử lại sau ít phút");
    }
    tokio::spawn(state.clone().run(id.clone(), bytes, name, cancel));
    let body = match usage {
        Some((pages, q)) => json!({ "jobId": id, "pages": pages, "omrPagesUsed": q.used, "omrPagesLimit": q.limit }),
        None => json!({ "jobId": id }),
    };
    (StatusCode::ACCEPTED, Json(body)).into_response()
}

fn too_large() -> Response {
    error(StatusCode::PAYLOAD_TOO_LARGE, format!("File quá lớn (tối đa {} MB)", MAX_FILE_BYTES / 1024 / 1024))
}

fn not_found() -> Response {
    error(StatusCode::NOT_FOUND, "Không tìm thấy việc nhận dạng (có thể đã hết hạn)")
}

pub async fn status(State(state): State<AppState>, Path(id): Path<String>) -> Response {
    let jobs = lock(&state.0.jobs);
    let Some(job) = jobs.get(&id) else { return not_found() };
    let elapsed = job.finished.unwrap_or_else(Instant::now).duration_since(job.created).as_secs_f64();
    let mut progress = job.progress.clone();
    progress.elapsed = elapsed;
    let (error, cached) = match &job.status {
        Status::Queued => {
            let ahead = jobs
                .values()
                .filter(|j| matches!(j.status, Status::Running) || (matches!(j.status, Status::Queued) && j.seq < job.seq))
                .count();
            progress.message = if ahead == 0 { "Đang chờ".into() } else { format!("Đang chờ ({ahead} bản nhạc phía trước)") };
            (None, None)
        }
        Status::Running => (None, None),
        Status::Done { cached, .. } => (None, Some(*cached)),
        Status::Failed(e) => (Some(e.clone()), None),
        Status::Cancelled => (Some("Đã huỷ".to_string()), None),
    };
    Json(JobView { progress, error, name: job.name.clone(), cached }).into_response()
}

pub async fn result(State(state): State<AppState>, Path(id): Path<String>) -> Response {
    let (mxl, cached, name, elapsed) = {
        let jobs = lock(&state.0.jobs);
        let Some(job) = jobs.get(&id) else { return not_found() };
        match &job.status {
            Status::Done { mxl, cached } => {
                let elapsed = job.finished.unwrap_or_else(Instant::now).duration_since(job.created).as_secs_f64();
                (mxl.clone(), *cached, job.name.clone(), elapsed)
            }
            Status::Failed(e) => return error(StatusCode::CONFLICT, e.clone()),
            Status::Cancelled => return error(StatusCode::CONFLICT, "Đã huỷ"),
            _ => return error(StatusCode::CONFLICT, "Chưa nhận dạng xong"),
        }
    };
    let mut headers = HeaderMap::new();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(MXL_MIME));
    let ascii: String = name.chars().map(|c| if c.is_ascii_graphic() && c != '"' && c != '\\' || c == ' ' { c } else { '_' }).collect();
    let disposition = format!("attachment; filename=\"{ascii}\"; filename*=UTF-8''{}", percent_encode(&name));
    if let Ok(v) = HeaderValue::from_str(&disposition) {
        headers.insert(header::CONTENT_DISPOSITION, v);
    }
    if let Ok(v) = HeaderValue::from_str(&percent_encode(&name)) {
        headers.insert("x-omr-name", v);
    }
    headers.insert("x-omr-cached", HeaderValue::from_static(if cached { "true" } else { "false" }));
    if let Ok(v) = HeaderValue::from_str(&format!("{elapsed:.3}")) {
        headers.insert("x-omr-elapsed", v);
    }
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    (headers, mxl.as_ref().clone()).into_response()
}

pub async fn cancel(State(state): State<AppState>, Path(id): Path<String>) -> Response {
    let refund = {
        let mut jobs = lock(&state.0.jobs);
        let Some(job) = jobs.get_mut(&id) else { return not_found() };
        job.cancel.cancel();
        if matches!(job.status, Status::Queued) {
            // Chưa chạy: đánh dấu luôn (job đang chạy thì luồng chạy tự đánh dấu khi Audiveris đã bị giết).
            job.status = Status::Cancelled;
            job.finished = Some(Instant::now());
            job.billed // chưa tốn Audiveris → hoàn lượt
        } else {
            false
        }
    };
    if refund {
        state.refund(&id).await;
    }
    StatusCode::NO_CONTENT.into_response()
}

/// Như `encodeURIComponent` (đủ cho tên file trong header).
fn percent_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn percent_encode_matches_encode_uri_component() {
        assert_eq!(percent_encode("Bài hát.mxl"), "B%C3%A0i%20h%C3%A1t.mxl");
        assert_eq!(percent_encode("a(b)_c-d.mxl"), "a(b)_c-d.mxl");
    }
}
