//! Server cho bản web: OMR (PDF/ảnh → MusicXML bằng Audiveris) + tài khoản / bài sáng tác / chia sẻ / tiến độ học.
//!
//!     cargo run -p piem-server --release        (hoặc `npm run server`)
//!
//! API OMR (JSON lỗi: `{ "error": "…" }`, tiếng Việt):
//! - `POST   /api/omr`             multipart, trường `file` (PDF/PNG/JPEG/TIFF, ≤ 30 MB) → `{ jobId }`; khi áp gói
//!   (`PIEM_CONTENT_OPEN` tắt): cần đăng nhập (401 `code: "sign_in_required"`), chỉ Pro / dùng thử (Free: 403
//!   `code: "pro_required"`), Pro 200 trang / tháng (403 `code: "omr_quota"`), 202 thêm `pages`, `omrPagesUsed`, `omrPagesLimit` — xem `jobs.rs`, `account/quota.rs`
//! - `GET    /api/omr/{id}`        → `OmrProgress` (`{stage, message, fraction?, elapsed}`) + `error?`, `name?`, `cached?`
//! - `GET    /api/omr/{id}/result` → byte .mxl (`application/vnd.recordare.musicxml`), header `X-Omr-Cached`,
//!   `X-Omr-Name` (percent-encoded), `X-Omr-Elapsed`; 409 nếu chưa xong
//! - `DELETE /api/omr/{id}`        huỷ (giết Audiveris nếu đang chạy) → 204
//! - `GET    /api/omr/health`      → `{ ok, reason?, engine?, queued, running }`
//!
//! Một Audiveris tại một thời điểm (hàng đợi FIFO); job xong hết hạn sau `PIEM_OMR_TTL_MIN` phút.
//! Không có Audiveris: server vẫn chạy, các endpoint OMR báo lỗi rõ ràng (503 / `ok: false`).
//!
//! API tài khoản / bài / chia sẻ: xem `account/mod.rs` và README.
//!
//! Biến môi trường: `PIEM_ADDR` (hoặc `PIEM_OMR_ADDR`, mặc định `127.0.0.1:8787`), `PIEM_OMR_CACHE` (thư mục cache .mxl),
//! `PIEM_OMR_WORK` (thư mục tạm), `PIEM_OMR_TTL_MIN` (mặc định 15), `AUDIVERIS` (đường dẫn Audiveris), cùng các biến
//! `PIEM_DB`, `PIEM_PUBLIC_URL`, `PIEM_SMTP_*`, `PIEM_GOOGLE_CLIENT_ID`, `PIEM_ALLOWED_ORIGINS`, `PIEM_TRUST_PROXY`, `PIEM_DEV`.

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use piem_server::account::{self, AccountState};
use piem_server::jobs::AppState;

fn env_path(name: &str, default: &str) -> PathBuf {
    std::env::var_os(name).map(PathBuf::from).unwrap_or_else(|| std::env::temp_dir().join(default))
}

/// Lệnh admin `piem-server grant <email> <pro|free> [số ngày]`: cấp / thu hồi gói Pro (DB theo `PIEM_DB`).
async fn grant_command(args: &[String]) -> ! {
    let (Some(email), Some(plan)) = (args.first(), args.get(1)) else {
        eprintln!("cách dùng: piem-server grant <email> <pro|free> [số ngày]");
        std::process::exit(2)
    };
    let days = match args.get(2).map(|d| d.parse::<i64>()) {
        None => None,
        Some(Ok(d)) if d > 0 => Some(d),
        _ => {
            eprintln!("số ngày phải là số nguyên dương");
            std::process::exit(2)
        }
    };
    let path = account::db_path_from_env();
    let db = account::Db::open(&path).unwrap_or_else(|e| {
        eprintln!("Không mở được DB {}: {e}", path.display());
        std::process::exit(1)
    });
    let (email, plan) = (email.clone(), plan.clone());
    let now = piem_server::account::now_ms();
    let res = db.call(move |c| Ok(account::license::grant(c, &email, &plan, days, now))).await;
    match res {
        Ok(Ok(msg)) => {
            println!("✓ {msg}");
            std::process::exit(0)
        }
        Ok(Err(e)) => eprintln!("✗ {e}"),
        Err(e) => eprintln!("✗ {}", e.message()),
    }
    std::process::exit(1)
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("grant") {
        grant_command(&args[1..]).await;
    }
    let addr: SocketAddr = std::env::var("PIEM_ADDR")
        .or_else(|_| std::env::var("PIEM_OMR_ADDR"))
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

    let accounts = AccountState::from_env().unwrap_or_else(|e| {
        eprintln!("{e}");
        std::process::exit(1)
    });
    accounts.clone().spawn_purge();
    accounts.clone().spawn_cms_sync();
    accounts.clone().spawn_order_expiry();
    account::notify::spawn_jobs(accounts.clone());

    // OMR dùng chung tài khoản / DB: đăng nhập + hạn mức trang theo gói (khi `PIEM_CONTENT_OPEN` tắt).
    let state = AppState::new(
        engine.map_err(|e| e.to_string()),
        omr::Cache::new(cache_dir),
        work_root,
        Duration::from_secs(ttl_min * 60),
        accounts.clone(),
    );
    state.clone().spawn_expiry();

    // AI soát bản nhận dạng: điểm gọi / khoá / mô hình chỉ ở máy chủ (ANTHROPIC_BASE_URL, ANTHROPIC_API_KEY hoặc
    // ANTHROPIC_AUTH_TOKEN, PIEM_AI_MODEL).
    let ai = piem_server::ai::AiConfig::from_env();
    match &ai.api_key {
        Some(_) => eprintln!("AI: {} qua {}", ai.model, ai.base_url),
        None => eprintln!("AI: tắt (chưa đặt ANTHROPIC_API_KEY)"),
    }
    let live = accounts.clone();
    let app = piem_server::omr_router(state.clone())
        .merge(piem_server::ai::router(piem_server::ai::AiState::new(ai, accounts.clone())))
        .merge(account::router(accounts));

    let listener = tokio::net::TcpListener::bind(addr).await.unwrap_or_else(|e| {
        eprintln!("Không mở được cổng {addr}: {e}");
        std::process::exit(1)
    });
    eprintln!("PiEm server: http://{addr}/api/omr/health");
    axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>())
        .with_graceful_shutdown(async move {
            let _ = tokio::signal::ctrl_c().await;
            // WebSocket dạy trực tiếp không tự kết thúc: đóng để graceful shutdown không chờ mãi.
            live.live.shutdown();
        })
        .await
        .expect("server lỗi");

    // Dừng Audiveris đang chạy trước khi thoát.
    state.cancel_all();
    tokio::time::sleep(Duration::from_millis(500)).await;
}
