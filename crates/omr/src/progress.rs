//! Đọc log stdout của Audiveris 5.11 thành tiến độ (giai đoạn + tỉ lệ hoàn thành).
//!
//! Dạng một dòng log: `INFO  [Dichterliebe01#1]            StepMonitoring 98   | BINARY`
//! = mức, `[book#sheet]` (một trang thì không có `#n`), lớp Java + số dòng, `|`, thông điệp.
//!
//! Mốc dùng để ước lượng (đo thật trên 2 PDF mẫu, xem `testdata/`):
//! - `Main | Running in batch mode`                  → JVM đã chạy (loading)
//! - `Book | 2 sheets in …` / `Book reaching PAGE on sheets:[#1#2]` → biết số trang
//! - `StepMonitoring | LOAD … PAGE` (20 bước mỗi trang) → recognizing, trọng số theo thời gian đo
//! - `Book | End of Book{…}`, `PartwiseBuilder | Exporting sheet(s)`, `ScoreExporter | … exported to` → exporting
//!
//! Tỉ lệ: 0–5 % khởi động, 5–95 % chia đều cho các trang (trong trang theo trọng số bước), 95–100 % xuất file.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Stage {
    Queued,
    Loading,
    Recognizing,
    Exporting,
    Done,
}

/// Khớp `OmrProgress` ở `web/src/platform/omrTypes.ts`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Progress {
    pub stage: Stage,
    /// Mô tả ngắn tiếng Việt.
    pub message: String,
    /// 0..1 nếu ước lượng được.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fraction: Option<f32>,
    /// Giây đã chạy.
    pub elapsed: f64,
}

impl Progress {
    pub fn new(stage: Stage, message: impl Into<String>, fraction: Option<f32>, elapsed: f64) -> Self {
        Self { stage, message: message.into(), fraction, elapsed }
    }
}

/// Một cập nhật tiến độ (chưa có `elapsed`, bên chạy tiến trình gắn vào).
#[derive(Debug, Clone, PartialEq)]
pub struct Update {
    pub stage: Stage,
    pub message: String,
    pub fraction: f32,
}

/// Các bước xử lý một trang của Audiveris 5.11, theo thứ tự, kèm trọng số ≈ thời gian đo được (ms/10)
/// trên Dichterliebe01 (2550×3299): BEAMS và HEADS chiếm hơn nửa thời gian.
const STEPS: &[(&str, f32, &str)] = &[
    ("LOAD", 2.0, "đọc ảnh"),
    ("BINARY", 3.0, "tách nền"),
    ("SCALE", 1.0, "đo tỉ lệ"),
    ("GRID", 5.0, "dò khuông nhạc"),
    ("HEADERS", 4.0, "khoá nhạc, hoá biểu, số chỉ nhịp"),
    ("STEM_SEEDS", 1.0, "dò thân nốt"),
    ("BEAMS", 20.0, "dò vạch nối"),
    ("LEDGERS", 2.0, "dò dòng kẻ phụ"),
    ("HEADS", 25.0, "dò đầu nốt"),
    ("STEMS", 4.0, "ghép thân nốt"),
    ("REDUCTION", 1.0, "lọc ứng viên"),
    ("CUE_BEAMS", 1.0, "nốt nhỏ"),
    ("TEXTS", 1.0, "chữ"),
    ("MEASURES", 1.0, "ô nhịp"),
    ("CHORDS", 1.0, "hợp âm"),
    ("CURVES", 5.0, "dấu luyến"),
    ("SYMBOLS", 5.0, "ký hiệu"),
    ("LINKS", 2.0, "liên kết ký hiệu"),
    ("RHYTHMS", 1.0, "trường độ"),
    ("PAGE", 5.0, "hoàn tất trang"),
];

const STARTUP_END: f32 = 0.05;
const RECOGNIZE_END: f32 = 0.95;

/// Một dòng log đã tách trường.
#[derive(Debug, PartialEq)]
pub struct LogLine<'a> {
    pub level: &'a str,
    /// Nội dung trong `[...]`, vd `Dichterliebe01#1` (có thể rỗng).
    pub tag: &'a str,
    /// Lớp Java phát log, vd `StepMonitoring`.
    pub class: &'a str,
    pub message: &'a str,
}

/// Tách một dòng log; dòng tiếp nối (stack trace, `Input "…"`) trả về `None`.
pub fn parse_line(line: &str) -> Option<LogLine<'_>> {
    let line = line.trim_end_matches(['\r', '\n']);
    let (level, rest) = line.split_once(' ')?;
    if !matches!(level, "INFO" | "WARN" | "ERROR" | "DEBUG" | "TRACE" | "FINE" | "SEVERE") {
        return None;
    }
    let rest = rest.trim_start();
    let rest = rest.strip_prefix('[')?;
    let (tag, rest) = rest.split_once(']')?;
    let (origin, message) = rest.split_once('|')?;
    let class = origin.split_whitespace().next().unwrap_or("");
    Some(LogLine { level, tag, class, message: message.trim() })
}

/// Bộ đọc log có trạng thái: đưa từng dòng vào `feed`, nhận cập nhật khi có mốc mới.
#[derive(Debug, Default)]
pub struct LogParser {
    total_sheets: Option<u32>,
    /// Thứ tự trang đang xử lý (1-based), tăng khi tag `[book#n]` của StepMonitoring đổi.
    sheet: u32,
    last_step_tag: Option<String>,
    last_fraction: f32,
    exporting: bool,
    exported: bool,
    steps_seen: u32,
    /// Cảnh báo/lỗi có ý nghĩa (bỏ các cảnh báo OCR thường gặp), để báo khi không ra file.
    problems: Vec<String>,
}

impl LogParser {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn total_sheets(&self) -> Option<u32> {
        self.total_sheets
    }

    /// Số bước nhận dạng đã thấy (0 = Audiveris không nhận ra trang nào).
    pub fn steps_seen(&self) -> u32 {
        self.steps_seen
    }

    /// Đã thấy dòng `ScoreExporter | Score … exported to …`.
    pub fn exported(&self) -> bool {
        self.exported
    }

    /// Các cảnh báo/lỗi đáng chú ý (tối đa 20, cũ nhất trước).
    pub fn problems(&self) -> &[String] {
        &self.problems
    }

    /// Giải thích tiếng Việt khi Audiveris chạy xong mà không xuất được .mxl.
    pub fn failure_hint(&self) -> String {
        if self.problems.iter().any(|p| p.contains("Cannot find a loader") || p.contains("Error opening")) {
            return "File không đọc được (không phải PDF/ảnh hợp lệ hoặc bị hỏng)".into();
        }
        if self.steps_seen == 0 {
            return "Audiveris không tìm thấy trang nào để nhận dạng".into();
        }
        match self.problems.last() {
            Some(p) => format!("Không nhận dạng được khuông nhạc nào (Audiveris: {p})"),
            None => "Không nhận dạng được khuông nhạc nào".into(),
        }
    }

    pub fn feed(&mut self, raw: &str) -> Option<Update> {
        let line = parse_line(raw)?;
        if matches!(line.level, "WARN" | "ERROR" | "SEVERE") {
            self.note_problem(&line);
        }
        match line.class {
            "Main" if line.message.starts_with("Running in batch") => {
                Some(self.update(Stage::Loading, "Đang khởi động Audiveris".into(), 0.02))
            }
            "Book" => self.on_book(line.message),
            "StepMonitoring" => self.on_step(line.tag, line.message),
            "PartwiseBuilder" if line.message.starts_with("Exporting") => {
                self.exporting = true;
                Some(self.update(Stage::Exporting, "Đang xuất MusicXML".into(), 0.97))
            }
            "ScoreExporter" if line.message.contains("exported to") => {
                self.exported = true;
                Some(self.update(Stage::Exporting, "Đã xuất MusicXML".into(), 0.99))
            }
            _ => None,
        }
    }

    fn note_problem(&mut self, line: &LogLine<'_>) {
        // Thiếu ngôn ngữ OCR không ảnh hưởng tới nốt nhạc.
        if matches!(line.class, "Languages" | "TesseractOCR" | "OcrUtil") || line.message.is_empty() {
            return;
        }
        if self.problems.len() >= 20 {
            self.problems.remove(0);
        }
        self.problems.push(line.message.chars().take(300).collect());
    }

    fn on_book(&mut self, msg: &str) -> Option<Update> {
        // "2 sheets in C:\…\x.pdf" / "1 sheet in …"
        if let Some((n, rest)) = msg.split_once(' ')
            && (rest.starts_with("sheets in") || rest.starts_with("sheet in"))
            && let Ok(n) = n.parse::<u32>()
        {
            self.total_sheets = Some(n);
            let text = format!("Đang mở file ({n} trang)");
            return Some(self.update(Stage::Loading, text, 0.04));
        }
        // "Book reaching PAGE on sheets:[#1#2]" — đúng tập trang sẽ chạy.
        if msg.starts_with("Book reaching")
            && let Some(list) = msg.split_once("sheets:[").map(|(_, l)| l)
        {
            let n = list.split(']').next().unwrap_or("").matches('#').count() as u32;
            if n > 0 {
                self.total_sheets = Some(n);
            }
            return None;
        }
        if msg.starts_with("End of Book") {
            self.exporting = true;
            return Some(self.update(Stage::Exporting, "Đang xuất MusicXML".into(), RECOGNIZE_END));
        }
        None
    }

    fn on_step(&mut self, tag: &str, step: &str) -> Option<Update> {
        let step = step.trim();
        let idx = STEPS.iter().position(|(name, _, _)| *name == step)?;
        self.steps_seen += 1;
        if self.last_step_tag.as_deref() != Some(tag) {
            self.last_step_tag = Some(tag.to_string());
            self.sheet += 1;
        }
        let total = self.total_sheets.unwrap_or(1).max(self.sheet);
        let weight_sum: f32 = STEPS.iter().map(|s| s.1).sum();
        let before: f32 = STEPS[..idx].iter().map(|s| s.1).sum();
        let per_sheet = (RECOGNIZE_END - STARTUP_END) / total as f32;
        let fraction = STARTUP_END + per_sheet * ((self.sheet - 1) as f32 + before / weight_sum);
        let what = STEPS[idx].2;
        let (stage, text) = if self.sheet == 1 && idx == 0 {
            (Stage::Loading, format!("Đang đọc trang 1/{total}"))
        } else {
            (Stage::Recognizing, format!("Đang nhận dạng trang {}/{total}: {what}", self.sheet))
        };
        Some(self.update(stage, text, fraction))
    }

    /// Tỉ lệ không bao giờ lùi (số trang có thể được biết muộn).
    fn update(&mut self, stage: Stage, message: String, fraction: f32) -> Update {
        let fraction = fraction.clamp(0.0, 1.0).max(self.last_fraction);
        self.last_fraction = fraction;
        Update { stage, message, fraction }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DICHTERLIEBE: &str = include_str!("testdata/dichterliebe01.log");
    const AVE_MARIA: &str = include_str!("testdata/schubert-ave-maria.log");
    const BAD_PDF: &str = include_str!("testdata/bad-pdf.log");

    fn run(log: &str) -> (LogParser, Vec<Update>) {
        let mut p = LogParser::new();
        let ups = log.lines().filter_map(|l| p.feed(l)).collect();
        (p, ups)
    }

    #[test]
    fn splits_real_lines() {
        let l = parse_line("INFO  [Dichterliebe01#1]            StepMonitoring 98   | BINARY").unwrap();
        assert_eq!(l, LogLine { level: "INFO", tag: "Dichterliebe01#1", class: "StepMonitoring", message: "BINARY" });
        let l = parse_line("WARN  []                 Languages 142  | *** No installed OCR languages ***").unwrap();
        assert_eq!((l.level, l.tag, l.class), ("WARN", "", "Languages"));
        let l = parse_line("INFO  [Dichterliebe01]                      Book 560  | 2 sheets in C:\\work\\Dichterliebe01.pdf").unwrap();
        assert_eq!((l.class, l.message), ("Book", "2 sheets in C:\\work\\Dichterliebe01.pdf"));
        assert!(parse_line("    Input \"C:\\work\\Dichterliebe01.pdf\"").is_none());
        assert!(parse_line("\tat org.audiveris.omr.Main.main(Main.java:272)").is_none());
        assert!(parse_line("java.io.IOException: Error: End-of-File, expected line at offset 10").is_none());
    }

    #[test]
    fn two_sheet_book() {
        let (p, ups) = run(DICHTERLIEBE);
        assert_eq!(p.total_sheets(), Some(2));
        assert_eq!(p.steps_seen(), 40);
        assert!(p.exported());
        assert!(p.problems().is_empty(), "{:?}", p.problems());

        // Tỉ lệ tăng dần, giai đoạn đi đúng thứ tự.
        assert!(ups.windows(2).all(|w| w[0].fraction <= w[1].fraction));
        let order = |s: Stage| s as u8;
        assert!(ups.windows(2).all(|w| order(w[0].stage) <= order(w[1].stage)));
        assert_eq!(ups.first().unwrap().stage, Stage::Loading);
        assert_eq!(ups.last().unwrap().stage, Stage::Exporting);
        assert!((ups.last().unwrap().fraction - 0.99).abs() < 1e-6);

        let msg = |m: &str| ups.iter().find(|u| u.message == m).unwrap_or_else(|| panic!("thiếu {m:?}"));
        assert_eq!(msg("Đang mở file (2 trang)").stage, Stage::Loading);
        assert_eq!(msg("Đang đọc trang 1/2").stage, Stage::Loading);
        // Trang 2 bắt đầu ở giữa khoảng nhận dạng.
        let p2 = msg("Đang nhận dạng trang 2/2: đọc ảnh");
        assert_eq!(p2.stage, Stage::Recognizing);
        assert!((p2.fraction - 0.5).abs() < 1e-6, "{}", p2.fraction);
        let heads = msg("Đang nhận dạng trang 1/2: dò đầu nốt").fraction;
        assert!(heads > 0.2 && heads < 0.35, "{heads}");
    }

    #[test]
    fn single_sheet_without_sheet_number_in_tag() {
        // Một trang: tag là `[SchbAvMaSample]` (không có `#1`); có stack trace NPE lúc xuất nhưng vẫn ra file.
        let (p, ups) = run(AVE_MARIA);
        assert_eq!(p.total_sheets(), Some(1));
        assert_eq!(p.steps_seen(), 20);
        assert!(p.exported());
        assert!(ups.iter().any(|u| u.message == "Đang nhận dạng trang 1/1: hoàn tất trang"));
        assert!(!ups.iter().any(|u| u.message.contains("trang 2")));
        assert!(p.problems().iter().any(|m| m.starts_with("Error visiting Measure")));
    }

    #[test]
    fn unreadable_pdf_gives_hint() {
        let (p, ups) = run(BAD_PDF);
        assert_eq!(p.steps_seen(), 0);
        assert!(!p.exported());
        assert_eq!(ups.len(), 1); // chỉ "Đang khởi động"
        assert!(p.failure_hint().contains("không đọc được"), "{}", p.failure_hint());
    }

    #[test]
    fn fraction_never_goes_back_when_sheet_count_unknown() {
        let mut p = LogParser::new();
        let a = p.feed("INFO  [x#1]            StepMonitoring 98   | PAGE").unwrap();
        let b = p.feed("INFO  [x#2]            StepMonitoring 98   | LOAD").unwrap();
        assert!(b.fraction >= a.fraction);
        assert_eq!(b.message, "Đang nhận dạng trang 2/2: đọc ảnh");
    }

    #[test]
    fn progress_json_matches_frontend_contract() {
        let p = Progress::new(Stage::Recognizing, "x", Some(0.5), 1.25);
        let json = serde_json::to_string(&p).unwrap();
        assert_eq!(json, r#"{"stage":"recognizing","message":"x","fraction":0.5,"elapsed":1.25}"#);
        let p = Progress::new(Stage::Queued, "y", None, 0.0);
        assert_eq!(serde_json::to_string(&p).unwrap(), r#"{"stage":"queued","message":"y","elapsed":0.0}"#);
    }
}
