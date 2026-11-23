//! Test tích hợp AI soát bản nhận dạng (`ai.rs`): router thật + DB tạm, dịch vụ AI là một máy chủ giả (axum, cổng
//! ngẫu nhiên) trỏ qua `base_url` — kiểm request gửi đi (khoá, mô hình, ảnh, schema) và cách máy chủ xử lý trả lời.

use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::Body;
use axum::http::{HeaderMap, Method, Request, StatusCode, header};
use axum::routing::post;
use http_body_util::BodyExt;
use piem_server::account::{self, AccountState, Config, Db, GoogleVerifier, Mailer};
use piem_server::ai::{AiConfig, AiState};
use serde_json::{Value, json};
use tower::ServiceExt;

/// Trả lời mô hình giả sẽ gửi (status, body) + các request nhận được.
#[derive(Clone, Default)]
struct Mock {
    reply: Arc<Mutex<(u16, Value)>>,
    seen: Arc<Mutex<Vec<(HeaderMap, Value)>>>,
}

async fn start_mock(mock: Mock) -> String {
    let m = mock.clone();
    let app = Router::new().route(
        "/v1/messages",
        post(move |headers: HeaderMap, body: axum::Json<Value>| {
            let m = m.clone();
            async move {
                m.seen.lock().unwrap().push((headers, body.0));
                let (status, reply) = m.reply.lock().unwrap().clone();
                (StatusCode::from_u16(status).unwrap(), axum::Json(reply))
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    format!("http://{addr}")
}

fn message(review: Value) -> Value {
    json!({
        "id": "msg_1", "type": "message", "role": "assistant", "model": "claude-opus-5-5",
        "stop_reason": "end_turn",
        "content": [{ "type": "thinking", "thinking": "", "signature": "x" }, { "type": "text", "text": review.to_string() }],
        "usage": { "input_tokens": 10, "output_tokens": 10 }
    })
}

struct T {
    app: Router,
    state: AccountState,
    dir: std::path::PathBuf,
}

impl Drop for T {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

async fn setup(base_url: &str, key: Option<&str>, monthly: i64) -> T {
    let dir = std::env::temp_dir().join(format!("piem-ai-test-{}", uuid::Uuid::new_v4().simple()));
    let db = Db::open(&dir.join("piem.db")).unwrap();
    let mut cfg = Config::new("https://piano.example.com");
    cfg.dev = true;
    cfg.trust_proxy = true;
    cfg.content_dir = dir.join("content");
    let state = AccountState::new(cfg, db, Mailer::Log, GoogleVerifier::new(None));
    let ai = AiConfig { base_url: base_url.into(), api_key: key.map(String::from), bearer: false, model: "claude-opus-5-5".into(), monthly };
    let app = piem_server::ai::router(AiState::new(ai, state.clone())).merge(account::router(state.clone()));
    T { app, state, dir }
}

impl T {
    async fn req(&self, method: Method, uri: &str, auth: Option<&str>, body: Option<Value>) -> (StatusCode, Value) {
        let mut b = Request::builder().method(method).uri(uri).header("x-real-ip", "10.0.0.2");
        if let Some(t) = auth {
            b = b.header(header::AUTHORIZATION, format!("Bearer {t}"));
        }
        let req = match body {
            Some(v) => b.header(header::CONTENT_TYPE, "application/json").body(Body::from(v.to_string())).unwrap(),
            None => b.body(Body::empty()).unwrap(),
        };
        let res = self.app.clone().oneshot(req).await.unwrap();
        let status = res.status();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        (status, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    async fn login(&self, email: &str) -> String {
        let (s, b) = self.req(Method::POST, "/api/auth/email", None, Some(json!({ "email": email }))).await;
        assert_eq!(s, StatusCode::OK, "{b:?}");
        let code = b["devCode"].as_str().unwrap().to_string();
        let (_, b) = self.req(Method::POST, "/api/auth/email/verify", None, Some(json!({ "email": email, "code": code }))).await;
        b["token"].as_str().unwrap().to_string()
    }

    async fn grant_pro(&self, email: &str) {
        let (email, now) = (email.to_string(), self.state.now());
        self.state.db.call(move |c| Ok(account::license::grant(c, &email, "pro", None, now))).await.unwrap().unwrap();
    }

    async fn used(&self, tok: &str) -> i64 {
        let (_, me) = self.req(Method::GET, "/api/me", Some(tok), None).await;
        let (uid, now) = (me["id"].as_str().unwrap().to_string(), self.state.now());
        self.state.db.call(move |c| Ok(piem_server::ai::used_this_month(c, &uid, now)?)).await.unwrap()
    }
}

/// Ô 2/4, divisions 2 (expected 4), piano 2 khuông.
fn measure(xml_tag: &str) -> Value {
    json!({
        "image": "iVBORw0KGgo=", "mediaType": "image/png",
        "measureXml": format!("<measure number=\"3\">{xml_tag}</measure>"),
        "context": "clefs: G2 / F4; key: 0 (C major); time: 2/4",
        "divisions": 2, "expectedDuration": 4, "staves": 2, "measure": "3",
        "warnings": ["Ô nhịp 3: tay trái nằm cao hơn tay phải"]
    })
}

fn note(staff: u32, voice: u32, step: &str, duration: u32, chord: bool) -> Value {
    let rest = step.is_empty();
    json!({ "staff": staff, "voice": voice, "rest": rest, "chord": chord, "step": step, "alter": 0,
            "octave": if rest { 0 } else { 4 }, "duration": duration, "type": if duration == 4 { "half" } else { "quarter" },
            "dots": 0, "tupletActual": 0, "tupletNormal": 0, "tieStart": false, "tieStop": false })
}

#[tokio::test]
async fn health_reports_whether_key_is_configured() {
    let t = setup("http://127.0.0.1:9", None, 300).await;
    assert_eq!(t.req(Method::GET, "/api/ai/health", None, None).await.1, json!({ "ok": false }));
    let tok = t.login("a@example.com").await;
    t.grant_pro("a@example.com").await;
    let (s, b) = t.req(Method::POST, "/api/ai/omr-measure", Some(&tok), Some(measure("<note/>"))).await;
    assert_eq!((s, b["code"].as_str()), (StatusCode::SERVICE_UNAVAILABLE, Some("ai_unavailable")));
    let t = setup("http://127.0.0.1:9", Some("k"), 300).await;
    assert_eq!(t.req(Method::GET, "/api/ai/health", None, None).await.1["ok"], true);
}

#[tokio::test]
async fn pro_gets_validated_fix_cache_and_quota() {
    let mock = Mock::default();
    let fix = json!({ "verdict": "fix", "explanation": "Nốt thứ 2 là Mi, không phải Rê.",
                      "notes": [note(1, 1, "C", 2, false), note(1, 1, "E", 2, true), note(1, 1, "E", 2, false), note(2, 5, "", 4, false)] });
    *mock.reply.lock().unwrap() = (200, message(fix.clone()));
    let base = start_mock(mock.clone()).await;
    let t = setup(&base, Some("sk-test"), 2).await;

    // Chưa đăng nhập → 401; Free → 403 pro_required, chưa gọi AI.
    let (s, b) = t.req(Method::POST, "/api/ai/omr-measure", None, Some(measure("<note/>"))).await;
    assert_eq!((s, b["code"].as_str()), (StatusCode::UNAUTHORIZED, Some("sign_in_required")));
    let tok = t.login("pro@example.com").await;
    let (s, b) = t.req(Method::POST, "/api/ai/omr-measure", Some(&tok), Some(measure("<note/>"))).await;
    assert_eq!((s, b["code"].as_str()), (StatusCode::FORBIDDEN, Some("pro_required")), "{b:?}");
    assert!(mock.seen.lock().unwrap().is_empty());

    // Pro → đề xuất hợp lệ, trừ 1 lượt.
    t.grant_pro("pro@example.com").await;
    let (s, b) = t.req(Method::POST, "/api/ai/omr-measure", Some(&tok), Some(measure("<note/>"))).await;
    assert_eq!(s, StatusCode::OK, "{b:?}");
    assert_eq!((b["review"]["verdict"].as_str(), b["cached"].as_bool()), (Some("fix"), Some(false)));
    assert_eq!(b["review"]["notes"].as_array().unwrap().len(), 4);
    assert_eq!(t.used(&tok).await, 1);

    // Request gửi tới dịch vụ AI: khoá, phiên bản, mô hình, ảnh, schema, prompt có cache.
    {
        let seen = mock.seen.lock().unwrap();
        let (h, body) = &seen[0];
        assert_eq!(h.get("x-api-key").unwrap(), "sk-test");
        assert_eq!(h.get("anthropic-version").unwrap(), "2023-06-01");
        assert_eq!(body["model"], "claude-opus-5-5");
        assert_eq!(body["output_config"]["format"]["type"], "json_schema");
        assert_eq!(body["system"][0]["cache_control"]["type"], "ephemeral");
        let content = &body["messages"][0]["content"];
        assert_eq!(content[0]["source"]["media_type"], "image/png");
        assert_eq!(content[0]["source"]["data"], "iVBORw0KGgo=");
        let text = content[1]["text"].as_str().unwrap();
        assert!(text.contains("<measure number=\"3\">") && text.contains("tay trái nằm cao hơn") && text.contains("expected measure duration = 4"));
    }

    // Cùng ô → cache, không gọi lại, không trừ lượt.
    let (_, b) = t.req(Method::POST, "/api/ai/omr-measure", Some(&tok), Some(measure("<note/>"))).await;
    assert_eq!(b["cached"], true);
    assert_eq!(mock.seen.lock().unwrap().len(), 1);
    assert_eq!(t.used(&tok).await, 1);

    // Đề xuất sai (bè thiếu độ dài) → "unsure", bỏ nốt, kèm lý do.
    *mock.reply.lock().unwrap() = (200, message(json!({ "verdict": "fix", "explanation": "Sửa.", "notes": [note(1, 1, "C", 2, false)] })));
    let (_, b) = t.req(Method::POST, "/api/ai/omr-measure", Some(&tok), Some(measure("<note>2</note>"))).await;
    assert_eq!(b["review"]["verdict"], "unsure");
    assert!(b["review"]["notes"].as_array().unwrap().is_empty());
    assert!(b["review"]["explanation"].as_str().unwrap().contains("không hợp lệ"), "{b:?}");
    assert_eq!(t.used(&tok).await, 2);

    // Hết hạn mức (2) → 403 ai_quota, không gọi AI.
    let calls = mock.seen.lock().unwrap().len();
    let (s, b) = t.req(Method::POST, "/api/ai/omr-measure", Some(&tok), Some(measure("<note>3</note>"))).await;
    assert_eq!((s, b["code"].as_str(), b["limit"].as_i64()), (StatusCode::FORBIDDEN, Some("ai_quota"), Some(2)));
    assert_eq!(mock.seen.lock().unwrap().len(), calls);
}

#[tokio::test]
async fn upstream_errors_refund_and_bad_input_is_rejected() {
    let mock = Mock::default();
    *mock.reply.lock().unwrap() = (503, json!({ "error": { "message": "[claude/claude-opus-5-5] [429]: rate_limit_error" } }));
    let base = start_mock(mock.clone()).await;
    let t = setup(&base, Some("sk-test"), 300).await;
    let tok = t.login("p@example.com").await;
    t.grant_pro("p@example.com").await;

    let (s, b) = t.req(Method::POST, "/api/ai/omr-measure", Some(&tok), Some(measure("<note/>"))).await;
    assert_eq!((s, b["code"].as_str()), (StatusCode::SERVICE_UNAVAILABLE, Some("ai_busy")));
    assert_eq!(t.used(&tok).await, 0, "lỗi dịch vụ → hoàn lượt");

    // Mô hình từ chối → 502, hoàn lượt.
    *mock.reply.lock().unwrap() = (200, json!({ "type": "message", "role": "assistant", "stop_reason": "refusal", "content": [] }));
    let (s, b) = t.req(Method::POST, "/api/ai/omr-measure", Some(&tok), Some(measure("<note/>"))).await;
    assert_eq!((s, b["code"].as_str()), (StatusCode::SERVICE_UNAVAILABLE, Some("ai_failed")));
    assert_eq!(t.used(&tok).await, 0);

    // Đầu vào sai → 400, không gọi AI.
    let calls = mock.seen.lock().unwrap().len();
    for bad in [
        json!({ "mediaType": "image/gif" }),
        json!({ "image": "không phải base64!" }),
        json!({ "measureXml": "<score-partwise/>" }),
        json!({ "expectedDuration": 0 }),
    ] {
        let mut m = measure("<note/>");
        for (k, v) in bad.as_object().unwrap() {
            m[k] = v.clone();
        }
        let (s, _) = t.req(Method::POST, "/api/ai/omr-measure", Some(&tok), Some(m)).await;
        assert_eq!(s, StatusCode::BAD_REQUEST);
    }
    assert_eq!(mock.seen.lock().unwrap().len(), calls);
}
