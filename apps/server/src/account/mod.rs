//! Tài khoản, bài sáng tác, chia sẻ, tiến độ học (E6–E7 của kế hoạch Sáng tác, xem PLAN.md).
//!
//! Lưu trong SQLite (`rusqlite`, bản đóng gói sẵn), migration khi khởi động. Mọi lỗi trả `{ "error": "…" }` (tiếng Việt);
//! lỗi về gói Free / Pro có thêm `code` máy đọc (xem `error.rs`).
//! Phiên: token ngẫu nhiên 256 bit (chỉ lưu SHA-256), gửi qua `Authorization: Bearer …` hoặc cookie `piem_session`
//! (HttpOnly, Secure, SameSite=Lax, Path=/api).
//!
//! | | |
//! |---|---|
//! | `GET  /api/auth/config` | `{ googleClientId, emailDelivery: 'resend'\|'smtp'\|'log', dev }` |
//! | `POST /api/auth/email` `{email}` | gửi mã 6 số + link (15 phút, 5 lần thử) → `{ ok, devCode? }` (devCode chỉ khi `PIEM_DEV=1`) |
//! | `POST /api/auth/email/verify` `{email, code}` | → `{ token, user, expires }` + cookie |
//! | `GET  /api/auth/email/link?token=` | link trong email → cookie + 303 về `PIEM_PUBLIC_URL/?login=ok` (`?login=expired` nếu hỏng) |
//! | `POST /api/auth/google` `{idToken}` | → `{ token, user, expires }` + cookie |
//! | `POST /api/auth/logout` | 204 |
//! | `GET /api/me` · `DELETE /api/me` | `User` · 204 (xoá tài khoản + mọi dữ liệu) |
//! | `GET /api/pieces?since=` | `{ pieces: PieceMeta[] }` |
//! | `GET /api/pieces/{id}` | `{ id, rev, data, title, modified, deleted, role }` |
//! | `PUT /api/pieces/{id}` `{baseRev, data}` | 200 `{ rev, modified }` · 409 `{ error, rev, data, deleted }` · người ghi gói Free → 403 `code: "pro_required"` |
//! | `DELETE /api/pieces/{id}` | xoá mềm (thùng rác 30 ngày) → 204 |
//! | `GET /api/pieces/{id}/history` · `/history/{rev}` | `{ history: [...] }` · `{ rev, modified, data }` |
//! | `POST/GET /api/pieces/{id}/shares` · `DELETE /api/shares/{code}` | chia sẻ bằng link; tạo link chỉ Pro / dùng thử → Free 403 `code: "pro_required"` (xem / tắt link vẫn được) |
//! | `GET /api/s/{code}` | công khai → `{ title, composer, data, allowDownload, mode, rev }` |
//! | `POST/GET /api/pieces/{id}/collaborators` · `DELETE …/collaborators/{email}` | mời sửa; mời mới chỉ Pro / dùng thử → Free 403 `code: "pro_required"` (xem / bỏ lời mời vẫn được) |
//! | `GET/PUT /api/progress` | tiến độ học, cùng cơ chế rev / 409 |
//! | `POST/GET /api/classes` · `PATCH/DELETE /api/classes/{id}` · `POST /api/classes/{id}/code` · `POST /api/classes/join` · `DELETE /api/classes/{id}/membership` · `GET /api/classes/{id}/members` · `DELETE …/members/{userId}` · `GET/POST /api/classes/{id}/assignments` · `DELETE …/assignments/{aid}` · `GET /api/me/assignments` | lớp học: giáo viên mở lớp (Pro / dùng thử → Free 403 `code: "pro_required"`), học trò vào bằng mã, bài giao, tóm tắt tiến độ học trò (xem `classes.rs`) |
//! | `GET /api/license` · `POST /api/license/trial` | gói Free / dùng thử / Pro + lượt OMR tháng này `omrPagesUsed` / `omrPagesLimit` / `omrPagesResets` (xem `license.rs`) |
//! | `POST /api/omr` (trong `jobs.rs`) | khi áp gói: cần đăng nhập (401 `code: "sign_in_required"`), hạn mức trang / tháng (403 `code: "omr_quota"`, xem `quota.rs`) |
//!
//! Mọi giới hạn Free / Pro chỉ áp khi `PIEM_CONTENT_OPEN` tắt ([`license::enforced`]). Sáng tác chỉ dành cho Pro: lưu bài,
//! tạo link, mời sửa → Free 403 `pro_required`; đọc / danh sách / lịch sử / xoá bài, `GET /api/me/export`, tiến độ học
//! (`/api/progress`) vẫn mở cho mọi gói.
//! | `GET /api/notifications` · `DELETE /api/notifications` (xoá hết) · `POST /api/notifications/read` · `DELETE /api/notifications/{id}` · `/api/admin/broadcasts…` · `GET/PUT /api/me/notification-prefs` | hộp thư, tin quản trị gửi từ CMS, cài đặt nhắc luyện tập / giữ chuỗi (xem `notify.rs`) |
//! | `GET/POST /api/classes/{id}/sessions` · `PUT/DELETE …/sessions/{sid}` · `GET /api/me/schedule` | lịch học của lớp (xem `schedule.rs`) |
//! | `GET /api/me/referral` | mã + link giới thiệu bạn bè, số người đã mời / đã mua (xem `referral.rs`) |
//! | `GET /api/content/catalog` · `GET /api/content/packs/{id}` · `PUT /api/content/publish` | nội dung học (xem `content.rs`) |

pub mod admin;
mod auth;
pub mod billing;
pub mod campaign;
mod classes;
pub mod content;
mod db;
pub mod devices;
mod error;
pub mod export;
pub mod auth_password;
pub mod cms_sync;
pub mod password;
mod google;
pub mod license;
mod limit;
pub mod live;
mod recaptcha;
mod mail;
pub mod mail_templates;
pub mod notify;
pub mod events;
pub mod schedule;
pub mod push;
mod pieces;
pub mod profile;
mod progress;
pub mod promo;
pub mod quota;
pub mod referral;
mod share;
pub mod token;
mod util;

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicI64, Ordering};
use std::time::Duration;

use axum::Router;
use axum::extract::DefaultBodyLimit;
use axum::http::{HeaderName, HeaderValue, Method, header};
use axum::routing::{delete, get, patch, post, put};
use tower_http::cors::{AllowOrigin, CorsLayer};

pub use auth::{AuthUser, parse_json};
pub(crate) use classes::new_id;
pub use db::Db;
pub use error::{ApiError, ApiResult};
pub use google::GoogleVerifier;
pub use limit::{Limits, Rate};
pub use mail::{Mailer, SmtpConfig};

/// Origin của app Tauri (desktop Windows/macOS/Linux, Android) — luôn được phép CORS.
pub const TAURI_ORIGINS: [&str; 3] = ["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"];

/// Cấu hình (đọc từ biến môi trường bằng [`Config::from_env`]).
#[derive(Clone, Debug)]
pub struct Config {
    /// Gốc trang web công khai, không có `/` cuối (vd `https://piano.example.com`): link trong email, link chia sẻ,
    /// trang chuyển về sau khi bấm link đăng nhập.
    pub public_url: String,
    /// `PIEM_DEV=1`: trả `devCode` khi xin mã, in mã / link ra log kể cả khi đã có SMTP.
    pub dev: bool,
    /// Origin được phép CORS (đã gồm origin của `public_url` và [`TAURI_ORIGINS`]).
    pub allowed_origins: Vec<String>,
    /// `PIEM_TRUST_PROXY=1`: lấy IP khách từ header `X-Real-IP` (nginx đặt) thay vì địa chỉ socket.
    pub trust_proxy: bool,
    pub limits: Limits,
    /// Phiên hết hạn sau N ngày không dùng (trượt).
    pub session_days: i64,
    pub max_piece_bytes: usize,
    pub max_pieces_per_user: i64,
    pub max_progress_bytes: usize,
    /// Giữ lịch sử phiên bản / thùng rác N ngày.
    pub history_days: i64,
    /// Số bản lịch sử giữ lại cho mỗi bài (bản mới nhất luôn được giữ).
    pub max_history_per_piece: i64,
    /// Tổng kích thước lịch sử của một bài (byte JSON trước khi nén); vượt thì bỏ bản cũ nhất.
    pub max_history_bytes_per_piece: i64,
    pub max_collaborators: i64,
    pub max_shares_per_piece: i64,
    /// Thư mục bản phát hành nội dung học (`release.json`).
    pub content_dir: PathBuf,
    /// Token để `PUT /api/content/publish` (None = tắt phát hành).
    pub content_token: Option<String>,
    /// `PIEM_CONTENT_OPEN=1`: phát mọi gói kể cả Pro mà không kiểm quyền (bản xem trước, trước khi mở bán).
    pub content_open: bool,
    /// Số ngày dùng thử Pro.
    pub trial_days: i64,
    /// Seed / khoá bí mật Ed25519 cho bản quyền.
    pub license_key: Option<String>,
    /// PayOS Merchant Credentials
    pub payos_client_id: Option<String>,
    pub payos_api_key: Option<String>,
    pub payos_checksum_key: Option<String>,
    /// Danh sách email quản trị viên (Admin).
    pub admin_emails: Vec<String>,
    /// `PIEM_ADMIN_TOKEN` (≥ 24 ký tự): token dịch vụ cho trang "PiEm · Quản trị" trong Strapi gọi `/api/admin/*`
    /// (Bearer + header `X-PiEm-Actor: <email người thao tác trong Strapi>`). None = chỉ admin đăng nhập.
    pub admin_token: Option<String>,
    /// Strapi nhận đồng bộ khách hàng / đơn hàng (`PIEM_CMS_URL`, vd `http://cms:1337`; xem `cms_sync.rs`).
    pub cms_url: Option<String>,
    /// Google reCAPTCHA v2 (`PIEM_RECAPTCHA_SITE_KEY` + `PIEM_RECAPTCHA_SECRET`; xem `recaptcha.rs`). Chỉ bật khi có cả hai.
    pub recaptcha_site_key: Option<String>,
    pub recaptcha_secret: Option<String>,
    /// VAPID ES256 private key dạng base64url không padding (Web Push).
    pub vapid_private_key: Option<String>,
    /// Subject VAPID, thường là `mailto:push@example.com`.
    pub vapid_subject: String,
    /// Tệp service-account Firebase dùng để lấy OAuth token gửi FCM HTTP v1.
    pub fcm_service_account: Option<PathBuf>,
}

impl Config {
    /// Cấu hình mặc định cho `public_url` (dùng trong test).
    pub fn new(public_url: &str) -> Self {
        let public_url = public_url.trim_end_matches('/').to_string();
        let mut allowed_origins: Vec<String> = TAURI_ORIGINS.iter().map(|s| s.to_string()).collect();
        if let Some(o) = origin_of(&public_url) {
            allowed_origins.push(o);
        }
        Self {
            public_url,
            dev: false,
            allowed_origins,
            trust_proxy: false,
            limits: Limits::default(),
            session_days: 180,
            max_piece_bytes: 5 * 1024 * 1024,
            max_pieces_per_user: 500,
            max_progress_bytes: 1024 * 1024,
            history_days: 30,
            max_history_per_piece: 100,
            max_history_bytes_per_piece: 32 * 1024 * 1024,
            max_collaborators: 20,
            max_shares_per_piece: 50,
            content_dir: PathBuf::from("content"),
            content_token: None,
            content_open: false,
            trial_days: 14,
            license_key: None,
            payos_client_id: None,
            payos_api_key: None,
            payos_checksum_key: None,
            admin_emails: Vec::new(),
            admin_token: None,
            cms_url: None,
            recaptcha_site_key: None,
            recaptcha_secret: None,
            vapid_private_key: None,
            vapid_subject: "mailto:push@piano.dainn.online".into(),
            fcm_service_account: None,
        }
    }

    /// `PIEM_PUBLIC_URL` (mặc định `http://localhost:5173`), `PIEM_DEV`, `PIEM_ALLOWED_ORIGINS` (phẩy ngăn cách),
    /// `PIEM_TRUST_PROXY`.
    pub fn from_env() -> Self {
        let public_url = env("PIEM_PUBLIC_URL").unwrap_or_else(|| "http://localhost:5173".into());
        let mut cfg = Self::new(&public_url);
        cfg.dev = env_flag("PIEM_DEV");
        cfg.content_open = env_flag("PIEM_CONTENT_OPEN");
        cfg.content_token = env("PIEM_CONTENT_TOKEN").filter(|t| t.len() >= 16);
        cfg.license_key = env("PIEM_LICENSE_KEY");
        cfg.payos_client_id = env("PIEM_PAYOS_CLIENT_ID");
        cfg.payos_api_key = env("PIEM_PAYOS_API_KEY");
        cfg.payos_checksum_key = env("PIEM_PAYOS_CHECKSUM_KEY");
        cfg.admin_token = env("PIEM_ADMIN_TOKEN").filter(|t| t.len() >= 24);
        cfg.cms_url = env("PIEM_CMS_URL");
        match (env("PIEM_RECAPTCHA_SITE_KEY"), env("PIEM_RECAPTCHA_SECRET")) {
            (Some(site), Some(secret)) => {
                cfg.recaptcha_site_key = Some(site);
                cfg.recaptcha_secret = Some(secret);
            }
            (None, None) => {}
            _ => eprintln!("CẢNH BÁO: cần cả PIEM_RECAPTCHA_SITE_KEY và PIEM_RECAPTCHA_SECRET — reCAPTCHA đang tắt"),
        }
        cfg.vapid_private_key = env("PIEM_VAPID_PRIVATE_KEY");
        if let Some(subject) = env("PIEM_VAPID_SUBJECT") {
            cfg.vapid_subject = subject;
        }
        cfg.fcm_service_account = env("PIEM_FCM_SERVICE_ACCOUNT").map(PathBuf::from);
        if let Some(list) = env("PIEM_ADMIN_EMAILS") {
            cfg.admin_emails = list.split(',').filter_map(util::normalize_email).collect();
        }
        if let Some(d) = env("PIEM_TRIAL_DAYS").and_then(|v| v.parse().ok()).filter(|d: &i64| *d > 0) {
            cfg.trial_days = d;
        }
        cfg.trust_proxy = env_flag("PIEM_TRUST_PROXY");
        if let Some(list) = env("PIEM_ALLOWED_ORIGINS") {
            for o in list.split(',').map(|s| s.trim().trim_end_matches('/')).filter(|s| !s.is_empty()) {
                if !cfg.allowed_origins.iter().any(|x| x == o) {
                    cfg.allowed_origins.push(o.to_string());
                }
            }
        }
        cfg
    }
}

/// `https://a.b/c` → `https://a.b`.
fn origin_of(url: &str) -> Option<String> {
    let (scheme, rest) = url.split_once("://")?;
    let host = rest.split('/').next()?;
    (!host.is_empty()).then(|| format!("{scheme}://{host}"))
}

fn env(name: &str) -> Option<String> {
    std::env::var(name).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

fn env_flag(name: &str) -> bool {
    env(name).is_some_and(|v| matches!(v.as_str(), "1" | "true" | "yes" | "on"))
}

/// Giờ hệ thống (ms từ epoch).
pub fn now_ms() -> i64 {
    util::system_ms()
}

/// Đường dẫn DB: `PIEM_DB`, mặc định `piem.db` cạnh file chạy.
pub fn db_path_from_env() -> PathBuf {
    if let Some(p) = env("PIEM_DB") {
        return PathBuf::from(p);
    }
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| PathBuf::from("."))
        .join("piem.db")
}

pub struct Inner {
    pub cfg: Config,
    pub db: Db,
    pub mailer: Mailer,
    pub google: GoogleVerifier,
    pub limiter: limit::Limiter,
    /// Nội dung học đã phát hành.
    pub content: content::ContentStore,
    /// Ký token bản quyền Ed25519 (L2).
    pub license_signer: token::LicenseSigner,
    /// Phòng dạy trực tiếp của các lớp (chỉ trong bộ nhớ).
    pub live: live::LiveHub,
    /// Lệch đồng hồ (ms) — chỉ test dùng ([`AccountState::advance_clock`]).
    clock_offset: AtomicI64,
}

#[derive(Clone)]
pub struct AccountState(pub Arc<Inner>);

impl std::ops::Deref for AccountState {
    type Target = Inner;
    fn deref(&self) -> &Inner {
        &self.0
    }
}

impl AccountState {
    pub fn new(cfg: Config, db: Db, mailer: Mailer, google: GoogleVerifier) -> Self {
        let content = content::ContentStore::load(&cfg.content_dir);
        let license_signer = token::LicenseSigner::new(cfg.license_key.as_deref());
        Self(Arc::new(Inner {
            cfg,
            db,
            mailer,
            google,
            limiter: limit::Limiter::default(),
            content,
            license_signer,
            live: live::LiveHub::default(),
            clock_offset: AtomicI64::new(0),
        }))
    }

    /// Dựng toàn bộ từ biến môi trường (xem README): DB, SMTP, Google.
    pub fn from_env() -> Result<Self, String> {
        let mut cfg = Config::from_env();
        let path = db_path_from_env();
        cfg.content_dir = env("PIEM_CONTENT_DIR").map(PathBuf::from).unwrap_or_else(|| path.parent().unwrap_or(Path::new(".")).join("content"));
        if cfg.content_open {
            eprintln!("CẢNH BÁO: PIEM_CONTENT_OPEN=1 — gói nội dung Pro được phát cho mọi người (bản xem trước)");
        }
        let db = Db::open(&path).map_err(|e| format!("Không mở được DB {}: {e}", path.display()))?;
        eprintln!("DB: {}", path.display());
        let mailer = Mailer::from_config(SmtpConfig::from_env())?;
        if !mailer.delivers() {
            eprintln!("CẢNH BÁO: chưa cấu hình Resend hoặc SMTP — mã đăng nhập chỉ được in ra log");
        }
        eprintln!("Email provider: {}", mailer.provider());
        let google = GoogleVerifier::new(env("PIEM_GOOGLE_CLIENT_ID"));
        eprintln!("reCAPTCHA: {}", if cfg.recaptcha_secret.is_some() { "bật" } else { "tắt" });
        if cfg.dev {
            eprintln!("CẢNH BÁO: PIEM_DEV=1 — mã đăng nhập được trả trong phản hồi; không dùng khi chạy công khai");
        }
        Ok(Self::new(cfg, db, mailer, google))
    }

    /// Giờ hiện tại (ms từ epoch).
    pub fn now(&self) -> i64 {
        util::system_ms() + self.clock_offset.load(Ordering::Relaxed)
    }

    /// Chỉ cho test: tua đồng hồ của server đi `ms` mili giây.
    pub fn advance_clock(&self, ms: i64) {
        self.clock_offset.fetch_add(ms, Ordering::Relaxed);
    }

    /// Dọn dữ liệu hết hạn: lịch sử > `history_days` (trừ bản hiện tại), bài trong thùng rác quá hạn, phiên / mã hết hạn.
    pub async fn purge(&self) -> Result<(), ApiError> {
        let now = self.now();
        let cutoff = now - self.cfg.history_days * 86_400_000;
        self.limiter.sweep();
        self.db
            .call(move |c| {
                c.execute(
                    "DELETE FROM piece_history WHERE modified < ?1
                       AND rev < (SELECT p.rev FROM pieces p WHERE p.id = piece_history.piece_id)",
                    [cutoff],
                )?;
                c.execute("DELETE FROM pieces WHERE deleted = 1 AND deleted_at < ?1", [cutoff])?;
                c.execute("DELETE FROM sessions WHERE expires < ?1", [now])?;
                c.execute("DELETE FROM login_codes WHERE expires < ?1", [now])?;
                notify::purge(c, now)?;
                Ok(())
            })
            .await
    }

    /// Dọn định kỳ mỗi giờ.
    pub fn spawn_purge(self) {
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs(3600));
            loop {
                tick.tick().await;
                if let Err(e) = self.purge().await {
                    eprintln!("dọn dữ liệu lỗi: {}", e.message());
                }
            }
        });
    }
}

/// Router của mọi endpoint tài khoản / bài / chia sẻ / tiến độ (CORS, giới hạn body, giới hạn tần suất theo IP).
/// CORS cho API dùng phiên đăng nhập (web khác origin khi dev, app Tauri). Dùng chung cho router AI (`crate::ai`).
pub fn cors_layer(cfg: &Config) -> CorsLayer {
    let origins: Vec<HeaderValue> = cfg.allowed_origins.iter().filter_map(|o| HeaderValue::from_str(o).ok()).collect();
    CorsLayer::new()
        .allow_origin(AllowOrigin::list(origins))
        .allow_methods([Method::GET, Method::POST, Method::PUT, Method::PATCH, Method::DELETE])
        // X-Device-Id: client gửi ở mọi request (giới hạn 3 thiết bị). Thiếu ở đây → WebView (app Tauri, khác origin)
        // chặn request sau preflight, app chỉ thấy "không kết nối được máy chủ".
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE, HeaderName::from_static("x-device-id")])
        .expose_headers([header::RETRY_AFTER])
        .allow_credentials(true)
        .max_age(Duration::from_secs(600))
}

/// Giới hạn tần suất theo IP như các API tài khoản (dùng cho router AI).
pub fn rate_limited(router: Router, state: AccountState) -> Router {
    router.layer(axum::middleware::from_fn_with_state(state, limit::ip_middleware))
}

pub fn router(state: AccountState) -> Router {
    let cors = cors_layer(&state.cfg);
    // Bài ≤ 5 MB nằm trong `{baseRev, data}` + khoảng trắng.
    let body_limit = state.cfg.max_piece_bytes + 512 * 1024;

    Router::new()
        .route("/api/auth/config", get(auth::config))
        .route("/api/auth/email", post(auth::request_email_code))
        .route("/api/auth/email/verify", post(auth::verify_email_code))
        .route("/api/auth/email/link", get(auth::email_link))
        .route("/api/auth/google", post(auth::google))
        .route("/api/auth/signup", post(auth_password::signup))
        .route("/api/auth/password", post(auth_password::password_login))
        .route("/api/auth/password/forgot", post(auth_password::forgot_password))
        .route("/api/auth/password/reset", post(auth_password::reset_password))
        .route("/api/auth/logout", post(auth::logout))
        .route("/api/me", get(auth::me).patch(profile::update).delete(auth::delete_me))
        .route("/api/me/sessions", get(devices::list).delete(devices::revoke_others))
        .route("/api/me/sessions/{id}", delete(devices::revoke))
        .route("/api/me/export", get(export::export))
        .route("/api/me/notification-prefs", get(notify::get_prefs).put(notify::put_prefs))
        .route("/api/push/vapid-public-key", get(push::vapid_public_key))
        .route("/api/push/web", put(push::register_web).delete(push::remove_web))
        .route("/api/push/fcm", put(push::register_fcm).delete(push::remove_fcm))
        .route("/api/me/password", axum::routing::put(auth_password::change_password))
        .route("/api/me/referral", get(referral::get))
        .route("/api/pieces", get(pieces::list))
        .route("/api/pieces/{id}", get(pieces::get).put(pieces::put).delete(pieces::delete))
        .route("/api/pieces/{id}/history", get(pieces::history))
        .route("/api/pieces/{id}/history/{rev}", get(pieces::history_rev))
        .route("/api/pieces/{id}/shares", get(share::list).post(share::create))
        .route("/api/shares/{code}", delete(share::remove))
        .route("/api/s/{code}", get(share::public))
        .route("/api/s/{code}/report", post(admin::submit_report))
        .route("/api/pieces/{id}/collaborators", get(share::list_collaborators).post(share::add_collaborator))
        .route("/api/pieces/{id}/collaborators/{email}", delete(share::remove_collaborator))
        .route("/api/progress", get(progress::get).put(progress::put))
        .route("/api/notifications", get(notify::list).delete(notify::remove_all))
        .route("/api/notifications/read", post(notify::read))
        .route("/api/notifications/{id}", delete(notify::remove))
        .route("/api/classes", get(classes::list).post(classes::create))
        .route("/api/classes/join", post(classes::join))
        .route("/api/classes/{id}", patch(classes::update).delete(classes::delete))
        .route("/api/classes/{id}/code", post(classes::regenerate_code))
        .route("/api/classes/{id}/membership", delete(classes::leave))
        .route("/api/classes/{id}/members", get(classes::members))
        .route("/api/classes/{id}/members/{user_id}", delete(classes::remove_member))
        .route("/api/classes/{id}/assignments", get(classes::list_assignments).post(classes::add_assignment))
        .route("/api/classes/{id}/assignments/{aid}", delete(classes::delete_assignment))
        .route("/api/classes/{id}/sessions", get(schedule::list).post(schedule::create))
        .route("/api/classes/{id}/sessions/{sid}", put(schedule::update).delete(schedule::remove))
        .route("/api/classes/{id}/live", get(live::status))
        .route("/api/classes/{id}/live/ticket", post(live::ticket))
        .route(
            "/api/classes/{id}/live/song",
            get(live::get_song).put(live::put_song).layer(DefaultBodyLimit::max(live::MAX_SONG_BYTES + 1024)),
        )
        .route("/api/live/ws", get(live::ws))
        .route("/api/me/schedule", get(schedule::my_schedule))
        .route("/api/me/assignments", get(classes::my_assignments))
        .route("/api/license", get(license::get))
        .route("/api/license/trial", post(license::trial))
        .route("/api/license/redeem", post(admin::redeem_promo))
        .route("/api/license/public-key", get(license::public_key))
        .route("/api/billing/plans", get(billing::plans))
        .route("/api/billing/quote", post(billing::quote))
        .route("/api/billing/checkout", post(billing::checkout))
        .route("/api/billing/orders", get(billing::list_orders))
        .route("/api/billing/orders/{orderCode}", get(billing::get_order))
        .route("/api/billing/webhook/payos", post(billing::payos_webhook))
        .route("/api/billing/mock-pay/{orderCode}", post(billing::mock_pay))
        .route("/api/admin/check", get(admin::check_admin))
        .route("/api/admin/stats", get(admin::get_stats))
        .route("/api/admin/users", get(admin::list_users))
        .route("/api/admin/grant", post(admin::admin_grant))
        .route("/api/admin/reports", get(admin::list_reports))
        .route("/api/admin/reports/{id}/dismiss", post(admin::dismiss_report))
        .route("/api/admin/shares/{code}", delete(admin::remove_shared_content))
        .route("/api/admin/logs", get(admin::list_logs))
        .route("/api/admin/orders/{orderCode}/refund", post(billing::admin_refund))
        .route("/api/admin/broadcasts", get(notify::admin_list).post(notify::admin_create))
        .route("/api/admin/broadcasts/audience-count", post(notify::admin_audience_count))
        .route("/api/admin/broadcasts/test", post(notify::admin_test))
        .route("/api/admin/broadcasts/{id}/cancel", post(notify::admin_cancel))
        .route("/api/campaigns/active", get(campaign::get_active_campaign))
        .route("/api/content/catalog", get(content::catalog))
        .route("/api/content/packs/{id}", get(content::pack))
        .route(
            "/api/content/publish",
            put(content::publish).layer(DefaultBodyLimit::max(content::MAX_RELEASE_BYTES + 1024)),
        )
        .layer(axum::middleware::from_fn_with_state(state.clone(), limit::ip_middleware))
        .layer(DefaultBodyLimit::max(body_limit))
        .layer(cors)
        .with_state(state)
}
