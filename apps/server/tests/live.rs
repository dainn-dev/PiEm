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
    let dir =
        std::env::temp_dir().join(format!("piem-live-test-{}", uuid::Uuid::new_v4().simple()));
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
        axum::serve(
            listener,
            served.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await
        .unwrap();
    });
    T {
        app,
        state,
        addr,
        dir,
    }
}

struct Res {
    status: StatusCode,
    body: Value,
}

impl T {
    async fn req(&self, method: Method, uri: &str, auth: Option<&str>, body: Option<Value>) -> Res {
        let mut b = Request::builder()
            .method(method)
            .uri(uri)
            .header("x-real-ip", "10.0.0.1");
        if let Some(t) = auth {
            b = b.header(header::AUTHORIZATION, format!("Bearer {t}"));
        }
        let req = match body {
            Some(v) => b
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(v.to_string()))
                .unwrap(),
            None => b.body(Body::empty()).unwrap(),
        };
        let res = self.app.clone().oneshot(req).await.unwrap();
        let status = res.status();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        Res {
            status,
            body: serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        }
    }

    async fn login(&self, email: &str) -> String {
        let r = self
            .req(
                Method::POST,
                "/api/auth/email",
                None,
                Some(json!({ "email": email })),
            )
            .await;
        let code = r.body["devCode"].as_str().unwrap().to_string();
        let r = self
            .req(
                Method::POST,
                "/api/auth/email/verify",
                None,
                Some(json!({ "email": email, "code": code })),
            )
            .await;
        r.body["token"].as_str().unwrap().to_string()
    }

    /// Mã vào lớp (giáo viên xem).
    async fn code(&self, class: &str, teacher: &str) -> String {
        let r = self
            .req(Method::GET, "/api/classes", Some(teacher), None)
            .await;
        let c = r.body["teaching"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["id"] == class)
            .unwrap()
            .clone();
        c["code"].as_str().unwrap().to_string()
    }

    /// Thêm một học trò vào lớp → token.
    async fn student(&self, class: &str, teacher: &str, email: &str) -> String {
        let tok = self.login(email).await;
        let code = self.code(class, teacher).await;
        let r = self
            .req(
                Method::POST,
                "/api/classes/join",
                Some(&tok),
                Some(json!({ "code": code })),
            )
            .await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        tok
    }

    /// Giáo viên (Pro) mở lớp, một học trò vào lớp, một người ngoài → (lớp, giáo viên, học trò, người ngoài).
    async fn class(&self) -> (String, String, String, String) {
        let teacher = self.login("gv@example.com").await;
        let now = self.state.now();
        self.state
            .db
            .call(move |c| {
                Ok(account::license::grant(
                    c,
                    "gv@example.com",
                    "pro",
                    None,
                    now,
                ))
            })
            .await
            .unwrap()
            .unwrap();
        // Đặt tên hiển thị cho giáo viên.
        let r = self
            .req(
                Method::PATCH,
                "/api/me",
                Some(&teacher),
                Some(json!({ "name": "Cô Lan" })),
            )
            .await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        let r = self
            .req(
                Method::POST,
                "/api/classes",
                Some(&teacher),
                Some(json!({ "name": "Lớp tối thứ 5" })),
            )
            .await;
        assert_eq!(r.status, StatusCode::CREATED, "{:?}", r.body);
        let (id, code) = (
            r.body["id"].as_str().unwrap().to_string(),
            r.body["code"].as_str().unwrap().to_string(),
        );
        let student = self.login("hs@example.com").await;
        let r = self
            .req(
                Method::POST,
                "/api/classes/join",
                Some(&student),
                Some(json!({ "code": code })),
            )
            .await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        let outsider = self.login("ngoai@example.com").await;
        (id, teacher, student, outsider)
    }

    async fn ticket(&self, class: &str, tok: &str) -> Res {
        self.req(
            Method::POST,
            &format!("/api/classes/{class}/live/ticket"),
            Some(tok),
            None,
        )
        .await
    }

    async fn status(&self, class: &str, tok: &str) -> Value {
        let r = self
            .req(
                Method::GET,
                &format!("/api/classes/{class}/live"),
                Some(tok),
                None,
            )
            .await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        r.body
    }

    /// Xin vé rồi mở WebSocket.
    async fn connect(&self, class: &str, tok: &str) -> Ws {
        let r = self.ticket(class, tok).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        let url = format!(
            "ws://{}/api/live/ws?ticket={}",
            self.addr,
            r.body["ticket"].as_str().unwrap()
        );
        tokio_tungstenite::connect_async(url).await.unwrap().0
    }
}

/// Tin JSON kế tiếp (bỏ qua ping); hết giờ → panic.
async fn next(ws: &mut Ws) -> Value {
    loop {
        let msg = tokio::time::timeout(Duration::from_secs(3), ws.next())
            .await
            .expect("không nhận được tin")
            .unwrap()
            .unwrap();
        if let Message::Text(t) = msg {
            return serde_json::from_str(t.as_str()).unwrap();
        }
    }
}

/// Tin kế tiếp có kiểu `t` (bỏ qua các kiểu khác: welcome, roster, viewers…).
async fn next_t(ws: &mut Ws, t: &str) -> Value {
    loop {
        let v = next(ws).await;
        if v["t"] == t {
            return v;
        }
    }
}

/// Đọc bỏ mọi tin đang chờ (tới khi im lặng một lúc).
async fn drain(ws: &mut Ws) {
    while let Ok(Some(Ok(_))) = tokio::time::timeout(Duration::from_millis(250), ws.next()).await {}
}

/// Không có tin nào trong khoảng ngắn.
async fn silent(ws: &mut Ws) {
    if let Ok(Some(Ok(Message::Text(t)))) =
        tokio::time::timeout(Duration::from_millis(250), ws.next()).await
    {
        panic!("không mong có tin: {t}");
    }
}

async fn send(ws: &mut Ws, v: Value) {
    ws.send(Message::Text(v.to_string().into())).await.unwrap();
}

/// Danh sách người trong phòng kế tiếp thoả `ok`.
async fn roster_where(ws: &mut Ws, ok: impl Fn(&[Value]) -> bool) -> Vec<Value> {
    loop {
        let r = next_t(ws, "roster").await;
        let people = r["people"].as_array().unwrap().clone();
        if ok(&people) {
            return people;
        }
    }
}

/// Danh sách người trong phòng kế tiếp có đủ `n` người.
async fn roster(ws: &mut Ws, n: usize) -> Vec<Value> {
    roster_where(ws, |p| p.len() == n).await
}

fn person<'a>(people: &'a [Value], id: &str) -> &'a Value {
    people.iter().find(|p| p["id"] == id).unwrap()
}

#[tokio::test]
async fn ticket_roles_and_access() {
    let t = setup().await;
    let (class, teacher, student, outsider) = t.class().await;
    assert_eq!(t.ticket(&class, &teacher).await.body["role"], "teacher");
    assert_eq!(t.ticket(&class, &student).await.body["role"], "student");
    assert_eq!(
        t.ticket(&class, &outsider).await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        t.req(
            Method::GET,
            &format!("/api/classes/{class}/live"),
            Some(&outsider),
            None
        )
        .await
        .status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        t.req(
            Method::POST,
            &format!("/api/classes/{class}/live/ticket"),
            None,
            None
        )
        .await
        .status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(t.status(&class, &student).await["live"], false);

    // Vé sai / dùng lại → không mở được WebSocket.
    let bad = format!("ws://{}/api/live/ws?ticket=khong-co", t.addr);
    assert!(tokio_tungstenite::connect_async(bad).await.is_err());
    let r = t.ticket(&class, &student).await;
    let url = format!(
        "ws://{}/api/live/ws?ticket={}",
        t.addr,
        r.body["ticket"].as_str().unwrap()
    );
    let _ws = tokio_tungstenite::connect_async(url.clone()).await.unwrap();
    assert!(
        tokio_tungstenite::connect_async(url).await.is_err(),
        "vé chỉ dùng một lần"
    );
}

#[tokio::test]
async fn teacher_notes_reach_students() {
    let t = setup().await;
    let (class, teacher, student, _) = t.class().await;

    // Học trò vào trước khi giáo viên phát: chào (biết mình là ai), trạng thái "chưa dạy".
    let mut s1 = t.connect(&class, &student).await;
    let w = next(&mut s1).await;
    assert_eq!(
        (w["t"].as_str(), w["role"].as_str()),
        (Some("welcome"), Some("student"))
    );
    let st = next(&mut s1).await;
    assert_eq!(
        (st["t"].as_str(), st["on"].as_bool(), st["src"].clone()),
        (Some("state"), Some(false), Value::Null)
    );

    let mut gv = t.connect(&class, &teacher).await;
    assert_eq!(
        next_t(&mut gv, "viewers").await,
        json!({ "t": "viewers", "n": 1 })
    );
    let st = next_t(&mut s1, "state").await;
    assert_eq!(st["on"], true);
    assert_eq!(st["teacher"], "Cô Lan");
    assert_eq!(st["keys"], json!([]));
    drain(&mut s1).await;
    drain(&mut gv).await;

    send(&mut gv, json!({ "t": "on", "m": 60, "v": 90 })).await;
    assert_eq!(next(&mut s1).await, json!({ "t": "on", "m": 60, "v": 90 }));
    send(&mut gv, json!({ "t": "pedal", "d": true })).await;
    assert_eq!(next(&mut s1).await, json!({ "t": "pedal", "d": true }));
    // Giáo viên cũng nhận lại phím của mình (máy giáo viên tự bỏ qua vì src = null).
    assert_eq!(next_t(&mut gv, "on").await["m"], 60);
    drain(&mut gv).await;
    // Tin sai bị bỏ, kết nối vẫn chạy.
    send(&mut gv, json!({ "t": "on", "m": 5, "v": 90 })).await;
    gv.send(Message::Text("không phải json".into()))
        .await
        .unwrap();
    silent(&mut s1).await;

    // Học trò vào giữa chừng nhận ngay các phím đang giữ.
    let student_b = t.student(&class, &teacher, "hs-b@example.com").await;
    let mut s2 = t.connect(&class, &student_b).await;
    let st = next_t(&mut s2, "state").await;
    assert_eq!(
        (
            st["on"].as_bool(),
            st["keys"].clone(),
            st["pedal"].as_bool()
        ),
        (Some(true), json!([[60, 90]]), Some(true))
    );
    assert_eq!(
        next_t(&mut gv, "viewers").await,
        json!({ "t": "viewers", "n": 2 })
    );
    let s = t.status(&class, &student).await;
    assert_eq!(
        (s["live"].as_bool(), s["viewers"].as_u64()),
        (Some(true), Some(2))
    );
    assert!(s["since"].as_i64().unwrap() > 0);
    drain(&mut s1).await;
    drain(&mut s2).await;

    send(&mut gv, json!({ "t": "off", "m": 60 })).await;
    assert_eq!(next(&mut s1).await, json!({ "t": "off", "m": 60 }));
    assert_eq!(next(&mut s2).await, json!({ "t": "off", "m": 60 }));

    // Một học trò rời: giáo viên thấy số người xem giảm.
    s2.close(None).await.unwrap();
    assert_eq!(
        next_t(&mut gv, "viewers").await,
        json!({ "t": "viewers", "n": 1 })
    );

    // Giáo viên đang giữ phím rồi rời lớp: học trò nhận trạng thái "đã dừng", không còn phím nào.
    send(&mut gv, json!({ "t": "on", "m": 64, "v": 70 })).await;
    assert_eq!(next_t(&mut s1, "on").await["m"], 64);
    gv.close(None).await.unwrap();
    let st = next_t(&mut s1, "state").await;
    assert_eq!(
        (st["on"].as_bool(), st["keys"].clone()),
        (Some(false), json!([]))
    );
    assert_eq!(t.status(&class, &student).await["live"], false);
}

#[tokio::test]
async fn students_cannot_broadcast_and_new_teacher_connection_replaces_old() {
    let t = setup().await;
    let (class, teacher, student, _) = t.class().await;
    let mut gv1 = t.connect(&class, &teacher).await;
    assert_eq!(next_t(&mut gv1, "viewers").await["n"], 0);
    let mut s = t.connect(&class, &student).await;
    assert_eq!(next_t(&mut s, "state").await["on"], true);
    assert_eq!(
        next_t(&mut gv1, "viewers").await,
        json!({ "t": "viewers", "n": 1 })
    );
    drain(&mut s).await;
    drain(&mut gv1).await;

    // Học trò (chưa được chia sẻ) gửi phím → không ai nhận.
    send(&mut s, json!({ "t": "on", "m": 60, "v": 90 })).await;
    silent(&mut s).await;
    silent(&mut gv1).await;

    // Giáo viên mở máy thứ hai: máy cũ nhận "replaced", học trò thấy phiên mới (không còn phím cũ).
    send(&mut gv1, json!({ "t": "on", "m": 72, "v": 80 })).await;
    assert_eq!(next(&mut s).await["m"], 72);
    let mut gv2 = t.connect(&class, &teacher).await;
    assert_eq!(
        next_t(&mut gv2, "viewers").await,
        json!({ "t": "viewers", "n": 1 })
    );
    assert_eq!(
        next_t(&mut gv1, "replaced").await,
        json!({ "t": "replaced" })
    );
    let st = next_t(&mut s, "state").await;
    assert_eq!(
        (st["on"].as_bool(), st["keys"].clone()),
        (Some(true), json!([]))
    );
    drain(&mut s).await;
    send(&mut gv2, json!({ "t": "on", "m": 48, "v": 60 })).await;
    assert_eq!(next(&mut s).await, json!({ "t": "on", "m": 48, "v": 60 }));
    // Máy cũ đóng sau "replaced" không làm dừng phiên của máy mới; danh sách vẫn một giáo viên.
    drop(gv1);
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(t.status(&class, &student).await["live"], true);
    send(&mut s, json!({ "t": "hand", "up": true })).await;
    let people = roster(&mut s, 2).await;
    assert_eq!(people.iter().filter(|p| p["role"] == "teacher").count(), 1);
}

#[tokio::test]
async fn roster_hands_share_and_chat() {
    let t = setup().await;
    let (class, teacher, student, _) = t.class().await;
    let student2 = t.student(&class, &teacher, "hs2@example.com").await;

    let mut gv = t.connect(&class, &teacher).await;
    let mut a = t.connect(&class, &student).await;
    let a_id = next_t(&mut a, "welcome").await["me"]
        .as_str()
        .unwrap()
        .to_string();
    let mut b = t.connect(&class, &student2).await;
    let b_id = next_t(&mut b, "welcome").await["me"]
        .as_str()
        .unwrap()
        .to_string();

    // Ai cũng thấy đủ 3 người: giáo viên + 2 học trò, tên hiển thị (chưa đặt tên → phần trước @).
    let people = roster(&mut gv, 3).await;
    assert_eq!(people[0]["role"], "teacher");
    assert_eq!(people[0]["name"], "Cô Lan");
    assert_eq!(person(&people, &a_id)["name"], "hs");
    assert_eq!(person(&people, &b_id)["name"], "hs2");
    roster(&mut a, 3).await;
    drain(&mut gv).await;
    drain(&mut a).await;
    drain(&mut b).await;

    // Giơ tay: giáo viên và học trò khác đều thấy, giơ trước đứng trước.
    send(&mut a, json!({ "t": "hand", "up": true })).await;
    let p = roster(&mut b, 3).await;
    assert!(person(&p, &a_id)["hand"].is_u64());
    send(&mut b, json!({ "t": "hand", "up": true })).await;
    let p = roster_where(&mut gv, |p| !person(p, &b_id)["hand"].is_null()).await;
    assert!(person(&p, &a_id)["hand"].as_u64() < person(&p, &b_id)["hand"].as_u64());
    // Giáo viên hạ tay giúp; giáo viên không giơ tay được.
    send(&mut gv, json!({ "t": "lower", "u": b_id })).await;
    roster_where(&mut a, |p| person(p, &b_id)["hand"].is_null()).await;
    drain(&mut gv).await;
    drain(&mut a).await;
    drain(&mut b).await;
    send(&mut gv, json!({ "t": "hand", "up": true })).await;
    silent(&mut a).await;

    // Chat: mọi người nhận (cả người gửi), đã làm sạch; rỗng / quá dài bị bỏ.
    send(&mut a, json!({ "t": "chat", "text": "  Em chào cô ạ  " })).await;
    for ws in [&mut gv, &mut a, &mut b] {
        let c = next_t(ws, "chat").await;
        assert_eq!(
            (
                c["text"].as_str(),
                c["name"].as_str(),
                c["role"].as_str(),
                c["from"].as_str()
            ),
            (
                Some("Em chào cô ạ"),
                Some("hs"),
                Some("student"),
                Some(a_id.as_str())
            )
        );
        assert!(c["at"].as_i64().unwrap() > 0);
    }
    send(&mut gv, json!({ "t": "chat", "text": "   " })).await;
    send(&mut gv, json!({ "t": "chat", "text": "x".repeat(301) })).await;
    silent(&mut b).await;

    // Xin chia sẻ: giáo viên thấy "asked"; trước khi được duyệt, phím của học trò không đi đâu.
    send(&mut a, json!({ "t": "share", "on": true })).await;
    let p = roster(&mut gv, 3).await;
    assert_eq!(person(&p, &a_id)["share"], "asked");
    drain(&mut b).await;
    send(&mut a, json!({ "t": "on", "m": 60, "v": 90 })).await;
    silent(&mut b).await;

    // Duyệt: cả phòng nhận trạng thái mới (src = học trò), phím của học trò tới giáo viên và học trò khác.
    send(&mut gv, json!({ "t": "grant", "u": a_id })).await;
    let st = next_t(&mut b, "state").await;
    assert_eq!(
        (
            st["src"].as_str(),
            st["presenter"].as_str(),
            st["on"].as_bool()
        ),
        (Some(a_id.as_str()), Some("hs"), Some(true))
    );
    assert_eq!(next_t(&mut gv, "state").await["src"], a_id.as_str());
    assert_eq!(person(&roster(&mut b, 3).await, &a_id)["share"], "on");
    drain(&mut gv).await;
    drain(&mut a).await;
    drain(&mut b).await;
    send(&mut a, json!({ "t": "on", "m": 60, "v": 90 })).await;
    assert_eq!(next(&mut b).await, json!({ "t": "on", "m": 60, "v": 90 }));
    assert_eq!(next(&mut gv).await, json!({ "t": "on", "m": 60, "v": 90 }));
    // Người đang chia sẻ cũng nhận lại phím của mình (máy của họ tự bỏ qua vì src = chính mình).
    assert_eq!(next(&mut a).await["m"], 60);
    // Lúc này phím của giáo viên không phát.
    send(&mut gv, json!({ "t": "on", "m": 62, "v": 90 })).await;
    silent(&mut b).await;
    // Học trò khác không tự phát được; duyệt người chưa xin cũng không được.
    send(&mut b, json!({ "t": "on", "m": 64, "v": 90 })).await;
    send(&mut gv, json!({ "t": "grant", "u": b_id })).await;
    silent(&mut a).await;

    // Giáo viên dừng chia sẻ → giáo viên phát lại, phím của học trò bị nhả.
    send(&mut gv, json!({ "t": "revoke" })).await;
    let st = next_t(&mut b, "state").await;
    assert_eq!(
        (st["src"].clone(), st["keys"].clone()),
        (Value::Null, json!([]))
    );
    drain(&mut gv).await;
    drain(&mut a).await;
    drain(&mut b).await;

    // Từ chối: hết "asked".
    send(&mut b, json!({ "t": "share", "on": true })).await;
    assert_eq!(person(&roster(&mut gv, 3).await, &b_id)["share"], "asked");
    send(&mut gv, json!({ "t": "deny", "u": b_id })).await;
    assert!(
        person(
            &roster_where(&mut b, |p| person(p, &b_id)["share"].is_null()).await,
            &b_id
        )["share"]
            .is_null()
    );

    // Học trò đang chia sẻ rời phòng → về giáo viên phát, không còn trong danh sách.
    send(&mut a, json!({ "t": "share", "on": true })).await;
    assert_eq!(
        person(
            &roster_where(&mut gv, |p| person(p, &a_id)["share"] == "asked").await,
            &a_id
        )["share"],
        "asked"
    );
    send(&mut gv, json!({ "t": "grant", "u": a_id })).await;
    assert_eq!(next_t(&mut b, "state").await["src"], a_id.as_str());
    a.close(None).await.unwrap();
    let st = next_t(&mut b, "state").await;
    assert_eq!(st["src"], Value::Null);
    let p = roster(&mut b, 2).await;
    assert!(p.iter().all(|x| x["id"] != a_id.as_str()));
}

#[tokio::test]
async fn joining_during_a_scheduled_session_goes_straight_to_class() {
    let t = setup().await;
    let (class, teacher, _, _) = t.class().await;
    let code = t.code(&class, &teacher).await;
    let late = t.login("muon@example.com").await;

    // Chưa có lịch: vào lớp bình thường, không có sessionEnds.
    let r = t
        .req(
            Method::POST,
            "/api/classes/join",
            Some(&late),
            Some(json!({ "code": code })),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert!(r.body.get("sessionEnds").is_none(), "{:?}", r.body);

    // Buổi học bắt đầu sau 5 phút (trong 10 phút được vào sớm), dài 60 phút → vào thẳng.
    let now = t.state.now();
    let starts = now + 5 * 60_000;
    let r = t
        .req(
            Method::POST,
            &format!("/api/classes/{class}/sessions"),
            Some(&teacher),
            Some(json!({ "startsAt": starts, "durationMin": 60 })),
        )
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{:?}", r.body);
    let sid = r.body["id"].as_str().unwrap().to_string();
    let r = t
        .req(
            Method::POST,
            "/api/classes/join",
            Some(&late),
            Some(json!({ "code": code })),
        )
        .await;
    assert_eq!(r.body["sessionEnds"], starts + 60 * 60_000);
    let r = t.req(Method::GET, "/api/classes", Some(&late), None).await;
    assert_eq!(r.body["joined"][0]["sessionEnds"], starts + 60 * 60_000);

    // Buổi còn xa (sau 2 giờ): không vào thẳng.
    let r = t
        .req(
            Method::PUT,
            &format!("/api/classes/{class}/sessions/{sid}"),
            Some(&teacher),
            Some(json!({ "startsAt": now + 2 * 3_600_000, "durationMin": 60 })),
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let r = t
        .req(
            Method::POST,
            "/api/classes/join",
            Some(&late),
            Some(json!({ "code": code })),
        )
        .await;
    assert!(r.body.get("sessionEnds").is_none(), "{:?}", r.body);
}

/// Request với body là byte thô.
async fn raw(
    t: &T,
    method: Method,
    uri: &str,
    auth: &str,
    body: Vec<u8>,
) -> (StatusCode, Vec<u8>, Option<String>) {
    let req = Request::builder()
        .method(method)
        .uri(uri)
        .header("x-real-ip", "10.0.0.1")
        .header(header::AUTHORIZATION, format!("Bearer {auth}"))
        .header(header::CONTENT_TYPE, "application/octet-stream")
        .body(Body::from(body))
        .unwrap();
    let res = t.app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let ver = res
        .headers()
        .get("x-song-version")
        .map(|v| v.to_str().unwrap().to_string());
    (
        status,
        res.into_body().collect().await.unwrap().to_bytes().to_vec(),
        ver,
    )
}

#[tokio::test]
async fn teacher_song_and_view_reach_students() {
    let t = setup().await;
    let (class, teacher, student, outsider) = t.class().await;
    let song_uri = format!("/api/classes/{class}/live/song?name=F%C3%BCr%20Elise");

    // Chưa dạy trực tiếp → chưa gửi bài được; chưa có bài → 404.
    assert_eq!(
        raw(&t, Method::PUT, &song_uri, &teacher, vec![1, 2, 3])
            .await
            .0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        raw(&t, Method::GET, &song_uri, &student, vec![]).await.0,
        StatusCode::NOT_FOUND
    );

    let mut gv = t.connect(&class, &teacher).await;
    let mut s = t.connect(&class, &student).await;
    next_t(&mut s, "roster").await;
    drain(&mut s).await;

    // Giáo viên gửi bài → học trò nhận "song", tải được đúng byte; học trò / người ngoài không gửi được.
    let (st, body, _) = raw(&t, Method::PUT, &song_uri, &teacher, vec![9, 8, 7, 6]).await;
    assert_eq!(st, StatusCode::OK);
    let v: Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(v["v"], 1);
    assert_eq!(
        next_t(&mut s, "song").await,
        json!({ "t": "song", "v": 1, "name": "Für Elise" })
    );
    let (st, bytes, ver) = raw(&t, Method::GET, &song_uri, &student, vec![]).await;
    assert_eq!(
        (st, bytes, ver.as_deref()),
        (StatusCode::OK, vec![9, 8, 7, 6], Some("1"))
    );
    assert_eq!(
        raw(&t, Method::PUT, &song_uri, &student, vec![1]).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        raw(&t, Method::GET, &song_uri, &outsider, vec![]).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        raw(
            &t,
            Method::PUT,
            &song_uri,
            &teacher,
            vec![0; account::live::MAX_SONG_BYTES + 1]
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );

    // Màn hình giáo viên → cả phòng; giá trị sai / học trò gửi → bỏ.
    send(&mut gv, json!({ "t": "view", "sheet": true, "falling": true, "song": 1, "time": 12.3456, "playing": true, "rate": 0.75 })).await;
    let view = next_t(&mut s, "view").await;
    assert_eq!(
        view,
        json!({ "t": "view", "sheet": true, "falling": true, "song": 1, "time": 12.346, "playing": true, "rate": 0.75 })
    );
    drain(&mut s).await;
    send(&mut gv, json!({ "t": "view", "sheet": true, "falling": true, "song": 1, "time": -1.0, "playing": true, "rate": 1.0 })).await;
    send(&mut gv, json!({ "t": "view", "sheet": true, "falling": true, "song": 1, "time": 1.0, "playing": true, "rate": 9.0 })).await;
    send(&mut s, json!({ "t": "view", "sheet": false, "falling": false, "song": null, "time": 1.0, "playing": false, "rate": 1.0 })).await;
    silent(&mut s).await;

    // Học trò vào sau nhận ngay bài + màn hình hiện tại.
    let mut late = t.connect(&class, &student).await;
    assert_eq!(next_t(&mut late, "song").await["v"], 1);
    assert_eq!(next_t(&mut late, "view").await["time"], 12.346);

    // Giáo viên rời phòng → người vào sau không nhận màn hình cũ (bài vẫn còn tới khi phòng trống).
    gv.close(None).await.unwrap();
    assert_eq!(next_t(&mut s, "state").await["on"], false);
    let mut after = t.connect(&class, &student).await;
    assert_eq!(next_t(&mut after, "song").await["v"], 1);
    tokio::time::timeout(Duration::from_millis(300), async {
        loop {
            let v = next(&mut after).await;
            assert_ne!(v["t"], "view", "không còn màn hình của giáo viên");
        }
    })
    .await
    .unwrap_err();
}
