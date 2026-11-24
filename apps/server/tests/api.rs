//! Test tích hợp API tài khoản / bài / chia sẻ / tiến độ: dựng router thật với DB SQLite tạm, gọi bằng `oneshot`.

use std::path::PathBuf;
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::http::{HeaderMap, Method, Request, StatusCode, header};
use http_body_util::BodyExt;
use piem_server::account::{self, AccountState, Config, Db, GoogleVerifier, Mailer, Rate};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tower::ServiceExt;

const CONTENT_TOKEN: &str = "test-publish-token-0123456789";
const GOOGLE_CLIENT: &str = "test-client.apps.googleusercontent.com";
const TEST_KEY_PEM: &str = include_str!("test_google_rsa.pem");
/// Modulus (base64url) của khoá trong `test_google_rsa.pem` (tạo một lần bằng openssl, chỉ dùng cho test).
const TEST_KEY_N: &str = "zaKO8Y6kfPXq_roDHl6h6i0gpskzWZmt6Pxgn9JGN7-p2AX8wUhGJHP2AJZNGLjga4x2d-2Cudn72BQVS4JQdEBpaOtFO1gGTILPp0zs6HOhJW1ZxyrpnA2J2Ev7ED_nxAkYrZLndKWQroc7YWWrVy3WvLWA0eQqnMO-Sd69n5jR_nnTFpGElpC8g1CU3b9CK76BfAh-IUG4uQCnEco64siUrcccv8QUa14LxyLgbxN31rIue_KYNz3yB7hWSnGMS6vGKqsiV1EsGCN-PHwLFMp9LqkT4q3UYf90b8tPKBYLb5jOivy80P7L21ykdJfvK32dJJugZLZOMjaakgzcOQ";

struct T {
    app: Router,
    state: AccountState,
    dir: PathBuf,
}

impl Drop for T {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn setup_with(f: impl FnOnce(&mut Config)) -> T {
    let dir = std::env::temp_dir().join(format!("piem-server-test-{}", uuid::Uuid::new_v4().simple()));
    let db = Db::open(&dir.join("piem.db")).unwrap();
    let mut cfg = Config::new("https://piano.example.com");
    cfg.dev = true;
    cfg.trust_proxy = true;
    cfg.content_dir = dir.join("content");
    cfg.content_token = Some(CONTENT_TOKEN.into());
    f(&mut cfg);
    let jwks = json!({ "keys": [{ "kty": "RSA", "alg": "RS256", "use": "sig", "kid": "k1", "n": TEST_KEY_N, "e": "AQAB" }] });
    let google = GoogleVerifier::with_static_jwks(GOOGLE_CLIENT, &jwks.to_string());
    let state = AccountState::new(cfg, db, Mailer::Log, google);
    let omr = piem_server::jobs::AppState::new(
        Err("không có Audiveris trong test".into()),
        omr::Cache::new(dir.join("cache")),
        dir.join("work"),
        Duration::from_secs(60),
        state.clone(),
    );
    let app = piem_server::omr_router(omr).merge(account::router(state.clone()));
    T { app, state, dir }
}

fn setup() -> T {
    setup_with(|_| {})
}

struct Res {
    status: StatusCode,
    headers: HeaderMap,
    body: Value,
}

impl T {
    async fn req(&self, method: Method, uri: &str, auth: Option<&str>, body: Option<Value>, extra: &[(&str, &str)]) -> Res {
        let mut b = Request::builder().method(method).uri(uri);
        if !extra.iter().any(|(k, _)| k.eq_ignore_ascii_case("x-real-ip")) {
            b = b.header("x-real-ip", "10.0.0.1");
        }
        if let Some(t) = auth {
            b = b.header(header::AUTHORIZATION, format!("Bearer {t}"));
        }
        for (k, v) in extra {
            b = b.header(*k, *v);
        }
        let req = match body {
            Some(v) => b.header(header::CONTENT_TYPE, "application/json").body(Body::from(v.to_string())).unwrap(),
            None => b.body(Body::empty()).unwrap(),
        };
        let res = self.app.clone().oneshot(req).await.unwrap();
        let status = res.status();
        let headers = res.headers().clone();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        let body = if bytes.is_empty() { Value::Null } else { serde_json::from_slice(&bytes).unwrap_or(Value::Null) };
        Res { status, headers, body }
    }

    async fn get(&self, uri: &str, auth: Option<&str>) -> Res {
        self.req(Method::GET, uri, auth, None, &[]).await
    }

    async fn post(&self, uri: &str, auth: Option<&str>, body: Value) -> Res {
        self.req(Method::POST, uri, auth, Some(body), &[]).await
    }

    async fn put(&self, uri: &str, auth: Option<&str>, body: Value) -> Res {
        self.req(Method::PUT, uri, auth, Some(body), &[]).await
    }

    async fn patch(&self, uri: &str, auth: Option<&str>, body: Value) -> Res {
        self.req(Method::PATCH, uri, auth, Some(body), &[]).await
    }

    async fn delete(&self, uri: &str, auth: Option<&str>) -> Res {
        self.req(Method::DELETE, uri, auth, None, &[]).await
    }

    /// Cấp gói (`pro` | `free`) cho tài khoản đã có, như lệnh admin `piem-server grant`.
    async fn grant(&self, email: &str, plan: &str) {
        let (email, plan, now) = (email.to_string(), plan.to_string(), self.state.now());
        self.state.db.call(move |c| Ok(account::license::grant(c, &email, &plan, None, now))).await.unwrap().unwrap();
    }

    /// Đăng nhập rồi cấp Pro (Sáng tác — lưu bài, chia sẻ, mời sửa — chỉ dành cho Pro khi áp gói).
    async fn login_pro(&self, email: &str) -> String {
        let tok = self.login(email).await;
        self.grant(email, "pro").await;
        tok
    }

    /// Gửi file lên `POST /api/omr` (multipart, trường `file`).
    async fn omr_upload(&self, auth: Option<&str>, filename: &str, bytes: &[u8]) -> Res {
        const B: &str = "piem-test-boundary";
        let mut body = format!(
            "--{B}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\nContent-Type: application/octet-stream\r\n\r\n"
        )
        .into_bytes();
        body.extend_from_slice(bytes);
        body.extend(format!("\r\n--{B}--\r\n").bytes());
        let mut b = Request::builder()
            .method(Method::POST)
            .uri("/api/omr")
            .header(header::CONTENT_TYPE, format!("multipart/form-data; boundary={B}"));
        if let Some(t) = auth {
            b = b.header(header::AUTHORIZATION, format!("Bearer {t}"));
        }
        let res = self.app.clone().oneshot(b.body(Body::from(body)).unwrap()).await.unwrap();
        let status = res.status();
        let headers = res.headers().clone();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        Res { status, headers, body: serde_json::from_slice(&bytes).unwrap_or(Value::Null) }
    }

    /// Ghi sẵn `pages` trang OMR đã dùng (lúc này) cho tài khoản có token `tok`.
    async fn use_omr_pages(&self, tok: &str, pages: i64) {
        let uid = self.get("/api/me", Some(tok)).await.body["id"].as_str().unwrap().to_string();
        let now = self.state.now();
        self.state
            .db
            .call(move |c| {
                let job = uuid::Uuid::new_v4().simple().to_string();
                c.execute("INSERT INTO omr_usage (job_id, user_id, pages, created) VALUES (?1, ?2, ?3, ?4)", rusqlite::params![job, uid, pages, now])?;
                Ok(())
            })
            .await
            .unwrap();
    }

    /// Đăng nhập bằng email (chế độ dev: lấy mã từ `devCode`) → token.
    async fn login(&self, email: &str) -> String {
        let r = self.post("/api/auth/email", None, json!({ "email": email })).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        let code = r.body["devCode"].as_str().expect("devCode").to_string();
        let r = self.post("/api/auth/email/verify", None, json!({ "email": email, "code": code })).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        r.body["token"].as_str().unwrap().to_string()
    }
}

fn composition(id: &str, title: &str, notes: usize) -> Value {
    let notes: Vec<Value> = (0..notes)
        .map(|i| json!({ "id": format!("n{i}"), "tick": i * 480, "dur": 480, "midi": 60 + (i % 12), "vel": 80, "staff": 1 }))
        .collect();
    json!({
        "version": 1, "id": id, "title": title, "composer": "Tác giả", "created": 1, "modified": 2, "ppq": 480,
        "meters": [{ "tick": 0, "beats": 4, "beatType": 4 }],
        "tempos": [{ "tick": 0, "bpm": 100 }],
        "keys": [{ "tick": 0, "fifths": 0, "mode": "major" }],
        "parts": [{ "id": "p1", "name": "Piano", "instrument": "piano", "staves": 2, "volume": 1, "pan": 0,
                    "muted": false, "solo": false, "notes": notes }],
        "marks": []
    })
}

fn sha(s: &str) -> Vec<u8> {
    Sha256::digest(s.as_bytes()).to_vec()
}

// ---------------------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn email_login_me_logout() {
    let t = setup();
    let r = t.post("/api/auth/email", None, json!({ "email": "  An@Example.com " })).await;
    assert_eq!(r.status, StatusCode::OK);
    let code = r.body["devCode"].as_str().unwrap().to_string();
    assert_eq!(code.len(), 6);

    // Sai mã → còn 4 lần.
    let wrong = if code == "000000" { "111111" } else { "000000" };
    let r = t.post("/api/auth/email/verify", None, json!({ "email": "an@example.com", "code": wrong })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    assert_eq!(r.body["attemptsLeft"], 4);

    let r = t.post("/api/auth/email/verify", None, json!({ "email": "AN@example.com", "code": code })).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let token = r.body["token"].as_str().unwrap().to_string();
    assert_eq!(r.body["user"]["email"], "an@example.com");
    let cookie = r.headers.get(header::SET_COOKIE).unwrap().to_str().unwrap().to_string();
    assert!(cookie.contains("HttpOnly") && cookie.contains("Secure") && cookie.contains("SameSite=Lax"), "{cookie}");

    // Mã đã dùng không dùng lại được.
    let r = t.post("/api/auth/email/verify", None, json!({ "email": "an@example.com", "code": code })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);

    let r = t.get("/api/me", Some(&token)).await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.body["email"], "an@example.com");

    // Cookie cũng dùng được.
    let r = t.req(Method::GET, "/api/me", None, None, &[("cookie", &format!("x=1; piem_session={token}"))]).await;
    assert_eq!(r.status, StatusCode::OK);

    // Không có phiên / phiên sai → 401.
    assert_eq!(t.get("/api/me", None).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(t.get("/api/me", Some("sai")).await.status, StatusCode::UNAUTHORIZED);

    // Đăng nhập lần hai cùng email → cùng tài khoản.
    let token2 = t.login("an@example.com").await;
    let id1 = t.get("/api/me", Some(&token)).await.body["id"].clone();
    assert_eq!(t.get("/api/me", Some(&token2)).await.body["id"], id1);

    let r = t.post("/api/auth/logout", Some(&token), json!({})).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    assert_eq!(t.get("/api/me", Some(&token)).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(t.get("/api/me", Some(&token2)).await.status, StatusCode::OK);
}

#[tokio::test]
async fn dev_code_only_in_dev_mode() {
    let t = setup_with(|c| c.dev = false);
    let r = t.post("/api/auth/email", None, json!({ "email": "a@example.com" })).await;
    assert_eq!(r.status, StatusCode::OK);
    assert!(r.body.get("devCode").is_none());
    let r = t.get("/api/auth/config", None).await;
    assert_eq!(r.body["emailDelivery"], "log");
    assert_eq!(r.body["googleClientId"], GOOGLE_CLIENT);
    assert_eq!(r.body["dev"], false);
}

#[tokio::test]
async fn invalid_email_rejected() {
    let t = setup();
    let r = t.post("/api/auth/email", None, json!({ "email": "khong-hop-le" })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    assert!(r.body["error"].is_string());
    let r = t.post("/api/auth/email", None, json!({ "khac": 1 })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn code_attempts_and_expiry() {
    let t = setup();
    let code = t.post("/api/auth/email", None, json!({ "email": "b@example.com" })).await.body["devCode"].as_str().unwrap().to_string();
    let wrong = if code == "000000" { "111111" } else { "000000" };
    for _ in 0..4 {
        let r = t.post("/api/auth/email/verify", None, json!({ "email": "b@example.com", "code": wrong })).await;
        assert_eq!(r.status, StatusCode::BAD_REQUEST);
        assert_eq!(r.body["code"], "code_wrong");
    }
    // Lần sai thứ 5 → huỷ mã.
    let r = t.post("/api/auth/email/verify", None, json!({ "email": "b@example.com", "code": wrong })).await;
    assert_eq!(r.body["code"], "code_too_many", "{:?}", r.body);
    let r = t.post("/api/auth/email/verify", None, json!({ "email": "b@example.com", "code": code })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);

    // Hết hạn sau 15 phút.
    let code = t.post("/api/auth/email", None, json!({ "email": "c@example.com" })).await.body["devCode"].as_str().unwrap().to_string();
    t.state.advance_clock(16 * 60 * 1000);
    let r = t.post("/api/auth/email/verify", None, json!({ "email": "c@example.com", "code": code })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    assert_eq!(r.body["code"], "code_expired");
    assert!(r.body["error"].as_str().unwrap().contains("hết hạn"));
}

#[tokio::test]
async fn email_link_sets_cookie_and_redirects() {
    let t = setup();
    // Tạo mã như khi gửi thư, rồi thay link_hash bằng token đã biết (thư chỉ có ở SMTP).
    t.post("/api/auth/email", None, json!({ "email": "link@example.com" })).await;
    let h = sha("link-token-123");
    t.state
        .db
        .call(move |c| Ok(c.execute("UPDATE login_codes SET link_hash = ?1 WHERE email = 'link@example.com'", [h])?))
        .await
        .unwrap();
    let r = t.get("/api/auth/email/link?token=link-token-123", None).await;
    assert_eq!(r.status, StatusCode::SEE_OTHER);
    assert_eq!(r.headers[header::LOCATION], "https://piano.example.com/?login=ok");
    let cookie = r.headers[header::SET_COOKIE].to_str().unwrap();
    let token = cookie.split(';').next().unwrap().strip_prefix("piem_session=").unwrap().to_string();
    assert_eq!(t.get("/api/me", Some(&token)).await.body["email"], "link@example.com");
    // Dùng lại link → hỏng.
    let r = t.get("/api/auth/email/link?token=link-token-123", None).await;
    assert_eq!(r.headers[header::LOCATION], "https://piano.example.com/?login=expired");
    assert!(r.headers.get(header::SET_COOKIE).is_none());
}

#[tokio::test]
async fn pieces_put_conflict_history() {
    let t = setup();
    let a = t.login_pro("a@example.com").await;
    let id = "piece-1";

    // Bài mới phải có baseRev 0.
    let r = t.put(&format!("/api/pieces/{id}"), Some(&a), json!({ "baseRev": 3, "data": composition(id, "Bài 1", 4) })).await;
    assert_eq!(r.status, StatusCode::CONFLICT);
    assert_eq!(r.body["rev"], 0);
    assert!(r.body["data"].is_null());

    let r = t.put(&format!("/api/pieces/{id}"), Some(&a), json!({ "baseRev": 0, "data": composition(id, "Bài 1", 4) })).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(r.body["rev"], 1);

    t.state.advance_clock(11 * 60 * 1000); // khung lịch sử mới
    let r = t.put(&format!("/api/pieces/{id}"), Some(&a), json!({ "baseRev": 1, "data": composition(id, "Bài 1 (sửa)", 5) })).await;
    assert_eq!(r.body["rev"], 2);

    // Máy khác còn ở rev 1 → 409 kèm bản trên máy chủ.
    let r = t.put(&format!("/api/pieces/{id}"), Some(&a), json!({ "baseRev": 1, "data": composition(id, "Máy khác", 6) })).await;
    assert_eq!(r.status, StatusCode::CONFLICT);
    assert_eq!(r.body["rev"], 2);
    assert_eq!(r.body["data"]["title"], "Bài 1 (sửa)");
    assert_eq!(r.body["data"]["parts"][0]["notes"].as_array().unwrap().len(), 5);

    let r = t.get(&format!("/api/pieces/{id}"), Some(&a)).await;
    assert_eq!(r.body["rev"], 2);
    assert_eq!(r.body["role"], "owner");
    assert_eq!(r.body["data"]["composer"], "Tác giả");

    let r = t.get("/api/pieces", Some(&a)).await;
    let list = r.body["pieces"].as_array().unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0]["title"], "Bài 1 (sửa)");
    assert_eq!(list[0]["owner"], "a@example.com");
    assert_eq!(list[0]["deleted"], false);

    // Lịch sử: 2 bản (khác khung 10 phút); lần lưu liền ngay sau gộp vào bản cuối.
    let r = t.put(&format!("/api/pieces/{id}"), Some(&a), json!({ "baseRev": 2, "data": composition(id, "Bài 1 v3", 7) })).await;
    assert_eq!(r.body["rev"], 3);
    let r = t.get(&format!("/api/pieces/{id}/history"), Some(&a)).await;
    let revs: Vec<i64> = r.body["history"].as_array().unwrap().iter().map(|h| h["rev"].as_i64().unwrap()).collect();
    assert_eq!(revs, vec![3, 1]);
    assert_eq!(r.body["history"][0]["author"], "a@example.com");
    let r = t.get(&format!("/api/pieces/{id}/history/1"), Some(&a)).await;
    assert_eq!(r.body["data"]["title"], "Bài 1");
    assert_eq!(t.get(&format!("/api/pieces/{id}/history/2"), Some(&a)).await.status, StatusCode::NOT_FOUND);

    // `since`
    let modified = t.get("/api/pieces", Some(&a)).await.body["pieces"][0]["modified"].as_i64().unwrap();
    assert_eq!(t.get(&format!("/api/pieces?since={}", modified + 1), Some(&a)).await.body["pieces"].as_array().unwrap().len(), 0);

    // Người khác: không thấy, không ghi đè được id.
    let b = t.login_pro("b@example.com").await;
    assert_eq!(t.get(&format!("/api/pieces/{id}"), Some(&b)).await.status, StatusCode::NOT_FOUND);
    let r = t.put(&format!("/api/pieces/{id}"), Some(&b), json!({ "baseRev": 0, "data": composition(id, "Chiếm", 1) })).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    assert_eq!(t.get("/api/pieces", Some(&b)).await.body["pieces"].as_array().unwrap().len(), 0);

    // Xoá mềm → vẫn có trong danh sách với deleted = true; PUT với rev hiện tại khôi phục.
    assert_eq!(t.delete(&format!("/api/pieces/{id}"), Some(&a)).await.status, StatusCode::NO_CONTENT);
    let r = t.get("/api/pieces", Some(&a)).await;
    assert_eq!(r.body["pieces"][0]["deleted"], true);
    let r = t.put(&format!("/api/pieces/{id}"), Some(&a), json!({ "baseRev": 3, "data": composition(id, "Khôi phục", 1) })).await;
    assert_eq!(r.body["rev"], 4);
    assert_eq!(t.get("/api/pieces", Some(&a)).await.body["pieces"][0]["deleted"], false);
}

#[tokio::test]
async fn piece_validation_and_limits() {
    let t = setup_with(|c| {
        c.max_piece_bytes = 4096;
        c.max_pieces_per_user = 2;
    });
    let a = t.login_pro("a@example.com").await;
    // id không khớp
    let r = t.put("/api/pieces/x1", Some(&a), json!({ "baseRev": 0, "data": composition("x2", "T", 1) })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    // không phải object / thiếu parts
    let r = t.put("/api/pieces/x1", Some(&a), json!({ "baseRev": 0, "data": [1, 2] })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    let r = t.put("/api/pieces/x1", Some(&a), json!({ "baseRev": 0, "data": { "version": 1, "id": "x1", "title": "T" } })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    // id có ký tự lạ
    let r = t.put("/api/pieces/a.b", Some(&a), json!({ "baseRev": 0, "data": composition("a.b", "T", 1) })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    // quá lớn
    let r = t.put("/api/pieces/x1", Some(&a), json!({ "baseRev": 0, "data": composition("x1", "T", 200) })).await;
    assert_eq!(r.status, StatusCode::PAYLOAD_TOO_LARGE);
    // giới hạn số bài
    for id in ["x1", "x2"] {
        assert_eq!(t.put(&format!("/api/pieces/{id}"), Some(&a), json!({ "baseRev": 0, "data": composition(id, "T", 1) })).await.status, StatusCode::OK);
    }
    let r = t.put("/api/pieces/x3", Some(&a), json!({ "baseRev": 0, "data": composition("x3", "T", 1) })).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn shares_snapshot_vs_live_and_revoke() {
    let t = setup();
    let a = t.login_pro("a@example.com").await;
    t.put("/api/pieces/s1", Some(&a), json!({ "baseRev": 0, "data": composition("s1", "Bản đầu", 2) })).await;

    let snap = t.post("/api/pieces/s1/shares", Some(&a), json!({ "mode": "snapshot", "allowDownload": true })).await;
    assert_eq!(snap.status, StatusCode::CREATED, "{:?}", snap.body);
    let snap_code = snap.body["code"].as_str().unwrap().to_string();
    assert_eq!(snap_code.len(), 22);
    assert_eq!(snap.body["url"], format!("https://piano.example.com/s/{snap_code}"));
    let live = t.post("/api/pieces/s1/shares", Some(&a), json!({ "mode": "live" })).await;
    let live_code = live.body["code"].as_str().unwrap().to_string();
    assert_eq!(live.body["allowDownload"], false);

    t.put("/api/pieces/s1", Some(&a), json!({ "baseRev": 1, "data": composition("s1", "Bản mới", 3) })).await;

    // Công khai, không cần đăng nhập.
    let r = t.get(&format!("/api/s/{snap_code}"), None).await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.body["title"], "Bản đầu");
    assert_eq!(r.body["mode"], "snapshot");
    assert_eq!(r.body["allowDownload"], true);
    assert_eq!(r.body["rev"], 1);
    assert_eq!(r.body["composer"], "Tác giả");
    assert_eq!(r.body["data"]["parts"][0]["notes"].as_array().unwrap().len(), 2);
    assert_eq!(r.headers["x-robots-tag"], "noindex, nofollow");
    let r = t.get(&format!("/api/s/{live_code}"), None).await;
    assert_eq!(r.body["title"], "Bản mới");
    assert_eq!(r.body["rev"], 2);
    assert_eq!(r.body["data"]["parts"][0]["notes"].as_array().unwrap().len(), 3);

    let r = t.get("/api/pieces/s1/shares", Some(&a)).await;
    assert_eq!(r.body["shares"].as_array().unwrap().len(), 2);

    // Người khác không tạo / tắt được link.
    let b = t.login_pro("b@example.com").await;
    assert_eq!(t.post("/api/pieces/s1/shares", Some(&b), json!({ "mode": "live" })).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.delete(&format!("/api/shares/{snap_code}"), Some(&b)).await.status, StatusCode::NOT_FOUND);

    // Tắt link → 404.
    assert_eq!(t.delete(&format!("/api/shares/{snap_code}"), Some(&a)).await.status, StatusCode::NO_CONTENT);
    assert_eq!(t.get(&format!("/api/s/{snap_code}"), None).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.get(&format!("/api/s/{live_code}"), None).await.status, StatusCode::OK);
    assert_eq!(t.get("/api/s/khong-co-ma-nay", None).await.status, StatusCode::NOT_FOUND);

    // Bài bị xoá → mọi link 404.
    t.delete("/api/pieces/s1", Some(&a)).await;
    assert_eq!(t.get(&format!("/api/s/{live_code}"), None).await.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn collaborators_can_edit() {
    let t = setup();
    let a = t.login_pro("owner@example.com").await;
    t.put("/api/pieces/c1", Some(&a), json!({ "baseRev": 0, "data": composition("c1", "Chung", 1) })).await;
    let r = t.post("/api/pieces/c1/collaborators", Some(&a), json!({ "email": "Friend@Example.com" })).await;
    assert_eq!(r.status, StatusCode::CREATED);
    assert_eq!(r.body["email"], "friend@example.com");
    assert_eq!(t.post("/api/pieces/c1/collaborators", Some(&a), json!({ "email": "owner@example.com" })).await.status, StatusCode::BAD_REQUEST);

    // Người được mời đăng nhập bằng email đó → thấy bài với role edit, sửa được.
    let b = t.login_pro("friend@example.com").await;
    let r = t.get("/api/pieces", Some(&b)).await;
    assert_eq!(r.body["pieces"][0]["id"], "c1");
    assert_eq!(r.body["pieces"][0]["role"], "edit");
    assert_eq!(r.body["pieces"][0]["owner"], "owner@example.com");
    let r = t.put("/api/pieces/c1", Some(&b), json!({ "baseRev": 1, "data": composition("c1", "Bạn sửa", 2) })).await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(t.get("/api/pieces/c1", Some(&a)).await.body["data"]["title"], "Bạn sửa");
    let r = t.get("/api/pieces/c1/history", Some(&a)).await;
    assert_eq!(r.body["history"][0]["author"], "friend@example.com");

    // Người được mời: không xoá bài, không tạo link, không mời thêm.
    assert_eq!(t.delete("/api/pieces/c1", Some(&b)).await.status, StatusCode::FORBIDDEN);
    assert_eq!(t.post("/api/pieces/c1/shares", Some(&b), json!({ "mode": "live" })).await.status, StatusCode::FORBIDDEN);
    assert_eq!(t.post("/api/pieces/c1/collaborators", Some(&b), json!({ "email": "x@example.com" })).await.status, StatusCode::FORBIDDEN);

    let r = t.get("/api/pieces/c1/collaborators", Some(&b)).await;
    assert_eq!(r.body["owner"], "owner@example.com");
    assert_eq!(r.body["collaborators"][0]["email"], "friend@example.com");

    // Người lạ không thấy.
    let c = t.login_pro("stranger@example.com").await;
    assert_eq!(t.get("/api/pieces/c1/collaborators", Some(&c)).await.status, StatusCode::NOT_FOUND);

    // Bỏ lời mời → mất quyền.
    assert_eq!(t.delete("/api/pieces/c1/collaborators/friend%40example.com", Some(&a)).await.status, StatusCode::NO_CONTENT);
    assert_eq!(t.get("/api/pieces/c1", Some(&b)).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.get("/api/pieces", Some(&b)).await.body["pieces"].as_array().unwrap().len(), 0);

    // Người được mời tự rời bài.
    t.post("/api/pieces/c1/collaborators", Some(&a), json!({ "email": "friend@example.com" })).await;
    assert_eq!(t.delete("/api/pieces/c1/collaborators/friend@example.com", Some(&b)).await.status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn invite_is_rate_limited() {
    // Mỗi lượt mời mới gửi một thư bằng SMTP của người vận hành → phải có giới hạn riêng.
    let t = setup_with(|c| c.limits.invite_user = Rate::new(2, Duration::from_secs(600)));
    let a = t.login_pro("inv@example.com").await;
    t.put("/api/pieces/i1", Some(&a), json!({ "baseRev": 0, "data": composition("i1", "T", 1) })).await;
    for i in 0..2 {
        let r = t.post("/api/pieces/i1/collaborators", Some(&a), json!({ "email": format!("n{i}@example.com") })).await;
        assert_eq!(r.status, StatusCode::CREATED, "{i}");
    }
    let r = t.post("/api/pieces/i1/collaborators", Some(&a), json!({ "email": "n9@example.com" })).await;
    assert_eq!(r.status, StatusCode::TOO_MANY_REQUESTS);

    // Theo địa chỉ được mời: xoá rồi mời lại cũng tốn lượt (không dội thư vào một địa chỉ).
    let t = setup_with(|c| c.limits.invite_addr = Rate::new(1, Duration::from_secs(600)));
    let a = t.login_pro("inv2@example.com").await;
    t.put("/api/pieces/i2", Some(&a), json!({ "baseRev": 0, "data": composition("i2", "T", 1) })).await;
    let r = t.post("/api/pieces/i2/collaborators", Some(&a), json!({ "email": "nan@example.com" })).await;
    assert_eq!(r.status, StatusCode::CREATED);
    assert_eq!(t.delete("/api/pieces/i2/collaborators/nan@example.com", Some(&a)).await.status, StatusCode::NO_CONTENT);
    let r = t.post("/api/pieces/i2/collaborators", Some(&a), json!({ "email": "nan@example.com" })).await;
    assert_eq!(r.status, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn history_capped_per_piece() {
    let t = setup_with(|c| c.max_history_per_piece = 3);
    let a = t.login_pro("hc@example.com").await;
    let r = t.put("/api/pieces/hc", Some(&a), json!({ "baseRev": 0, "data": composition("hc", "v1", 1) })).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    for rev in 1..6 {
        t.state.advance_clock(11 * 60 * 1000); // mỗi lần lưu là một khung lịch sử mới
        let r = t.put("/api/pieces/hc", Some(&a), json!({ "baseRev": rev, "data": composition("hc", "v", 1) })).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    }
    let r = t.get("/api/pieces/hc/history", Some(&a)).await;
    let revs: Vec<i64> = r.body["history"].as_array().unwrap().iter().map(|h| h["rev"].as_i64().unwrap()).collect();
    assert_eq!(revs, vec![6, 5, 4], "chỉ giữ 3 bản mới nhất");

    // Trần theo kích thước: vẫn luôn giữ bản mới nhất.
    let t = setup_with(|c| c.max_history_bytes_per_piece = 1);
    let a = t.login_pro("hb@example.com").await;
    t.put("/api/pieces/hb", Some(&a), json!({ "baseRev": 0, "data": composition("hb", "v1", 1) })).await;
    t.state.advance_clock(11 * 60 * 1000);
    t.put("/api/pieces/hb", Some(&a), json!({ "baseRev": 1, "data": composition("hb", "v2", 1) })).await;
    let r = t.get("/api/pieces/hb/history", Some(&a)).await;
    let revs: Vec<i64> = r.body["history"].as_array().unwrap().iter().map(|h| h["rev"].as_i64().unwrap()).collect();
    assert_eq!(revs, vec![2]);
}

#[tokio::test]
async fn delete_account_removes_everything() {
    let t = setup();
    let a = t.login_pro("gone@example.com").await;
    let b = t.login_pro("other@example.com").await;
    t.put("/api/pieces/d1", Some(&a), json!({ "baseRev": 0, "data": composition("d1", "Sẽ mất", 1) })).await;
    t.post("/api/pieces/d1/collaborators", Some(&a), json!({ "email": "other@example.com" })).await;
    let code = t.post("/api/pieces/d1/shares", Some(&a), json!({ "mode": "live" })).await.body["code"].as_str().unwrap().to_string();
    t.put("/api/progress", Some(&a), json!({ "baseRev": 0, "data": { "lessons": [1] } })).await;
    // b mời a sửa bài của b, a sửa → lịch sử của b ghi a.
    t.put("/api/pieces/d2", Some(&b), json!({ "baseRev": 0, "data": composition("d2", "Của b", 1) })).await;
    t.post("/api/pieces/d2/collaborators", Some(&b), json!({ "email": "gone@example.com" })).await;
    t.put("/api/pieces/d2", Some(&a), json!({ "baseRev": 1, "data": composition("d2", "a sửa", 1) })).await;

    let r = t.delete("/api/me", Some(&a)).await;
    assert_eq!(r.status, StatusCode::NO_CONTENT);
    assert!(r.headers[header::SET_COOKIE].to_str().unwrap().contains("Max-Age=0"));
    assert_eq!(t.get("/api/me", Some(&a)).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(t.get("/api/pieces/d1", Some(&b)).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.get(&format!("/api/s/{code}"), None).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.get("/api/pieces/d2/collaborators", Some(&b)).await.body["collaborators"].as_array().unwrap().len(), 0);
    let r = t.get("/api/pieces/d2/history", Some(&b)).await;
    assert!(r.body["history"][0]["author"].is_null());

    let counts = t
        .state
        .db
        .call(|c| {
            let n = |sql: &str| c.query_row(sql, [], |r| r.get::<_, i64>(0));
            Ok((
                n("SELECT COUNT(*) FROM users WHERE email = 'gone@example.com'")?,
                n("SELECT COUNT(*) FROM pieces WHERE id = 'd1'")?,
                n("SELECT COUNT(*) FROM piece_history WHERE piece_id = 'd1'")?,
                n("SELECT COUNT(*) FROM progress")?,
                n("SELECT COUNT(*) FROM shares")?,
                n("SELECT COUNT(*) FROM sessions")?,
            ))
        })
        .await
        .unwrap();
    assert_eq!(counts, (0, 0, 0, 0, 0, 1)); // còn phiên của b

    // Đăng nhập lại cùng email → tài khoản mới, trống.
    let a2 = t.login_pro("gone@example.com").await;
    assert_eq!(t.get("/api/pieces", Some(&a2)).await.body["pieces"].as_array().unwrap().len(), 0);
    assert_eq!(t.get("/api/progress", Some(&a2)).await.body["rev"], 0);
}

#[tokio::test]
async fn progress_rev_and_conflict() {
    let t = setup_with(|c| c.max_progress_bytes = 1000);
    let a = t.login("p@example.com").await;
    let r = t.get("/api/progress", Some(&a)).await;
    assert_eq!(r.body["rev"], 0);
    assert!(r.body["data"].is_null());
    let r = t.put("/api/progress", Some(&a), json!({ "baseRev": 0, "data": { "done": ["l1"] } })).await;
    assert_eq!(r.body["rev"], 1);
    let r = t.put("/api/progress", Some(&a), json!({ "baseRev": 0, "data": { "done": ["l2"] } })).await;
    assert_eq!(r.status, StatusCode::CONFLICT);
    assert_eq!(r.body["rev"], 1);
    assert_eq!(r.body["data"]["done"][0], "l1");
    let r = t.put("/api/progress", Some(&a), json!({ "baseRev": 1, "data": { "done": ["l1", "l2"] } })).await;
    assert_eq!(r.body["rev"], 2);
    assert_eq!(t.get("/api/progress", Some(&a)).await.body["data"]["done"][1], "l2");
    let big = "x".repeat(2000);
    let r = t.put("/api/progress", Some(&a), json!({ "baseRev": 2, "data": { "big": big } })).await;
    assert_eq!(r.status, StatusCode::PAYLOAD_TOO_LARGE);
}

#[tokio::test]
async fn rate_limits() {
    let t = setup();
    // Theo IP: 5 lần xin mã (email khác nhau), lần 6 → 429.
    for i in 0..5 {
        let r = t.post("/api/auth/email", None, json!({ "email": format!("u{i}@example.com") })).await;
        assert_eq!(r.status, StatusCode::OK);
    }
    let r = t.post("/api/auth/email", None, json!({ "email": "u9@example.com" })).await;
    assert_eq!(r.status, StatusCode::TOO_MANY_REQUESTS);
    assert!(r.headers.get(header::RETRY_AFTER).is_some());
    assert!(r.body["retryAfter"].as_u64().unwrap() >= 1);

    // Theo địa chỉ email: 3 lần từ 3 IP khác nhau, lần 4 → 429.
    for i in 0..3 {
        let ip = format!("10.1.0.{i}");
        let r = t.req(Method::POST, "/api/auth/email", None, Some(json!({ "email": "same@example.com" })), &[("x-real-ip", &ip)]).await;
        assert_eq!(r.status, StatusCode::OK, "{i}");
    }
    let r = t.req(Method::POST, "/api/auth/email", None, Some(json!({ "email": "same@example.com" })), &[("x-real-ip", "10.1.0.9")]).await;
    assert_eq!(r.status, StatusCode::TOO_MANY_REQUESTS);
}

#[tokio::test]
async fn rate_limit_per_ip_and_user() {
    let t = setup_with(|c| {
        c.limits.ip = Rate::new(30, Duration::from_secs(3600));
        c.limits.user = Rate::new(5, Duration::from_secs(3600));
    });
    let a = t.login("rl@example.com").await; // 2 request theo IP
    for _ in 0..5 {
        assert_eq!(t.get("/api/me", Some(&a)).await.status, StatusCode::OK);
    }
    assert_eq!(t.get("/api/me", Some(&a)).await.status, StatusCode::TOO_MANY_REQUESTS);
    // Hết lượt theo IP (30): các request còn lại từ IP này đều 429.
    let mut limited = false;
    for _ in 0..30 {
        if t.get("/api/auth/config", None).await.status == StatusCode::TOO_MANY_REQUESTS {
            limited = true;
            break;
        }
    }
    assert!(limited);
    // IP khác vẫn dùng được.
    let r = t.req(Method::GET, "/api/auth/config", None, None, &[("x-real-ip", "10.9.9.9")]).await;
    assert_eq!(r.status, StatusCode::OK);
}

#[tokio::test]
async fn cors_and_cookie_origin_check() {
    let t = setup();
    let pre = |origin: &'static str| {
        Request::builder()
            .method(Method::OPTIONS)
            .uri("/api/pieces")
            .header(header::ORIGIN, origin)
            .header(header::ACCESS_CONTROL_REQUEST_METHOD, "PUT")
            .header(header::ACCESS_CONTROL_REQUEST_HEADERS, "authorization,content-type")
            .body(Body::empty())
            .unwrap()
    };
    for origin in ["tauri://localhost", "http://tauri.localhost", "https://piano.example.com"] {
        let res = t.app.clone().oneshot(pre(origin)).await.unwrap();
        assert_eq!(res.headers().get(header::ACCESS_CONTROL_ALLOW_ORIGIN).unwrap(), origin);
    }
    let res = t.app.clone().oneshot(pre("https://evil.example")).await.unwrap();
    assert!(res.headers().get(header::ACCESS_CONTROL_ALLOW_ORIGIN).is_none());

    // Phiên qua cookie + Origin lạ + PUT → 403; Origin của app → được.
    let a = t.login_pro("cookie@example.com").await;
    let cookie = format!("piem_session={a}");
    let body = json!({ "baseRev": 0, "data": composition("k1", "T", 1) });
    let r = t.req(Method::PUT, "/api/pieces/k1", None, Some(body.clone()), &[("cookie", &cookie), ("origin", "https://evil.example")]).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    let r = t.req(Method::PUT, "/api/pieces/k1", None, Some(body), &[("cookie", &cookie), ("origin", "https://piano.example.com")]).await;
    assert_eq!(r.status, StatusCode::OK);
}

#[tokio::test]
async fn purge_history_and_trash() {
    let t = setup();
    let a = t.login_pro("old@example.com").await;
    t.put("/api/pieces/h1", Some(&a), json!({ "baseRev": 0, "data": composition("h1", "v1", 1) })).await;
    t.state.advance_clock(11 * 60 * 1000);
    t.put("/api/pieces/h1", Some(&a), json!({ "baseRev": 1, "data": composition("h1", "v2", 1) })).await;
    t.put("/api/pieces/h2", Some(&a), json!({ "baseRev": 0, "data": composition("h2", "rác", 1) })).await;
    t.delete("/api/pieces/h2", Some(&a)).await;

    t.state.advance_clock(31 * 86_400_000);
    // Phiên trượt: dùng trong vòng 180 ngày thì còn.
    t.state.purge().await.unwrap();
    let r = t.get("/api/pieces/h1/history", Some(&a)).await;
    let revs: Vec<i64> = r.body["history"].as_array().unwrap().iter().map(|h| h["rev"].as_i64().unwrap()).collect();
    assert_eq!(revs, vec![2], "chỉ giữ bản hiện tại");
    assert_eq!(t.get("/api/pieces/h2", Some(&a)).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.get("/api/pieces", Some(&a)).await.body["pieces"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn google_login_verifies_jwt() {
    use jsonwebtoken::{Algorithm, EncodingKey, Header, encode};
    let t = setup();
    let key = EncodingKey::from_rsa_pem(TEST_KEY_PEM.as_bytes()).unwrap();
    let now = (t.state.now() / 1000) as u64;
    let sign = |claims: Value, kid: &str| {
        let mut h = Header::new(Algorithm::RS256);
        h.kid = Some(kid.to_string());
        encode(&h, &claims, &key).unwrap()
    };
    let good = |extra: Value| {
        let mut c = json!({
            "iss": "https://accounts.google.com", "aud": GOOGLE_CLIENT, "sub": "g-123",
            "email": "G.User@gmail.com", "email_verified": true, "name": "G User",
            "iat": now, "exp": now + 3600
        });
        for (k, v) in extra.as_object().unwrap() {
            c[k] = v.clone();
        }
        c
    };

    // Đã có tài khoản email → Google gắn vào cùng tài khoản.
    let e = t.login("g.user@gmail.com").await;
    let email_id = t.get("/api/me", Some(&e)).await.body["id"].clone();

    let r = t.post("/api/auth/google", None, json!({ "idToken": sign(good(json!({})), "k1") })).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(r.body["user"]["id"], email_id);
    assert_eq!(r.body["user"]["email"], "g.user@gmail.com");
    assert_eq!(r.body["user"]["name"], "G User");
    let tok = r.body["token"].as_str().unwrap().to_string();
    assert_eq!(t.get("/api/me", Some(&tok)).await.status, StatusCode::OK);

    // Cùng sub, email đổi → vẫn tài khoản cũ.
    let r = t.post("/api/auth/google", None, json!({ "idToken": sign(good(json!({ "email": "khac@gmail.com" })), "k1") })).await;
    assert_eq!(r.body["user"]["id"], email_id);

    let bad = [
        good(json!({ "aud": "client-khac" })),
        good(json!({ "iss": "https://evil.example" })),
        good(json!({ "exp": now - 3600 })),
        good(json!({ "email_verified": false })),
    ];
    for c in bad {
        let r = t.post("/api/auth/google", None, json!({ "idToken": sign(c.clone(), "k1") })).await;
        assert_eq!(r.status, StatusCode::UNAUTHORIZED, "{c}");
    }
    // kid lạ, token rác, chữ ký bị sửa
    let r = t.post("/api/auth/google", None, json!({ "idToken": sign(good(json!({})), "k-khac") })).await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
    let r = t.post("/api/auth/google", None, json!({ "idToken": "abc.def.ghi" })).await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
    let tok = sign(good(json!({})), "k1");
    let (head, sig) = tok.rsplit_once('.').unwrap();
    let mut sig = sig.to_string();
    let last = if sig.ends_with('A') { "B" } else { "A" };
    sig.replace_range(sig.len() - 1.., last);
    let r = t.post("/api/auth/google", None, json!({ "idToken": format!("{head}.{sig}") })).await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
    // Payload bị thay (đổi sub) với chữ ký cũ.
    let other = sign(good(json!({ "sub": "g-999" })), "k1");
    let mut parts: Vec<&str> = other.split('.').collect();
    let orig: Vec<&str> = tok.split('.').collect();
    parts[2] = orig[2];
    let r = t.post("/api/auth/google", None, json!({ "idToken": parts.join(".") })).await;
    assert_eq!(r.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn google_disabled_without_client_id() {
    let dir = std::env::temp_dir().join(format!("piem-server-test-{}", uuid::Uuid::new_v4().simple()));
    let db = Db::open(&dir.join("piem.db")).unwrap();
    let state = AccountState::new(Config::new("https://x.example"), db, Mailer::Log, GoogleVerifier::new(None));
    let app = account::router(state);
    let req = Request::builder()
        .method(Method::POST)
        .uri("/api/auth/google")
        .body(Body::from(r#"{"idToken":"a.b.c"}"#))
        .unwrap();
    let res = app.oneshot(req).await.unwrap();
    assert_eq!(res.status(), StatusCode::SERVICE_UNAVAILABLE);
    let _ = std::fs::remove_dir_all(dir);
}

#[tokio::test]
async fn omr_endpoints_still_mounted() {
    let t = setup();
    let r = t.get("/api/omr/health", None).await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.body["ok"], false);
    assert!(r.body["reason"].as_str().unwrap().contains("Audiveris"));
    assert_eq!(t.get("/api/omr/khong-co", None).await.status, StatusCode::NOT_FOUND);
}


// ---------------------------------------------------------------- nội dung học + quyền dùng

fn release(version: &str) -> Value {
    json!({
        "catalog": {
            "format": 1, "version": version, "built": "2026-11-22T00:00:00Z", "courses": [], "songs": [],
            "packs": [
                { "id": "song.free", "sha": "aaaa", "size": 10, "pro": false },
                { "id": "song.pro", "sha": "bbbb", "size": 10, "pro": true }
            ]
        },
        "packs": [
            { "id": "song.free", "songs": { "free": { "rh": "C4w" } } },
            { "id": "song.pro", "songs": { "pro": { "rh": "E5s D#5s" } } }
        ]
    })
}

impl T {
    async fn publish(&self, token: &str, body: Value) -> Res {
        self.req(Method::PUT, "/api/content/publish", Some(token), Some(body), &[]).await
    }
}

#[tokio::test]
async fn content_publish_and_catalog() {
    let t = setup();
    assert_eq!(t.get("/api/content/catalog", None).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.publish("wrong-token-wrong-token", release("v1")).await.status, StatusCode::UNAUTHORIZED);
    let r = t.publish(CONTENT_TOKEN, release("v1")).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(r.body["version"], "v1");
    assert_eq!(r.body["packs"], 2);

    let r = t.get("/api/content/catalog", None).await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.body["version"], "v1");
    assert_eq!(r.headers[header::ETAG], "\"v1\"");
    let r = t.req(Method::GET, "/api/content/catalog", None, None, &[("if-none-match", "\"v1\"")]).await;
    assert_eq!(r.status, StatusCode::NOT_MODIFIED);

    // Mục lục thiếu thân gói → từ chối, bản cũ vẫn phục vụ.
    let mut bad = release("v2");
    bad["packs"].as_array_mut().unwrap().pop();
    assert_eq!(t.publish(CONTENT_TOKEN, bad).await.status, StatusCode::BAD_REQUEST);
    assert_eq!(t.get("/api/content/catalog", None).await.body["version"], "v1");

    // Phát hành kèm chiến dịch từ CMS -> tự động đồng bộ vào bảng campaigns
    let mut rel_with_camp = release("v2");
    rel_with_camp["campaigns"] = json!([
        {
            "id": "cms-bf-50",
            "title": "Ưu đãi CMS 50%",
            "badge": "CMS",
            "content": "Nội dung soạn từ Strapi CMS",
            "actionType": "upgrade",
            "promoCode": "CMS50",
            "targetPlan": "all",
            "active": true
        }
    ]);
    let r = t.publish(CONTENT_TOKEN, rel_with_camp).await;
    assert_eq!(r.status, StatusCode::OK);
    let active_camp = t.get("/api/campaigns/active", None).await;
    assert_eq!(active_camp.status, StatusCode::OK);
    assert_eq!(active_camp.body["campaign"]["id"], "cms-bf-50");
    assert_eq!(active_camp.body["campaign"]["title"], "Ưu đãi CMS 50%");

    // Khởi động lại máy chủ (cùng thư mục) → nạp lại bản đã phát hành.
    let again = AccountState::new(t.state.cfg.clone(), t.state.db.clone(), Mailer::Log, GoogleVerifier::with_static_jwks(GOOGLE_CLIENT, "{\"keys\":[]}"));
    let app = account::router(again);
    let res = app
        .oneshot(Request::builder().uri("/api/content/catalog").header("x-real-ip", "10.0.0.2").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
}

/// Bản phát hành có `songs` (id, tên) và một khoá học một chương với `lessons` (id, tên); gói giữ như [`release`].
fn release_with(version: &str, songs: &[(&str, &str)], lessons: &[(&str, &str)], unit: &str) -> Value {
    let mut rel = release(version);
    let item = |(id, title): &(&str, &str)| json!({ "id": id, "title": { "vi": title, "en": format!("{title} (en)") } });
    rel["catalog"]["songs"] = Value::Array(songs.iter().map(item).collect());
    rel["catalog"]["courses"] = json!([{ "id": "solo", "units": [{ "id": unit, "lessons": lessons.iter().map(item).collect::<Vec<_>>() }] }]);
    rel
}

#[tokio::test]
async fn new_content_is_one_shared_notice_with_cooldown() {
    let t = setup();
    let a = t.login("a@example.com").await;
    let titles = |r: Res| r.body["items"].as_array().unwrap().iter().map(|i| i["title"].as_str().unwrap().to_string()).collect::<Vec<_>>();

    // Lần phát hành đầu: không báo (chưa có gì để so).
    let r = t.publish(CONTENT_TOKEN, release_with("v1", &[("s1", "Bài một")], &[("solo.l1", "Bàn phím")], "solo.c1")).await;
    assert_eq!((r.status, &r.body["announced"]), (StatusCode::OK, &Value::Null));

    // Chỉ đổi mã chương / gói (không có bài hát, bài học mới) → không báo.
    let r = t.publish(CONTENT_TOKEN, release_with("v2", &[("s1", "Bài một")], &[("solo.l1", "Bàn phím")], "solo.c1-moi")).await;
    assert_eq!(r.body["announced"], Value::Null);
    assert!(titles(t.get("/api/notifications", Some(&a)).await).is_empty());

    // Một bài hát mới → một tin chung, bấm mở thẳng bài đó.
    let r = t.publish(CONTENT_TOKEN, release_with("v3", &[("s1", "Bài một"), ("s2", "Jingle Bell Rock")], &[("solo.l1", "Bàn phím")], "solo.c1-moi")).await;
    assert_eq!(r.body["announced"], "sent");
    let inbox = t.get("/api/notifications", Some(&a)).await.body;
    let item = &inbox["items"][0];
    assert_eq!(inbox["items"].as_array().unwrap().len(), 1);
    assert_eq!(item["title"], "Có nội dung học mới");
    assert_eq!(item["body"], "Kho học vừa có thêm bài hát “Jingle Bell Rock”. Mở PiEm để thử ngay nhé!");
    assert_eq!(item["action"], json!({ "kind": "song", "id": "s2" }));
    assert!(item["id"].as_str().unwrap().starts_with("b_content_"));
    let en = t.get("/api/notifications?lang=en", Some(&a)).await.body;
    assert_eq!(en["items"][0]["body"], "The library just added the song “Jingle Bell Rock (en)”. Open PiEm to try it!");

    // Không nhân bản theo người dùng; người đăng ký sau vẫn thấy; tin hiện trong danh sách quản trị.
    let personal = t.state.db.call(|c| Ok(c.query_row("SELECT COUNT(*) FROM notifications", [], |r| r.get::<_, i64>(0))?)).await.unwrap();
    assert_eq!(personal, 0);
    let b = t.login("b@example.com").await;
    assert_eq!(titles(t.get("/api/notifications", Some(&b)).await), vec!["Có nội dung học mới"]);
    let admin = t.state.db.call(|c| Ok(c.query_row("SELECT created_by, kind, recipients FROM broadcasts", [], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?)))?)).await.unwrap();
    assert_eq!(admin, ("system:content".to_string(), "update".to_string(), 1));

    // Quay về bản cũ rồi phát hành lại v3 → bài s2 lại "mới" nhưng phiên bản này đã báo → không tạo thêm.
    let songs2 = [("s1", "Bài một"), ("s2", "Jingle Bell Rock")];
    assert_eq!(t.publish(CONTENT_TOKEN, release_with("v2", &[("s1", "Bài một")], &[("solo.l1", "Bàn phím")], "solo.c1-moi")).await.body["announced"], Value::Null);
    let r = t.publish(CONTENT_TOKEN, release_with("v3", &songs2, &[("solo.l1", "Bàn phím")], "solo.c1-moi")).await;
    assert_eq!(r.body["announced"], "duplicate");

    // Bài mới khác trong vòng 24 giờ → không báo (chống phiền).
    let r = t.publish(CONTENT_TOKEN, release_with("v4", &songs2, &[("solo.l1", "Bàn phím"), ("solo.l2", "Nốt Đô")], "solo.c1-moi")).await;
    assert_eq!(r.body["announced"], "cooldown");
    assert_eq!(titles(t.get("/api/notifications", Some(&a)).await).len(), 1);

    // Quá 24 giờ → báo được; nhiều bài → không gắn bài cụ thể.
    t.state.advance_clock(25 * 3_600_000);
    let lessons = [("solo.l1", "Bàn phím"), ("solo.l2", "Nốt Đô"), ("solo.l3", "Nốt Rê"), ("solo.l4", "Nốt Mi")];
    let r = t.publish(CONTENT_TOKEN, release_with("v5", &songs2, &lessons, "solo.c1-moi")).await;
    assert_eq!(r.body["announced"], "sent");
    let item = t.get("/api/notifications", Some(&a)).await.body["items"][0].clone();
    assert_eq!(item["body"], "Kho học vừa có thêm 2 bài học mới. Mở PiEm để thử ngay nhé!");
    assert_eq!(item.get("action"), None);
    assert_eq!(titles(t.get("/api/notifications", Some(&a)).await).len(), 2);
}

#[tokio::test]
async fn publish_disabled_without_token() {
    let t = setup_with(|c| c.content_token = None);
    assert_eq!(t.publish(CONTENT_TOKEN, release("v1")).await.status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn pro_pack_needs_entitlement_and_trial_once() {
    let t = setup();
    t.publish(CONTENT_TOKEN, release("v1")).await;
    // Gói miễn phí: ai cũng tải được.
    let r = t.get("/api/content/packs/song.free", None).await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.body["songs"]["free"]["rh"], "C4w");
    // Gói Pro: chưa đăng nhập → 401; tài khoản Free → 403.
    assert_eq!(t.get("/api/content/packs/song.pro", None).await.status, StatusCode::UNAUTHORIZED);
    let tok = t.login("hoc@example.com").await;
    let r = t.get("/api/content/packs/song.pro", Some(&tok)).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    assert!(r.body["error"].as_str().unwrap().contains("Pro"));
    assert_eq!(t.get("/api/content/packs/khong-co", Some(&tok)).await.status, StatusCode::NOT_FOUND);

    let r = t.get("/api/license", Some(&tok)).await;
    assert_eq!(r.body["plan"], "free");
    assert_eq!(r.body["trialUsed"], false);
    assert_eq!(r.body["enforced"], true);
    assert_eq!(r.body["trialDays"], 14);
    assert!(r.body["token"].is_string());

    // Dùng thử → tải được gói Pro.
    let r = t.post("/api/license/trial", Some(&tok), json!({})).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(r.body["plan"], "trial");
    assert_eq!(r.body["trialUsed"], true);
    let r = t.get("/api/content/packs/song.pro", Some(&tok)).await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.headers[header::CACHE_CONTROL], "private, no-cache");
    // Dùng thử chỉ một lần.
    assert_eq!(t.post("/api/license/trial", Some(&tok), json!({})).await.status, StatusCode::CONFLICT);

    // Hết 14 ngày → về Free, không tải được nữa, vẫn không dùng thử lại được.
    t.state.advance_clock(15 * 86_400_000);
    let r = t.get("/api/license", Some(&tok)).await;
    assert_eq!(r.body["plan"], "free");
    assert_eq!(r.body["trialUsed"], true);
    assert_eq!(t.get("/api/content/packs/song.pro", Some(&tok)).await.status, StatusCode::FORBIDDEN);
    assert_eq!(t.post("/api/license/trial", Some(&tok), json!({})).await.status, StatusCode::CONFLICT);

    // Admin cấp Pro 30 ngày → tải được; thu hồi → không.
    let now = t.state.now();
    let msg = t.state.db.call(move |c| Ok(account::license::grant(c, "HOC@example.com", "pro", Some(30), now))).await.unwrap().unwrap();
    assert!(msg.contains("Pro 30 ngày"));
    assert_eq!(t.get("/api/license", Some(&tok)).await.body["plan"], "pro");
    assert_eq!(t.get("/api/content/packs/song.pro", Some(&tok)).await.status, StatusCode::OK);
    let now = t.state.now();
    t.state.db.call(move |c| Ok(account::license::grant(c, "hoc@example.com", "free", None, now))).await.unwrap().unwrap();
    assert_eq!(t.get("/api/content/packs/song.pro", Some(&tok)).await.status, StatusCode::FORBIDDEN);
    let now = t.state.now();
    let err = t.state.db.call(move |c| Ok(account::license::grant(c, "chua-co@example.com", "pro", None, now))).await.unwrap().unwrap_err();
    assert!(err.contains("chưa có tài khoản"));
}

#[tokio::test]
async fn content_open_serves_pro_to_everyone() {
    let t = setup_with(|c| c.content_open = true);
    t.publish(CONTENT_TOKEN, release("v1")).await;
    assert_eq!(t.get("/api/content/packs/song.pro", None).await.status, StatusCode::OK);
    let tok = t.login("xem@example.com").await;
    assert_eq!(t.get("/api/license", Some(&tok)).await.body["enforced"], false);
}

#[tokio::test]
async fn profile_update_and_limits() {
    let t = setup();
    let tok = t.login("profile@example.com").await;

    // Chưa có tên
    let r = t.get("/api/me", Some(&tok)).await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.body["name"], Value::Null);

    // Cập nhật tên
    let r = t.patch("/api/me", Some(&tok), json!({ "name": "Nguyễn Văn A" })).await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.body["name"], "Nguyễn Văn A");

    // GET /api/me phản ánh tên mới
    let r = t.get("/api/me", Some(&tok)).await;
    assert_eq!(r.body["name"], "Nguyễn Văn A");

    // Tên quá dài (> 100 ký tự) → 400
    let long_name = "A".repeat(101);
    let r = t.patch("/api/me", Some(&tok), json!({ "name": long_name })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn devices_and_sessions_management() {
    let t = setup();
    // Đăng nhập thiết bị 1 (Web Chrome)
    let r1 = t
        .req(
            Method::POST,
            "/api/auth/email",
            None,
            Some(json!({ "email": "devs@example.com" })),
            &[("user-agent", "Mozilla/5.0 Chrome/120"), ("x-device-id", "device-chrome-1")],
        )
        .await;
    let code = r1.body["devCode"].as_str().unwrap();
    let r2 = t
        .req(
            Method::POST,
            "/api/auth/email/verify",
            None,
            Some(json!({ "email": "devs@example.com", "code": code })),
            &[("user-agent", "Mozilla/5.0 Chrome/120"), ("x-device-id", "device-chrome-1")],
        )
        .await;
    let tok1 = r2.body["token"].as_str().unwrap().to_string();

    // Đăng nhập thiết bị 2 (Android App)
    let r3 = t
        .req(
            Method::POST,
            "/api/auth/email",
            None,
            Some(json!({ "email": "devs@example.com" })),
            &[("user-agent", "PiEm-Android/1.0"), ("x-device-id", "device-android-2")],
        )
        .await;
    let code2 = r3.body["devCode"].as_str().unwrap();
    let r4 = t
        .req(
            Method::POST,
            "/api/auth/email/verify",
            None,
            Some(json!({ "email": "devs@example.com", "code": code2 })),
            &[("user-agent", "PiEm-Android/1.0"), ("x-device-id", "device-android-2")],
        )
        .await;
    let tok2 = r4.body["token"].as_str().unwrap().to_string();

    // Thiết bị 1 kiểm tra danh sách phiên
    let list1 = t.get("/api/me/sessions", Some(&tok1)).await;
    assert_eq!(list1.status, StatusCode::OK);
    let arr1 = list1.body.as_array().unwrap();
    assert_eq!(arr1.len(), 2);
    let cur1 = arr1.iter().find(|s| s["isCurrent"] == true).unwrap();
    assert_eq!(cur1["deviceId"], "device-chrome-1");

    // Thiết bị 2 kiểm tra danh sách phiên
    let list2 = t.get("/api/me/sessions", Some(&tok2)).await;
    let arr2 = list2.body.as_array().unwrap();
    let cur2 = arr2.iter().find(|s| s["isCurrent"] == true).unwrap();
    assert_eq!(cur2["deviceId"], "device-android-2");

    // Thiết bị 1 huỷ phiên của thiết bị 2 bằng session id
    let s2_id = arr1.iter().find(|s| s["isCurrent"] == false).unwrap()["id"].as_str().unwrap();
    let del = t.delete(&format!("/api/me/sessions/{s2_id}"), Some(&tok1)).await;
    assert_eq!(del.status, StatusCode::NO_CONTENT);

    // Thiết bị 2 bị đăng xuất (401)
    let check2 = t.get("/api/me", Some(&tok2)).await;
    assert_eq!(check2.status, StatusCode::UNAUTHORIZED);

    // Thiết bị 1 vẫn dùng bình thường
    let check1 = t.get("/api/me", Some(&tok1)).await;
    assert_eq!(check1.status, StatusCode::OK);
}

#[tokio::test]
async fn export_user_data_and_license_token() {
    let t = setup();
    let tok = t.login_pro("export@example.com").await;

    // Tạo 1 bài sáng tác
    let piece_body = json!({
        "baseRev": 0,
        "data": composition("p-001", "Bản nhạc của tôi", 2)
    });
    let p = t.put("/api/pieces/p-001", Some(&tok), piece_body).await;
    assert_eq!(p.status, StatusCode::OK);

    // Lưu tiến độ học
    // Hết Pro: vẫn lưu tiến độ học và xuất được dữ liệu (kể cả bài đã sáng tác).
    t.grant("export@example.com", "free").await;
    let prog = t.put("/api/progress", Some(&tok), json!({ "baseRev": 0, "data": { "stars": 5 } })).await;
    assert_eq!(prog.status, StatusCode::OK);

    // Xuất dữ liệu
    let exp = t.get("/api/me/export", Some(&tok)).await;
    assert_eq!(exp.status, StatusCode::OK);
    assert_eq!(exp.body["user"]["email"], "export@example.com");
    assert_eq!(exp.body["pieces"][0]["title"], "Bản nhạc của tôi");
    assert_eq!(exp.body["progress"]["stars"], 5);
    assert_eq!(exp.body["license"]["plan"], "free");

    // Kiểm tra Ed25519 token
    let pk_res = t.get("/api/license/public-key", None).await;
    assert_eq!(pk_res.status, StatusCode::OK);
    let pk_b64 = pk_res.body["publicKey"].as_str().unwrap();
    assert!(!pk_b64.is_empty());

    let token_str = exp.body["license"]["token"].as_str().unwrap();
    let signer = &t.state.license_signer;
    let claims = signer.verify(token_str).expect("verify token successfully");
    assert_eq!(claims.user_id, exp.body["user"]["id"].as_str().unwrap());
    assert_eq!(claims.plan, "free");
}

#[tokio::test]
async fn payos_billing_checkout_and_webhook_idempotence() {
    const CHECKSUM_KEY: &str = "test-payos-checksum-key-secret";
    let t = setup_with(|c| {
        c.payos_checksum_key = Some(CHECKSUM_KEY.into());
    });
    let tok = t.login("buyer@example.com").await;

    // 1. Checkout gói 1 tháng
    let res = t.post("/api/billing/checkout", Some(&tok), json!({ "plan": "pro_month" })).await;
    assert_eq!(res.status, StatusCode::OK);
    assert_eq!(res.body["amount"], 99000);
    assert_eq!(res.body["description"], "PiEm Pro 1 thang");
    let order_code = res.body["orderCode"].as_i64().unwrap();

    // 2. Tra cứu trạng thái đơn hàng (đang pending)
    let order_res = t.get(&format!("/api/billing/orders/{order_code}"), Some(&tok)).await;
    assert_eq!(order_res.status, StatusCode::OK);
    assert_eq!(order_res.body["status"], "pending");

    // 3. Webhook chữ ký sai bị từ chối
    let fake_webhook = json!({
        "code": "00",
        "desc": "success",
        "data": {
            "orderCode": order_code,
            "amount": 99000,
            "paymentLinkId": "plink_123"
        },
        "signature": "wrong_signature_hex"
    });
    let bad_res = t.post("/api/billing/webhook/payos", None, fake_webhook).await;
    assert_eq!(bad_res.status, StatusCode::BAD_REQUEST);

    // 4. Webhook chữ ký chuẩn PayOS
    let data_str = format!("amount=99000&orderCode={order_code}&paymentLinkId=plink_123");
    let valid_sig = piem_server::account::billing::hmac_sha256_hex(CHECKSUM_KEY, &data_str);
    let valid_webhook = json!({
        "code": "00",
        "desc": "success",
        "data": {
            "orderCode": order_code,
            "amount": 99000,
            "paymentLinkId": "plink_123"
        },
        "signature": valid_sig
    });
    let ok_res = t.post("/api/billing/webhook/payos", None, valid_webhook.clone()).await;
    assert_eq!(ok_res.status, StatusCode::OK);
    assert_eq!(ok_res.body["code"], "00");

    // 5. Kiểm tra tài khoản đã được nâng cấp Pro
    let lic = t.get("/api/license", Some(&tok)).await;
    assert_eq!(lic.status, StatusCode::OK);
    assert_eq!(lic.body["plan"], "pro");
    assert!(lic.body["expires"].is_number());

    // 6. Idempotence: gửi lại webhook lần 2 không gây lỗi hoặc cấp trùng
    let repeat_res = t.post("/api/billing/webhook/payos", None, valid_webhook).await;
    assert_eq!(repeat_res.status, StatusCode::OK);
    let lic2 = t.get("/api/license", Some(&tok)).await;
    assert_eq!(lic2.body["expires"], lic.body["expires"]);

    // 6b. PayOS gửi dữ liệu mẫu (đơn không tồn tại) khi xác nhận URL webhook → 200.
    let sample = json!({ "orderCode": 123, "amount": 3000, "description": "VQRIO123", "counterAccountName": null, "paymentLinkId": "x" });
    let sig = piem_server::account::billing::hmac_sha256_hex(
        CHECKSUM_KEY,
        "amount=3000&counterAccountName=&description=VQRIO123&orderCode=123&paymentLinkId=x",
    );
    let r = t.post("/api/billing/webhook/payos", None, json!({ "code": "00", "desc": "success", "data": sample, "signature": sig })).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);

    // 6c. Trường null vẫn được ký (`khoá=`), giao dịch không thành công (code khác "00") không cấp Pro.
    let fail_code = t.post("/api/billing/checkout", Some(&tok), json!({ "plan": "pro_year" })).await.body["orderCode"].as_i64().unwrap();
    let fail_data = json!({ "orderCode": fail_code, "amount": 699000, "code": "01", "counterAccountName": null });
    let fail_sig = piem_server::account::billing::hmac_sha256_hex(
        CHECKSUM_KEY,
        &format!("amount=699000&code=01&counterAccountName=&orderCode={fail_code}"),
    );
    let r = t.post("/api/billing/webhook/payos", None, json!({ "code": "01", "desc": "fail", "data": fail_data, "signature": fail_sig })).await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(t.get(&format!("/api/billing/orders/{fail_code}"), Some(&tok)).await.body["status"], "pending");

    // 7. Mock-pay: kiểm tra gói trọn đời
    let res_life = t.post("/api/billing/checkout", Some(&tok), json!({ "plan": "pro_lifetime" })).await;
    let code_life = res_life.body["orderCode"].as_i64().unwrap();
    let mock_res = t.post(&format!("/api/billing/mock-pay/{code_life}"), Some(&tok), json!({})).await;
    assert_eq!(mock_res.status, StatusCode::OK);
    let lic_life = t.get("/api/license", Some(&tok)).await;
    assert_eq!(lic_life.body["plan"], "pro");
    assert_eq!(lic_life.body["expires"], Value::Null);
}

#[tokio::test]
async fn password_signup_login_reset_and_change() {
    let t = setup();
    // Mật khẩu quá ngắn.
    let r = t.post("/api/auth/signup", None, json!({ "email": "pw@example.com", "password": "short" })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    assert_eq!(r.body["code"], "weak_password");

    // 1. Đăng ký: gửi mã, xác nhận bằng mã (purpose signup) → đăng nhập, đã có mật khẩu và tên.
    let r = t
        .post("/api/auth/signup", None, json!({ "email": "PW@example.com", "password": "mật khẩu 1", "name": " Lan " }))
        .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let code = r.body["devCode"].as_str().unwrap().to_string();
    // Mã đăng ký không dùng được như mã đăng nhập thường.
    let wrong = t.post("/api/auth/email/verify", None, json!({ "email": "pw@example.com", "code": code })).await;
    assert_eq!(wrong.status, StatusCode::BAD_REQUEST);
    let r = t
        .post("/api/auth/email/verify", None, json!({ "email": "pw@example.com", "code": code, "purpose": "signup" }))
        .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(r.body["user"]["hasPassword"], true);
    assert_eq!(r.body["user"]["name"], "Lan");
    let tok1 = r.body["token"].as_str().unwrap().to_string();

    // 2. Đăng ký lại cùng email → 409.
    let r = t.post("/api/auth/signup", None, json!({ "email": "pw@example.com", "password": "abcdefgh" })).await;
    assert_eq!(r.status, StatusCode::CONFLICT);
    assert_eq!(r.body["code"], "account_exists");

    // 3. Đăng nhập bằng mật khẩu.
    let r = t.post("/api/auth/password", None, json!({ "email": "pw@example.com", "password": "sai mật khẩu" })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    assert_eq!(r.body["code"], "bad_credentials");
    let r = t.post("/api/auth/password", None, json!({ "email": "nobody@example.com", "password": "abcdefgh" })).await;
    assert_eq!(r.body["code"], "bad_credentials");
    let r = t.post("/api/auth/password", None, json!({ "email": "pw@example.com", "password": "mật khẩu 1" })).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let tok2 = r.body["token"].as_str().unwrap().to_string();

    // 4. Đổi mật khẩu: sai mật khẩu hiện tại bị từ chối; đúng → thiết bị khác bị đăng xuất.
    let r = t.put("/api/me/password", Some(&tok2), json!({ "currentPassword": "x", "newPassword": "mật khẩu 2" })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    let r = t
        .put("/api/me/password", Some(&tok2), json!({ "currentPassword": "mật khẩu 1", "newPassword": "mật khẩu 2" }))
        .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(t.get("/api/me", Some(&tok1)).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(t.get("/api/me", Some(&tok2)).await.status, StatusCode::OK);

    // 5. Quên mật khẩu: email lạ vẫn trả ok (không có mã); email thật → mã → đặt mật khẩu mới, đăng xuất mọi nơi.
    let r = t.post("/api/auth/password/forgot", None, json!({ "email": "ghost@example.com" })).await;
    assert_eq!(r.status, StatusCode::OK);
    assert!(r.body.get("devCode").is_none());
    let r = t.post("/api/auth/password/forgot", None, json!({ "email": "pw@example.com" })).await;
    let code = r.body["devCode"].as_str().unwrap().to_string();
    let r = t
        .post("/api/auth/password/reset", None, json!({ "email": "pw@example.com", "code": "000000", "password": "mật khẩu 3" }))
        .await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    let r = t
        .post("/api/auth/password/reset", None, json!({ "email": "pw@example.com", "code": code, "password": "mật khẩu 3" }))
        .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(t.get("/api/me", Some(&tok2)).await.status, StatusCode::UNAUTHORIZED);
    let r = t.post("/api/auth/password", None, json!({ "email": "pw@example.com", "password": "mật khẩu 2" })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    let r = t.post("/api/auth/password", None, json!({ "email": "pw@example.com", "password": "mật khẩu 3" })).await;
    assert_eq!(r.status, StatusCode::OK);
}

#[tokio::test]
async fn code_only_account_can_add_password() {
    let t = setup();
    let tok = t.login("otp@example.com").await;
    assert_eq!(t.get("/api/me", Some(&tok)).await.body["hasPassword"], false);
    let r = t.post("/api/auth/password", None, json!({ "email": "otp@example.com", "password": "abcdefgh" })).await;
    assert_eq!(r.body["code"], "no_password");
    // Đặt mật khẩu lần đầu khi đã đăng nhập: không cần mật khẩu hiện tại.
    let r = t.put("/api/me/password", Some(&tok), json!({ "newPassword": "abcdefgh" })).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(r.body["hasPassword"], true);
    let r = t.post("/api/auth/password", None, json!({ "email": "otp@example.com", "password": "abcdefgh" })).await;
    assert_eq!(r.status, StatusCode::OK);
}

#[tokio::test]
async fn admin_refund_revokes_pro_time() {
    const ADMIN: &str = "admin-token-for-tests-0123456789";
    let t = setup_with(|c| c.admin_token = Some(ADMIN.into()));
    let tok = t.login("refund@example.com").await;
    let m1 = t.post("/api/billing/checkout", Some(&tok), json!({ "plan": "pro_month" })).await.body["orderCode"].as_i64().unwrap();
    t.post(&format!("/api/billing/mock-pay/{m1}"), Some(&tok), json!({})).await;
    let m2 = t.post("/api/billing/checkout", Some(&tok), json!({ "plan": "pro_month" })).await.body["orderCode"].as_i64().unwrap();
    t.post(&format!("/api/billing/mock-pay/{m2}"), Some(&tok), json!({})).await;
    let before = t.get("/api/license", Some(&tok)).await.body["expires"].as_i64().unwrap();

    // Người dùng thường không gọi được.
    assert_eq!(t.post(&format!("/api/admin/orders/{m2}/refund"), Some(&tok), json!({})).await.status, StatusCode::FORBIDDEN);
    // Hoàn một đơn: trừ 30 ngày, vẫn còn Pro.
    let r = t.post(&format!("/api/admin/orders/{m2}/refund"), Some(ADMIN), json!({ "note": "khách đổi ý" })).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let lic = t.get("/api/license", Some(&tok)).await.body;
    assert_eq!(lic["plan"], "pro");
    assert_eq!(lic["expires"].as_i64().unwrap(), before - 30 * 86_400_000);
    // Gọi lại: idempotent, không trừ thêm.
    assert_eq!(t.post(&format!("/api/admin/orders/{m2}/refund"), Some(ADMIN), json!({})).await.status, StatusCode::OK);
    assert_eq!(t.get("/api/license", Some(&tok)).await.body["expires"], lic["expires"]);
    // Hoàn đơn còn lại → hết Pro.
    t.post(&format!("/api/admin/orders/{m1}/refund"), Some(ADMIN), json!({})).await;
    assert_eq!(t.get("/api/license", Some(&tok)).await.body["plan"], "free");
    let orders = t.get("/api/billing/orders", Some(&tok)).await.body;
    assert!(orders.as_array().unwrap().iter().all(|o| o["status"] == "refunded"));
    // Đơn chưa thanh toán không hoàn được.
    let p = t.post("/api/billing/checkout", Some(&tok), json!({ "plan": "pro_year" })).await.body["orderCode"].as_i64().unwrap();
    assert_eq!(t.post(&format!("/api/admin/orders/{p}/refund"), Some(ADMIN), json!({})).await.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn payos_webhook_rejected_without_checksum_key() {
    let t = setup();
    let tok = t.login("forger@example.com").await;
    let code = t.post("/api/billing/checkout", Some(&tok), json!({ "plan": "pro_month" })).await.body["orderCode"].as_i64().unwrap();
    let r = t
        .post("/api/billing/webhook/payos", None, json!({ "code": "00", "data": { "orderCode": code, "amount": 99000 }, "signature": "x" }))
        .await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    assert_eq!(t.get(&format!("/api/billing/orders/{code}"), Some(&tok)).await.body["status"], "pending");
}

#[tokio::test]
async fn deleting_account_keeps_orders_unlinked() {
    let t = setup();
    let tok = t.login("leaver@example.com").await;
    let paid = t.post("/api/billing/checkout", Some(&tok), json!({ "plan": "pro_month" })).await.body["orderCode"].as_i64().unwrap();
    assert_eq!(t.post(&format!("/api/billing/mock-pay/{paid}"), Some(&tok), json!({})).await.status, StatusCode::OK);
    let pending = t.post("/api/billing/checkout", Some(&tok), json!({ "plan": "pro_year" })).await.body["orderCode"].as_i64().unwrap();

    // Bản xuất dữ liệu có danh sách đơn.
    let exp = t.get("/api/me/export", Some(&tok)).await;
    assert_eq!(exp.body["orders"].as_array().unwrap().len(), 2);

    assert_eq!(t.delete("/api/me", Some(&tok)).await.status, StatusCode::NO_CONTENT);

    // Đơn vẫn còn, không gắn tài khoản, giữ email lúc mua.
    let rows: Vec<(Option<String>, Option<String>, String)> = t
        .state
        .db
        .call(|c| {
            let mut st = c.prepare("SELECT user_id, email, status FROM orders ORDER BY created, order_code")?;
            let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(rows)
        })
        .await
        .unwrap();
    assert_eq!(rows.len(), 2);
    assert!(rows.iter().all(|(u, e, _)| u.is_none() && e.as_deref() == Some("leaver@example.com")));

    // Tiền về sau khi đã xoá tài khoản: vẫn ghi nhận đã thanh toán, không lỗi.
    assert_eq!(t.post(&format!("/api/billing/mock-pay/{pending}"), None, json!({})).await.status, StatusCode::OK);
    let paid_count: i64 = t
        .state
        .db
        .call(|c| Ok(c.query_row("SELECT COUNT(*) FROM orders WHERE status = 'paid'", [], |r| r.get(0))?))
        .await
        .unwrap();
    assert_eq!(paid_count, 2);

    // Đăng ký lại cùng email: tài khoản mới không thấy đơn cũ.
    let tok2 = t.login("leaver@example.com").await;
    assert_eq!(t.get("/api/billing/orders", Some(&tok2)).await.body.as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn admin_promos_reports_and_logs() {
    let t = setup_with(|c| {
        c.admin_emails = vec!["boss@piem.vn".into()];
    });
    let normal_user = t.login("normal@example.com").await;
    let admin_user = t.login("boss@piem.vn").await;

    // 1. Phân quyền: người dùng thường không vào được trang admin
    let forbidden_stats = t.get("/api/admin/stats", Some(&normal_user)).await;
    assert_eq!(forbidden_stats.status, StatusCode::FORBIDDEN);

    let check_admin = t.get("/api/admin/check", Some(&admin_user)).await;
    assert_eq!(check_admin.status, StatusCode::OK);
    assert_eq!(check_admin.body["isAdmin"], true);

    let stats = t.get("/api/admin/stats", Some(&admin_user)).await;
    assert_eq!(stats.status, StatusCode::OK);
    assert!(stats.body["totalUsers"].as_i64().unwrap() >= 2);

    // 2. Admin cấp quyền Pro cho người dùng thường
    let grant_res = t
        .post(
            "/api/admin/grant",
            Some(&admin_user),
            json!({ "email": "normal@example.com", "plan": "pro", "days": 60 }),
        )
        .await;
    assert_eq!(grant_res.status, StatusCode::OK);

    let normal_lic = t.get("/api/license", Some(&normal_user)).await;
    assert_eq!(normal_lic.body["plan"], "pro");

    // 3. Mã khuyến mãi: soạn trong Strapi, máy chủ nhận qua bản phát hành (API admin sửa mã đã gỡ)
    assert_eq!(t.post("/api/admin/promos", Some(&admin_user), json!({ "code": "X" })).await.status, StatusCode::NOT_FOUND);
    let mut rel = release("v-promo");
    rel["promoCodes"] = json!([{ "code": "xuan2026", "days": 45, "maxUses": 1 }]);
    let pub_res = t.publish(CONTENT_TOKEN, rel).await;
    assert_eq!(pub_res.status, StatusCode::OK, "{:?}", pub_res.body);
    assert_eq!(pub_res.body["promoCodes"], 1);

    let user2 = t.login("user2@example.com").await;
    let user3 = t.login("user3@example.com").await;

    // User2 đổi mã thành công
    let redeem2 = t.post("/api/license/redeem", Some(&user2), json!({ "code": "xuan2026" })).await;
    assert_eq!(redeem2.status, StatusCode::OK);
    assert!(redeem2.body["message"].as_str().unwrap().contains("45 ngày"));

    let u2_lic = t.get("/api/license", Some(&user2)).await;
    assert_eq!(u2_lic.body["plan"], "pro");

    // User2 đổi lại lần nữa → 400
    let repeat_redeem = t.post("/api/license/redeem", Some(&user2), json!({ "code": "XUAN2026" })).await;
    assert_eq!(repeat_redeem.status, StatusCode::BAD_REQUEST);

    // User3 đổi mã nhưng mã đã hết lượt dùng (maxUses = 1) → 400
    let out_of_uses = t.post("/api/license/redeem", Some(&user3), json!({ "code": "XUAN2026" })).await;
    assert_eq!(out_of_uses.status, StatusCode::BAD_REQUEST);

    // 4. Báo cáo nội dung vi phạm
    let piece_body = json!({
        "baseRev": 0,
        "data": composition("p-rep", "Bài vi phạm", 1)
    });
    t.put("/api/pieces/p-rep", Some(&normal_user), piece_body).await;
    let share_res = t.post("/api/pieces/p-rep/shares", Some(&normal_user), json!({ "mode": "live", "allowDownload": true })).await;
    let share_code = share_res.body["code"].as_str().unwrap().to_string();

    // Khách ẩn danh gửi báo cáo
    let rep_res = t
        .post(
            &format!("/api/s/{share_code}/report"),
            None,
            json!({ "reason": "Bản quyền bài hát", "details": "Trùng khớp bản ghi âm" }),
        )
        .await;
    assert_eq!(rep_res.status, StatusCode::OK);

    // Admin kiểm tra danh sách báo cáo
    let reps = t.get("/api/admin/reports", Some(&admin_user)).await;
    assert_eq!(reps.status, StatusCode::OK);
    let arr = reps.body.as_array().unwrap();
    assert!(arr.iter().any(|r| r["shareCode"] == share_code));

    // Admin xoá link chia sẻ vi phạm
    let del_share = t.delete(&format!("/api/admin/shares/{share_code}"), Some(&admin_user)).await;
    assert_eq!(del_share.status, StatusCode::NO_CONTENT);

    // Link chia sẻ không còn truy cập được (404)
    assert_eq!(t.get(&format!("/api/s/{share_code}"), None).await.status, StatusCode::NOT_FOUND);

    // 5. Kiểm tra nhật ký thao tác Admin
    let logs = t.get("/api/admin/logs", Some(&admin_user)).await;
    assert_eq!(logs.status, StatusCode::OK);
    let log_arr = logs.body.as_array().unwrap();
    assert!(log_arr.iter().any(|l| l["action"] == "grant"));
    assert!(log_arr.iter().any(|l| l["action"] == "remove_share"));
}

#[tokio::test]
async fn max_three_devices_session_validation() {
    let t = setup();
    let email = "devices3@example.com";

    let test_code_hash = |em: &str, cd: &str| -> Vec<u8> {
        use sha2::{Digest, Sha256};
        let mut h = Sha256::new();
        h.update(format!("code:{em}:{cd}").as_bytes());
        h.finalize().to_vec()
    };

    // 1. Đăng nhập thiết bị 1
    let r1 = t
        .req(
            Method::POST,
            "/api/auth/email",
            None,
            Some(json!({ "email": email })),
            &[("user-agent", "Device-1-UA"), ("x-device-id", "dev-1")],
        )
        .await;
    let code1 = r1.body["devCode"].as_str().unwrap();
    let res1 = t
        .req(
            Method::POST,
            "/api/auth/email/verify",
            None,
            Some(json!({ "email": email, "code": code1 })),
            &[("user-agent", "Device-1-UA"), ("x-device-id", "dev-1")],
        )
        .await;
    assert_eq!(res1.status, StatusCode::OK);
    let _tok1 = res1.body["token"].as_str().unwrap().to_string();

    // 2. Đăng nhập thiết bị 2
    let r2 = t
        .req(
            Method::POST,
            "/api/auth/email",
            None,
            Some(json!({ "email": email })),
            &[("user-agent", "Device-2-UA"), ("x-device-id", "dev-2")],
        )
        .await;
    let code2 = r2.body["devCode"].as_str().unwrap();
    let res2 = t
        .req(
            Method::POST,
            "/api/auth/email/verify",
            None,
            Some(json!({ "email": email, "code": code2 })),
            &[("user-agent", "Device-2-UA"), ("x-device-id", "dev-2")],
        )
        .await;
    assert_eq!(res2.status, StatusCode::OK);
    let _tok2 = res2.body["token"].as_str().unwrap().to_string();

    // 3. Đăng nhập thiết bị 3
    let r3 = t
        .req(
            Method::POST,
            "/api/auth/email",
            None,
            Some(json!({ "email": email })),
            &[("user-agent", "Device-3-UA"), ("x-device-id", "dev-3")],
        )
        .await;
    let code3 = r3.body["devCode"].as_str().unwrap();
    let res3 = t
        .req(
            Method::POST,
            "/api/auth/email/verify",
            None,
            Some(json!({ "email": email, "code": code3 })),
            &[("user-agent", "Device-3-UA"), ("x-device-id", "dev-3")],
        )
        .await;
    assert_eq!(res3.status, StatusCode::OK);
    let tok3 = res3.body["token"].as_str().unwrap().to_string();

    // Kiểm tra danh sách thiết bị: đúng 3 phiên
    let list_res = t.get("/api/me/sessions", Some(&tok3)).await;
    assert_eq!(list_res.status, StatusCode::OK);
    assert_eq!(list_res.body.as_array().unwrap().len(), 3);

    // 4. Thiết bị 4 (dev-4) cố đăng nhập không có force -> BỊ TỪ CHỐI (400 Bad Request, devicesLimitReached)
    // Để không chạm rate limit gửi thư theo địa chỉ, chèn mã hợp lệ trực tiếp vào DB
    let now = t.state.now();
    let em = email.to_string();
    let ch = test_code_hash(&em, "123456");
    t.state
        .db
        .call(move |c| {
            c.execute(
                "INSERT INTO login_codes (email, code_hash, link_hash, expires, attempts) VALUES (?1, ?2, X'00', ?3, 0)
                 ON CONFLICT(email, purpose) DO UPDATE SET code_hash = ?2, link_hash = X'00', expires = ?3, attempts = 0",
                rusqlite::params![em, ch, now + 900_000],
            )?;
            Ok(())
        })
        .await
        .unwrap();

    let res4_reject = t
        .req(
            Method::POST,
            "/api/auth/email/verify",
            None,
            Some(json!({ "email": email, "code": "123456" })),
            &[("user-agent", "Device-4-UA"), ("x-device-id", "dev-4")],
        )
        .await;
    assert_eq!(res4_reject.status, StatusCode::BAD_REQUEST);
    assert_eq!(res4_reject.body["devicesLimitReached"], true);
    assert_eq!(res4_reject.body["maxDevices"], 3);
    assert_eq!(res4_reject.body["activeDevices"], 3);

    // 5. Thiết bị 4 đăng nhập lại với force: true -> THÀNH CÔNG, phiên cũ nhất (dev-1) bị đẩy ra
    let res4_force = t
        .req(
            Method::POST,
            "/api/auth/email/verify",
            None,
            Some(json!({ "email": email, "code": "123456", "force": true })),
            &[("user-agent", "Device-4-UA"), ("x-device-id", "dev-4")],
        )
        .await;
    assert_eq!(res4_force.status, StatusCode::OK);
    let tok4 = res4_force.body["token"].as_str().unwrap().to_string();

    // Danh sách thiết bị vẫn duy trì đúng tối đa 3 thiết bị
    let list_res3 = t.get("/api/me/sessions", Some(&tok4)).await;
    let final_sessions = list_res3.body.as_array().unwrap();
    assert_eq!(final_sessions.len(), 3);
    // dev-4 đang có trong danh sách
    assert!(final_sessions.iter().any(|s| s["deviceId"] == "dev-4"));
    // dev-1 (phiên cũ nhất) bị huỷ
    assert_eq!(t.get("/api/me", Some(&_tok1)).await.status, StatusCode::UNAUTHORIZED);

    // 6. Thiết bị 4 đăng nhập lại cùng device_id (dev-4) -> thay thế phiên cũ của chính nó, tổng vẫn là 3
    let now2 = t.state.now();
    let em2 = email.to_string();
    let ch2 = test_code_hash(&em2, "654321");
    t.state
        .db
        .call(move |c| {
            c.execute(
                "INSERT INTO login_codes (email, code_hash, link_hash, expires, attempts) VALUES (?1, ?2, X'00', ?3, 0)
                 ON CONFLICT(email, purpose) DO UPDATE SET code_hash = ?2, link_hash = X'00', expires = ?3, attempts = 0",
                rusqlite::params![em2, ch2, now2 + 900_000],
            )?;
            Ok(())
        })
        .await
        .unwrap();

    let res4_again = t
        .req(
            Method::POST,
            "/api/auth/email/verify",
            None,
            Some(json!({ "email": email, "code": "654321" })),
            &[("user-agent", "Device-4-UA"), ("x-device-id", "dev-4")],
        )
        .await;
    assert_eq!(res4_again.status, StatusCode::OK);
    let tok4_new = res4_again.body["token"].as_str().unwrap().to_string();
    let list_res4 = t.get("/api/me/sessions", Some(&tok4_new)).await;
    assert_eq!(list_res4.body.as_array().unwrap().len(), 3);
}


// ---------------------------------------------------------------- giới hạn gói Free / Pro (chia sẻ, mời sửa, OMR)

/// PDF hợp lệ tối thiểu `n` trang trắng (bảng xref đúng offset).
fn test_pdf(n: usize) -> Vec<u8> {
    let kids: Vec<String> = (0..n).map(|i| format!("{} 0 R", i + 3)).collect();
    let mut objs = vec![
        "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
        format!("<< /Type /Pages /Kids [{}] /Count {n} >>", kids.join(" ")),
    ];
    objs.extend((0..n).map(|_| "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>".to_string()));
    let mut out = b"%PDF-1.4\n".to_vec();
    let mut offsets = Vec::new();
    for (i, o) in objs.iter().enumerate() {
        offsets.push(out.len());
        out.extend(format!("{} 0 obj\n{o}\nendobj\n", i + 1).bytes());
    }
    let xref = out.len();
    out.extend(format!("xref\n0 {}\n0000000000 65535 f \n", objs.len() + 1).bytes());
    for off in offsets {
        out.extend(format!("{off:010} 00000 n \n").bytes());
    }
    out.extend(format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n", objs.len() + 1).bytes());
    out
}

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n-anh-thu";

#[tokio::test]
async fn compose_save_is_pro_only() {
    let t = setup();
    let a = t.login("soan@example.com").await;
    // Free: không lưu được bài (tạo mới) → 403 + code.
    let r = t.put("/api/pieces/f1", Some(&a), json!({ "baseRev": 0, "data": composition("f1", "T", 1) })).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    assert_eq!(r.body["code"], "pro_required");
    assert!(r.body["error"].as_str().unwrap().contains("Pro"));
    assert_eq!(t.get("/api/pieces", Some(&a)).await.body["pieces"].as_array().unwrap().len(), 0);
    let r = t.get("/api/license", Some(&a)).await;
    assert!(!r.body["features"].as_array().unwrap().iter().any(|f| f == "compose"));

    // Pro (và dùng thử): lưu được; `features` có "compose".
    t.grant("soan@example.com", "pro").await;
    let r = t.put("/api/pieces/f1", Some(&a), json!({ "baseRev": 0, "data": composition("f1", "T", 1) })).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert!(t.get("/api/license", Some(&a)).await.body["features"].as_array().unwrap().iter().any(|f| f == "compose"));
    let b = t.login("thu-soan@example.com").await;
    t.post("/api/license/trial", Some(&b), json!({})).await;
    assert_eq!(t.put("/api/pieces/f2", Some(&b), json!({ "baseRev": 0, "data": composition("f2", "T", 1) })).await.status, StatusCode::OK);

    // Hết Pro: không sửa được nữa, nhưng vẫn đọc / xem lịch sử / xuất / xoá được dữ liệu của mình.
    t.grant("soan@example.com", "free").await;
    let r = t.put("/api/pieces/f1", Some(&a), json!({ "baseRev": 1, "data": composition("f1", "Sửa", 1) })).await;
    assert_eq!((r.status, r.body["code"].as_str()), (StatusCode::FORBIDDEN, Some("pro_required")));
    assert_eq!(t.get("/api/pieces/f1", Some(&a)).await.body["data"]["title"], "T");
    assert_eq!(t.get("/api/pieces", Some(&a)).await.body["pieces"].as_array().unwrap().len(), 1);
    assert_eq!(t.get("/api/pieces/f1/history", Some(&a)).await.status, StatusCode::OK);
    assert_eq!(t.get("/api/me/export", Some(&a)).await.body["pieces"][0]["title"], "T");
    assert_eq!(t.delete("/api/pieces/f1", Some(&a)).await.status, StatusCode::NO_CONTENT);
    // Tiến độ học vẫn miễn phí.
    assert_eq!(t.put("/api/progress", Some(&a), json!({ "baseRev": 0, "data": { "stars": 1 } })).await.status, StatusCode::OK);
}

#[tokio::test]
async fn share_links_are_pro_only() {
    let t = setup();
    let a = t.login_pro("chia@example.com").await;
    t.put("/api/pieces/sa", Some(&a), json!({ "baseRev": 0, "data": composition("sa", "T", 1) })).await;
    // Pro: không giới hạn số link (chỉ trần `max_shares_per_piece` mỗi bài).
    let mut codes = Vec::new();
    for _ in 0..5 {
        let r = t.post("/api/pieces/sa/shares", Some(&a), json!({ "mode": "live" })).await;
        assert_eq!(r.status, StatusCode::CREATED, "{:?}", r.body);
        codes.push(r.body["code"].as_str().unwrap().to_string());
    }

    // Về Free: không tạo link mới; link cũ vẫn mở công khai, vẫn xem / tắt được.
    t.grant("chia@example.com", "free").await;
    let r = t.post("/api/pieces/sa/shares", Some(&a), json!({ "mode": "snapshot" })).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    assert_eq!(r.body["code"], "pro_required");
    assert!(r.body["error"].as_str().unwrap().contains("Pro"));
    assert_eq!(t.get(&format!("/api/s/{}", codes[0]), None).await.status, StatusCode::OK);
    assert_eq!(t.get("/api/pieces/sa/shares", Some(&a)).await.body["shares"].as_array().unwrap().len(), 5);
    assert_eq!(t.delete(&format!("/api/shares/{}", codes[0]), Some(&a)).await.status, StatusCode::NO_CONTENT);
    assert_eq!(t.get(&format!("/api/s/{}", codes[0]), None).await.status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn invite_collaborators_is_pro_only() {
    let t = setup();
    let a = t.login_pro("chu@example.com").await;
    t.put("/api/pieces/m1", Some(&a), json!({ "baseRev": 0, "data": composition("m1", "T", 1) })).await;
    t.grant("chu@example.com", "free").await;
    let r = t.post("/api/pieces/m1/collaborators", Some(&a), json!({ "email": "ban@example.com" })).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    assert_eq!(r.body["code"], "pro_required");
    assert!(r.body["error"].as_str().unwrap().contains("Pro"));

    t.grant("chu@example.com", "pro").await;
    assert_eq!(t.post("/api/pieces/m1/collaborators", Some(&a), json!({ "email": "ban@example.com" })).await.status, StatusCode::CREATED);

    // Người được mời gói Free: xem được bài, không ghi được (xét gói của người ghi); lên Pro thì ghi được.
    let b = t.login("ban@example.com").await;
    assert_eq!(t.get("/api/pieces/m1", Some(&b)).await.status, StatusCode::OK);
    let r = t.put("/api/pieces/m1", Some(&b), json!({ "baseRev": 1, "data": composition("m1", "Bạn sửa", 2) })).await;
    assert_eq!((r.status, r.body["code"].as_str()), (StatusCode::FORBIDDEN, Some("pro_required")));
    t.grant("ban@example.com", "pro").await;
    let r = t.put("/api/pieces/m1", Some(&b), json!({ "baseRev": 1, "data": composition("m1", "Bạn sửa", 2) })).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);

    // Chủ bài về Free: người đã được mời (Pro) vẫn sửa được; xem / bỏ lời mời vẫn được; không mời thêm được.
    t.grant("chu@example.com", "free").await;
    let r = t.put("/api/pieces/m1", Some(&b), json!({ "baseRev": 2, "data": composition("m1", "Lần hai", 2) })).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(t.get("/api/pieces/m1/collaborators", Some(&a)).await.body["collaborators"][0]["email"], "ban@example.com");
    let r = t.post("/api/pieces/m1/collaborators", Some(&a), json!({ "email": "khac@example.com" })).await;
    assert_eq!((r.status, r.body["code"].as_str()), (StatusCode::FORBIDDEN, Some("pro_required")));
    assert_eq!(t.delete("/api/pieces/m1/collaborators/ban@example.com", Some(&a)).await.status, StatusCode::NO_CONTENT);
}

#[tokio::test]
async fn content_open_lifts_plan_limits() {
    let t = setup_with(|c| c.content_open = true);
    // Tài khoản Free: lưu bài, tạo link, mời sửa đều được.
    let a = t.login("mo@example.com").await;
    let r = t.put("/api/pieces/o1", Some(&a), json!({ "baseRev": 0, "data": composition("o1", "T", 1) })).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    for _ in 0..5 {
        assert_eq!(t.post("/api/pieces/o1/shares", Some(&a), json!({ "mode": "live" })).await.status, StatusCode::CREATED);
    }
    assert_eq!(t.post("/api/pieces/o1/collaborators", Some(&a), json!({ "email": "x@example.com" })).await.status, StatusCode::CREATED);
    // OMR như trước: không cần đăng nhập, không đếm trang (ở đây không có Audiveris → 503 chứ không 401 / 403).
    let r = t.omr_upload(None, "dai.pdf", &test_pdf(50)).await;
    assert_eq!(r.status, StatusCode::SERVICE_UNAVAILABLE, "{:?}", r.body);
    assert!(r.body.get("code").is_none());
    let r = t.get("/api/license", Some(&a)).await;
    assert_eq!(r.body["enforced"], false);
    assert!(r.body["omrPagesLimit"].is_null());
    assert_eq!(r.body["omrPagesUsed"], 0);
}

#[tokio::test]
async fn omr_needs_sign_in_pro_and_monthly_page_quota() {
    let t = setup();
    // Health vẫn công khai.
    assert_eq!(t.get("/api/omr/health", None).await.status, StatusCode::OK);
    // Chưa đăng nhập / phiên sai → 401 + code.
    for auth in [None, Some("sai")] {
        let r = t.omr_upload(auth, "a.pdf", &test_pdf(1)).await;
        assert_eq!(r.status, StatusCode::UNAUTHORIZED);
        assert_eq!(r.body["code"], "sign_in_required");
        assert!(r.body["error"].as_str().unwrap().contains("đăng nhập"));
    }

    let a = t.login("omr@example.com").await;
    let r = t.get("/api/license", Some(&a)).await;
    assert_eq!((r.body["omrPagesUsed"].as_i64(), r.body["omrPagesLimit"].as_i64()), (Some(0), Some(0)));

    // Free: OMR chỉ cho Pro → 403 pro_required (PDF lẫn ảnh), kiểm trước cả Audiveris, không trừ lượt.
    for (name, bytes) in [("bon-trang.pdf", test_pdf(4)), ("anh.png", PNG.to_vec())] {
        let r = t.omr_upload(Some(&a), name, &bytes).await;
        assert_eq!(r.status, StatusCode::FORBIDDEN, "{:?}", r.body);
        assert_eq!(r.body["code"], "pro_required");
        assert!(r.body["error"].as_str().unwrap().contains("Pro"));
    }
    assert_eq!(t.get("/api/license", Some(&a)).await.body["omrPagesUsed"], 0);

    // Pro: 200 trang / tháng.
    t.grant("omr@example.com", "pro").await;
    let r = t.get("/api/license", Some(&a)).await;
    assert_eq!(r.body["omrPagesLimit"], 200);
    assert!(r.body["omrPagesResets"].as_i64().unwrap() > t.state.now());
    // PDF 201 trang → 403 omr_quota, kiểm trước cả Audiveris.
    let r = t.omr_upload(Some(&a), "dai.pdf", &test_pdf(201)).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN, "{:?}", r.body);
    assert_eq!(r.body["code"], "omr_quota");
    let got = (r.body["pages"].as_i64(), r.body["used"].as_i64(), r.body["limit"].as_i64(), r.body["remaining"].as_i64());
    assert_eq!(got, (Some(201), Some(0), Some(200), Some(200)));
    assert!(r.body["resets"].is_i64());
    // Trong hạn mức → qua kiểm lượt, tới Audiveris (không có → 503) và được hoàn lượt.
    let r = t.omr_upload(Some(&a), "anh.png", PNG).await;
    assert_eq!(r.status, StatusCode::SERVICE_UNAVAILABLE, "{:?}", r.body);
    assert_eq!(t.get("/api/license", Some(&a)).await.body["omrPagesUsed"], 0);
    // Đã dùng hết 200 trang → ảnh 1 trang cũng bị chặn; sang tháng sau → về 0.
    t.use_omr_pages(&a, 200).await;
    let r = t.omr_upload(Some(&a), "anh.png", PNG).await;
    assert_eq!((r.body["code"].as_str(), r.body["remaining"].as_i64()), (Some("omr_quota"), Some(0)));
    t.state.advance_clock(32 * 86_400_000);
    assert_eq!(t.get("/api/license", Some(&a)).await.body["omrPagesUsed"], 0);
    t.use_omr_pages(&a, 199).await;
    let r = t.omr_upload(Some(&a), "hai-trang.pdf", &test_pdf(2)).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    assert_eq!((r.body["pages"].as_i64(), r.body["remaining"].as_i64(), r.body["limit"].as_i64()), (Some(2), Some(1), Some(200)));
    assert_eq!(t.omr_upload(Some(&a), "mot-trang.pdf", &test_pdf(1)).await.status, StatusCode::SERVICE_UNAVAILABLE);

    // Trừ / hoàn lượt trực tiếp (đường job được nhận cần Audiveris thật nên gọi thẳng hàm).
    let uid = t.get("/api/me", Some(&a)).await.body["id"].as_str().unwrap().to_string();
    let now = t.state.now();
    let q = t.state.db.call(move |c| account::quota::reserve_omr(c, &uid, "job-1", 1, now)).await.unwrap();
    assert_eq!((q.used, q.limit), (200, 200));
    assert_eq!(t.get("/api/license", Some(&a)).await.body["omrPagesUsed"], 200);
    t.state.db.call(|c| Ok(account::quota::refund_omr(c, "job-1")?)).await.unwrap();
    assert_eq!(t.get("/api/license", Some(&a)).await.body["omrPagesUsed"], 199);
}

#[tokio::test]
async fn campaign_lifecycle_and_active_filtering() {
    let t = setup();
    let normal_tok = t.login("normal@example.com").await;
    let pro_tok = t.login_pro("pro_user@example.com").await;

    // 1. Khi chưa có campaign nào, trả về null
    let res = t.get("/api/campaigns/active", None).await;
    assert_eq!(res.status, StatusCode::OK);
    assert_eq!(res.body["campaign"], serde_json::Value::Null);

    // 2. API admin sửa chiến dịch đã gỡ — Strapi là nơi quản lý duy nhất
    assert_eq!(t.get("/api/admin/campaigns", Some(&normal_tok)).await.status, StatusCode::NOT_FOUND);

    // 3. Strapi xuất bản chiến dịch Black Friday (ưu tiên cho free_only) → bản phát hành
    let now = t.state.now();
    let camp = json!({
        "id": "camp-bf",
        "title": "Siêu ưu đãi Black Friday 50%",
        "badge": "GIẢM 50%",
        "content": "Nâng cấp PiEm Pro nửa giá duy nhất tuần này",
        "actionType": "upgrade",
        "actionLabel": "Nâng cấp ngay",
        "promoCode": "BF50",
        "targetPlan": "free_only",
        "priority": 10,
        "startAt": now - 1000,
        "endAt": now + 86_400_000,
        "active": true
    });
    let mut rel = release("v-camp1");
    rel["campaigns"] = json!([camp]);
    let r = t.publish(CONTENT_TOKEN, rel).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(r.body["campaigns"], 1);

    // 4. Khách ẩn danh hoặc user Free gọi /api/campaigns/active -> nhận được campaign
    let active_anon = t.get("/api/campaigns/active", None).await;
    assert_eq!(active_anon.body["campaign"]["id"], "camp-bf");
    assert_eq!(active_anon.body["campaign"]["badge"], "GIẢM 50%");
    let active_free = t.get("/api/campaigns/active", Some(&normal_tok)).await;
    assert_eq!(active_free.body["campaign"]["id"], "camp-bf");

    // 5. User Pro: targetPlan = "free_only" → null
    let active_pro = t.get("/api/campaigns/active", Some(&pro_tok)).await;
    assert_eq!(active_pro.body["campaign"], serde_json::Value::Null);

    // 6. Bản phát hành không kèm khoá `campaigns` (publish từ repo) → giữ nguyên
    let r = t.publish(CONTENT_TOKEN, release("v-camp2")).await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.body["campaigns"], serde_json::Value::Null);
    assert_eq!(t.get("/api/campaigns/active", None).await.body["campaign"]["id"], "camp-bf");

    // 7. Gỡ xuất bản trong Strapi → danh sách rỗng → chiến dịch tắt
    let mut rel = release("v-camp3");
    rel["campaigns"] = json!([]);
    let r = t.publish(CONTENT_TOKEN, rel).await;
    assert_eq!(r.body["campaigns"], 0);
    assert_eq!(t.get("/api/campaigns/active", None).await.body["campaign"], serde_json::Value::Null);

    // 8. Xuất bản lại → bật lại
    let mut rel = release("v-camp4");
    rel["campaigns"] = json!([camp]);
    t.publish(CONTENT_TOKEN, rel).await;
    assert_eq!(t.get("/api/campaigns/active", None).await.body["campaign"]["id"], "camp-bf");
}

#[tokio::test]
async fn promo_codes_follow_cms_release() {
    let t = setup();
    let a = t.login("a@example.com").await;
    let b = t.login("b@example.com").await;
    let c = t.login("c@example.com").await;

    // Mã sai → 400, không lưu gì (kể cả bản nội dung)
    let mut bad = release("v-bad");
    bad["promoCodes"] = json!([{ "code": "x!" }]);
    assert_eq!(t.publish(CONTENT_TOKEN, bad).await.status, StatusCode::BAD_REQUEST);
    assert_eq!(t.get("/api/content/catalog", None).await.status, StatusCode::NOT_FOUND);

    // Xuất bản 2 mã
    let mut rel = release("v1");
    rel["promoCodes"] = json!([{ "code": "TET", "days": 30 }, { "code": "vip-1", "maxUses": 2 }]);
    assert_eq!(t.publish(CONTENT_TOKEN, rel).await.body["promoCodes"], 2);
    assert_eq!(t.post("/api/license/redeem", Some(&a), json!({ "code": "tet" })).await.status, StatusCode::OK);
    assert_eq!(t.post("/api/license/redeem", Some(&a), json!({ "code": "VIP-1" })).await.status, StatusCode::OK);

    // Bản phát hành không kèm promoCodes (publish từ repo) → mã giữ nguyên
    t.publish(CONTENT_TOKEN, release("v2")).await;
    assert_eq!(t.post("/api/license/redeem", Some(&b), json!({ "code": "TET" })).await.status, StatusCode::OK);

    // Gỡ TET khỏi Strapi, sửa VIP-1 còn 1 lượt (đã dùng 1) → TET hết hạn ngay, VIP-1 hết lượt; lượt đã dùng được giữ
    let mut rel = release("v3");
    rel["promoCodes"] = json!([{ "code": "VIP-1", "maxUses": 1 }]);
    t.publish(CONTENT_TOKEN, rel).await;
    let r = t.post("/api/license/redeem", Some(&c), json!({ "code": "TET" })).await;
    assert_eq!(r.status, StatusCode::BAD_REQUEST);
    assert!(r.body["error"].as_str().unwrap().contains("hết hạn"), "{:?}", r.body);
    assert_eq!(r.body["code"], "promo_expired");
    assert!(r.body["expiredAt"].is_i64());
    let r = t.post("/api/license/redeem", Some(&c), json!({ "code": "VIP-1" })).await;
    assert!(r.body["error"].as_str().unwrap().contains("hết lượt"), "{:?}", r.body);
    assert_eq!(r.body["code"], "promo_used_up");
    let r = t.post("/api/license/redeem", Some(&c), json!({ "code": "KHONG-CO" })).await;
    assert_eq!(r.body["code"], "promo_not_found");

    // Xuất bản lại TET → dùng lại được, nhưng tài khoản đã đổi vẫn không đổi lần hai
    let mut rel = release("v4");
    rel["promoCodes"] = json!([{ "code": "TET", "days": 30 }, { "code": "VIP-1", "maxUses": 1 }]);
    t.publish(CONTENT_TOKEN, rel).await;
    assert_eq!(t.post("/api/license/redeem", Some(&c), json!({ "code": "TET" })).await.status, StatusCode::OK);
    assert_eq!(t.post("/api/license/redeem", Some(&a), json!({ "code": "TET" })).await.status, StatusCode::BAD_REQUEST);
}


#[tokio::test]
async fn admin_api_via_strapi_service_token() {
    const ADMIN_TOKEN: &str = "strapi-admin-token-0123456789abcdef";
    let t = setup_with(|c| c.admin_token = Some(ADMIN_TOKEN.into()));
    let actor = [("x-piem-actor", "Editor@PiEm.vn")];
    let user = t.login_pro("hocsinh@example.com").await;

    // Không token / token sai → không vào được (người thường đăng nhập → 403)
    assert_eq!(t.get("/api/admin/stats", None).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(t.req(Method::GET, "/api/admin/stats", Some("sai-token-0123456789abcdefgh"), None, &actor).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(t.get("/api/admin/stats", Some(&user)).await.status, StatusCode::FORBIDDEN);

    // Token dịch vụ: thống kê, tìm người dùng, cấp Pro
    let stats = t.req(Method::GET, "/api/admin/stats", Some(ADMIN_TOKEN), None, &actor).await;
    assert_eq!(stats.status, StatusCode::OK);
    let users = t.req(Method::GET, "/api/admin/users?query=hocsinh", Some(ADMIN_TOKEN), None, &actor).await;
    assert_eq!(users.status, StatusCode::OK);
    assert_eq!(users.body.as_array().unwrap().len(), 1);
    let free = t
        .req(Method::POST, "/api/admin/grant", Some(ADMIN_TOKEN), Some(json!({ "email": "hocsinh@example.com", "plan": "free" })), &actor)
        .await;
    assert_eq!(free.status, StatusCode::OK);
    assert_eq!(t.get("/api/license", Some(&user)).await.body["plan"], "free");
    t.req(Method::POST, "/api/admin/grant", Some(ADMIN_TOKEN), Some(json!({ "email": "hocsinh@example.com", "plan": "pro", "days": 30 })), &actor)
        .await;

    // Báo cáo vi phạm: bỏ qua (giữ link) → resolved, link vẫn mở
    t.put("/api/pieces/p-ok", Some(&user), json!({ "baseRev": 0, "data": composition("p-ok", "Bài ổn", 1) })).await;
    let share = t.post("/api/pieces/p-ok/shares", Some(&user), json!({ "mode": "live", "allowDownload": false })).await;
    let code = share.body["code"].as_str().unwrap().to_string();
    let rep = t.post(&format!("/api/s/{code}/report"), None, json!({ "reason": "spam" })).await;
    assert_eq!(rep.status, StatusCode::OK);
    let reports = t.req(Method::GET, "/api/admin/reports", Some(ADMIN_TOKEN), None, &actor).await;
    let id = reports.body[0]["id"].as_str().unwrap().to_string();
    assert_eq!(reports.body[0]["resolved"], false);
    let d = t.req(Method::POST, &format!("/api/admin/reports/{id}/dismiss"), Some(ADMIN_TOKEN), None, &actor).await;
    assert_eq!(d.status, StatusCode::NO_CONTENT);
    let reports = t.req(Method::GET, "/api/admin/reports", Some(ADMIN_TOKEN), None, &actor).await;
    assert_eq!(reports.body[0]["resolved"], true);
    assert_eq!(t.get(&format!("/api/s/{code}"), None).await.status, StatusCode::OK);
    let missing = t.req(Method::POST, "/api/admin/reports/khong-co/dismiss", Some(ADMIN_TOKEN), None, &actor).await;
    assert_eq!(missing.status, StatusCode::NOT_FOUND);

    // Nhật ký ghi người thao tác trong Strapi
    let logs = t.req(Method::GET, "/api/admin/logs", Some(ADMIN_TOKEN), None, &actor).await;
    let logs = logs.body.as_array().unwrap();
    assert!(logs.iter().any(|l| l["action"] == "grant" && l["adminEmail"] == "cms:editor@piem.vn"), "{logs:?}");
    assert!(logs.iter().any(|l| l["action"] == "dismiss_report"));
}

#[tokio::test]
async fn recaptcha_required_when_configured() {
    let t = setup_with(|c| {
        c.recaptcha_site_key = Some("site-key".into());
        c.recaptcha_secret = Some("secret".into());
    });
    let r = t.get("/api/auth/config", None).await;
    assert_eq!(r.body["recaptchaSiteKey"], "site-key");
    // Thiếu token (app cũ) → 400 captcha_required, chưa gửi mã / chưa kiểm mật khẩu.
    for (uri, body) in [
        ("/api/auth/email", json!({ "email": "a1@example.com" })),
        ("/api/auth/signup", json!({ "email": "a2@example.com", "password": "mat-khau-dai" })),
        ("/api/auth/password", json!({ "email": "a3@example.com", "password": "mat-khau-dai" })),
        ("/api/auth/password/forgot", json!({ "email": "a4@example.com" })),
        ("/api/auth/email", json!({ "email": "a5@example.com", "captcha": "  " })),
    ] {
        let r = t.post(uri, None, body).await;
        assert_eq!(r.status, StatusCode::BAD_REQUEST, "{uri}");
        assert_eq!(r.body["code"], "captcha_required", "{uri}");
        assert!(r.body.get("devCode").is_none(), "{uri}");
    }
    // Nhập mã 6 số không cần captcha (đã giới hạn số lần thử).
    let r = t.post("/api/auth/email/verify", None, json!({ "email": "a@example.com", "code": "000000" })).await;
    assert_ne!(r.body["code"], "captcha_required");
}

#[tokio::test]
async fn recaptcha_off_by_default() {
    let t = setup();
    let r = t.get("/api/auth/config", None).await;
    assert!(r.body["recaptchaSiteKey"].is_null());
    let r = t.post("/api/auth/email", None, json!({ "email": "a@example.com" })).await;
    assert_eq!(r.status, StatusCode::OK);
}

#[tokio::test]
async fn trial_not_reusable_after_account_deletion() {
    let t = setup();
    let tok = t.login("thu@example.com").await;
    assert_eq!(t.post("/api/license/trial", Some(&tok), json!({})).await.status, StatusCode::OK);
    assert_eq!(t.delete("/api/me", Some(&tok)).await.status, StatusCode::NO_CONTENT);
    // Đăng ký lại cùng email (khác hoa / thường) → tài khoản mới nhưng không được dùng thử lần nữa.
    let tok = t.login("Thu@Example.com").await;
    assert_eq!(t.get("/api/license", Some(&tok)).await.body["trialUsed"], true);
    let r = t.post("/api/license/trial", Some(&tok), json!({})).await;
    assert_eq!(r.status, StatusCode::CONFLICT);
    assert!(r.body["error"].as_str().unwrap().contains("Email này"), "{:?}", r.body);
    // Email khác vẫn dùng thử được.
    let other = t.login("khac@example.com").await;
    assert_eq!(t.get("/api/license", Some(&other)).await.body["trialUsed"], false);
    assert_eq!(t.post("/api/license/trial", Some(&other), json!({})).await.status, StatusCode::OK);
}

#[tokio::test]
async fn prices_follow_cms_release() {
    let t = setup();
    // Chưa phát hành giá → giá mặc định.
    let r = t.get("/api/billing/plans", None).await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.body["plans"][0], json!({ "id": "pro_month", "amount": 99000, "original": 99000, "days": 30, "sale": null }));
    assert_eq!(r.body["plans"][2]["amount"], 999000);
    assert!(r.body["plans"][2]["days"].is_null());

    // Giá sai → 400, không đổi gì (kể cả bản nội dung).
    let mut bad = release("v1");
    bad["prices"] = json!({ "proMonth": 0, "proYear": 399000, "proLifetime": 999000 });
    assert_eq!(t.publish(CONTENT_TOKEN, bad).await.status, StatusCode::BAD_REQUEST);
    assert_eq!(t.get("/api/content/catalog", None).await.status, StatusCode::NOT_FOUND);

    // Phát hành kèm giá → endpoint công khai và đơn mới dùng giá CMS.
    let mut rel = release("v1");
    rel["prices"] = json!({ "proMonth": 79000, "proYear": 299000, "proLifetime": 899000 });
    let r = t.publish(CONTENT_TOKEN, rel).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(r.body["prices"], true);
    let r = t.get("/api/billing/plans", None).await;
    assert_eq!(r.body["plans"][1]["amount"], 299000);
    let tok = t.login("gia@example.com").await;
    let r = t.post("/api/billing/checkout", Some(&tok), json!({ "plan": "pro_year" })).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(r.body["amount"], 299000);

    // Bản phát hành không kèm giá (publish từ repo) → giữ giá CMS.
    t.publish(CONTENT_TOKEN, release("v2")).await;
    assert_eq!(t.get("/api/billing/plans", None).await.body["plans"][0]["amount"], 79000);

    // Khởi động lại (nạp từ đĩa) → vẫn giá CMS.
    let reloaded = account::content::ContentStore::load(&t.state.cfg.content_dir);
    assert_eq!(reloaded.prices().pro_lifetime, 899000);
}

#[tokio::test]
async fn referral_signup_and_first_purchase_reward() {
    let t = setup();
    let a = t.login("referrer@example.com").await;
    let info = t.get("/api/me/referral", Some(&a)).await;
    assert_eq!(info.status, StatusCode::OK, "{:?}", info.body);
    let code = info.body["code"].as_str().unwrap().to_string();
    assert_eq!(info.body["link"], format!("https://piano.example.com/?ref={code}"));
    assert_eq!((info.body["invited"].as_i64(), info.body["rewardDays"].as_i64()), (Some(0), Some(30)));
    assert_eq!(t.get("/api/me/referral", Some(&a)).await.body["code"], code.as_str(), "mã cố định");

    // Mã giới thiệu gửi lúc xin mã email (link trong thư có thể mở ở trình duyệt khác) → tính khi tài khoản được tạo.
    let r = t.post("/api/auth/email", None, json!({ "email": "friend@example.com", "ref": code.to_lowercase() })).await;
    let dev = r.body["devCode"].as_str().unwrap().to_string();
    let r = t.post("/api/auth/email/verify", None, json!({ "email": "friend@example.com", "code": dev })).await;
    let b = r.body["token"].as_str().unwrap().to_string();
    assert_eq!(t.get("/api/me/referral", Some(&a)).await.body["invited"], 1);
    // Tài khoản đã có không được gán người giới thiệu.
    let r = t.post("/api/auth/email", None, json!({ "email": "referrer@example.com", "ref": code })).await;
    let dev = r.body["devCode"].as_str().unwrap().to_string();
    t.post("/api/auth/email/verify", None, json!({ "email": "referrer@example.com", "code": dev })).await;
    assert_eq!(t.get("/api/me/referral", Some(&a)).await.body["invited"], 1);

    let order = t.post("/api/billing/checkout", Some(&b), json!({ "plan": "pro_month" })).await.body["orderCode"].as_i64().unwrap();
    assert_eq!(t.post(&format!("/api/billing/mock-pay/{order}"), Some(&b), json!({})).await.status, StatusCode::OK);
    let now = t.state.now();
    let day = 86_400_000;
    let lb = t.get("/api/license", Some(&b)).await.body;
    assert_eq!(lb["plan"], "pro");
    assert!(lb["expires"].as_i64().unwrap() > now + 59 * day, "30 ngày mua + 30 ngày thưởng: {lb:?}");
    let la = t.get("/api/license", Some(&a)).await.body;
    assert_eq!(la["plan"], "pro");
    assert!(la["expires"].as_i64().unwrap() > now + 29 * day);
    // Thanh toán lặp lại: không cộng thêm.
    t.post(&format!("/api/billing/mock-pay/{order}"), Some(&b), json!({})).await;
    assert_eq!(t.get("/api/license", Some(&a)).await.body["expires"], la["expires"]);
    let info = t.get("/api/me/referral", Some(&a)).await.body;
    assert_eq!((info["invited"].as_i64(), info["rewarded"].as_i64(), info["earnedDays"].as_i64()), (Some(1), Some(1), Some(30)));
}

// ---------------------------------------------------------------- mã giảm giá / tặng thêm ngày, flash sale, win-back

impl T {
    /// Số lượt đã tính của mã (`promo_codes.used_count`).
    async fn used(&self, code: &str) -> i64 {
        let code = code.to_string();
        self.state
            .db
            .call(move |c| Ok(c.query_row("SELECT used_count FROM promo_codes WHERE code = ?1", [&code], |r| r.get(0))?))
            .await
            .unwrap()
    }

    /// Mua gói (kèm mã tuỳ chọn) rồi thanh toán giả; trả mã đơn.
    async fn buy(&self, tok: &str, plan: &str, promo: Option<&str>) -> i64 {
        let r = self.post("/api/billing/checkout", Some(tok), json!({ "plan": plan, "promo": promo })).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        let code = r.body["orderCode"].as_i64().unwrap();
        assert_eq!(self.post(&format!("/api/billing/mock-pay/{code}"), Some(tok), json!({})).await.status, StatusCode::OK);
        code
    }
}

fn checkout_promos(now: i64) -> Value {
    json!([
        { "code": "NAM20", "kind": "percent", "value": 20, "plans": ["pro_year"] },
        { "code": "GIAM20K", "kind": "amount", "value": 20000 },
        { "code": "GIAMSAU", "kind": "amount", "value": 500000 },
        { "code": "MOI10", "kind": "percent", "value": 10, "firstPurchaseOnly": true },
        { "code": "TANG90", "kind": "bonus", "value": 90 },
        { "code": "MOT", "kind": "percent", "value": 15, "maxUses": 1 },
        { "code": "SAU", "kind": "percent", "value": 10, "startsAt": now + 86_400_000 },
        { "code": "TET", "days": 30 }
    ])
}

#[tokio::test]
async fn discount_codes_quote_checkout_and_count_on_payment() {
    let t = setup();
    let mut rel = release("v1");
    rel["promoCodes"] = checkout_promos(t.state.now());
    let r = t.publish(CONTENT_TOKEN, rel).await;
    assert_eq!((r.status, r.body["promoCodes"].as_i64()), (StatusCode::OK, Some(8)), "{:?}", r.body);
    let a = t.login("discount-a@example.com").await;

    // Báo giá không mã: không cần đăng nhập. Có mã: cần đăng nhập.
    let q = t.post("/api/billing/quote", None, json!({ "plan": "pro_year" })).await;
    assert_eq!(q.status, StatusCode::OK, "{:?}", q.body);
    assert_eq!((q.body["amount"].as_i64(), q.body["original"].as_i64(), &q.body["sale"], &q.body["code"]), (Some(399000), Some(399000), &Value::Null, &Value::Null));
    assert_eq!(t.post("/api/billing/quote", None, json!({ "plan": "pro_year", "code": "NAM20" })).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(t.post("/api/billing/quote", None, json!({ "plan": "pro_week" })).await.status, StatusCode::BAD_REQUEST);

    // Giảm %: 20 % của 399.000 = 79.800.
    let q = t.post("/api/billing/quote", Some(&a), json!({ "plan": "pro_year", "code": " nam20 " })).await;
    assert_eq!(q.status, StatusCode::OK, "{:?}", q.body);
    assert_eq!((q.body["amount"].as_i64(), q.body["discount"].as_i64()), (Some(319200), Some(79800)));
    assert_eq!(q.body["code"], json!({ "code": "NAM20", "kind": "percent", "value": 20, "applied": true }));
    // Giảm tiền; không xuống dưới 1.000 đ.
    let q = t.post("/api/billing/quote", Some(&a), json!({ "plan": "pro_month", "code": "GIAM20K" })).await;
    assert_eq!((q.body["amount"].as_i64(), q.body["discount"].as_i64()), (Some(79000), Some(20000)));
    let q = t.post("/api/billing/quote", Some(&a), json!({ "plan": "pro_month", "code": "GIAMSAU" })).await;
    assert_eq!((q.body["amount"].as_i64(), q.body["discount"].as_i64()), (Some(1000), Some(98000)));

    // Lỗi có mã máy đọc.
    let err = |r: Res| (r.status, r.body["code"].as_str().unwrap_or_default().to_string());
    let bad = StatusCode::BAD_REQUEST;
    let r = t.post("/api/billing/quote", Some(&a), json!({ "plan": "pro_month", "code": "NAM20" })).await;
    assert_eq!(r.body["plans"], json!(["pro_year"]));
    assert_eq!(err(r), (bad, "promo_wrong_plan".into()));
    let r = t.post("/api/billing/quote", Some(&a), json!({ "plan": "pro_lifetime", "code": "TANG90" })).await;
    assert_eq!(err(r), (bad, "promo_wrong_plan".into()), "mã tặng ngày không áp cho trọn đời");
    let r = t.post("/api/billing/quote", Some(&a), json!({ "plan": "pro_year", "code": "TET" })).await;
    assert_eq!(err(r), (bad, "promo_redeem_only".into()));
    let r = t.post("/api/billing/checkout", Some(&a), json!({ "plan": "pro_year", "promo": "TET" })).await;
    assert_eq!(err(r), (bad, "promo_redeem_only".into()), "checkout cũng kiểm tra");
    let r = t.post("/api/billing/quote", Some(&a), json!({ "plan": "pro_year", "code": "SAU" })).await;
    assert!(r.body["startsAt"].is_number());
    assert_eq!(err(r), (bad, "promo_not_started".into()));
    let r = t.post("/api/billing/quote", Some(&a), json!({ "plan": "pro_year", "code": "KHONGCO" })).await;
    assert_eq!(err(r), (bad, "promo_not_found".into()));
    let r = t.post("/api/license/redeem", Some(&a), json!({ "code": "NAM20" })).await;
    assert_eq!(err(r), (bad, "promo_checkout_only".into()));
    assert_eq!(t.get("/api/license", Some(&a)).await.body["plan"], "free");

    // Tạo đơn kèm mã: máy chủ tự tính giá, mô tả PayOS không đổi; chưa thanh toán thì chưa tính lượt.
    let r = t.post("/api/billing/checkout", Some(&a), json!({ "plan": "pro_year", "promo": "nam20" })).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!((r.body["amount"].as_i64(), r.body["original"].as_i64(), r.body["discount"].as_i64()), (Some(319200), Some(399000), Some(79800)));
    assert_eq!((r.body["promoCode"].as_str(), r.body["description"].as_str()), (Some("NAM20"), Some("PiEm Pro 1 nam")));
    let first = r.body["orderCode"].as_i64().unwrap();
    assert_eq!(t.used("NAM20").await, 0);
    // Tạo lại đơn (vd đơn cũ hết hạn) vẫn được.
    let second = t.post("/api/billing/checkout", Some(&a), json!({ "plan": "pro_year", "promo": "NAM20" })).await.body["orderCode"].as_i64().unwrap();
    assert_eq!(t.get(&format!("/api/billing/orders/{second}"), Some(&a)).await.body["promoCode"], "NAM20");

    // Thanh toán → tính một lượt; webhook lặp lại / đơn thứ hai cùng mã cũng được trả → không tính thêm.
    t.post(&format!("/api/billing/mock-pay/{first}"), Some(&a), json!({})).await;
    assert_eq!(t.used("NAM20").await, 1);
    t.post(&format!("/api/billing/mock-pay/{first}"), Some(&a), json!({})).await;
    t.post(&format!("/api/billing/mock-pay/{second}"), Some(&a), json!({})).await;
    assert_eq!(t.used("NAM20").await, 1);
    let order_of: Option<i64> = t
        .state
        .db
        .call(|c| Ok(c.query_row("SELECT order_code FROM promo_redemptions WHERE code = 'NAM20'", [], |r| r.get(0))?))
        .await
        .unwrap();
    assert_eq!(order_of, Some(first));
    let r = t.post("/api/billing/quote", Some(&a), json!({ "plan": "pro_year", "code": "NAM20" })).await;
    assert_eq!(err(r), (bad, "promo_already_used".into()));

    // Chỉ lần mua đầu: a đã có đơn thanh toán; tài khoản mới thì được.
    let r = t.post("/api/billing/quote", Some(&a), json!({ "plan": "pro_month", "code": "MOI10" })).await;
    assert_eq!(err(r), (bad, "promo_first_purchase_only".into()));
    let b = t.login("discount-b@example.com").await;
    let r = t.post("/api/billing/quote", Some(&b), json!({ "plan": "pro_month", "code": "MOI10" })).await;
    assert_eq!((r.status, r.body["amount"].as_i64()), (StatusCode::OK, Some(89100)));

    // Hết lượt: chỉ đơn đã thanh toán mới tính; đơn đã trả tiền không bao giờ bị từ chối (có thể vượt nhẹ).
    let c = t.login("discount-c@example.com").await;
    let d = t.login("discount-d@example.com").await;
    let ob = t.post("/api/billing/checkout", Some(&b), json!({ "plan": "pro_month", "promo": "MOT" })).await.body["orderCode"].as_i64().unwrap();
    let oc = t.post("/api/billing/checkout", Some(&c), json!({ "plan": "pro_month", "promo": "MOT" })).await.body["orderCode"].as_i64().unwrap();
    t.post(&format!("/api/billing/mock-pay/{ob}"), Some(&b), json!({})).await;
    assert_eq!(t.used("MOT").await, 1);
    let r = t.post("/api/billing/quote", Some(&d), json!({ "plan": "pro_month", "code": "MOT" })).await;
    assert_eq!(err(r), (bad, "promo_used_up".into()));
    t.post(&format!("/api/billing/mock-pay/{oc}"), Some(&c), json!({})).await;
    assert_eq!(t.get(&format!("/api/billing/orders/{oc}"), Some(&c)).await.body["status"], "paid");
    assert_eq!(t.used("MOT").await, 2);
}

#[tokio::test]
async fn bonus_code_adds_days_and_refund_takes_them_back() {
    const ADMIN: &str = "admin-token-for-tests-0123456789";
    let t = setup_with(|c| c.admin_token = Some(ADMIN.into()));
    let mut rel = release("v1");
    rel["promoCodes"] = checkout_promos(t.state.now());
    t.publish(CONTENT_TOKEN, rel).await;
    let tok = t.login("bonus@example.com").await;
    let day = 86_400_000;

    t.buy(&tok, "pro_month", None).await;
    let after_month = t.get("/api/license", Some(&tok)).await.body["expires"].as_i64().unwrap();
    let r = t.post("/api/billing/checkout", Some(&tok), json!({ "plan": "pro_year", "promo": "TANG90" })).await;
    assert_eq!((r.body["amount"].as_i64(), r.body["bonusDays"].as_i64(), r.body["promoCode"].as_str()), (Some(399000), Some(90), Some("TANG90")));
    let year = r.body["orderCode"].as_i64().unwrap();
    t.post(&format!("/api/billing/mock-pay/{year}"), Some(&tok), json!({})).await;
    let lic = t.get("/api/license", Some(&tok)).await.body;
    assert_eq!(lic["expires"].as_i64().unwrap(), after_month + (365 + 90) * day, "gói năm + 90 ngày tặng");
    assert_eq!(t.used("TANG90").await, 1);
    let orders = t.get("/api/billing/orders", Some(&tok)).await.body;
    assert_eq!(orders[0]["bonusDays"], 90);

    // Hoàn đơn năm → trừ cả 365 + 90 ngày, còn đúng phần của gói tháng.
    let r = t.post(&format!("/api/admin/orders/{year}/refund"), Some(ADMIN), json!({})).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(t.get("/api/license", Some(&tok)).await.body["expires"].as_i64().unwrap(), after_month);
}

#[tokio::test]
async fn flash_sale_window_and_no_stacking_with_codes() {
    let t = setup();
    let now = t.state.now();
    let hour = 3_600_000;

    // Sale sai → 400.
    let mut bad = release("v0");
    bad["prices"] = json!({ "proMonth": 99000, "proYear": 399000, "proLifetime": 999000, "salePercent": 95 });
    assert_eq!(t.publish(CONTENT_TOKEN, bad).await.status, StatusCode::BAD_REQUEST);
    let mut bad = release("v0");
    bad["prices"] = json!({ "proMonth": 99000, "proYear": 399000, "proLifetime": 999000, "saleYear": 399000 });
    assert_eq!(t.publish(CONTENT_TOKEN, bad).await.status, StatusCode::BAD_REQUEST, "giá sale phải thấp hơn giá thường");
    let mut bad = release("v0");
    bad["prices"] = json!({ "proMonth": 99000, "proYear": 399000, "proLifetime": 999000, "saleLabel": "BF" });
    assert_eq!(t.publish(CONTENT_TOKEN, bad).await.status, StatusCode::BAD_REQUEST, "nhãn mà không có giá sale");

    // Black Friday: 30 % mọi gói, riêng gói năm 249.000 đ, trong [now + 1h, now + 2h).
    let mut rel = release("v1");
    rel["prices"] = json!({
        "proMonth": 99000, "proYear": 399000, "proLifetime": 999000,
        "salePercent": 30, "saleYear": 249000, "saleStartsAt": now + hour, "saleEndsAt": now + 2 * hour, "saleLabel": "Black Friday"
    });
    rel["promoCodes"] = json!([
        { "code": "NUA", "kind": "percent", "value": 50 },
        { "code": "MUOI", "kind": "percent", "value": 10 },
        { "code": "TANG30", "kind": "bonus", "value": 30 }
    ]);
    let r = t.publish(CONTENT_TOKEN, rel).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let plans = t.get("/api/billing/plans", None).await.body;
    assert_eq!((plans["plans"][0]["amount"].as_i64(), &plans["plans"][0]["sale"]), (Some(99000), &Value::Null), "chưa tới giờ sale");

    t.state.advance_clock(hour + 1000);
    let plans = t.get("/api/billing/plans", None).await.body;
    assert_eq!(plans["plans"][0], json!({ "id": "pro_month", "amount": 69300, "original": 99000, "days": 30, "sale": { "label": "Black Friday", "endsAt": now + 2 * hour } }));
    assert_eq!(plans["plans"][1]["amount"], 249000);
    assert_eq!(plans["plans"][2]["amount"], 699300);

    let tok = t.login("sale@example.com").await;
    let r = t.post("/api/billing/checkout", Some(&tok), json!({ "plan": "pro_month" })).await;
    assert_eq!((r.body["amount"].as_i64(), r.body["original"].as_i64(), r.body["discount"].as_i64()), (Some(69300), Some(99000), Some(0)));
    // Mã 50 % tốt hơn sale → giá theo mã (trên giá thường), không còn sale.
    let q = t.post("/api/billing/quote", Some(&tok), json!({ "plan": "pro_month", "code": "NUA" })).await.body;
    assert_eq!((q["amount"].as_i64(), q["discount"].as_i64(), &q["sale"], &q["code"]["applied"]), (Some(49500), Some(49500), &Value::Null, &json!(true)));
    // Mã 10 % kém hơn sale → giá sale, mã không áp và không bị tính lượt khi thanh toán.
    let q = t.post("/api/billing/quote", Some(&tok), json!({ "plan": "pro_month", "code": "MUOI" })).await.body;
    assert_eq!((q["amount"].as_i64(), q["discount"].as_i64(), &q["code"]["applied"]), (Some(69300), Some(0), &json!(false)));
    assert_eq!(q["sale"]["label"], "Black Friday");
    let r = t.post("/api/billing/checkout", Some(&tok), json!({ "plan": "pro_month", "promo": "MUOI" })).await;
    assert_eq!((r.body["amount"].as_i64(), &r.body["promoCode"]), (Some(69300), &Value::Null));
    let o = r.body["orderCode"].as_i64().unwrap();
    t.post(&format!("/api/billing/mock-pay/{o}"), Some(&tok), json!({})).await;
    assert_eq!(t.used("MUOI").await, 0);
    // Mã tặng ngày cộng được với sale.
    let q = t.post("/api/billing/quote", Some(&tok), json!({ "plan": "pro_year", "code": "TANG30" })).await.body;
    assert_eq!((q["amount"].as_i64(), q["bonusDays"].as_i64()), (Some(249000), Some(30)));

    // Hết giờ sale → giá thường.
    t.state.advance_clock(hour);
    let plans = t.get("/api/billing/plans", None).await.body;
    assert_eq!((plans["plans"][1]["amount"].as_i64(), &plans["plans"][1]["sale"]), (Some(399000), &Value::Null));
    let r = t.post("/api/billing/checkout", Some(&tok), json!({ "plan": "pro_year" })).await;
    assert_eq!(r.body["amount"], 399000);
}

#[tokio::test]
async fn promo_code_validation_in_release() {
    let t = setup();
    for (bad, why) in [
        (json!([{ "code": "A1B", "kind": "percent", "value": 95 }]), "% > 90"),
        (json!([{ "code": "A1B", "kind": "percent" }]), "thiếu giá trị"),
        (json!([{ "code": "A1B", "kind": "amount", "value": 500 }]), "giảm dưới 1.000 đ"),
        (json!([{ "code": "A1B", "kind": "bonus", "value": 30, "plans": ["pro_lifetime"] }]), "tặng ngày cho trọn đời"),
        (json!([{ "code": "A1B", "kind": "days", "days": 30, "value": 10 }]), "mã ngày kèm giá trị"),
        (json!([{ "code": "A1B", "kind": "days", "firstPurchaseOnly": true }]), "điều kiện mua cho mã ngày"),
        (json!([{ "code": "A1B", "kind": "free" }]), "loại lạ"),
        (json!([{ "code": "A1B", "kind": "percent", "value": 10, "plans": ["pro_week"] }]), "gói lạ"),
        (json!([{ "code": "A1B", "kind": "percent", "value": 10, "startsAt": 5, "expiresAt": 5 }]), "bắt đầu sau hạn"),
    ] {
        let mut rel = release("v1");
        rel["promoCodes"] = bad;
        let r = t.publish(CONTENT_TOKEN, rel).await;
        assert_eq!(r.status, StatusCode::BAD_REQUEST, "{why}: {:?}", r.body);
    }
    let mut rel = release("v1");
    rel["campaigns"] = json!([{ "id": "x", "title": "x", "content": "x", "targetPlan": "vip" }]);
    assert_eq!(t.publish(CONTENT_TOKEN, rel).await.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn campaigns_target_trial_and_lapsed_users() {
    let t = setup();
    let now = t.state.now();
    let camp = |id: &str, target: &str, priority: i64| {
        json!({ "id": id, "title": id, "content": "x", "actionType": "upgrade", "promoCode": "QUAYLAI",
                "targetPlan": target, "priority": priority, "startAt": now - 1000, "endAt": now + 60 * 86_400_000_i64 })
    };
    let mut rel = release("v1");
    rel["campaigns"] = json!([camp("winback", "lapsed", 30), camp("trial-end", "trial", 20)]);
    let r = t.publish(CONTENT_TOKEN, rel).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let active = |tok: Option<String>| {
        let t = &t;
        async move { t.get("/api/campaigns/active", tok.as_deref()).await.body["campaign"]["id"].clone() }
    };

    assert_eq!(active(None).await, Value::Null, "khách không thuộc trial / lapsed");
    let free = t.login("never-pro@example.com").await;
    assert_eq!(active(Some(free.clone())).await, Value::Null, "chưa từng Pro không phải lapsed");
    let trial = t.login("trialer@example.com").await;
    assert_eq!(t.post("/api/license/trial", Some(&trial), json!({})).await.status, StatusCode::OK);
    assert_eq!(active(Some(trial.clone())).await, "trial-end");
    let pro = t.login_pro("pro-now@example.com").await;
    assert_eq!(active(Some(pro)).await, Value::Null);
    // Mua tháng rồi hết hạn → lapsed.
    let buyer = t.login("buyer-lapsed@example.com").await;
    t.buy(&buyer, "pro_month", None).await;
    assert_eq!(active(Some(buyer.clone())).await, Value::Null);

    t.state.advance_clock(31 * 86_400_000);
    assert_eq!(active(Some(trial)).await, "winback", "dùng thử hết hạn");
    assert_eq!(active(Some(buyer)).await, "winback", "Pro đã mua hết hạn");
    assert_eq!(active(Some(free)).await, Value::Null);
}
