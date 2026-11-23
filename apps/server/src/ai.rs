//! AI soát bản nhận dạng PDF (OMR): app gửi ảnh cắt đúng một ô nhịp (từ bản gốc) + MusicXML của ô đó, máy chủ hỏi
//! Claude rồi trả về **đề xuất** (người dùng tự Nhận / Bỏ trong màn hình kiểm tra — không bao giờ tự áp dụng).
//!
//! Điểm gọi, khoá API, mô hình **chỉ nằm trên máy chủ** (biến môi trường, PLAN.md → "AI soát bản nhận dạng PDF"):
//! `ANTHROPIC_BASE_URL` (mặc định `https://api.anthropic.com`), `ANTHROPIC_API_KEY` (gửi `x-api-key`) hoặc
//! `ANTHROPIC_AUTH_TOKEN` (gửi `Authorization: Bearer`, vd qua proxy) — thiếu cả hai → 503 `ai_unavailable`, app ẩn nút; `PIEM_AI_MODEL` (mặc định `claude-opus-5-5`), `PIEM_AI_MONTHLY` (số ô mỗi tháng cho Pro, mặc định 300).
//! App không biết gì về nhà cung cấp: bản desktop nhận dạng trên máy nên app tự cắt ảnh ô và gửi lên (máy chủ không có
//! job OMR của nó).
//!
//! | | |
//! |---|---|
//! | `GET  /api/ai/health` | `{ ok, model? }` — `ok` = máy chủ có khoá API |
//! | `POST /api/ai/omr-measure` | xem [`MeasureRequest`] → [`Review`] + `cached`; khi áp gói: cần đăng nhập (401 `sign_in_required`), chỉ Pro / dùng thử (403 `pro_required`), hạn mức ô / tháng (403 `ai_quota`) |
//!
//! - Đề xuất được kiểm lại trước khi trả: đúng schema, nốt hợp lệ, mỗi bè không dài hơn ô, bè dài nhất đủ ô. Không qua
//!   → `verdict: "unsure"`, bỏ nốt, kèm lý do — app không bao giờ nhận MusicXML do mô hình viết (app tự dựng từ nốt).
//! - Cache theo hash (mô hình + phiên bản prompt + ảnh + XML + bối cảnh): trúng cache không trừ lượt.
//! - Lượt trừ trước khi gọi, hoàn lại nếu gọi lỗi (mạng, mô hình từ chối, trả sai định dạng).

use std::time::Duration;

use axum::Json;
use axum::Router;
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, FromRef, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use base64::Engine;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::account::license;
use crate::account::quota::month_of;
use crate::account::{AccountState, ApiError, ApiResult, AuthUser, new_id, parse_json};

/// Đổi khi đổi prompt / schema → cache cũ không còn trúng.
const PROMPT_VERSION: &str = "omr-measure-v1";
const MAX_IMAGE_BYTES: usize = 3 * 1024 * 1024;
const MAX_XML_BYTES: usize = 64 * 1024;
const MAX_CONTEXT_BYTES: usize = 4 * 1024;
const MAX_NOTES: usize = 200;
const DEFAULT_MONTHLY: i64 = 300;

/// Cấu hình đọc từ biến môi trường (xem đầu tệp).
#[derive(Clone, Debug)]
pub struct AiConfig {
    pub base_url: String,
    pub api_key: Option<String>,
    /// Khoá lấy từ `ANTHROPIC_AUTH_TOKEN` → gửi `Authorization: Bearer` thay vì `x-api-key`.
    pub bearer: bool,
    pub model: String,
    /// Số ô được soát mỗi tháng (Pro / dùng thử).
    pub monthly: i64,
}

impl AiConfig {
    pub fn from_env() -> Self {
        let var = |k: &str| std::env::var(k).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
        let (api_key, bearer) = match var("ANTHROPIC_API_KEY") {
            Some(k) => (Some(k), false),
            None => (var("ANTHROPIC_AUTH_TOKEN"), true),
        };
        Self {
            base_url: var("ANTHROPIC_BASE_URL").unwrap_or_else(|| "https://api.anthropic.com".into()),
            api_key,
            bearer,
            model: var("PIEM_AI_MODEL").unwrap_or_else(|| "claude-opus-5-5".into()),
            monthly: var("PIEM_AI_MONTHLY").and_then(|v| v.parse().ok()).unwrap_or(DEFAULT_MONTHLY),
        }
    }
}

#[derive(Clone)]
pub struct AiState {
    pub cfg: AiConfig,
    pub accounts: AccountState,
    http: reqwest::Client,
}

impl FromRef<AiState> for AccountState {
    fn from_ref(s: &AiState) -> Self {
        s.accounts.clone()
    }
}

impl AiState {
    pub fn new(cfg: AiConfig, accounts: AccountState) -> Self {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(180))
            .build()
            .expect("không dựng được HTTP client");
        Self { cfg, accounts, http }
    }
}

pub fn router(state: AiState) -> Router {
    let accounts = state.accounts.clone();
    let cors = crate::account::cors_layer(&accounts.cfg);
    let r = Router::new()
        .route("/api/ai/health", get(health))
        .route("/api/ai/omr-measure", post(omr_measure))
        // Ảnh base64 (~4/3) + XML + JSON.
        .layer(DefaultBodyLimit::max(MAX_IMAGE_BYTES * 4 / 3 + MAX_XML_BYTES + 64 * 1024))
        .with_state(state);
    crate::account::rate_limited(r, accounts).layer(cors)
}

async fn health(State(state): State<AiState>) -> Response {
    let ok = state.cfg.api_key.is_some();
    Json(if ok { json!({ "ok": true, "model": state.cfg.model }) } else { json!({ "ok": false }) }).into_response()
}

/// Một ô cần soát.
#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MeasureRequest {
    /// Ảnh cắt đúng ô (kèm chút lề), base64 không có tiền tố `data:`.
    pub image: String,
    /// `image/png` | `image/jpeg` | `image/webp`.
    pub media_type: String,
    /// `<measure>…</measure>` của part piano như bản nhận dạng hiện có.
    pub measure_xml: String,
    /// Thuộc tính đang có hiệu lực ở ô (khoá nhạc, hoá biểu, số chỉ nhịp…), chữ ngắn do app dựng.
    #[serde(default)]
    pub context: String,
    /// Số `divisions` (đơn vị độ dài trong MusicXML của ô = một phách đen / divisions).
    pub divisions: u32,
    /// Độ dài ô phải đạt (theo divisions): số chỉ nhịp, hoặc nội dung thật của ô lấy đà.
    pub expected_duration: u32,
    /// Số khuông của part (piano = 2).
    #[serde(default = "two")]
    pub staves: u32,
    /// Số ô (để mô hình nhắc trong giải thích).
    #[serde(default)]
    pub measure: String,
    /// Cảnh báo app đã thấy ở ô này (gợi ý chỗ nên nhìn kỹ).
    #[serde(default)]
    pub warnings: Vec<String>,
}

fn two() -> u32 {
    2
}

/// Một nốt / dấu lặng đề xuất (thứ tự: hết bè này tới bè khác; trong bè theo thời gian; nốt hợp âm theo sau nốt chính).
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Note {
    pub staff: u32,
    pub voice: u32,
    pub rest: bool,
    pub chord: bool,
    /// `C`…`B`; rỗng với dấu lặng.
    pub step: String,
    /// Dấu hoá của cao độ thật (đã tính cả hoá biểu): −2…2.
    pub alter: i32,
    pub octave: i32,
    /// Theo divisions của ô.
    pub duration: u32,
    /// Hình nốt MusicXML (`whole`, `half`, `quarter`, `eighth`, `16th`, `32nd`, `64th`, `breve`).
    #[serde(rename = "type")]
    pub kind: String,
    pub dots: u32,
    /// Liên ba…: `tupletActual` nốt trong thời gian của `tupletNormal` (0 = không).
    pub tuplet_actual: u32,
    pub tuplet_normal: u32,
    pub tie_start: bool,
    pub tie_stop: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Review {
    /// `ok` = bản nhận dạng khớp ảnh; `fix` = có đề xuất `notes` thay cả ô; `unsure` = không chắc / ảnh không rõ.
    pub verdict: String,
    /// Tiếng Việt, ngắn, chỉ rõ chỗ sai.
    pub explanation: String,
    #[serde(default)]
    pub notes: Vec<Note>,
}

const SYSTEM_PROMPT: &str = r#"You review optical music recognition (OMR) output for piano sheet music, one measure at a time.

You get: an image cropped from the original score around ONE measure (the measure to review is the one in the middle; neighbouring measures may be partly visible at the edges — ignore them), the MusicXML <measure> that the OMR engine (Audiveris) produced for it, the attributes in effect (clefs, key signature, time signature, divisions), and warnings the app raised.

Compare the image with the MusicXML note by note: pitch (staff, clef, ledger lines, accidentals, key signature), duration (note type, dots, beams, flags, tuplets, rests), voices, ties, and which staff each note is on.

Answer with JSON only:
- verdict "ok" when the MusicXML already matches the image (minor engraving details like stem direction, beaming or dynamics do not matter). notes = [].
- verdict "fix" when you can clearly read the correct content. notes = the COMPLETE corrected measure for every staff (it replaces the whole measure), not just the changed notes.
- verdict "unsure" when the image is unclear, cut off, or you are not confident. notes = []. Never guess.

Rules for notes when verdict is "fix":
- Order: all events of staff 1 voice 1 in time order, then the next voice, and so on (voices are numbered as in the MusicXML; typically 1-4 on staff 1, 5-8 on staff 2). A chord = the first note with chord=false followed by the other chord notes with chord=true and the same duration.
- duration is in divisions (one quarter note = divisions). Each voice must not exceed the expected measure duration, and the longest voice must equal it; fill gaps inside a voice with rests.
- step/alter/octave describe the sounding written pitch in MusicXML terms: alter includes the key signature (e.g. F in G major has alter 1). Octave 4 starts at middle C. For rests: rest=true, step "", alter 0, octave 0.
- type is the MusicXML note type; dots the number of dots; tupletActual/tupletNormal = 3/2 for triplets, 0/0 otherwise.
- tieStart/tieStop for ties across notes or bar lines (keep ties that continue from or into neighbouring measures as in the original).
- Ignore dynamics, text, slurs, fingering, pedal and lyrics.

explanation: one or two short sentences in Vietnamese naming exactly what differs (e.g. "Nốt thứ 3 tay phải là Fa thăng, bản nhận dạng thiếu dấu thăng."), or why you are unsure. For "ok", say briefly that the measure matches."#;

fn schema() -> Value {
    let int = json!({ "type": "integer" });
    let boolean = json!({ "type": "boolean" });
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["verdict", "explanation", "notes"],
        "properties": {
            "verdict": { "type": "string", "enum": ["ok", "fix", "unsure"] },
            "explanation": { "type": "string" },
            "notes": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["staff", "voice", "rest", "chord", "step", "alter", "octave", "duration", "type", "dots",
                                 "tupletActual", "tupletNormal", "tieStart", "tieStop"],
                    "properties": {
                        "staff": int, "voice": int, "rest": boolean, "chord": boolean,
                        "step": { "type": "string", "enum": ["", "C", "D", "E", "F", "G", "A", "B"] },
                        "alter": int, "octave": int, "duration": int,
                        "type": { "type": "string", "enum": NOTE_TYPES },
                        "dots": int, "tupletActual": int, "tupletNormal": int,
                        "tieStart": boolean, "tieStop": boolean
                    }
                }
            }
        }
    })
}

const NOTE_TYPES: [&str; 8] = ["breve", "whole", "half", "quarter", "eighth", "16th", "32nd", "64th"];

/// Kiểm đề xuất; lỗi → lý do (tiếng Việt).
pub fn validate(r: &Review, req: &MeasureRequest) -> Result<(), String> {
    match r.verdict.as_str() {
        "ok" | "unsure" => return Ok(()),
        "fix" => {}
        v => return Err(format!("kết luận lạ \"{v}\"")),
    }
    if r.notes.is_empty() {
        return Err("đề xuất sửa nhưng không có nốt nào".into());
    }
    if r.notes.len() > MAX_NOTES {
        return Err("quá nhiều nốt".into());
    }
    let mut voices: Vec<(u32, u32)> = Vec::new(); // (voice, tổng độ dài)
    for (i, n) in r.notes.iter().enumerate() {
        let at = || format!("nốt {}", i + 1);
        if n.staff < 1 || n.staff > req.staves.max(1) {
            return Err(format!("{}: khuông {} không có", at(), n.staff));
        }
        if !(1..=16).contains(&n.voice) {
            return Err(format!("{}: bè {} không hợp lệ", at(), n.voice));
        }
        if n.duration == 0 || n.duration > req.expected_duration.max(1) {
            return Err(format!("{}: độ dài {} không hợp lệ", at(), n.duration));
        }
        if !NOTE_TYPES.contains(&n.kind.as_str()) || n.dots > 3 {
            return Err(format!("{}: hình nốt không hợp lệ", at()));
        }
        if (n.tuplet_actual == 0) != (n.tuplet_normal == 0) || n.tuplet_actual > 16 || n.tuplet_normal > 16 {
            return Err(format!("{}: liên ba không hợp lệ", at()));
        }
        if n.rest {
            if n.chord {
                return Err(format!("{}: dấu lặng không thể là nốt hợp âm", at()));
            }
        } else if !matches!(n.step.as_str(), "C" | "D" | "E" | "F" | "G" | "A" | "B")
            || !(-2..=2).contains(&n.alter)
            || !(0..=9).contains(&n.octave)
        {
            return Err(format!("{}: cao độ không hợp lệ", at()));
        }
        if n.chord {
            let prev = r.notes.get(i.wrapping_sub(1)).filter(|_| i > 0);
            match prev {
                Some(p) if p.voice == n.voice && p.staff == n.staff && !p.rest && p.duration == n.duration => {}
                _ => return Err(format!("{}: nốt hợp âm không đi sau nốt chính cùng bè, cùng độ dài", at())),
            }
            continue;
        }
        match voices.iter_mut().find(|v| v.0 == n.voice) {
            Some(v) => v.1 += n.duration,
            None => voices.push((n.voice, n.duration)),
        }
    }
    // Bè phải liền: hết bè này mới tới bè khác.
    let mut order: Vec<u32> = Vec::new();
    for n in &r.notes {
        if order.last() != Some(&n.voice) {
            if order.contains(&n.voice) {
                return Err(format!("nốt của bè {} không liền nhau", n.voice));
            }
            order.push(n.voice);
        }
    }
    let expected = req.expected_duration;
    if let Some(v) = voices.iter().find(|v| v.1 > expected) {
        return Err(format!("bè {} dài {} > độ dài ô {}", v.0, v.1, expected));
    }
    if voices.iter().map(|v| v.1).max().unwrap_or(0) != expected {
        return Err(format!("không bè nào đủ độ dài ô ({expected})"));
    }
    Ok(())
}

fn check_request(req: &MeasureRequest) -> ApiResult<Vec<u8>> {
    if !matches!(req.media_type.as_str(), "image/png" | "image/jpeg" | "image/webp") {
        return Err(ApiError::bad_request("Ảnh phải là PNG, JPEG hoặc WebP."));
    }
    let image = base64::engine::general_purpose::STANDARD
        .decode(req.image.trim())
        .map_err(|_| ApiError::bad_request("Ảnh không đúng base64."))?;
    if image.is_empty() || image.len() > MAX_IMAGE_BYTES {
        return Err(ApiError::bad_request("Ảnh rỗng hoặc quá lớn (tối đa 3 MB)."));
    }
    let xml = req.measure_xml.trim();
    if !xml.starts_with("<measure") || xml.len() > MAX_XML_BYTES {
        return Err(ApiError::bad_request("measureXml phải là một <measure> (tối đa 64 KB)."));
    }
    if req.context.len() > MAX_CONTEXT_BYTES || req.warnings.len() > 20 || req.warnings.iter().any(|w| w.len() > 1000) {
        return Err(ApiError::bad_request("Bối cảnh / cảnh báo quá dài."));
    }
    if req.divisions == 0 || req.expected_duration == 0 || req.staves == 0 || req.staves > 4 {
        return Err(ApiError::bad_request("divisions / expectedDuration / staves không hợp lệ."));
    }
    Ok(image)
}

fn cache_key(model: &str, req: &MeasureRequest, image: &[u8]) -> String {
    let mut h = Sha256::new();
    for part in [model.as_bytes(), PROMPT_VERSION.as_bytes(), req.media_type.as_bytes(), image, req.measure_xml.as_bytes(), req.context.as_bytes()] {
        h.update((part.len() as u64).to_le_bytes());
        h.update(part);
    }
    h.update(format!("{}|{}|{}|{}", req.divisions, req.expected_duration, req.staves, req.warnings.join("\n")).as_bytes());
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

fn user_text(req: &MeasureRequest) -> String {
    let mut t = format!(
        "Measure {}.\nAttributes in effect: {}\ndivisions = {} (one quarter note); expected measure duration = {} divisions; staves = {}.\n",
        if req.measure.is_empty() { "?" } else { &req.measure },
        if req.context.is_empty() { "(none given)" } else { &req.context },
        req.divisions,
        req.expected_duration,
        req.staves
    );
    if !req.warnings.is_empty() {
        t.push_str("App warnings for this measure:\n");
        for w in &req.warnings {
            t.push_str("- ");
            t.push_str(w);
            t.push('\n');
        }
    }
    t.push_str("\nOMR MusicXML for this measure:\n");
    t.push_str(&req.measure_xml);
    t
}

/// Lỗi gọi mô hình (đã hoàn lượt) → 503 `ai_failed` (không dùng 502: Cloudflare / WebView có thể nuốt mất thân JSON,
/// app chỉ thấy "không kết nối được"). Lý do ghi vào log.
fn upstream(msg: impl Into<String>) -> ApiError {
    let msg = msg.into();
    eprintln!("AI: lỗi — {msg}");
    ApiError::new(StatusCode::SERVICE_UNAVAILABLE, msg).coded("ai_failed")
}

/// Đọc thân phản hồi của `/v1/messages`. Chấp nhận cả các proxy không chuẩn: JSON kèm đuôi `data: [DONE]`, hoặc luồng
/// SSE (`event:` / `data:`) — khi đó ghép lại thành một message (nội dung chữ + `stop_reason`).
pub fn parse_message_body(body: &str) -> Option<Value> {
    let t = body.trim_start();
    if t.starts_with('{') {
        return serde_json::Deserializer::from_str(t).into_iter::<Value>().next()?.ok();
    }
    let mut message: Option<Value> = None;
    let mut text = String::new();
    let mut stop: Option<Value> = None;
    for line in t.lines() {
        let Some(data) = line.strip_prefix("data:").map(str::trim) else { continue };
        let Ok(ev) = serde_json::from_str::<Value>(data) else { continue };
        match ev.get("type").and_then(Value::as_str) {
            Some("message") => return Some(ev),
            Some("error") => return Some(ev),
            Some("message_start") => message = ev.get("message").cloned(),
            Some("content_block_delta") => {
                if let Some(d) = ev.pointer("/delta/text").and_then(Value::as_str) {
                    text.push_str(d);
                }
            }
            Some("message_delta") => stop = ev.pointer("/delta/stop_reason").cloned(),
            _ => {}
        }
    }
    let mut m = message?;
    m["content"] = json!([{ "type": "text", "text": text }]);
    if let Some(s) = stop {
        m["stop_reason"] = s;
    }
    Some(m)
}

/// Khối JSON trong câu trả lời: proxy có thể bỏ qua structured output nên mô hình có thể bọc trong ```json … ``` hoặc
/// thêm chữ trước / sau — lấy từ `{` đầu tới `}` cuối.
pub fn review_json(text: &str) -> Option<&str> {
    let (a, b) = (text.find('{')?, text.rfind('}')?);
    (a < b).then(|| &text[a..=b])
}

async fn call_model(state: &AiState, req: &MeasureRequest, image_b64: &str) -> ApiResult<Review> {
    let key = state.cfg.api_key.as_deref().ok_or_else(unavailable)?;
    let body = json!({
        "model": state.cfg.model,
        "max_tokens": 16000,
        "system": [{ "type": "text", "text": SYSTEM_PROMPT, "cache_control": { "type": "ephemeral" } }],
        "output_config": { "effort": "high", "format": { "type": "json_schema", "schema": schema() } },
        "fallbacks": "default",
        "messages": [{
            "role": "user",
            "content": [
                { "type": "image", "source": { "type": "base64", "media_type": req.media_type, "data": image_b64 } },
                { "type": "text", "text": user_text(req) }
            ]
        }]
    });
    let url = format!("{}/v1/messages", state.cfg.base_url.trim_end_matches('/'));
    let auth = if state.cfg.bearer { ("authorization", format!("Bearer {key}")) } else { ("x-api-key", key.to_string()) };
    let res = state
        .http
        .post(&url)
        .header(auth.0, auth.1)
        .header("anthropic-version", "2023-06-01")
        .header("anthropic-beta", "server-side-fallback-2026-07-01")
        .json(&body)
        .send()
        .await
        .map_err(|e| upstream(format!("Không gọi được dịch vụ AI: {e}")))?;
    let status = res.status();
    let raw = res.text().await.map_err(|e| upstream(format!("Không đọc được phản hồi của dịch vụ AI: {e}")))?;
    let value = parse_message_body(&raw).ok_or_else(|| {
        upstream(format!("Dịch vụ AI trả về dữ liệu lạ ({status}): {}", raw.chars().take(200).collect::<String>()))
    })?;
    if !status.is_success() {
        let msg = value.pointer("/error/message").and_then(Value::as_str).unwrap_or("không rõ");
        eprintln!("AI: {status} {msg}");
        // 503: proxy báo dịch vụ phía sau đang giới hạn tần suất / quá tải.
        return Err(if matches!(status.as_u16(), 429 | 503 | 529) {
            ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "Dịch vụ AI đang bận, thử lại sau ít phút.").coded("ai_busy")
        } else {
            upstream("Dịch vụ AI báo lỗi, thử lại sau.")
        });
    }
    match value.get("stop_reason").and_then(Value::as_str) {
        Some("refusal") => return Err(upstream("AI từ chối xem ô này.")),
        Some("max_tokens") => return Err(upstream("Câu trả lời của AI bị cắt ngắn.")),
        _ => {}
    }
    let text: String = value
        .get("content")
        .and_then(Value::as_array)
        .map(|blocks| {
            blocks
                .iter()
                .filter(|b| b.get("type").and_then(Value::as_str) == Some("text"))
                .filter_map(|b| b.get("text").and_then(Value::as_str))
                .collect()
        })
        .unwrap_or_default();
    review_json(&text)
        .and_then(|j| serde_json::from_str(j).ok())
        .ok_or_else(|| upstream(format!("AI trả lời sai định dạng: {}", text.chars().take(200).collect::<String>())))
}

fn unavailable() -> ApiError {
    ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "Máy chủ chưa bật tính năng AI.").coded("ai_unavailable")
}

/// Số ô đã soát trong tháng (giờ VN) của `user`.
pub fn used_this_month(c: &rusqlite::Connection, user: &str, now: i64) -> rusqlite::Result<i64> {
    let m = month_of(now);
    c.query_row(
        "SELECT COUNT(*) FROM ai_usage WHERE user_id = ?1 AND created >= ?2 AND created < ?3",
        params![user, m.start, m.end],
        |r| r.get(0),
    )
}

async fn omr_measure(State(state): State<AiState>, user: Result<AuthUser, ApiError>, body: Bytes) -> ApiResult<Response> {
    let accounts = state.accounts.clone();
    let enforced = license::enforced(&accounts);
    let user = match user {
        Ok(u) => Some(u),
        Err(e) if enforced && e.status == StatusCode::UNAUTHORIZED => {
            return Err(ApiError::new(StatusCode::UNAUTHORIZED, "Hãy đăng nhập để dùng AI soát bản nhạc.").coded("sign_in_required"));
        }
        Err(e) if enforced => return Err(e),
        Err(_) => None,
    };
    if state.cfg.api_key.is_none() {
        return Err(unavailable());
    }
    let req: MeasureRequest = parse_json(&body)?;
    let image = check_request(&req)?;
    let key = cache_key(&state.cfg.model, &req, &image);

    let k = key.clone();
    let hit: Option<String> = accounts
        .db
        .call(move |c| Ok(c.query_row("SELECT result FROM ai_cache WHERE key = ?1", params![k], |r| r.get(0)).optional()?))
        .await?;
    if let Some(Ok(review)) = hit.map(|s| serde_json::from_str::<Review>(&s)) {
        return Ok(Json(json!({ "review": review, "cached": true })).into_response());
    }

    // Trừ lượt trước khi gọi (chỉ khi áp gói).
    let usage_id = new_id("ai");
    if enforced && let Some(u) = &user {
        let (uid, id, monthly, now, st) = (u.id.clone(), usage_id.clone(), state.cfg.monthly, accounts.now(), accounts.clone());
        accounts
            .db
            .call(move |c| {
                let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
                license::require_pro(&tx, &st, &uid, now, "AI soát bản nhạc thuộc gói Pro. Dùng thử miễn phí hoặc nâng cấp để dùng.")?;
                let used = used_this_month(&tx, &uid, now)?;
                if used >= monthly {
                    return Err(ApiError::forbidden(format!(
                        "Bạn đã dùng hết {monthly} lượt AI soát ô nhịp của tháng này. Hạn mức sẽ được làm mới vào đầu tháng sau."
                    ))
                    .coded("ai_quota")
                    .with("used", json!(used))
                    .with("limit", json!(monthly))
                    .with("resets", json!(month_of(now).end)));
                }
                tx.execute("INSERT INTO ai_usage (id, user_id, created) VALUES (?1, ?2, ?3)", params![id, uid, now])?;
                tx.commit()?;
                Ok(())
            })
            .await?;
    }

    let result = call_model(&state, &req, req.image.trim()).await;
    let mut review = match result {
        Ok(r) => r,
        Err(e) => {
            let id = usage_id.clone();
            let _ = accounts.db.call(move |c| Ok(c.execute("DELETE FROM ai_usage WHERE id = ?1", params![id])?)).await;
            return Err(e);
        }
    };
    if let Err(why) = validate(&review, &req) {
        review = Review {
            verdict: "unsure".into(),
            explanation: format!("{} (Đề xuất của AI không hợp lệ: {why}.)", review.explanation.trim()),
            notes: Vec::new(),
        };
    } else if review.verdict != "fix" {
        review.notes.clear();
    }
    review.explanation = review.explanation.chars().take(1000).collect();

    let (k, v, now) = (key, serde_json::to_string(&review).unwrap_or_default(), accounts.now());
    let _ = accounts
        .db
        .call(move |c| Ok(c.execute("INSERT OR REPLACE INTO ai_cache (key, result, created) VALUES (?1, ?2, ?3)", params![k, v, now])?))
        .await;
    Ok(Json(json!({ "review": review, "cached": false })).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req(expected: u32) -> MeasureRequest {
        MeasureRequest {
            image: String::new(),
            media_type: "image/png".into(),
            measure_xml: "<measure/>".into(),
            context: String::new(),
            divisions: 2,
            expected_duration: expected,
            staves: 2,
            measure: "1".into(),
            warnings: Vec::new(),
        }
    }

    fn note(staff: u32, voice: u32, step: &str, duration: u32, chord: bool) -> Note {
        Note {
            staff,
            voice,
            rest: step.is_empty(),
            chord,
            step: step.into(),
            alter: 0,
            octave: if step.is_empty() { 0 } else { 4 },
            duration,
            kind: "quarter".into(),
            dots: 0,
            tuplet_actual: 0,
            tuplet_normal: 0,
            tie_start: false,
            tie_stop: false,
        }
    }

    fn fix(notes: Vec<Note>) -> Review {
        Review { verdict: "fix".into(), explanation: "x".into(), notes }
    }

    #[test]
    fn parses_proxy_bodies() {
        let msg = r#"{"type":"message","content":[{"type":"text","text":"x"}],"stop_reason":"end_turn"}"#;
        // JSON thường, JSON + đuôi "data: [DONE]" (proxy kiểu OpenAI).
        for body in [msg.to_string(), format!("{msg}data: [DONE]

"), format!("{msg}

data: [DONE]")] {
            assert_eq!(parse_message_body(&body).unwrap()["stop_reason"], "end_turn", "{body}");
        }
        // Luồng SSE.
        let sse = "event: message_start
data: {\"type\":\"message_start\",\"message\":{\"type\":\"message\",\"content\":[]}}

                   event: content_block_delta
data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"{\\\"a\\\":\"}}

                   event: content_block_delta
data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"1}\"}}

                   event: message_delta
data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"}}

data: [DONE]
";
        let m = parse_message_body(sse).unwrap();
        assert_eq!((m["content"][0]["text"].as_str(), m["stop_reason"].as_str()), (Some("{\"a\":1}"), Some("end_turn")));
        assert!(parse_message_body("<html>bad gateway</html>").is_none());
        // Câu trả lời bọc ```json … ```.
        assert_eq!(review_json("Đây:
```json
{\"verdict\":\"ok\"}
```"), Some("{\"verdict\":\"ok\"}"));
        assert_eq!(review_json("không có"), None);
    }

    #[test]
    fn valid_two_voice_measure_with_chord() {
        // 2/4, divisions 2 → 4: tay phải C4+E4 (hợp âm), D4; tay trái lặng trắng.
        let r = fix(vec![
            note(1, 1, "C", 2, false),
            note(1, 1, "E", 2, true),
            note(1, 1, "D", 2, false),
            note(2, 5, "", 4, false),
        ]);
        assert_eq!(validate(&r, &req(4)), Ok(()));
    }

    #[test]
    fn rejects_overfull_short_and_scattered_voices() {
        let over = fix(vec![note(1, 1, "C", 4, false), note(1, 1, "D", 2, false)]);
        assert!(validate(&over, &req(4)).unwrap_err().contains("dài"));
        let short = fix(vec![note(1, 1, "C", 2, false)]);
        assert!(validate(&short, &req(4)).unwrap_err().contains("không bè nào đủ"));
        let scattered = fix(vec![note(1, 1, "C", 2, false), note(2, 5, "C", 4, false), note(1, 1, "D", 2, false)]);
        assert!(validate(&scattered, &req(4)).unwrap_err().contains("không liền"));
        let lonely_chord = fix(vec![note(1, 1, "C", 4, true)]);
        assert!(validate(&lonely_chord, &req(4)).is_err());
        let bad_staff = fix(vec![note(3, 1, "C", 4, false)]);
        assert!(validate(&bad_staff, &req(4)).is_err());
        // ok / unsure không cần nốt.
        assert_eq!(validate(&Review { verdict: "ok".into(), explanation: String::new(), notes: vec![] }, &req(4)), Ok(()));
    }
}
