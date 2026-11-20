//! Chạy tiến trình Audiveris: đọc log theo dòng (→ tiến độ), huỷ được, có giới hạn thời gian.

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use crate::OmrError;
use crate::progress::{LogParser, Progress, Stage};

/// Cờ huỷ dùng chung giữa luồng gọi và luồng chạy Audiveris (clone rẻ).
#[derive(Debug, Clone, Default)]
pub struct CancelToken(Arc<AtomicBool>);

impl CancelToken {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn cancel(&self) {
        self.0.store(true, Ordering::SeqCst);
    }

    pub fn is_cancelled(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }
}

#[derive(Debug, Clone)]
pub struct RunOptions {
    /// Tổng thời gian tối đa (Audiveris ~8 s/trang trên máy dev; mặc định 15 phút).
    pub timeout: Duration,
    /// Không có dòng log nào trong khoảng này = coi như treo.
    pub idle_timeout: Duration,
    pub cancel: CancelToken,
}

impl Default for RunOptions {
    fn default() -> Self {
        Self { timeout: Duration::from_secs(15 * 60), idle_timeout: Duration::from_secs(3 * 60), cancel: CancelToken::new() }
    }
}

/// Không mở cửa sổ console khi app GUI (Tauri) gọi Audiveris trên Windows.
pub(crate) fn hide_console(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

enum Msg {
    Out(String),
    Err(String),
}

fn pump(stream: impl Read + Send + 'static, tx: mpsc::Sender<Msg>, wrap: fn(String) -> Msg) {
    thread::spawn(move || {
        let mut reader = BufReader::new(stream);
        let mut buf = Vec::new();
        loop {
            buf.clear();
            match reader.read_until(b'\n', &mut buf) {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    let line = String::from_utf8_lossy(&buf).trim_end().to_string();
                    if tx.send(wrap(line)).is_err() {
                        break;
                    }
                }
            }
        }
    });
}

/// Giết Audiveris và mọi tiến trình con (launcher jpackage có thể sinh JVM con).
fn kill_tree(child: &mut Child) {
    #[cfg(windows)]
    {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/T", "/F", "/PID", &child.id().to_string()]).stdout(Stdio::null()).stderr(Stdio::null());
        hide_console(&mut cmd);
        let _ = cmd.status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// Chạy `Audiveris -batch -export -output <out_dir> -- <input>`; trả về bộ đọc log (để biết lý do khi không ra file).
pub(crate) fn run_audiveris(
    exe: &Path,
    input: &Path,
    out_dir: &Path,
    opts: &RunOptions,
    on_progress: &mut dyn FnMut(Progress),
) -> Result<LogParser, OmrError> {
    let started = Instant::now();
    if opts.cancel.is_cancelled() {
        return Err(OmrError::Cancelled);
    }
    let mut cmd = Command::new(exe);
    cmd.arg("-batch")
        .arg("-export")
        .arg("-output")
        .arg(out_dir)
        .arg("--")
        .arg(input)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    hide_console(&mut cmd);
    let mut child = cmd.spawn()?;

    let (tx, rx) = mpsc::channel();
    pump(child.stdout.take().expect("stdout piped"), tx.clone(), Msg::Out);
    pump(child.stderr.take().expect("stderr piped"), tx, Msg::Err);

    let mut parser = LogParser::new();
    let mut tail: VecDeque<String> = VecDeque::new();
    let mut last = Progress::new(Stage::Loading, "Đang khởi động Audiveris", Some(0.0), 0.0);
    on_progress(last.clone());
    let mut last_emit = Instant::now();
    let mut last_output = Instant::now();

    loop {
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(msg) => {
                last_output = Instant::now();
                let line = match msg {
                    Msg::Out(l) => {
                        if let Some(u) = parser.feed(&l) {
                            last = Progress::new(u.stage, u.message, Some(u.fraction), started.elapsed().as_secs_f64());
                            on_progress(last.clone());
                            last_emit = Instant::now();
                        }
                        l
                    }
                    Msg::Err(l) => l,
                };
                if tail.len() >= 30 {
                    tail.pop_front();
                }
                tail.push_back(line);
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
        if opts.cancel.is_cancelled() {
            kill_tree(&mut child);
            return Err(OmrError::Cancelled);
        }
        if started.elapsed() > opts.timeout || last_output.elapsed() > opts.idle_timeout {
            kill_tree(&mut child);
            return Err(OmrError::Timeout(started.elapsed()));
        }
        // Nhịp tim mỗi giây để giao diện cập nhật thời gian đã chạy giữa các mốc.
        if last_emit.elapsed() >= Duration::from_secs(1) {
            last.elapsed = started.elapsed().as_secs_f64();
            on_progress(last.clone());
            last_emit = Instant::now();
        }
    }

    // Hết output: chờ tiến trình thoát (vẫn tôn trọng huỷ / timeout).
    let status = loop {
        if let Some(s) = child.try_wait()? {
            break s;
        }
        if opts.cancel.is_cancelled() {
            kill_tree(&mut child);
            return Err(OmrError::Cancelled);
        }
        if started.elapsed() > opts.timeout {
            kill_tree(&mut child);
            return Err(OmrError::Timeout(started.elapsed()));
        }
        thread::sleep(Duration::from_millis(50));
    };
    if !status.success() {
        let log = tail.into_iter().rev().take(15).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n");
        return Err(OmrError::Failed { status: status.code(), log });
    }
    Ok(parser)
}
