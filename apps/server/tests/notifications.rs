//! Test tích hợp thông báo (`/api/notifications…`, `/api/admin/broadcasts…`): dựng router tài khoản thật với DB SQLite tạm.

use std::path::PathBuf;
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::http::{Method, Request, StatusCode, header};
use http_body_util::BodyExt;
use piem_server::account::notify::{NewNotification, Texts, emit};
use piem_server::account::{self, AccountState, Config, Db, GoogleVerifier, Mailer, Rate};
use serde_json::{Value, json};
use tower::ServiceExt;

const ADMIN: &str = "strapi-admin-token-0123456789abcdef";
const ACTOR: &str = "editor@piem.vn";
const DAY: i64 = 86_400_000;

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

fn setup() -> T {
    let dir = std::env::temp_dir().join(format!("piem-notify-test-{}", uuid::Uuid::new_v4().simple()));
    let db = Db::open(&dir.join("piem.db")).unwrap();
    let mut cfg = Config::new("https://piano.example.com");
    cfg.dev = true;
    cfg.trust_proxy = true;
    cfg.content_dir = dir.join("content");
    cfg.admin_token = Some(ADMIN.into());
    let many = Rate::new(1000, Duration::from_millis(1));
    cfg.limits.email_send_ip = many;
    cfg.limits.email_verify_ip = many;
    let state = AccountState::new(cfg, db, Mailer::Log, GoogleVerifier::new(None));
    T { app: account::router(state.clone()), state, dir }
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
            if t == ADMIN {
                b = b.header("x-piem-actor", ACTOR);
            }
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

    async fn get(&self, uri: &str, auth: &str) -> Res {
        self.req(Method::GET, uri, Some(auth), None).await
    }

    async fn post(&self, uri: &str, auth: &str, body: Value) -> Res {
        self.req(Method::POST, uri, Some(auth), Some(body)).await
    }

    async fn delete(&self, uri: &str, auth: &str) -> Res {
        self.req(Method::DELETE, uri, Some(auth), None).await
    }

    async fn login(&self, email: &str) -> String {
        let r = self.req(Method::POST, "/api/auth/email", None, Some(json!({ "email": email }))).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        let code = r.body["devCode"].as_str().unwrap().to_string();
        let r = self.req(Method::POST, "/api/auth/email/verify", None, Some(json!({ "email": email, "code": code }))).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        r.body["token"].as_str().unwrap().to_string()
    }

    async fn grant(&self, email: &str, plan: &str) {
        let (email, plan, now) = (email.to_string(), plan.to_string(), self.state.now());
        self.state.db.call(move |c| Ok(account::license::grant(c, &email, &plan, None, now))).await.unwrap().unwrap();
    }

    /// Tạo tin quản trị → mã tin.
    async fn broadcast(&self, body: Value) -> String {
        let r = self.post("/api/admin/broadcasts", ADMIN, body).await;
        assert_eq!(r.status, StatusCode::CREATED, "{:?}", r.body);
        r.body["id"].as_str().unwrap().to_string()
    }

    async fn inbox(&self, tok: &str) -> Value {
        let r = self.get("/api/notifications", tok).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        r.body
    }

    async fn titles(&self, tok: &str) -> Vec<String> {
        self.inbox(tok).await["items"].as_array().unwrap().iter().map(|i| i["title"].as_str().unwrap().to_string()).collect()
    }

    async fn user_id(&self, tok: &str) -> String {
        self.get("/api/me", tok).await.body["id"].as_str().unwrap().to_string()
    }

    async fn emit(&self, uid: &str, title: &str, dedupe: Option<&str>) -> bool {
        let (uid, now) = (uid.to_string(), self.state.now());
        let n = NewNotification {
            kind: "class_assignment".into(),
            texts: Texts { title_vi: title.into(), body_vi: "Nội dung".into(), title_en: None, body_en: None },
            action: None,
            image_url: None,
            dedupe_key: dedupe.map(str::to_string),
            email: false,
        };
        self.state.db.call(move |c| Ok(emit(c, &uid, &n, now)?)).await.unwrap()
    }
}

fn news(title: &str) -> Value {
    json!({ "kind": "news", "titleVi": title, "bodyVi": "Nội dung tin" })
}

#[tokio::test]
async fn broadcast_reaches_everyone_with_language_and_read_state() {
    let t = setup();
    let a = t.login("a@example.com").await;
    let b = t.login("b@example.com").await;
    assert_eq!(t.req(Method::GET, "/api/notifications", None, None).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(t.inbox(&a).await, json!({ "items": [], "unread": 0, "more": false }));

    let id = t
        .broadcast(json!({
            "kind": "update", "titleVi": "Có bài mới", "bodyVi": "Học thử nhé", "titleEn": "New lessons", "bodyEn": "Try them",
            "action": { "kind": "lesson", "id": "solo.c1-l1" }
        }))
        .await;
    let inbox = t.inbox(&a).await;
    assert_eq!(inbox["unread"], 1);
    let item = &inbox["items"][0];
    assert_eq!((item["id"].as_str().unwrap(), &item["kind"], &item["title"], &item["read"]), (id.as_str(), &json!("update"), &json!("Có bài mới"), &json!(false)));
    assert_eq!(item["action"], json!({ "kind": "lesson", "id": "solo.c1-l1" }));
    let en = t.get("/api/notifications?lang=en", &a).await.body;
    assert_eq!((&en["items"][0]["title"], &en["items"][0]["body"]), (&json!("New lessons"), &json!("Try them")));

    // A đọc → chỉ A hết chưa đọc; B ẩn → chỉ B không còn thấy.
    assert_eq!(t.post("/api/notifications/read", &a, json!({ "ids": [id] })).await.body["unread"], 0);
    assert_eq!(t.inbox(&a).await["items"][0]["read"], true);
    assert_eq!(t.inbox(&b).await["unread"], 1);
    assert_eq!(t.delete(&format!("/api/notifications/{id}"), &b).await.status, StatusCode::NO_CONTENT);
    assert!(t.titles(&b).await.is_empty());
    assert_eq!(t.titles(&a).await, vec!["Có bài mới"]);
    assert_eq!(t.delete("/api/notifications/b_khongco", &b).await.status, StatusCode::NOT_FOUND);

    // Người đăng ký sau vẫn thấy tin còn hạn.
    let c = t.login("c@example.com").await;
    assert_eq!(t.titles(&c).await, vec!["Có bài mới"]);

    // Danh sách quản trị: số người nhận lúc tạo, số đã đọc.
    let list = t.get("/api/admin/broadcasts", ADMIN).await;
    assert_eq!(list.status, StatusCode::OK);
    let row = &list.body["broadcasts"][0];
    assert_eq!((&row["recipients"], &row["reads"], &row["status"], &row["createdBy"]), (&json!(2), &json!(2), &json!("live"), &json!("cms:editor@piem.vn")));
    let logs = t.get("/api/admin/logs", ADMIN).await.body;
    assert_eq!(logs[0]["action"], "broadcast");

    // Xoá hết: chỉ hộp thư của người gọi trống (tin quản trị chỉ ẩn riêng người đó); cần đăng nhập.
    assert_eq!(t.req(Method::DELETE, "/api/notifications", None, None).await.status, StatusCode::UNAUTHORIZED);
    assert_eq!(t.delete("/api/notifications", &c).await.status, StatusCode::NO_CONTENT);
    assert!(t.titles(&c).await.is_empty());
    assert_eq!(t.inbox(&c).await["unread"], 0);
    assert_eq!(t.titles(&a).await, vec!["Có bài mới"], "tin của người khác còn nguyên");
    assert_eq!(t.delete("/api/notifications", &c).await.status, StatusCode::NO_CONTENT, "xoá lần nữa vẫn ổn");
}

#[tokio::test]
async fn audience_is_evaluated_when_reading() {
    let t = setup();
    let free = t.login("free@example.com").await;
    let pro = t.login("pro@example.com").await;
    t.grant("pro@example.com", "pro").await;

    let count = t.post("/api/admin/broadcasts/audience-count", ADMIN, json!({ "audience": { "plans": ["pro", "trial"] } })).await;
    assert_eq!(count.body["count"], 1);
    assert_eq!(t.post("/api/admin/broadcasts/audience-count", ADMIN, json!({ "audience": {} })).await.body["count"], 2);
    assert_eq!(t.post("/api/admin/broadcasts/audience-count", ADMIN, json!({ "audience": { "plans": ["vip"] } })).await.status, StatusCode::BAD_REQUEST);

    t.broadcast(json!({ "kind": "news", "titleVi": "Cho Pro", "bodyVi": "…", "audience": { "plans": ["pro"] } })).await;
    t.broadcast(json!({ "kind": "promo", "titleVi": "Cho Free", "bodyVi": "…", "audience": { "plans": ["free"] } })).await;
    t.broadcast(json!({ "kind": "news", "titleVi": "Riêng", "bodyVi": "…", "audience": { "emails": ["FREE@example.com"] } })).await;
    assert_eq!(t.titles(&pro).await, vec!["Cho Pro"]);
    let mut f = t.titles(&free).await;
    f.sort();
    assert_eq!(f, vec!["Cho Free", "Riêng"]);

    // Lên Pro → thấy tin Pro, không còn thấy tin Free.
    t.grant("free@example.com", "pro").await;
    let mut f = t.titles(&free).await;
    f.sort();
    assert_eq!(f, vec!["Cho Pro", "Riêng"]);

    // Không ai khớp → không tạo tin.
    let none = t.post("/api/admin/broadcasts", ADMIN, json!({ "kind": "news", "titleVi": "X", "bodyVi": "Y", "audience": { "plans": ["trial"] } })).await;
    assert_eq!(none.status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn scheduled_expiring_and_cancelled_broadcasts() {
    let t = setup();
    let a = t.login("a@example.com").await;
    let now = t.state.now();
    let id = t
        .broadcast(json!({ "kind": "maintenance", "titleVi": "Bảo trì", "bodyVi": "22h tối nay", "sendAt": now + DAY, "expiresAt": now + 3 * DAY }))
        .await;
    assert_eq!(t.get("/api/admin/broadcasts", ADMIN).await.body["broadcasts"][0]["status"], "scheduled");
    assert!(t.titles(&a).await.is_empty());
    // Hẹn giờ thì không đánh dấu đọc trước được (vẫn chưa hiện).
    t.post("/api/notifications/read", &a, json!({ "all": true })).await;

    t.state.advance_clock(DAY + 1000);
    let inbox = t.inbox(&a).await;
    assert_eq!((inbox["unread"].as_i64(), inbox["items"][0]["title"].as_str()), (Some(1), Some("Bảo trì")));

    t.state.advance_clock(2 * DAY);
    assert!(t.titles(&a).await.is_empty());
    assert_eq!(t.get("/api/admin/broadcasts", ADMIN).await.body["broadcasts"][0]["status"], "expired");

    // Thu hồi: tin biến khỏi hộp thư; thu hồi lần nữa → 409.
    let id2 = t.broadcast(news("Nhầm")).await;
    assert_eq!(t.titles(&a).await, vec!["Nhầm"]);
    let r = t.post(&format!("/api/admin/broadcasts/{id2}/cancel"), ADMIN, json!({})).await;
    assert_eq!((r.status, &r.body["status"]), (StatusCode::OK, &json!("cancelled")));
    assert!(t.titles(&a).await.is_empty());
    assert_eq!(t.post(&format!("/api/admin/broadcasts/{id2}/cancel"), ADMIN, json!({})).await.status, StatusCode::CONFLICT);
    assert_eq!(t.post("/api/admin/broadcasts/b_khongco/cancel", ADMIN, json!({})).await.status, StatusCode::NOT_FOUND);
    let _ = id;
}

#[tokio::test]
async fn admin_validation_and_permissions() {
    let t = setup();
    let user = t.login("a@example.com").await;
    assert_eq!(t.post("/api/admin/broadcasts", &user, news("X")).await.status, StatusCode::FORBIDDEN);
    assert_eq!(t.req(Method::GET, "/api/admin/broadcasts", None, None).await.status, StatusCode::UNAUTHORIZED);

    let bad = |patch: Value| {
        let mut b = news("Tin");
        for (k, v) in patch.as_object().unwrap() {
            b[k] = v.clone();
        }
        b
    };
    let now = t.state.now();
    for body in [
        bad(json!({ "kind": "spam" })),
        bad(json!({ "titleVi": "  " })),
        bad(json!({ "titleVi": "x".repeat(121) })),
        bad(json!({ "bodyEn": "only body" })),
        bad(json!({ "imageUrl": "http://anh.vn/a.png" })),
        bad(json!({ "action": { "kind": "url", "url": "javascript:alert(1)" } })),
        bad(json!({ "action": { "kind": "song", "id": "có dấu" } })),
        bad(json!({ "action": { "kind": "nope" } })),
        bad(json!({ "sendAt": now - 3_600_000 })),
        bad(json!({ "sendAt": now + 400 * DAY })),
        bad(json!({ "expiresAt": now - 1 })),
    ] {
        let r = t.post("/api/admin/broadcasts", ADMIN, body.clone()).await;
        assert_eq!(r.status, StatusCode::BAD_REQUEST, "{body} → {:?}", r.body);
    }
    assert!(t.get("/api/admin/broadcasts", ADMIN).await.body["broadcasts"].as_array().unwrap().is_empty());
}

#[tokio::test]
async fn test_send_goes_to_the_editor_only() {
    let t = setup();
    let other = t.login("a@example.com").await;
    let r = t.post("/api/admin/broadcasts/test", ADMIN, news("Thử nghiệm")).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND, "biên tập viên chưa có tài khoản app");

    let editor = t.login(ACTOR).await;
    let r = t.post("/api/admin/broadcasts/test", ADMIN, json!({ "kind": "promo", "titleVi": "Giảm giá", "bodyVi": "…", "titleEn": "Sale" })).await;
    assert_eq!((r.status, &r.body["email"]), (StatusCode::OK, &json!(ACTOR)));
    assert_eq!(t.titles(&editor).await, vec!["[Thử] Giảm giá"]);
    assert_eq!(t.get("/api/notifications?lang=en", &editor).await.body["items"][0]["title"], "[Test] Sale");
    assert!(t.titles(&other).await.is_empty());
    assert!(t.get("/api/admin/broadcasts", ADMIN).await.body["broadcasts"].as_array().unwrap().is_empty(), "bản thử không thành tin quản trị");
}

#[tokio::test]
async fn personal_notifications_dedupe_paging_and_account_deletion() {
    let t = setup();
    let a = t.login("a@example.com").await;
    let uid = t.user_id(&a).await;
    assert!(t.emit(&uid, "Bài giao mới", Some("assign:1")).await);
    assert!(!t.emit(&uid, "Bài giao mới", Some("assign:1")).await, "cùng khoá → không tạo lại");
    for i in 0..4 {
        t.state.advance_clock(1000);
        t.emit(&uid, &format!("Tin {i}"), None).await;
    }
    t.state.advance_clock(1000);
    t.broadcast(news("Tin chung")).await;

    let inbox = t.inbox(&a).await;
    assert_eq!(inbox["unread"], 6);
    let page = t.get("/api/notifications?limit=4", &a).await.body;
    let titles: Vec<&str> = page["items"].as_array().unwrap().iter().map(|i| i["title"].as_str().unwrap()).collect();
    assert_eq!(titles, vec!["Tin chung", "Tin 3", "Tin 2", "Tin 1"]);
    assert_eq!(page["more"], true);
    let before = page["items"][3]["created"].as_i64().unwrap();
    let rest = t.get(&format!("/api/notifications?limit=4&before={before}"), &a).await.body;
    let titles: Vec<&str> = rest["items"].as_array().unwrap().iter().map(|i| i["title"].as_str().unwrap()).collect();
    assert_eq!((titles, &rest["more"]), (vec!["Tin 0", "Bài giao mới"], &json!(false)));

    // Đọc một tin cá nhân, rồi đọc hết (gồm cả tin chung).
    let first = page["items"][1]["id"].as_str().unwrap().to_string();
    assert_eq!(t.post("/api/notifications/read", &a, json!({ "ids": [first] })).await.body["unread"], 5);
    assert_eq!(t.post("/api/notifications/read", &a, json!({ "all": true })).await.body["unread"], 0);
    let ids: Vec<String> = (0..201).map(|i| format!("n_{i}")).collect();
    assert_eq!(t.post("/api/notifications/read", &a, json!({ "ids": ids })).await.status, StatusCode::BAD_REQUEST);

    // Xoá tin cá nhân; người khác không xoá được tin của mình.
    let b = t.login("b@example.com").await;
    assert_eq!(t.delete(&format!("/api/notifications/{first}"), &b).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.delete(&format!("/api/notifications/{first}"), &a).await.status, StatusCode::NO_CONTENT);
    assert_eq!(t.inbox(&a).await["items"].as_array().unwrap().len(), 5);
    assert_eq!(t.delete(&format!("/api/notifications/{first}"), &a).await.status, StatusCode::NOT_FOUND, "đã ẩn rồi");

    // Tin đã xoá không quay lại khi tác vụ định kỳ gửi lại cùng khoá — cả khi xoá từng tin lẫn "Xoá hết".
    let assign = rest["items"][1]["id"].as_str().unwrap().to_string();
    assert_eq!(t.delete(&format!("/api/notifications/{assign}"), &a).await.status, StatusCode::NO_CONTENT);
    assert!(!t.emit(&uid, "Bài giao mới", Some("assign:1")).await, "đã ẩn → không tạo lại");
    assert!(t.emit(&uid, "Nhắc chuỗi", Some("return:3:x")).await);
    assert_eq!(t.delete("/api/notifications", &a).await.status, StatusCode::NO_CONTENT);
    assert!(!t.emit(&uid, "Nhắc chuỗi", Some("return:3:x")).await, "xoá hết → không tạo lại");
    let inbox = t.inbox(&a).await;
    assert_eq!((inbox["items"].as_array().unwrap().len(), &inbox["unread"]), (0, &json!(0)));

    // Xuất dữ liệu có thông báo (cả tin đã ẩn, kèm `hiddenAt`); xoá tài khoản xoá hết.
    let export = t.get("/api/me/export", &a).await.body;
    let exported = export["notifications"].as_array().unwrap();
    assert_eq!(exported.len(), 6);
    assert!(exported.iter().all(|n| n["hiddenAt"].is_i64()));
    assert_eq!(t.delete("/api/me", &a).await.status, StatusCode::NO_CONTENT);
    let left = t
        .state
        .db
        .call(|c| Ok(c.query_row("SELECT (SELECT COUNT(*) FROM notifications) + (SELECT COUNT(*) FROM broadcast_reads)", [], |r| r.get::<_, i64>(0))?))
        .await
        .unwrap();
    assert_eq!(left, 0);

    // Tin cá nhân cũ hơn 90 ngày bị dọn.
    let uid_b = t.user_id(&b).await;
    t.emit(&uid_b, "Cũ", None).await;
    t.state.advance_clock(91 * DAY);
    t.state.purge().await.unwrap();
    assert!(!t.titles(&b).await.contains(&"Cũ".to_string()));
}

/// `YYYY-MM-DD` (giờ Việt Nam) của ngày cách hôm nay `back` ngày — như `dayKey()` của web.
fn vn_day_key(now_ms: i64, back: i64) -> String {
    let z = (now_ms + 7 * 3_600_000).div_euclid(DAY) - back + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Tài liệu tiến độ có `days` đạt mục tiêu (10 phút) ở các ngày `back` (0 = hôm nay).
fn progress_doc(now: i64, back: impl IntoIterator<Item = i64>) -> Value {
    let days: serde_json::Map<String, Value> = back.into_iter().map(|b| (vn_day_key(now, b), json!({ "ms": 11 * 60_000 }))).collect();
    json!({ "v": 1, "learn": { "days": days } })
}

#[tokio::test]
async fn notification_prefs_roundtrip_and_validation() {
    let t = setup();
    let a = t.login("a@example.com").await;
    let r = t.get("/api/me/notification-prefs", &a).await;
    assert_eq!(r.body, json!({ "prefs": { "practice": null, "streak": { "on": true, "time": "20:00" }, "emailClasses": true }, "updated": 0 }));

    let body = json!({ "practice": { "days": [5, 1, 3], "time": "19:30" }, "streak": { "on": false, "time": "21:00" } });
    let r = t.req(Method::PUT, "/api/me/notification-prefs", Some(&a), Some(body)).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(r.body["prefs"]["practice"]["days"], json!([1, 3, 5]));
    let got = t.get("/api/me/notification-prefs", &a).await.body;
    assert_eq!((&got["prefs"]["streak"]["on"], got["updated"].as_i64().unwrap() > 0), (&json!(false), true));

    let bad = json!({ "practice": { "days": [9], "time": "19:30" } });
    assert_eq!(t.req(Method::PUT, "/api/me/notification-prefs", Some(&a), Some(bad)).await.status, StatusCode::BAD_REQUEST);
    assert_eq!(t.get("/api/me/export", &a).await.body["notificationPrefs"]["prefs"]["practice"]["time"], "19:30");
    let b = t.login("b@example.com").await;
    assert_eq!(t.get("/api/me/export", &b).await.body["notificationPrefs"], Value::Null);
}

#[tokio::test]
async fn streak_milestone_lands_in_inbox_once() {
    let t = setup();
    let a = t.login("a@example.com").await;
    let now = t.state.now();
    let put = |rev: i64, doc: Value| t.req(Method::PUT, "/api/progress", Some(&a), Some(json!({ "baseRev": rev, "data": doc })));

    // 6 ngày (hôm nay + 5 ngày trước) → chưa tới mốc.
    assert_eq!(put(0, progress_doc(now, 0..6)).await.status, StatusCode::OK);
    assert!(t.titles(&a).await.is_empty());
    // 7 ngày nhưng hôm nay chưa tập (chuỗi kết thúc hôm qua) → chưa chúc mừng.
    assert_eq!(put(1, progress_doc(now, 1..8)).await.status, StatusCode::OK);
    assert!(t.titles(&a).await.is_empty());
    // Đúng 7 ngày liền kết thúc hôm nay → mốc 7.
    assert_eq!(put(2, progress_doc(now, 0..7)).await.status, StatusCode::OK);
    assert_eq!(t.titles(&a).await, vec!["🔥 Chuỗi 7 ngày liên tiếp!"]);
    assert_eq!(t.get("/api/notifications?lang=en", &a).await.body["items"][0]["title"], "🔥 7-day streak!");
    // Đồng bộ lại cùng chuỗi → không tạo thêm.
    assert_eq!(put(3, progress_doc(now, 0..7)).await.status, StatusCode::OK);
    assert_eq!(t.inbox(&a).await["items"].as_array().unwrap().len(), 1);
    // Ngày tập không đủ 10 phút không tính.
    let mut doc = progress_doc(now, 1..7);
    doc["learn"]["days"][vn_day_key(now, 0)] = json!({ "ms": 60_000 });
    let b = t.login("b@example.com").await;
    let r = t.req(Method::PUT, "/api/progress", Some(&b), Some(json!({ "baseRev": 0, "data": doc }))).await;
    assert_eq!(r.status, StatusCode::OK);
    assert!(t.titles(&b).await.is_empty());
}
