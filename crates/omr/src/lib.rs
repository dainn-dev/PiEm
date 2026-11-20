//! Wrapper quanh Audiveris CLI: PDF/ảnh → MusicXML (.mxl).
//!
//! Audiveris là chương trình riêng (AGPL-3.0), được gọi như một tiến trình con.
//!
//! - [`Audiveris::transcribe`]: chạy đơn giản trên một file (omr-spike).
//! - [`Audiveris::transcribe_with`]: có tiến độ (đọc log, xem [`progress`]), huỷ, giới hạn thời gian.
//! - [`Audiveris::transcribe_bytes`]: nhận byte (desktop/server), cache theo nội dung ([`cache`]).

pub mod cache;
pub mod progress;
mod run;

use std::fmt;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use quick_xml::Reader;
use quick_xml::events::Event;

pub use cache::Cache;
pub use progress::{LogParser, Progress, Stage};
pub use run::{CancelToken, RunOptions};

#[derive(Debug)]
pub enum OmrError {
    NotFound,
    Io(std::io::Error),
    Failed { status: Option<i32>, log: String },
    /// Audiveris chạy xong nhưng không có .mxl; `hint` là lý do tiếng Việt đoán từ log.
    NoOutput { dir: PathBuf, hint: String },
    BadMusicXml(String),
    /// File vào không phải PDF/PNG/JPEG/TIFF.
    UnsupportedInput,
    Cancelled,
    Timeout(Duration),
}

impl fmt::Display for OmrError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            OmrError::NotFound => write!(
                f,
                "Chưa cài Audiveris (https://audiveris.github.io), hoặc đặt biến AUDIVERIS trỏ tới Audiveris.exe"
            ),
            OmrError::Io(e) => write!(f, "Lỗi đọc/ghi file: {e}"),
            OmrError::Failed { status, log } => write!(f, "Audiveris lỗi (mã {status:?}): {log}"),
            OmrError::NoOutput { hint, .. } => write!(f, "{hint}"),
            OmrError::BadMusicXml(msg) => write!(f, "MusicXML không đọc được: {msg}"),
            OmrError::UnsupportedInput => write!(f, "Chỉ nhận PDF hoặc ảnh PNG/JPEG/TIFF"),
            OmrError::Cancelled => write!(f, "Đã huỷ nhận dạng"),
            OmrError::Timeout(d) => write!(f, "Nhận dạng quá lâu ({} s), đã dừng Audiveris", d.as_secs()),
        }
    }
}

impl std::error::Error for OmrError {}

impl From<std::io::Error> for OmrError {
    fn from(e: std::io::Error) -> Self {
        OmrError::Io(e)
    }
}

/// Loại file vào, đoán theo byte đầu (không tin đuôi file).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum InputKind {
    Pdf,
    Png,
    Jpeg,
    Tiff,
}

impl InputKind {
    pub fn sniff(bytes: &[u8]) -> Option<Self> {
        let head = &bytes[..bytes.len().min(1024)];
        if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            Some(Self::Png)
        } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
            Some(Self::Jpeg)
        } else if bytes.starts_with(b"II*\0") || bytes.starts_with(b"MM\0*") {
            Some(Self::Tiff)
        } else if head.windows(5).any(|w| w == b"%PDF-") {
            // Chuẩn PDF cho phép header nằm trong 1024 byte đầu.
            Some(Self::Pdf)
        } else {
            None
        }
    }

    pub fn extension(self) -> &'static str {
        match self {
            Self::Pdf => "pdf",
            Self::Png => "png",
            Self::Jpeg => "jpg",
            Self::Tiff => "tif",
        }
    }
}

/// Kết quả của [`Audiveris::transcribe_bytes`].
#[derive(Debug, Clone)]
pub struct OmrOutput {
    /// Nội dung .mxl (zip).
    pub mxl: Vec<u8>,
    /// Tên gợi ý, vd `bai-hat.mxl`.
    pub name: String,
    pub cached: bool,
    pub elapsed: Duration,
    /// Khoá cache (sha256 hex).
    pub key: String,
}

pub struct Audiveris {
    exe: PathBuf,
    version: OnceLock<String>,
}

impl Audiveris {
    /// Tìm Audiveris theo biến môi trường `AUDIVERIS`, rồi tới các vị trí cài đặt mặc định.
    pub fn locate() -> Result<Self, OmrError> {
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Ok(p) = std::env::var("AUDIVERIS") {
            candidates.push(p.into());
        }
        for base in ["ProgramFiles", "LOCALAPPDATA"] {
            if let Ok(dir) = std::env::var(base) {
                candidates.push(Path::new(&dir).join("Audiveris").join("Audiveris.exe"));
                candidates.push(Path::new(&dir).join("Programs").join("Audiveris").join("Audiveris.exe"));
            }
        }
        #[cfg(not(windows))]
        candidates.extend(
            ["/opt/audiveris/bin/Audiveris", "/usr/bin/audiveris", "/Applications/Audiveris.app/Contents/MacOS/Audiveris"]
                .map(PathBuf::from),
        );
        candidates.into_iter().find(|p| p.is_file()).map(Self::with_exe).ok_or(OmrError::NotFound)
    }

    pub fn with_exe(exe: PathBuf) -> Self {
        Self { exe, version: OnceLock::new() }
    }

    pub fn exe(&self) -> &Path {
        &self.exe
    }

    /// Phiên bản Audiveris (vd `5.11.0`), lấy từ `-batch -version` (~1 s, chỉ chạy một lần).
    /// Không đọc được thì dùng kích thước + thời điểm sửa của file exe (vẫn đổi khi cập nhật).
    pub fn version(&self) -> &str {
        self.version.get_or_init(|| {
            let mut cmd = Command::new(&self.exe);
            cmd.args(["-batch", "-version"]).stdin(Stdio::null()).stderr(Stdio::null());
            run::hide_console(&mut cmd);
            let parsed = cmd.output().ok().and_then(|o| {
                String::from_utf8_lossy(&o.stdout)
                    .lines()
                    .find_map(|l| l.trim().strip_prefix("- Version:").map(|v| v.trim().to_string()))
                    .filter(|v| !v.is_empty())
            });
            parsed.unwrap_or_else(|| {
                let meta = fs::metadata(&self.exe).ok();
                let size = meta.as_ref().map_or(0, |m| m.len());
                let mtime = meta
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map_or(0, |d| d.as_secs());
                format!("unknown-{size}-{mtime}")
            })
        })
    }

    /// Nhận dạng một file PDF/ảnh, trả về đường dẫn file .mxl đầu tiên Audiveris xuất ra.
    pub fn transcribe(&self, input: &Path, out_dir: &Path) -> Result<Transcription, OmrError> {
        self.transcribe_with(input, out_dir, &RunOptions::default(), &mut |_| {})
    }

    /// Như [`transcribe`](Self::transcribe), kèm tiến độ, huỷ và giới hạn thời gian.
    pub fn transcribe_with(
        &self,
        input: &Path,
        out_dir: &Path,
        opts: &RunOptions,
        on_progress: &mut dyn FnMut(Progress),
    ) -> Result<Transcription, OmrError> {
        fs::create_dir_all(out_dir)?;
        let started = Instant::now();
        let parser = run::run_audiveris(&self.exe, input, out_dir, opts, on_progress)?;
        let stem = input.file_stem().unwrap_or_default().to_string_lossy().to_string();
        let mxl = find_mxl(out_dir, &stem)?
            .ok_or_else(|| OmrError::NoOutput { dir: out_dir.to_path_buf(), hint: parser.failure_hint() })?;
        Ok(Transcription { mxl, elapsed: started.elapsed() })
    }

    /// Nhận dạng nội dung file (desktop/server). Có trong cache thì trả ngay (`cached = true`).
    ///
    /// `work_root`: thư mục tạm; mỗi lần chạy dùng một thư mục con riêng và xoá nó khi xong (kể cả khi lỗi).
    pub fn transcribe_bytes(
        &self,
        input: &[u8],
        file_name: &str,
        cache: &Cache,
        work_root: &Path,
        opts: &RunOptions,
        on_progress: &mut dyn FnMut(Progress),
    ) -> Result<OmrOutput, OmrError> {
        let started = Instant::now();
        let kind = InputKind::sniff(input).ok_or(OmrError::UnsupportedInput)?;
        let name = mxl_name(file_name);
        on_progress(Progress::new(Stage::Loading, "Đang kiểm tra cache", Some(0.0), 0.0));
        let key = Cache::key(input, self.version());
        if let Some(mxl) = cache.get(&key) {
            let elapsed = started.elapsed();
            on_progress(Progress::new(Stage::Done, "Đã có sẵn trong cache", Some(1.0), elapsed.as_secs_f64()));
            return Ok(OmrOutput { mxl, name, cached: true, elapsed, key });
        }
        if opts.cancel.is_cancelled() {
            return Err(OmrError::Cancelled);
        }

        let work = unique_dir(work_root);
        fs::create_dir_all(&work)?;
        let result = (|| {
            // Tên ASCII cố định: tránh lỗi mã hoá đường dẫn Unicode khi truyền cho Java.
            let input_path = work.join(format!("score.{}", kind.extension()));
            fs::write(&input_path, input)?;
            let mut forward = |mut p: Progress| {
                p.elapsed = started.elapsed().as_secs_f64();
                on_progress(p)
            };
            let t = self.transcribe_with(&input_path, &work.join("out"), opts, &mut forward)?;
            let mxl = fs::read(&t.mxl)?;
            if !cache::is_zip(&mxl) {
                return Err(OmrError::BadMusicXml("file .mxl không phải zip".into()));
            }
            Ok(mxl)
        })();
        remove_dir_retry(&work);
        let mxl = result?;
        // Lỗi ghi cache không làm hỏng kết quả.
        let _ = cache.put(&key, &mxl);
        let elapsed = started.elapsed();
        on_progress(Progress::new(Stage::Done, "Xong", Some(1.0), elapsed.as_secs_f64()));
        Ok(OmrOutput { mxl, name, cached: false, elapsed, key })
    }
}

/// `"Bài hát.pdf"` → `"Bài hát.mxl"`; bỏ ký tự không hợp lệ trong tên file.
pub fn mxl_name(file_name: &str) -> String {
    // Tách cả `/` lẫn `\` (tên từ trình duyệt hay từ Windows), rồi bỏ đuôi.
    let file = file_name.rsplit(['/', '\\']).next().unwrap_or("");
    let base = match file.rsplit_once('.') {
        Some((stem, _)) if !stem.is_empty() => stem,
        _ => file,
    };
    let clean: String = base
        .chars()
        .map(|c| if c.is_control() || r#"<>:"/\|?*"#.contains(c) { '_' } else { c })
        .collect();
    let clean = clean.trim().trim_matches('.');
    if clean.is_empty() { "ban-nhac.mxl".into() } else { format!("{clean}.mxl") }
}

/// Xoá thư mục tạm; trên Windows file có thể còn bị khoá một lúc sau khi vừa giết Audiveris.
fn remove_dir_retry(dir: &Path) {
    for _ in 0..20 {
        if fs::remove_dir_all(dir).is_ok() || !dir.exists() {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn unique_dir(root: &Path) -> PathBuf {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    root.join(format!("job-{}-{nanos:x}-{}", std::process::id(), COUNTER.fetch_add(1, Ordering::Relaxed)))
}

pub struct Transcription {
    pub mxl: PathBuf,
    pub elapsed: Duration,
}

fn find_mxl(dir: &Path, stem: &str) -> Result<Option<PathBuf>, OmrError> {
    let mut found: Vec<PathBuf> = Vec::new();
    for entry in walk(dir)? {
        let name = entry.file_name().unwrap_or_default().to_string_lossy().to_string();
        if name.ends_with(".mxl") && name.starts_with(stem) {
            found.push(entry);
        }
    }
    found.sort();
    Ok(found.into_iter().next())
}

fn walk(dir: &Path) -> Result<Vec<PathBuf>, OmrError> {
    let mut out = Vec::new();
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        if path.is_dir() {
            out.extend(walk(&path)?);
        } else {
            out.push(path);
        }
    }
    Ok(out)
}

/// Thống kê nhanh một file MusicXML để đánh giá chất lượng nhận dạng.
#[derive(Debug, Default, Clone)]
pub struct ScoreStats {
    pub parts: usize,
    /// Số ô nhịp của từng part. Các part lệch nhau = OMR bỏ sót hoặc thừa ô nhịp.
    pub measures_per_part: Vec<usize>,
    pub notes: usize,
    pub rests: usize,
    pub chords: usize,
    /// Số khuông lớn nhất trong một part, đếm theo `<staff>` của note (Audiveris không luôn ghi `<staves>`).
    pub staves_max: usize,
    pub fingerings: usize,
}

impl ScoreStats {
    pub fn measures(&self) -> usize {
        self.measures_per_part.iter().copied().max().unwrap_or(0)
    }

    pub fn measures_consistent(&self) -> bool {
        self.measures_per_part.windows(2).all(|w| w[0] == w[1])
    }
}

/// Đọc file .mxl (zip) hoặc .musicxml/.xml.
pub fn read_musicxml(path: &Path) -> Result<String, OmrError> {
    let bytes = fs::read(path)?;
    if !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("mxl")) {
        return String::from_utf8(bytes).map_err(|e| OmrError::BadMusicXml(e.to_string()));
    }
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|e| OmrError::BadMusicXml(e.to_string()))?;
    // File chính được khai báo trong META-INF/container.xml; thường là file .xml duy nhất ngoài META-INF.
    let main = (0..archive.len())
        .filter_map(|i| archive.by_index(i).ok().map(|f| f.name().to_string()))
        .find(|n| !n.starts_with("META-INF") && (n.ends_with(".xml") || n.ends_with(".musicxml")))
        .ok_or_else(|| OmrError::BadMusicXml("không có file .xml trong .mxl".into()))?;
    let mut xml = String::new();
    archive
        .by_name(&main)
        .map_err(|e| OmrError::BadMusicXml(e.to_string()))?
        .read_to_string(&mut xml)?;
    Ok(xml)
}

pub fn score_stats(xml: &str) -> Result<ScoreStats, OmrError> {
    let mut reader = Reader::from_str(xml);
    let mut stats = ScoreStats::default();
    let mut in_note = false;
    let mut in_staff_number = false; // bên trong <staves> hoặc <staff>
    loop {
        match reader.read_event().map_err(|e| OmrError::BadMusicXml(e.to_string()))? {
            Event::Start(e) => match e.name().as_ref() {
                b"part" => {
                    stats.parts += 1;
                    stats.measures_per_part.push(0);
                }
                b"measure" => {
                    if let Some(last) = stats.measures_per_part.last_mut() {
                        *last += 1;
                    }
                }
                b"note" => in_note = true,
                b"staves" | b"staff" => in_staff_number = true,
                b"fingering" => stats.fingerings += 1,
                _ => {}
            },
            Event::Empty(e) => match e.name().as_ref() {
                b"measure" => {
                    if let Some(last) = stats.measures_per_part.last_mut() {
                        *last += 1;
                    }
                }
                b"rest" if in_note => stats.rests += 1,
                b"chord" if in_note => stats.chords += 1,
                _ => {}
            },
            Event::Text(t) if in_staff_number => {
                if let Ok(n) = t.xml_content().unwrap_or_default().trim().parse::<usize>() {
                    stats.staves_max = stats.staves_max.max(n);
                }
            }
            Event::End(e) => match e.name().as_ref() {
                b"note" => {
                    in_note = false;
                    stats.notes += 1;
                }
                b"staves" | b"staff" => in_staff_number = false,
                _ => {}
            },
            Event::Eof => break,
            _ => {}
        }
    }
    // `notes` đang đếm cả dấu lặng
    stats.notes -= stats.rests;
    Ok(stats)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sniffs_input_kind_from_bytes() {
        assert_eq!(InputKind::sniff(b"%PDF-1.7\n..."), Some(InputKind::Pdf));
        assert_eq!(InputKind::sniff(b"\xEF\xBB\xBF junk %PDF-1.4"), Some(InputKind::Pdf));
        assert_eq!(InputKind::sniff(b"\x89PNG\r\n\x1a\n...."), Some(InputKind::Png));
        assert_eq!(InputKind::sniff(&[0xFF, 0xD8, 0xFF, 0xE0]), Some(InputKind::Jpeg));
        assert_eq!(InputKind::sniff(b"II*\0...."), Some(InputKind::Tiff));
        assert_eq!(InputKind::sniff(b"not a pdf"), None);
        assert_eq!(InputKind::sniff(b""), None);
    }

    #[test]
    fn mxl_name_from_input_name() {
        assert_eq!(mxl_name("Bài hát.pdf"), "Bài hát.mxl");
        assert_eq!(mxl_name("a:b?.png"), "a_b_.mxl");
        assert_eq!(mxl_name(""), "ban-nhac.mxl");
        assert_eq!(mxl_name("C:\\x\\Song.PDF"), "Song.mxl");
        assert_eq!(mxl_name("dir/.hidden"), "hidden.mxl");
    }

    #[test]
    fn counts_notes_rests_and_fingerings() {
        let xml = r#"<score-partwise><part id="P1">
            <measure number="1"><attributes><staves>2</staves></attributes>
              <note><pitch><step>C</step><octave>4</octave></pitch><notations><technical><fingering>1</fingering></technical></notations></note>
              <note><chord/><pitch><step>E</step><octave>4</octave></pitch></note>
              <note><rest/></note>
            </measure>
            <measure number="2"><note><pitch><step>G</step><octave>4</octave></pitch></note></measure>
        </part></score-partwise>"#;
        let s = score_stats(xml).unwrap();
        assert_eq!((s.parts, s.measures(), s.notes, s.rests, s.chords, s.staves_max, s.fingerings), (1, 2, 3, 1, 1, 2, 1));
    }

    #[test]
    fn staves_from_note_staff_and_detects_measure_mismatch() {
        // Không có <staves>; piano dùng <staff>2</staff>; part 2 thiếu 1 ô nhịp.
        let xml = r#"<score-partwise>
            <part id="P1"><measure/><measure/></part>
            <part id="P2"><measure><note><pitch><step>C</step><octave>3</octave></pitch><staff>2</staff></note></measure></part>
        </score-partwise>"#;
        let s = score_stats(xml).unwrap();
        assert_eq!(s.measures_per_part, vec![2, 1]);
        assert_eq!(s.staves_max, 2);
        assert!(!s.measures_consistent());
    }
}
