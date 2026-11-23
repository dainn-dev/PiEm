//! Cập nhật phần mềm (tauri-plugin-updater).
//!
//! Luồng: `update_check` hỏi máy chủ (file `latest.json`, xem `scripts/release.mjs`) → nếu có bản mới hơn,
//! giữ `Update` trong state → `update_download` tải gói cài (plugin kiểm chữ ký bằng khoá công khai trong
//! `tauri.conf.json`, kèm đúng số phiên bản — `requireSignedVersion`) và phát sự kiện `update:progress`
//! → `update_install` chạy trình cài; trên Windows trình cài tự đóng app rồi mở lại bản mới.
//!
//! Máy chủ: `plugins.updater.endpoints` trong `tauri.conf.json`; biến môi trường `PIEM_UPDATE_ENDPOINT`
//! thay thế lúc chạy (dùng để thử với máy chủ cục bộ — bản debug cho phép http, bản release bắt buộc https).
//!
//! Bản Microsoft Store (gói MSIX, `scripts/msix.mjs`): Store tự cập nhật app và cấm app tự cài bản khác →
//! `update_config` báo `store: true, configured: false`, `update_check` từ chối.

use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State, Url};
use tauri_plugin_updater::{Update, Updater, UpdaterExt};

const ENDPOINT_ENV: &str = "PIEM_UPDATE_ENDPOINT";
/// Chạy thử (test tự động): `update_install` không cài thật.
const DRY_RUN_ENV: &str = "PIEM_UPDATE_DRY_RUN";

#[derive(Default)]
pub struct UpdateState {
    pending: Mutex<Option<Update>>,
    downloaded: Mutex<Option<Vec<u8>>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    version: String,
    current_version: String,
    notes: Option<String>,
    date: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateConfig {
    /// Đã có máy chủ cập nhật (trong cấu hình hoặc qua biến môi trường).
    configured: bool,
    /// Máy chủ lấy từ biến môi trường (thử nghiệm).
    from_env: bool,
    /// Đang chạy từ gói MSIX (Microsoft Store): cập nhật do Store lo, tắt tự cập nhật.
    store: bool,
    current_version: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    downloaded: u64,
    total: Option<u64>,
}

/// App có danh tính gói (cài từ MSIX / Microsoft Store)? `GetCurrentPackageFullName` trả
/// APPMODEL_ERROR_NO_PACKAGE (15700) khi chạy như exe thường (bản NSIS).
#[cfg(windows)]
pub fn is_store_package() -> bool {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetCurrentPackageFullName(len: *mut u32, name: *mut u16) -> i32;
    }
    const APPMODEL_ERROR_NO_PACKAGE: i32 = 15700;
    let mut len: u32 = 0;
    // SAFETY: hỏi độ dài với bộ đệm rỗng (len = 0, name = null) là cách gọi được tài liệu cho phép.
    let rc = unsafe { GetCurrentPackageFullName(&mut len, std::ptr::null_mut()) };
    rc != APPMODEL_ERROR_NO_PACKAGE
}

#[cfg(not(windows))]
pub fn is_store_package() -> bool {
    false
}

const STORE_MSG: &str = "Bản Microsoft Store được cập nhật qua Microsoft Store";

fn env_endpoint() -> Option<String> {
    std::env::var(ENDPOINT_ENV).ok().filter(|s| !s.trim().is_empty())
}

fn updater(app: &AppHandle) -> Result<Updater, String> {
    let mut builder = app.updater_builder().timeout(Duration::from_secs(30));
    if let Some(url) = env_endpoint() {
        let url = Url::parse(&url).map_err(|e| format!("{ENDPOINT_ENV} không hợp lệ: {e}"))?;
        builder = builder.endpoints(vec![url]).map_err(|e| e.to_string())?;
    }
    builder.build().map_err(describe)
}

/// Lỗi của plugin → câu tiếng Việt dễ hiểu.
fn describe(err: tauri_plugin_updater::Error) -> String {
    use tauri_plugin_updater::Error as E;
    match err {
        E::EmptyEndpoints => "Chưa cấu hình máy chủ cập nhật".into(),
        // Máy chủ trả 404 / không có latest.json (vd. repo chưa có bản phát hành nào).
        E::ReleaseNotFound => "Chưa có bản phát hành nào trên máy chủ cập nhật".into(),
        E::Reqwest(e) => format!("Không kết nối được máy chủ cập nhật: {e}"),
        E::Minisign(_) | E::Base64(_) | E::SignatureUtf8(_) => {
            "Chữ ký của bản cập nhật không hợp lệ — đã huỷ, không cài".into()
        }
        other => format!("Lỗi cập nhật: {other}"),
    }
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

#[tauri::command]
pub fn update_config(app: AppHandle) -> UpdateConfig {
    let from_env = env_endpoint().is_some();
    let store = is_store_package();
    let configured = !store
        && (from_env
            || app
            .config()
            .plugins
            .0
            .get("updater")
            .and_then(|u| u.get("endpoints"))
            .and_then(|e| e.as_array())
            .is_some_and(|a| !a.is_empty()));
    UpdateConfig { configured, from_env, store, current_version: app.package_info().version.to_string() }
}

#[tauri::command]
pub async fn update_check(app: AppHandle, state: State<'_, UpdateState>) -> Result<Option<UpdateInfo>, String> {
    if is_store_package() {
        return Err(STORE_MSG.into());
    }
    let update = updater(&app)?.check().await.map_err(describe)?;
    *lock(&state.downloaded) = None;
    let info = update.as_ref().map(|u| UpdateInfo {
        version: u.version.clone(),
        current_version: u.current_version.clone(),
        notes: u.body.clone().filter(|s| !s.trim().is_empty()),
        date: u.date.map(|d| d.to_string()),
    });
    *lock(&state.pending) = update;
    Ok(info)
}

/// Tải gói cài của bản đã tìm thấy; phát `update:progress` {downloaded, total}. Chữ ký được kiểm khi tải xong.
#[tauri::command]
pub async fn update_download(app: AppHandle, state: State<'_, UpdateState>) -> Result<(), String> {
    let update = lock(&state.pending).clone().ok_or("Chưa kiểm tra cập nhật")?;
    let mut downloaded: u64 = 0;
    let emitter = app.clone();
    let bytes = update
        .download(
            move |chunk, total| {
                downloaded += chunk as u64;
                let _ = emitter.emit("update:progress", Progress { downloaded, total });
            },
            || {},
        )
        .await
        .map_err(describe)?;
    *lock(&state.downloaded) = Some(bytes);
    Ok(())
}

/// Cài bản đã tải. Windows: trình cài đóng app và mở lại bản mới; nơi khác: khởi động lại app.
///
/// `PIEM_UPDATE_DRY_RUN=1` (test tự động): chỉ kiểm chữ ký rồi báo lỗi, KHÔNG chạy trình cài.
#[tauri::command]
pub fn update_install(app: AppHandle, state: State<'_, UpdateState>) -> Result<(), String> {
    if is_store_package() {
        return Err(STORE_MSG.into());
    }
    let update = lock(&state.pending).clone().ok_or("Chưa kiểm tra cập nhật")?;
    if std::env::var(DRY_RUN_ENV).is_ok_and(|v| v == "1") {
        let bytes = lock(&state.downloaded).clone().ok_or("Chưa tải bản cập nhật")?;
        update.verify(&bytes).map_err(describe)?;
        return Err(format!("{DRY_RUN_ENV}=1: chữ ký hợp lệ, bỏ qua bước cài (chạy thử)"));
    }
    let bytes = lock(&state.downloaded).take().ok_or("Chưa tải bản cập nhật")?;
    update.install(bytes).map_err(describe)?;
    app.restart();
}
