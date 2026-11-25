//! Test tích hợp dạy trực tiếp (`/api/classes/{id}/live…`, `/api/live/ws`): router tài khoản thật chạy trên cổng TCP
//! ngẫu nhiên, client WebSocket thật (tokio-tungstenite).

use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::http::{Method, Request, StatusCode, header};
use futures_util::{SinkExt, StreamExt};
use http_body_util::BodyExt;
use piem_server::account::{self, AccountState, Config, Db, GoogleVerifier, Mailer, Rate};
use serde_json::{Value, json};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};
use tower::ServiceExt;

type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

struct T {
    app: Router,
    state: AccountState,
    addr: SocketAddr,
    dir: PathBuf,
}

impl Drop for T {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

async fn setup() -> T {
    let dir = std::env::temp_dir().join(format!("piem-live-test-{}", uuid::Uuid::new_v4().simple()));
    let db = Db::open(&dir.join("piem.db")).unwrap();
    let mut cfg = Config::new("https://piano.example.com");
    cfg.dev = true;
    cfg.trust_proxy = true;
    cfg.content_dir = dir.join("content");
    let many = Rate::new(1000, Duration::from_millis(1));
    cfg.limits.email_send_ip = many;
    cfg.limits.email_verify_ip = many;
    let state = AccountState::new(cfg, db, Mailer::Log, GoogleVerifier::new(None));
    let app = account::router(state.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let served = app.clone();
    tokio::spawn(async move {
        axum::serve(listener, served.into_make_service_with_connect_info::<SocketAddr>()).await.unwrap();
    });
    T { app, state, addr, dir }
}

struct Res {
    status: StatusCode,
    body: Value,
}

impl T {
    async fn req(&self, method: Method, uri: &str, auth: Option<&str>, body: Option<Value>) -> Res {
        let mut b = Request::builder().method(method).uri(uri).header("x-real-ip", "10.0.0.1");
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
        Res { status, body: serde_json::from_slice(&bytes).unwrap_or(Value::Null) }
    }

    async fn login(&self, email: &str) -> String {
        let r = self.req(Method::POST, "/api/auth/email", None, Some(json!({ "email": email }))).await;
        let code = r.body["devCode"].as_str().unwrap().to_string();
        let r = self.req(Method::POST, "/api/auth/email/verify", None, Some(json!({ "email": email, "code": code }))).await;
        r.body["token"].as_str().unwrap().to_string()
    }

    /// Giáo viên (Pro) mở lớp, một học trò vào lớp, một người ngoài → (lớp, giáo viên, học trò, người ngoài).
    async fn class(&self) -> (String, String, String, String) {
        let teacher = self.login("gv@example.com").await;
        let now = self.state.now();
        self.state
            .db
            .call(move |c| Ok(account::license::grant(c, "gv@example.com", "pro", None, now)))
            .await
            .unwrap()
            .unwrap();
        // Đặt tên hiển thị cho giáo viên.
        let r = self.req(Method::PATCH, "/api/me", Some(&teacher), Some(json!({ "name": "Cô Lan" }))).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        let r = self.req(Method::POST, "/api/classes", Some(&teacher), Some(json!({ "name": "Lớp tối thứ 5" }))).await;
        assert_eq!(r.status, StatusCode::CREATED, "{:?}", r.body);
        let (id, code) = (r.body["id"].as_str().unwrap().to_string(), r.body["code"].as_str().unwrap().to_string());
        let student = self.login("hs@example.com").await;
        let r = self.req(Method::POST, "/api/classes/join", Some(&student), Some(json!({ "code": code }))).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        let outsider = self.login("ngoai@example.com").await;
        (id, teacher, student, outsider)
    }

    async fn ticket(&self, class: &str, tok: &str) -> Res {
        self.req(Method::POST, &format!("/api/classes/{class}/live/ticket"), Some(tok), None).await
    }

    async fn status(&self, class: &str, tok: &str) -> Value {
        let r = self.req(Method::GET, &format!("/api/classes/{class}/live"), Some(tok), None).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        r.body
    }

    /// Xin vé rồi mở WebSocket.
    async fn connect(&self, class: &str, tok: &str) -> Ws {
        let r = self.ticket(class, tok).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        let url = format!("ws://{}/api/live/ws?ticket={}", self.addr, r.body["ticket"].as_str().unwrap());
        tokio_tungstenite::connect_async(url).await.unwrap().0
    }
}

/// Tin JSON kế tiếp (bỏ qua ping); hết giờ → panic.
async fn next(ws: &mut Ws) -> Value {
    loop {
        let msg = tokio::time::timeout(Duration::from_secs(3), ws.next()).await.expect("không nhận được tin").unwrap().unwrap();
        if let Message::Text(t) = msg {
            return serde_json::from_str(t.as_str()).unwrap();
        }
    }
}

/// Không có tin nào trong khoảng ngắn.
async fn silent(ws: &mut Ws) {
    if let Ok(Some(Ok(Message::Text(t)))) = tokio::time::timeout(Duration::from_millis(250), ws.next()).await {
        panic!("không mong có tin: {t}");
    }
}

async fn send(ws: &mut Ws, v: Value) {
    ws.send(Message::Text(v.to_string().into())).await.unwrap();
}

#[tokio::test]
async fn ticket_roles_and_access() {
    let t = setup().await;
    let (class, teacher, student, outsider) = t.class().await;
    assert_eq!(t.ticket(&class, &teacher).await.body["role"], "teacher");
    assert_eq!(t.ticket(&class, &student).await.body["role"], "student");
    assert_eq!(t.ticket(&class, &outsider).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.req(Method::GET, &format!("/api/classes/{class}/live"), Some(&outsider), None).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.req(Method::POST, &format!("/api/classes/{class}/live/ticket"), None, None).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(t.status(&class, &student).await["live"], false);

    // Vé sai / dùng lại → không mở được WebSocket.
    let bad = format!("ws://{}/api/live/ws?ticket=khong-co", t.addr);
    assert!(tokio_tungstenite::connect_async(bad).await.is_err());
    let r = t.ticket(&class, &student).await;
    let url = format!("ws://{}/api/live/ws?ticket={}", t.addr, r.body["ticket"].as_str().unwrap());
    let _ws = tokio_tungstenite::connect_async(url.clone()).await.unwrap();
    assert!(tokio_tungstenite::connect_async(url).await.is_err(), "vé chỉ dùng một lần");
}

#[tokio::test]
async fn teacher_notes_reach_students() {
    let t = setup().await;
    let (class, teacher, student, _) = t.class().await;

    // Học trò vào trước khi giáo viên phát: trạng thái "chưa dạy".
    let mut s1 = t.connect(&class, &student).await;
    let st = next(&mut s1).await;
    assert_eq!((st["t"].as_str(), st["on"].as_bool()), (Some("state"), Some(false)));

    let mut gv = t.connect(&class, &teacher).await;
    assert_eq!(next(&mut gv).await, json!({ "t": "viewers", "n": 1 }));
    let st = next(&mut s1).await;
    assert_eq!(st["on"], true);
    assert_eq!(st["teacher"], "Cô Lan");
    assert_eq!(st["keys"], json!([]));

    send(&mut gv, json!({ "t": "on", "m": 60, "v": 90 })).await;
    assert_eq!(next(&mut s1).await, json!({ "t": "on", "m": 60, "v": 90 }));
    send(&mut gv, json!({ "t": "pedal", "d": true })).await;
    assert_eq!(next(&mut s1).await, json!({ "t": "pedal", "d": true }));
    // Tin sai bị bỏ, kết nối vẫn chạy.
    send(&mut gv, json!({ "t": "on", "m": 5, "v": 90 })).await;
    gv.send(Message::Text("không phải json".into())).await.unwrap();
    silent(&mut s1).await;

    // Học trò vào giữa chừng nhận ngay các phím đang giữ.
    let mut s2 = t.connect(&class, &student).await;
    let st = next(&mut s2).await;
    assert_eq!((st["on"].as_bool(), st["keys"].clone(), st["pedal"].as_bool()), (Some(true), json!([[60, 90]]), Some(true)));
    assert_eq!(next(&mut gv).await, json!({ "t": "viewers", "n": 2 }));
    let s = t.status(&class, &student).await;
    assert_eq!((s["live"].as_bool(), s["viewers"].as_u64()), (Some(true), Some(2)));
    assert!(s["since"].as_i64().unwrap() > 0);

    send(&mut gv, json!({ "t": "off", "m": 60 })).await;
    assert_eq!(next(&mut s1).await, json!({ "t": "off", "m": 60 }));
    assert_eq!(next(&mut s2).await, json!({ "t": "off", "m": 60 }));

    // Một học trò rời: giáo viên thấy số người xem giảm.
    s2.close(None).await.unwrap();
    assert_eq!(next(&mut gv).await, json!({ "t": "viewers", "n": 1 }));

    // Giáo viên đang giữ phím rồi rời lớp: học trò nhận trạng thái "đã dừng", không còn phím nào.
    send(&mut gv, json!({ "t": "on", "m": 64, "v": 70 })).await;
    assert_eq!(next(&mut s1).await["t"], "on");
    gv.close(None).await.unwrap();
    let st = next(&mut s1).await;
    assert_eq!((st["on"].as_bool(), st["keys"].clone()), (Some(false), json!([])));
    assert_eq!(t.status(&class, &student).await["live"], false);
}

#[tokio::test]
async fn students_cannot_broadcast_and_new_teacher_connection_replaces_old() {
    let t = setup().await;
    let (class, teacher, student, _) = t.class().await;
    let mut gv1 = t.connect(&class, &teacher).await;
    assert_eq!(next(&mut gv1).await["t"], "viewers");
    let mut s = t.connect(&class, &student).await;
    assert_eq!(next(&mut s).await["on"], true);
    assert_eq!(next(&mut gv1).await, json!({ "t": "viewers", "n": 1 }));

    // Học trò gửi phím → không ai nhận.
    send(&mut s, json!({ "t": "on", "m": 60, "v": 90 })).await;
    silent(&mut s).await;

    // Giáo viên mở máy thứ hai: máy cũ nhận "replaced", học trò thấy phiên mới (không còn phím cũ).
    send(&mut gv1, json!({ "t": "on", "m": 72, "v": 80 })).await;
    assert_eq!(next(&mut s).await["m"], 72);
    let mut gv2 = t.connect(&class, &teacher).await;
    assert_eq!(next(&mut gv2).await, json!({ "t": "viewers", "n": 1 }));
    assert_eq!(next(&mut gv1).await, json!({ "t": "replaced" }));
    let st = next(&mut s).await;
    assert_eq!((st["on"].as_bool(), st["keys"].clone()), (Some(true), json!([])));
    send(&mut gv2, json!({ "t": "on", "m": 48, "v": 60 })).await;
    assert_eq!(next(&mut s).await, json!({ "t": "on", "m": 48, "v": 60 }));
    // Máy cũ đóng sau "replaced" không làm dừng phiên của máy mới.
    drop(gv1);
    silent(&mut s).await;
    assert_eq!(t.status(&class, &student).await["live"], true);
}
