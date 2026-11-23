//! Test tích hợp tin sự kiện (N3): lớp học, lịch học, nhắc theo giờ (`notify::run_jobs`), gói sắp hết hạn, bảo mật.

use std::path::PathBuf;
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::http::{Method, Request, StatusCode, header};
use http_body_util::BodyExt;
use piem_server::account::{self, AccountState, Config, Db, GoogleVerifier, Mailer, Rate};
use serde_json::{Value, json};
use tower::ServiceExt;

const ADMIN: &str = "strapi-admin-token-0123456789abcdef";
const HOUR: i64 = 3_600_000;
const DAY: i64 = 24 * HOUR;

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
    let dir = std::env::temp_dir().join(format!("piem-events-test-{}", uuid::Uuid::new_v4().simple()));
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
    async fn req(&self, method: Method, uri: &str, auth: Option<&str>, body: Option<Value>, extra: &[(&str, &str)]) -> Res {
        let mut b = Request::builder().method(method).uri(uri).header("x-real-ip", "10.0.0.1");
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
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        Res { status, body: serde_json::from_slice(&bytes).unwrap_or(Value::Null) }
    }
    async fn get(&self, uri: &str, auth: &str) -> Res {
        self.req(Method::GET, uri, Some(auth), None, &[]).await
    }
    async fn post(&self, uri: &str, auth: &str, body: Value) -> Res {
        self.req(Method::POST, uri, Some(auth), Some(body), &[]).await
    }

    /// Đăng nhập (mã email, chế độ dev) từ máy `device`.
    async fn login_on(&self, email: &str, device: &str) -> String {
        let h = [("x-device-id", device), ("user-agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36")];
        let r = self.req(Method::POST, "/api/auth/email", None, Some(json!({ "email": email })), &h).await;
        let code = r.body["devCode"].as_str().unwrap().to_string();
        let r = self.req(Method::POST, "/api/auth/email/verify", None, Some(json!({ "email": email, "code": code })), &h).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        r.body["token"].as_str().unwrap().to_string()
    }
    async fn login(&self, email: &str) -> String {
        self.login_on(email, &format!("dev-{email}")).await
    }

    async fn grant(&self, email: &str, days: Option<i64>) {
        let (email, now) = (email.to_string(), self.state.now());
        self.state.db.call(move |c| Ok(account::license::grant(c, &email, "pro", days, now))).await.unwrap().unwrap();
    }

    async fn titles(&self, tok: &str) -> Vec<String> {
        let r = self.get("/api/notifications", tok).await;
        assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
        r.body["items"].as_array().unwrap().iter().map(|i| i["title"].as_str().unwrap().to_string()).collect()
    }

    /// email_state của các tin cá nhân loại `kind` (cũ → mới).
    async fn email_states(&self, kind: &'static str) -> Vec<Option<String>> {
        self.state
            .db
            .call(move |c| {
                let mut st = c.prepare("SELECT email_state FROM notifications WHERE kind = ?1 ORDER BY created, id")?;
                Ok(st.query_map([kind], |r| r.get(0))?.collect::<rusqlite::Result<Vec<Option<String>>>>()?)
            })
            .await
            .unwrap()
    }

    async fn jobs(&self) {
        account::notify::run_jobs(&self.state).await.unwrap();
    }

    /// Lớp do `teacher` (Pro) mở, `students` vào lớp → (id lớp).
    async fn class_with(&self, teacher: &str, students: &[&str]) -> String {
        let r = self.post("/api/classes", teacher, json!({ "name": "Piano tối thứ Ba" })).await;
        assert_eq!(r.status, StatusCode::CREATED, "{:?}", r.body);
        let (id, code) = (r.body["id"].as_str().unwrap().to_string(), r.body["code"].as_str().unwrap().to_string());
        for s in students {
            assert_eq!(self.post("/api/classes/join", s, json!({ "code": code })).await.status, StatusCode::OK);
        }
        id
    }
}

#[tokio::test]
async fn class_events_reach_students_and_teacher() {
    let t = setup();
    let teacher = t.login("co.lan@example.com").await;
    t.grant("co.lan@example.com", None).await;
    let a = t.login("an@example.com").await;
    let b = t.login("binh@example.com").await;
    // Bình không muốn email lớp học.
    let r = t
        .req(Method::PUT, "/api/me/notification-prefs", Some(&b), Some(json!({ "emailClasses": false })), &[])
        .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);

    let class = t.class_with(&teacher, &[&a, &b]).await;
    assert_eq!(t.titles(&teacher).await, vec!["binh đã vào lớp Piano tối thứ Ba", "an đã vào lớp Piano tối thứ Ba"]);

    let r = t
        .post(&format!("/api/classes/{class}/assignments"), &teacher, json!({ "target": "solo.c1-l1", "title": "Bàn phím", "note": "Tập chậm" }))
        .await;
    assert_eq!(r.status, StatusCode::CREATED);
    let item = &t.get("/api/notifications", &a).await.body["items"][0];
    assert_eq!(item["title"], "Bài mới ở lớp Piano tối thứ Ba");
    assert_eq!(item["body"], "co.lan vừa giao “Bàn phím”.\nLời dặn: Tập chậm");
    assert_eq!(item["action"], json!({ "kind": "class", "id": class }));
    // An nhận email (mặc định), Bình tắt email.
    let mut states = t.email_states("class_assignment").await;
    states.sort();
    assert_eq!(states, vec![None, Some("pending".to_string())]);

    // Giáo viên cho Bình rời lớp, lưu trữ lớp, rồi xoá lớp.
    let bid = t.get("/api/me", &b).await.body["id"].as_str().unwrap().to_string();
    assert_eq!(t.req(Method::DELETE, &format!("/api/classes/{class}/members/{bid}"), Some(&teacher), None, &[]).await.status, StatusCode::NO_CONTENT);
    assert_eq!(t.titles(&b).await[0], "Bạn không còn ở lớp Piano tối thứ Ba");
    t.req(Method::PATCH, &format!("/api/classes/{class}"), Some(&teacher), Some(json!({ "archived": true })), &[]).await;
    assert_eq!(t.titles(&a).await[0], "Lớp Piano tối thứ Ba đã kết thúc");
    assert!(!t.titles(&b).await.contains(&"Lớp Piano tối thứ Ba đã kết thúc".to_string()), "đã rời lớp thì không nhận");
    t.req(Method::DELETE, &format!("/api/classes/{class}"), Some(&teacher), None, &[]).await;
    assert_eq!(t.titles(&a).await[0], "Lớp Piano tối thứ Ba đã bị xoá");
}

#[tokio::test]
async fn class_schedule_crud_my_schedule_and_reminder() {
    let t = setup();
    let teacher = t.login("gv@example.com").await;
    t.grant("gv@example.com", None).await;
    let a = t.login("an@example.com").await;
    let outsider = t.login("ngoai@example.com").await;
    let class = t.class_with(&teacher, &[&a]).await;
    let base = format!("/api/classes/{class}/sessions");
    let now = t.state.now();
    let start = now + 2 * HOUR;

    // Quyền và kiểm tra dữ liệu.
    assert_eq!(t.post(&base, &a, json!({ "startsAt": start, "durationMin": 60 })).await.status, StatusCode::FORBIDDEN);
    assert_eq!(t.get(&base, &outsider).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.post(&base, &teacher, json!({ "startsAt": start, "durationMin": 5 })).await.status, StatusCode::BAD_REQUEST);
    let bad_until = json!({ "startsAt": start, "durationMin": 60, "weekly": true, "until": start + 400 * DAY });
    assert_eq!(t.post(&base, &teacher, bad_until).await.status, StatusCode::BAD_REQUEST);

    // Lịch hằng tuần, 3 buổi.
    let r = t
        .post(&base, &teacher, json!({ "startsAt": start, "durationMin": 60, "title": "Gam Đô", "weekly": true, "until": start + 14 * DAY }))
        .await;
    assert_eq!(r.status, StatusCode::CREATED, "{:?}", r.body);
    let sid = r.body["id"].as_str().unwrap().to_string();
    assert_eq!(t.titles(&a).await[0], "Lịch học mới ở lớp Piano tối thứ Ba");
    assert_eq!(t.get(&base, &a).await.body["sessions"].as_array().unwrap().len(), 1);

    let sched = t.get(&format!("/api/me/schedule?from={now}&to={}", now + 30 * DAY), &a).await.body;
    let starts: Vec<i64> = sched["occurrences"].as_array().unwrap().iter().map(|o| o["startsAt"].as_i64().unwrap()).collect();
    assert_eq!(starts, vec![start, start + 7 * DAY, start + 14 * DAY]);
    assert_eq!((&sched["occurrences"][0]["role"], &sched["occurrences"][0]["title"]), (&json!("student"), &json!("Gam Đô")));
    assert_eq!(t.get("/api/me/schedule", &teacher).await.body["occurrences"][0]["role"], "teacher");
    assert_eq!(t.get(&format!("/api/me/schedule?from={now}&to={}", now + 90 * DAY), &a).await.status, StatusCode::BAD_REQUEST);

    // Nghỉ buổi thứ hai.
    let skip = format!("{base}/{sid}?at={}", start + 7 * DAY);
    assert_eq!(t.req(Method::DELETE, &skip, Some(&teacher), None, &[]).await.status, StatusCode::NO_CONTENT);
    assert_eq!(t.titles(&a).await[0], "Lớp Piano tối thứ Ba nghỉ một buổi");
    let n = t.get(&format!("/api/me/schedule?from={now}&to={}", now + 30 * DAY), &a).await.body["occurrences"].as_array().unwrap().len();
    assert_eq!(n, 2);
    let wrong = format!("{base}/{sid}?at={}", start + 3 * HOUR);
    assert_eq!(t.req(Method::DELETE, &wrong, Some(&teacher), None, &[]).await.status, StatusCode::BAD_REQUEST);

    // Chưa tới 60 phút trước giờ học → chưa nhắc; tới → nhắc học trò + giáo viên, một lần.
    t.jobs().await;
    assert!(!t.titles(&a).await.contains(&"Sắp tới giờ học lớp Piano tối thứ Ba".to_string()));
    t.state.advance_clock(HOUR + 60_000);
    t.jobs().await;
    t.jobs().await;
    let soon = |v: Vec<String>| v.iter().filter(|x| *x == "Sắp tới giờ học lớp Piano tối thứ Ba").count();
    assert_eq!(soon(t.titles(&a).await), 1);
    assert_eq!(soon(t.titles(&teacher).await), 1);

    // Đổi giờ → báo đổi lịch; bỏ cả lịch → báo bỏ.
    let r = t
        .req(Method::PUT, &format!("{base}/{sid}"), Some(&teacher), Some(json!({ "startsAt": start + DAY, "durationMin": 45, "weekly": true })), &[])
        .await;
    assert_eq!((r.status, &r.body["skipped"]), (StatusCode::OK, &json!([])));
    assert_eq!(t.titles(&a).await[0], "Lịch học lớp Piano tối thứ Ba đã đổi");
    assert_eq!(t.req(Method::DELETE, &format!("{base}/{sid}"), Some(&teacher), None, &[]).await.status, StatusCode::NO_CONTENT);
    assert_eq!(t.titles(&a).await[0], "Lớp Piano tối thứ Ba bỏ một lịch học");
    assert!(t.get(&base, &a).await.body["sessions"].as_array().unwrap().is_empty());
}

#[tokio::test]
async fn due_soon_reminds_only_unfinished_students() {
    let t = setup();
    let teacher = t.login("gv@example.com").await;
    t.grant("gv@example.com", None).await;
    let a = t.login("an@example.com").await;
    let b = t.login("binh@example.com").await;
    let class = t.class_with(&teacher, &[&a, &b]).await;
    let due = t.state.now() + 30 * HOUR;
    let r = t.post(&format!("/api/classes/{class}/assignments"), &teacher, json!({ "target": "solo.c1-l1", "title": "Bàn phím", "due": due })).await;
    assert_eq!(r.status, StatusCode::CREATED);
    // An đã xong bài.
    let doc = json!({ "v": 1, "learn": { "lessons": { "solo.c1-l1": 1 } } });
    assert_eq!(t.req(Method::PUT, "/api/progress", Some(&a), Some(json!({ "baseRev": 0, "data": doc })), &[]).await.status, StatusCode::OK);

    t.jobs().await;
    assert!(!t.titles(&b).await.contains(&"Sắp tới hạn bài ở lớp Piano tối thứ Ba".to_string()), "còn hơn 24 giờ");
    t.state.advance_clock(7 * HOUR);
    t.jobs().await;
    t.jobs().await;
    let due_count = |v: Vec<String>| v.iter().filter(|x| *x == "Sắp tới hạn bài ở lớp Piano tối thứ Ba").count();
    assert_eq!(due_count(t.titles(&b).await), 1);
    assert_eq!(due_count(t.titles(&a).await), 0);
}

#[tokio::test]
async fn plan_expiry_reminders_and_emails() {
    let t = setup();
    let a = t.login("an@example.com").await;
    t.grant("an@example.com", Some(2)).await;
    t.jobs().await;
    assert_eq!(t.titles(&a).await, vec!["PiEm Pro còn 2 ngày"]);
    t.state.advance_clock(DAY + HOUR);
    t.jobs().await;
    assert_eq!(t.titles(&a).await[0], "PiEm Pro còn 1 ngày");
    t.state.advance_clock(DAY);
    t.jobs().await;
    t.jobs().await;
    assert_eq!(t.titles(&a).await, vec!["PiEm Pro đã hết hạn", "PiEm Pro còn 1 ngày", "PiEm Pro còn 2 ngày"]);
    // Email ở mốc 2/1 ngày và lúc hết hạn; chưa cấu hình gửi thư → đánh dấu bỏ qua, không treo lại.
    assert_eq!(t.email_states("plan_expiry").await, vec![Some("skipped".into()), Some("skipped".into()), Some("skipped".into())]);
}

#[tokio::test]
async fn security_and_admin_events() {
    let t = setup();
    let first = t.login_on("an@example.com", "may-a").await;
    assert!(t.titles(&first).await.is_empty(), "lần đăng nhập đầu không báo");
    let again = t.login_on("an@example.com", "may-a").await;
    assert!(t.titles(&again).await.is_empty(), "đăng nhập lại cùng máy không báo");
    let other = t.login_on("an@example.com", "may-b").await;
    let items = t.get("/api/notifications", &other).await.body;
    assert_eq!(items["items"][0]["title"], "Đăng nhập trên thiết bị mới");
    assert!(items["items"][0]["body"].as_str().unwrap().contains("Chrome trên Windows"));
    assert_eq!(t.email_states("security_login").await, vec![Some("pending".into())]);

    // Đặt / đổi mật khẩu.
    let r = t.req(Method::PUT, "/api/me/password", Some(&other), Some(json!({ "newPassword": "mat-khau-dai-123" })), &[]).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(t.titles(&other).await[0], "Mật khẩu PiEm vừa được đổi");

    // Quản trị viên cấp Pro.
    let r = t
        .req(
            Method::POST,
            "/api/admin/grant",
            Some(ADMIN),
            Some(json!({ "email": "an@example.com", "plan": "pro", "days": 30 })),
            &[("x-piem-actor", "admin@piem.vn")],
        )
        .await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let item = &t.get("/api/notifications", &other).await.body["items"][0];
    assert_eq!((&item["title"], &item["body"]), (&json!("Bạn có PiEm Pro"), &json!("Bạn được tặng PiEm Pro 30 ngày.")));

    // Email chờ được xử lý ở lượt tác vụ kế tiếp.
    t.jobs().await;
    assert_eq!(t.email_states("security_login").await, vec![Some("skipped".into())]);
    assert_eq!(t.email_states("security_password").await, vec![Some("skipped".into())]);
}
