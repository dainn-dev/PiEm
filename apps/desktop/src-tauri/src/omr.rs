//! OMR cho bản desktop: chạy Audiveris cục bộ (crate `omr`), cache trong app cache dir/omr.
//!
//! Lệnh (frontend gọi qua `invoke`, xem `web/src/platform/omrTauri.ts`):
//! - `omr_availability()` → `{ ok, reason?, engine? }` (lần đầu ~1 s để đọc phiên bản Audiveris).
//! - `omr_transcribe` — body thô (`InvokeBody::Raw`) là byte PDF/ảnh; header `x-omr-job` (id do frontend tạo)
//!   và `x-omr-name` (tên file, percent-encoded). Trả về byte thô (`ArrayBuffer`) dạng khung:
//!   `[u32 LE độ dài meta][meta JSON {name, cached, elapsed}][byte .mxl]`. Lỗi là chuỗi tiếng Việt;
//!   bị huỷ thì lỗi là [`CANCELLED`].
//! - `omr_cancel({ jobId })` → `bool` (true nếu job đang chạy/chờ).
//! - `omr_open_for_editing` — body thô là byte .mxl, header `x-omr-name`; ghi vào app data dir/MusicXML
//!   rồi mở bằng MuseScore (không có thì ứng dụng mặc định). Trả về đường dẫn file đã ghi.
//!
//! Sự kiện `omr:progress` — `{ jobId, progress: OmrProgress }`, ít nhất mỗi giây một lần khi đang chạy.
//! Chỉ chạy một Audiveris một lúc (tốn ~1 GB RAM); job sau ở trạng thái `queued`.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, TryLockError};
use std::time::Duration;

use ::omr::{Audiveris, Cache, CancelToken, OmrError, Progress, RunOptions, Stage};
use serde::Serialize;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, State};

pub const EVENT_PROGRESS: &str = "omr:progress";
/// Chuỗi lỗi khi job bị huỷ (frontend đổi thành `AbortError`).
pub const CANCELLED: &str = "cancelled";

#[derive(Default)]
pub struct OmrState {
    engine: Mutex<Option<Arc<Audiveris>>>,
    jobs: Mutex<HashMap<String, CancelToken>>,
    run_lock: Mutex<()>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

impl OmrState {
    /// Tìm Audiveris (nhớ lại khi đã thấy; chưa thấy thì lần sau tìm lại — người dùng có thể vừa cài).
    fn engine(&self) -> Result<Arc<Audiveris>, OmrError> {
        let mut guard = lock(&self.engine);
        if let Some(a) = guard.as_ref() {
            return Ok(a.clone());
        }
        let a = Arc::new(Audiveris::locate()?);
        *guard = Some(a.clone());
        Ok(a)
    }
}

#[derive(Serialize)]
pub struct Availability {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    engine: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ProgressEvent<'a> {
    job_id: &'a str,
    progress: &'a Progress,
}

#[derive(Serialize)]
struct ResultMeta<'a> {
    name: &'a str,
    cached: bool,
    elapsed: f64,
}

#[tauri::command]
pub async fn omr_availability(app: AppHandle) -> Availability {
    let res = tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<OmrState>();
        state.engine().map(|a| format!("Audiveris {} (máy này)", a.version()))
    })
    .await;
    match res {
        Ok(Ok(engine)) => Availability { ok: true, reason: None, engine: Some(engine) },
        Ok(Err(e)) => Availability { ok: false, reason: Some(e.to_string()), engine: None },
        Err(e) => Availability { ok: false, reason: Some(format!("Lỗi nội bộ: {e}")), engine: None },
    }
}

#[tauri::command]
pub async fn omr_transcribe(app: AppHandle, request: Request<'_>) -> Result<Response, String> {
    let job_id = header(&request, "x-omr-job").ok_or("thiếu header x-omr-job")?;
    let name = header(&request, "x-omr-name").map(|n| percent_decode(&n)).unwrap_or_default();
    let bytes = raw_body(&request)?;

    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<OmrState>();
        let token = lock(&state.jobs).entry(job_id.clone()).or_default().clone();
        let result = run_job(&app, &state, &job_id, &name, &bytes, &token);
        lock(&state.jobs).remove(&job_id);
        result
    })
    .await
    .map_err(|e| format!("Lỗi nội bộ: {e}"))?
}

fn run_job(
    app: &AppHandle,
    state: &OmrState,
    job_id: &str,
    name: &str,
    bytes: &[u8],
    token: &CancelToken,
) -> Result<Response, String> {
    let emit = |p: &Progress| {
        let _ = app.emit(EVENT_PROGRESS, ProgressEvent { job_id, progress: p });
    };
    let engine = state.engine().map_err(|e| e.to_string())?;
    let cache_dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("omr");
    let work_root = std::env::temp_dir().join("piem-omr");

    // Một Audiveris một lúc: chờ lượt (vẫn huỷ được khi đang chờ).
    let _turn = loop {
        match state.run_lock.try_lock() {
            Ok(g) => break g,
            Err(TryLockError::Poisoned(p)) => break p.into_inner(),
            Err(TryLockError::WouldBlock) => {
                if token.is_cancelled() {
                    return Err(CANCELLED.into());
                }
                emit(&Progress::new(Stage::Queued, "Đang chờ bản nhạc khác nhận dạng xong", None, 0.0));
                std::thread::sleep(Duration::from_millis(500));
            }
        }
    };

    let opts = RunOptions { cancel: token.clone(), ..RunOptions::default() };
    let out = engine
        .transcribe_bytes(bytes, name, &Cache::new(cache_dir), &work_root, &opts, &mut |p| emit(&p))
        .map_err(|e| match e {
            OmrError::Cancelled => CANCELLED.to_string(),
            e => e.to_string(),
        })?;

    let meta = serde_json::to_vec(&ResultMeta { name: &out.name, cached: out.cached, elapsed: out.elapsed.as_secs_f64() })
        .map_err(|e| e.to_string())?;
    let mut framed = Vec::with_capacity(4 + meta.len() + out.mxl.len());
    framed.extend_from_slice(&(meta.len() as u32).to_le_bytes());
    framed.extend_from_slice(&meta);
    framed.extend_from_slice(&out.mxl);
    Ok(Response::new(framed))
}

#[tauri::command]
pub fn omr_cancel(state: State<'_, OmrState>, job_id: String) -> bool {
    let mut jobs = lock(&state.jobs);
    let known = jobs.contains_key(&job_id);
    // Huỷ có thể tới trước khi `omr_transcribe` kịp đăng ký job: để sẵn token đã huỷ.
    jobs.entry(job_id).or_default().cancel();
    known
}

#[tauri::command]
pub async fn omr_open_for_editing(app: AppHandle, request: Request<'_>) -> Result<String, String> {
    let name = header(&request, "x-omr-name").map(|n| percent_decode(&n)).unwrap_or_default();
    let bytes = raw_body(&request)?;
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("MusicXML");
    tauri::async_runtime::spawn_blocking(move || {
        fs::create_dir_all(&dir).map_err(|e| format!("Không tạo được thư mục {}: {e}", dir.display()))?;
        let path = write_unique(&dir, &::omr::mxl_name(&name), &bytes)?;
        open_for_editing(&path)?;
        Ok(path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| format!("Lỗi nội bộ: {e}"))?
}

fn header(request: &Request<'_>, name: &str) -> Option<String> {
    request.headers().get(name).and_then(|v| v.to_str().ok()).map(str::to_string)
}

fn raw_body(request: &Request<'_>) -> Result<Vec<u8>, String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        // Phòng khi gọi bằng mảng số JSON (vd từ devtools).
        InvokeBody::Json(v) => serde_json::from_value::<Vec<u8>>(v.clone())
            .map_err(|_| "body phải là byte thô (Uint8Array)".to_string()),
    }
}

/// Giải mã `encodeURIComponent` (header HTTP chỉ chứa ASCII).
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%'
            && i + 2 < b.len()
            && let Ok(v) = u8::from_str_radix(std::str::from_utf8(&b[i + 1..i + 3]).unwrap_or("x"), 16)
        {
            out.push(v);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Ghi `name` vào `dir`; đã có file khác nội dung (có thể là bản người dùng đã sửa) thì thêm hậu tố `-2`, `-3`…
fn write_unique(dir: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let (stem, ext) = name.rsplit_once('.').unwrap_or((name, "mxl"));
    for n in 1..1000 {
        let file = if n == 1 { format!("{stem}.{ext}") } else { format!("{stem}-{n}.{ext}") };
        let path = dir.join(file);
        match fs::read(&path) {
            Ok(existing) if existing == bytes => return Ok(path),
            Ok(_) => continue,
            Err(_) => {
                fs::write(&path, bytes).map_err(|e| format!("Không ghi được {}: {e}", path.display()))?;
                return Ok(path);
            }
        }
    }
    Err("Quá nhiều file trùng tên".into())
}

fn open_for_editing(path: &Path) -> Result<(), String> {
    if let Some(ms) = find_musescore() {
        return Command::new(&ms)
            .arg(path)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Không mở được MuseScore ({}): {e}", ms.display()));
    }
    open_default(path)
}

/// Mở bằng ứng dụng mặc định của hệ điều hành.
fn open_default(path: &Path) -> Result<(), String> {
    #[cfg(windows)]
    let res = {
        use std::os::windows::process::CommandExt;
        // explorer.exe không diễn giải ký tự đặc biệt như cmd; đường dẫn Windows không chứa `"`.
        Command::new("explorer.exe").raw_arg(format!("\"{}\"", path.display())).spawn()
    };
    #[cfg(target_os = "macos")]
    let res = Command::new("open").arg(path).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let res = Command::new("xdg-open").arg(path).spawn();
    res.map(|_| ()).map_err(|e| format!("Không mở được {}: {e}", path.display()))
}

/// Tìm MuseScore: biến `MUSESCORE`, thư mục cài mặc định, rồi registry App Paths (Windows).
pub fn find_musescore() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(p) = std::env::var("MUSESCORE") {
        candidates.push(p.into());
    }
    #[cfg(windows)]
    {
        let mut bases: Vec<PathBuf> = ["ProgramW6432", "ProgramFiles", "ProgramFiles(x86)"]
            .iter()
            .filter_map(|v| std::env::var(v).ok().map(PathBuf::from))
            .collect();
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            bases.push(Path::new(&local).join("Programs"));
        }
        for base in &bases {
            for rel in [
                r"MuseScore 4\bin\MuseScore4.exe",
                r"MuseScore Studio 4\bin\MuseScore4.exe",
                r"MuseScore 3\bin\MuseScore3.exe",
            ] {
                candidates.push(base.join(rel));
            }
        }
        for exe in ["MuseScore4.exe", "MuseScore3.exe"] {
            for hive in ["HKLM", "HKCU"] {
                if let Some(p) = registry_app_path(hive, exe) {
                    candidates.push(p);
                }
            }
        }
    }
    #[cfg(target_os = "macos")]
    candidates.extend(
        ["/Applications/MuseScore 4.app/Contents/MacOS/mscore", "/Applications/MuseScore 3.app/Contents/MacOS/mscore"]
            .map(PathBuf::from),
    );
    #[cfg(all(unix, not(target_os = "macos")))]
    if let Some(path) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path) {
            for exe in ["mscore4portable", "musescore4", "mscore", "musescore"] {
                candidates.push(dir.join(exe));
            }
        }
    }
    candidates.into_iter().find(|p| p.is_file())
}

/// `reg query "<hive>\…\App Paths\<exe>" /ve` → giá trị mặc định (đường dẫn exe).
#[cfg(windows)]
fn registry_app_path(hive: &str, exe: &str) -> Option<PathBuf> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let key = format!(r"{hive}\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{exe}");
    let out = Command::new("reg").args(["query", &key, "/ve"]).creation_flags(CREATE_NO_WINDOW).output().ok()?;
    if !out.status.success() {
        return None;
    }
    String::from_utf8_lossy(&out.stdout).lines().find_map(|l| {
        let (_, value) = l.split_once("REG_SZ")?;
        let value = value.trim().trim_matches('"');
        (!value.is_empty()).then(|| PathBuf::from(value))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_encode_uri_component() {
        assert_eq!(percent_decode("B%C3%A0i%20h%C3%A1t.pdf"), "Bài hát.pdf");
        assert_eq!(percent_decode("a%2"), "a%2");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(percent_decode("plain.pdf"), "plain.pdf");
    }

    #[test]
    fn write_unique_keeps_user_edits() {
        let dir = std::env::temp_dir().join(format!("piem-omr-edit-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let a = write_unique(&dir, "x.mxl", b"one").unwrap();
        assert_eq!(a.file_name().unwrap(), "x.mxl");
        assert_eq!(write_unique(&dir, "x.mxl", b"one").unwrap(), a);
        let b = write_unique(&dir, "x.mxl", b"two").unwrap();
        assert_eq!(b.file_name().unwrap(), "x-2.mxl");
        assert_eq!(fs::read(&a).unwrap(), b"one");
        let _ = fs::remove_dir_all(dir);
    }
}
