//! Test tích hợp Lớp học (`/api/classes…`, `/api/me/assignments`): dựng router tài khoản thật với DB SQLite tạm.

use std::path::PathBuf;
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::http::{Method, Request, StatusCode, header};
use http_body_util::BodyExt;
use piem_server::account::{self, AccountState, Config, Db, GoogleVerifier, Mailer, Rate};
use serde_json::{Value, json};
use tower::ServiceExt;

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
    let dir = std::env::temp_dir().join(format!("piem-classes-test-{}", uuid::Uuid::new_v4().simple()));
    let db = Db::open(&dir.join("piem.db")).unwrap();
    let mut cfg = Config::new("https://piano.example.com");
    cfg.dev = true;
    cfg.trust_proxy = true;
    cfg.content_dir = dir.join("content");
    // Nhiều tài khoản đăng nhập từ cùng một IP trong test.
    let many = Rate::new(1000, Duration::from_millis(1));
    cfg.limits.email_send_ip = many;
    cfg.limits.email_verify_ip = many;
    f(&mut cfg);
    let state = AccountState::new(cfg, db, Mailer::Log, GoogleVerifier::new(None));
    T { app: account::router(state.clone()), state, dir }
}

fn setup() -> T {
    setup_with(|_| {})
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

    async fn get(&self, uri: &str, auth: &str) -> Res {
        self.req(Method::GET, uri, Some(auth), None).await
    }

    async fn post(&self, uri: &str, auth: &str, body: Value) -> Res {
        self.req(Method::POST, uri, Some(auth), Some(body)).await
    }

    async fn patch(&self, uri: &str, auth: &str, body: Value) -> Res {
        self.req(Method::PATCH, uri, Some(auth), Some(body)).await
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

    async fn login_pro(&self, email: &str) -> String {
        let tok = self.login(email).await;
        let (email, now) = (email.to_string(), self.state.now());
        self.state.db.call(move |c| Ok(account::license::grant(c, &email, "pro", None, now))).await.unwrap().unwrap();
        tok
    }

    /// Tạo lớp → (id, mã).
    async fn create_class(&self, tok: &str, name: &str) -> (String, String) {
        let r = self.post("/api/classes", tok, json!({ "name": name })).await;
        assert_eq!(r.status, StatusCode::CREATED, "{:?}", r.body);
        (r.body["id"].as_str().unwrap().to_string(), r.body["code"].as_str().unwrap().to_string())
    }

    async fn count(&self, sql: &'static str) -> i64 {
        self.state.db.call(move |c| Ok(c.query_row(sql, [], |r| r.get::<_, i64>(0))?)).await.unwrap()
    }
}

/// Khoá ngày `YYYY-MM-DD` (giờ VN) của ngày cách hôm nay `ago` ngày.
fn vn_day_key(now: i64, ago: i64) -> String {
    let z = (now + 7 * 3_600_000).div_euclid(86_400_000) - ago + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}")
}

// ---------------------------------------------------------------------------------------------------------------------

#[tokio::test]
async fn create_class_needs_pro_when_enforced() {
    let t = setup();
    let free = t.login("gv-free@example.com").await;
    let r = t.post("/api/classes", &free, json!({ "name": "Lớp 1" })).await;
    assert_eq!(r.status, StatusCode::FORBIDDEN);
    assert_eq!(r.body["code"], "pro_required");
    assert!(r.body["error"].as_str().unwrap().contains("Pro"));
    assert_eq!(t.get("/api/classes", &free).await.body["teaching"].as_array().unwrap().len(), 0);
    // Tên trống → 400 (kiểm trước gói).
    assert_eq!(t.post("/api/classes", &free, json!({ "name": "  " })).await.status, StatusCode::BAD_REQUEST);

    let t = setup_with(|c| c.content_open = true);
    let free = t.login("gv-free@example.com").await;
    let r = t.post("/api/classes", &free, json!({ "name": "  Lớp mở  " })).await;
    assert_eq!(r.status, StatusCode::CREATED, "{:?}", r.body);
    assert_eq!(r.body["name"], "Lớp mở");
    assert_eq!(r.body["members"], 0);
    assert_eq!(r.body["archived"], false);
    let code = r.body["code"].as_str().unwrap();
    assert_eq!(code.len(), 6);
    assert!(code.chars().all(|c| "ABCDEFGHJKLMNPQRSTUVWXYZ23456789".contains(c)));
}

#[tokio::test]
async fn teacher_student_full_flow() {
    let t = setup();
    let gv = t.login_pro("co.giao@example.com").await;
    let hs = t.login("hoc.tro@example.com").await; // gói Free vẫn vào lớp được
    let ngoai = t.login("nguoi.ngoai@example.com").await;
    t.patch("/api/me", &hs, json!({ "name": "Bé An" })).await;
    t.patch("/api/me", &gv, json!({ "name": "Cô Lan" })).await;
    let hs2 = t.login("khong.ten@example.com").await;

    let (id, code) = t.create_class(&gv, "Piano thứ Bảy").await;

    // Vào lớp: chữ thường, có gạch nối vẫn nhận; vào lại không đổi ngày vào.
    let lower = format!("{}-{}", &code[..3], &code[3..]).to_lowercase();
    let r = t.post("/api/classes/join", &hs, json!({ "code": lower })).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    assert_eq!(r.body["id"], id.as_str());
    assert_eq!(r.body["name"], "Piano thứ Bảy");
    assert_eq!(r.body["teacher"]["name"], "Cô Lan");
    assert_eq!(r.body["archived"], false);
    let joined = r.body["joined"].as_i64().unwrap();
    t.state.advance_clock(1000);
    let r = t.post("/api/classes/join", &hs, json!({ "code": code })).await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.body["joined"], joined);
    assert_eq!(t.post("/api/classes/join", &hs2, json!({ "code": code })).await.status, StatusCode::OK);
    // Giáo viên không tự vào lớp mình; mã sai → 404.
    assert_eq!(t.post("/api/classes/join", &gv, json!({ "code": code })).await.status, StatusCode::BAD_REQUEST);
    let r = t.post("/api/classes/join", &ngoai, json!({ "code": "ZZZZZZ" })).await;
    assert_eq!(r.status, StatusCode::NOT_FOUND);
    assert_eq!(r.body["error"], "Không tìm thấy lớp với mã này");
    assert_eq!(t.post("/api/classes/join", &ngoai, json!({ "code": "abc" })).await.status, StatusCode::NOT_FOUND);

    // Danh sách lớp.
    let r = t.get("/api/classes", &gv).await;
    assert_eq!(r.body["teaching"][0]["members"], 2);
    assert_eq!(r.body["teaching"][0]["code"], code.as_str());
    assert_eq!(r.body["joined"].as_array().unwrap().len(), 0);
    let r = t.get("/api/classes", &hs).await;
    assert_eq!(r.body["teaching"].as_array().unwrap().len(), 0);
    assert_eq!(r.body["joined"][0]["id"], id.as_str());
    assert!(r.body["joined"][0].get("code").is_none());

    // Giao bài.
    let base = format!("/api/classes/{id}/assignments");
    let a1 = t.post(&base, &gv, json!({ "target": "song:twinkle", "title": "Ngôi sao nhỏ", "note": "Tập tay phải", "due": 1_900_000_000_000_i64 })).await;
    assert_eq!(a1.status, StatusCode::CREATED, "{:?}", a1.body);
    assert_eq!(a1.body["target"], "song:twinkle");
    assert_eq!(a1.body["title"], "Ngôi sao nhỏ");
    assert_eq!(a1.body["due"], 1_900_000_000_000_i64);
    t.state.advance_clock(1000);
    let a2 = t.post(&base, &gv, json!({ "target": "solo.rhythm-quarter", "title": "  " })).await;
    assert_eq!(a2.status, StatusCode::CREATED);
    assert!(a2.body["title"].is_null() && a2.body["note"].is_null() && a2.body["due"].is_null());
    t.state.advance_clock(1000);
    let a3 = t.post(&base, &gv, json!({ "target": "finger-five-right" })).await;
    let (a1, a2, a3) = (a1.body["id"].as_str().unwrap().to_string(), a2.body["id"].as_str().unwrap().to_string(), a3.body["id"].as_str().unwrap().to_string());
    assert_eq!(t.post(&base, &gv, json!({ "target": "a b/c" })).await.status, StatusCode::BAD_REQUEST);
    assert_eq!(t.post(&base, &gv, json!({ "target": "x".repeat(121) })).await.status, StatusCode::BAD_REQUEST);
    // Học trò không giao bài được; người ngoài không thấy lớp.
    assert_eq!(t.post(&base, &hs, json!({ "target": "acc.triad" })).await.status, StatusCode::FORBIDDEN);
    assert_eq!(t.post(&base, &ngoai, json!({ "target": "acc.triad" })).await.status, StatusCode::NOT_FOUND);

    // Học trò xem bài giao (mới trước).
    let r = t.get(&base, &hs).await;
    assert_eq!(r.status, StatusCode::OK);
    let ids: Vec<&str> = r.body["assignments"].as_array().unwrap().iter().map(|a| a["id"].as_str().unwrap()).collect();
    assert_eq!(ids, [a3.as_str(), a2.as_str(), a1.as_str()]);
    let r = t.get("/api/me/assignments", &hs).await;
    assert_eq!(r.body["assignments"].as_array().unwrap().len(), 3);
    assert_eq!(r.body["assignments"][2]["classId"], id.as_str());
    assert_eq!(r.body["assignments"][2]["className"], "Piano thứ Bảy");
    assert_eq!(r.body["assignments"][2]["note"], "Tập tay phải");
    assert_eq!(t.get("/api/me/assignments", &ngoai).await.body["assignments"].as_array().unwrap().len(), 0);

    // Học trò lưu tiến độ; giáo viên chỉ thấy tóm tắt.
    let now = t.state.now();
    let progress = json!({ "v": 1, "learn": {
        "notes": { "bí mật": 1 },
        "best": { "song:twinkle": { "accuracy": 0.9, "avgMs": 0 }, "finger-five-right": { "accuracy": 0.6, "avgMs": 900 } },
        "lessons": { "solo.rhythm-quarter": now - 5000, "acc.triad": now - 9000 },
        "days": {
            vn_day_key(now, 0): { "ms": 300_000 },
            vn_day_key(now, 1): { "ms": 700_000 },
            vn_day_key(now, 2): { "ms": 0, "session": true },
            vn_day_key(now, 3): { "ms": 30_000 },
            vn_day_key(now, 10): { "ms": 9_000_000 }
        }
    }});
    let r = t.req(Method::PUT, "/api/progress", Some(&hs), Some(json!({ "baseRev": 0, "data": progress }))).await;
    assert_eq!(r.status, StatusCode::OK);

    let members = format!("/api/classes/{id}/members");
    assert_eq!(t.get(&members, &hs).await.status, StatusCode::FORBIDDEN);
    assert_eq!(t.get(&members, &ngoai).await.status, StatusCode::NOT_FOUND);
    let r = t.get(&members, &gv).await;
    assert_eq!(r.status, StatusCode::OK, "{:?}", r.body);
    let list = r.body["members"].as_array().unwrap();
    assert_eq!(list.len(), 2);
    let m = &list[0];
    assert_eq!(m["name"], "Bé An");
    assert_eq!(m["joined"], joined);
    assert!(m["userId"].is_string());
    assert!(m.get("email").is_none() && m.get("data").is_none() && m.get("notes").is_none());
    assert_eq!(m["lastActive"], vn_day_key(now, 0));
    assert_eq!(m["minutes7d"], 17); // (300 000 + 700 000 + 30 000) / 60 000 = 17,1…
    assert_eq!(m["streak"], 2); // hôm nay chưa đủ 10 phút → hôm qua (≥ 10 phút) + hôm kia (xong buổi tập)
    assert_eq!(m["lessonsDone"], 2);
    assert_eq!(m["assignments"][&a1], json!({ "done": true, "best": 0.9 }));
    assert_eq!(m["assignments"][&a2], json!({ "done": true, "best": null }));
    assert_eq!(m["assignments"][&a3], json!({ "done": false, "best": 0.6 }));
    // Học trò chưa đặt tên, chưa có tiến độ: tên = phần trước @, mọi số 0.
    let m = &list[1];
    assert_eq!(m["name"], "khong.ten");
    assert!(m["lastActive"].is_null());
    assert_eq!((m["minutes7d"].as_i64(), m["streak"].as_i64(), m["lessonsDone"].as_i64()), (Some(0), Some(0), Some(0)));
    assert_eq!(m["assignments"][&a1], json!({ "done": false, "best": null }));
    assert!(!r.body.to_string().contains("@example.com"));

    // Xoá bài giao.
    assert_eq!(t.delete(&format!("{base}/{a3}"), &hs).await.status, StatusCode::FORBIDDEN);
    assert_eq!(t.delete(&format!("{base}/{a3}"), &gv).await.status, StatusCode::NO_CONTENT);
    assert_eq!(t.delete(&format!("{base}/{a3}"), &gv).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.get(&base, &gv).await.body["assignments"].as_array().unwrap().len(), 2);

    // Chỉ giáo viên đổi tên; người ngoài 404.
    let path = format!("/api/classes/{id}");
    assert_eq!(t.patch(&path, &hs, json!({ "name": "Lớp của An" })).await.status, StatusCode::FORBIDDEN);
    assert_eq!(t.patch(&path, &ngoai, json!({ "name": "x" })).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.delete(&path, &ngoai).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.get(&base, &ngoai).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.get("/api/classes/khong_co/assignments", &gv).await.status, StatusCode::NOT_FOUND);
    let r = t.patch(&path, &gv, json!({ "name": "Piano Chủ nhật" })).await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.body["name"], "Piano Chủ nhật");
    assert_eq!(r.body["members"], 2);

    // Xuất dữ liệu có lớp học.
    let r = t.get("/api/me/export", &gv).await;
    assert_eq!(r.body["classes"]["teaching"][0]["id"], id.as_str());
    assert_eq!(r.body["classes"]["teaching"][0]["assignments"].as_array().unwrap().len(), 2);
    let r = t.get("/api/me/export", &hs).await;
    assert_eq!(r.body["classes"]["joined"][0]["name"], "Piano Chủ nhật");
    assert_eq!(r.body["classes"]["joined"][0]["assignments"].as_array().unwrap().len(), 2);
}

#[tokio::test]
async fn leave_remove_regenerate_archive_delete() {
    let t = setup();
    let gv = t.login_pro("gv@example.com").await;
    let hs = t.login("hs@example.com").await;
    let (id, code) = t.create_class(&gv, "Lớp A").await;
    t.post(&format!("/api/classes/{id}/assignments"), &gv, json!({ "target": "skill.find-c" })).await;
    t.post("/api/classes/join", &hs, json!({ "code": code })).await;

    // Học trò rời lớp → không thấy lớp nữa.
    let membership = format!("/api/classes/{id}/membership");
    assert_eq!(t.delete(&membership, &hs).await.status, StatusCode::NO_CONTENT);
    assert_eq!(t.delete(&membership, &hs).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.get(&format!("/api/classes/{id}/assignments"), &hs).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.get("/api/classes", &hs).await.body["joined"].as_array().unwrap().len(), 0);

    // Giáo viên mời ra.
    let uid = t.get("/api/me", &hs).await.body["id"].as_str().unwrap().to_string();
    t.post("/api/classes/join", &hs, json!({ "code": code })).await;
    let member = format!("/api/classes/{id}/members/{uid}");
    assert_eq!(t.delete(&member, &hs).await.status, StatusCode::FORBIDDEN);
    assert_eq!(t.delete(&member, &gv).await.status, StatusCode::NO_CONTENT);
    assert_eq!(t.delete(&member, &gv).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.get("/api/classes", &gv).await.body["teaching"][0]["members"], 0);

    // Đổi mã: mã cũ hết dùng được.
    assert_eq!(t.post(&format!("/api/classes/{id}/code"), &hs, json!({})).await.status, StatusCode::NOT_FOUND);
    let r = t.post(&format!("/api/classes/{id}/code"), &gv, json!({})).await;
    assert_eq!(r.status, StatusCode::OK);
    let new_code = r.body["code"].as_str().unwrap().to_string();
    assert_ne!(new_code, code);
    assert_eq!(t.post("/api/classes/join", &hs, json!({ "code": code })).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.post("/api/classes/join", &hs, json!({ "code": new_code })).await.status, StatusCode::OK);
    assert_eq!(t.get("/api/me/assignments", &hs).await.body["assignments"].as_array().unwrap().len(), 1);

    // Lưu trữ: không vào được nữa, bài giao không hiện trong /api/me/assignments; học trò cũ vẫn thấy lớp (archived).
    let r = t.patch(&format!("/api/classes/{id}"), &gv, json!({ "archived": true })).await;
    assert_eq!(r.body["archived"], true);
    let hs2 = t.login("hs2@example.com").await;
    assert_eq!(t.post("/api/classes/join", &hs2, json!({ "code": new_code })).await.status, StatusCode::NOT_FOUND);
    assert_eq!(t.get("/api/me/assignments", &hs).await.body["assignments"].as_array().unwrap().len(), 0);
    assert_eq!(t.get("/api/classes", &hs).await.body["joined"][0]["archived"], true);
    // Mở lại.
    assert_eq!(t.patch(&format!("/api/classes/{id}"), &gv, json!({ "archived": false })).await.body["archived"], false);
    assert_eq!(t.post("/api/classes/join", &hs2, json!({ "code": new_code })).await.status, StatusCode::OK);

    // Xoá lớp: học trò, bài giao đi theo.
    assert_eq!(t.delete(&format!("/api/classes/{id}"), &hs).await.status, StatusCode::FORBIDDEN);
    assert_eq!(t.delete(&format!("/api/classes/{id}"), &gv).await.status, StatusCode::NO_CONTENT);
    assert_eq!(t.get("/api/classes", &hs).await.body["joined"].as_array().unwrap().len(), 0);
    assert_eq!(t.count("SELECT COUNT(*) FROM class_members").await, 0);
    assert_eq!(t.count("SELECT COUNT(*) FROM class_assignments").await, 0);
}

#[tokio::test]
async fn class_and_member_limits() {
    let t = setup();
    let gv = t.login_pro("nhieu.lop@example.com").await;
    let mut ids = Vec::new();
    for i in 0..10 {
        ids.push(t.create_class(&gv, &format!("Lớp {i}")).await);
    }
    let r = t.post("/api/classes", &gv, json!({ "name": "Lớp 11" })).await;
    assert_eq!(r.status, StatusCode::CONFLICT);
    assert!(r.body["error"].as_str().unwrap().contains("10 lớp"));
    // Lưu trữ một lớp → mở được lớp mới; mở lại lớp đã lưu trữ khi đủ 10 → 409.
    let (first, _) = ids[0].clone();
    t.patch(&format!("/api/classes/{first}"), &gv, json!({ "archived": true })).await;
    t.create_class(&gv, "Lớp 11").await;
    assert_eq!(t.patch(&format!("/api/classes/{first}"), &gv, json!({ "archived": false })).await.status, StatusCode::CONFLICT);
    assert_eq!(t.get("/api/classes", &gv).await.body["teaching"].as_array().unwrap().len(), 11);

    // Đủ 60 học trò → 409; người đã ở trong lớp vào lại vẫn được.
    let (id, code2) = ids[1].clone();
    let hs = t.login("hs.dau@example.com").await;
    assert_eq!(t.post("/api/classes/join", &hs, json!({ "code": code2 })).await.status, StatusCode::OK);
    let now = t.state.now();
    let cid = id.clone();
    t.state
        .db
        .call(move |c| {
            for i in 0..59 {
                let uid = format!("u{i}");
                c.execute("INSERT INTO users (id, email, created) VALUES (?1, ?2, ?3)", rusqlite::params![uid, format!("u{i}@example.com"), now])?;
                c.execute("INSERT INTO class_members (class_id, user_id, joined) VALUES (?1, ?2, ?3)", rusqlite::params![cid, uid, now])?;
            }
            Ok(())
        })
        .await
        .unwrap();
    let late = t.login("den.muon@example.com").await;
    let r = t.post("/api/classes/join", &late, json!({ "code": code2 })).await;
    assert_eq!(r.status, StatusCode::CONFLICT);
    assert!(r.body["error"].as_str().unwrap().contains("60 học trò"));
    assert_eq!(t.post("/api/classes/join", &hs, json!({ "code": code2 })).await.status, StatusCode::OK);
    assert_eq!(t.get(&format!("/api/classes/{id}/members"), &gv).await.body["members"].as_array().unwrap().len(), 60);

    // Hết Pro: lớp cũ vẫn dùng được, chỉ không mở lớp mới.
    let (email, now) = ("nhieu.lop@example.com".to_string(), t.state.now());
    t.state.db.call(move |c| Ok(account::license::grant(c, &email, "free", None, now))).await.unwrap().unwrap();
    let r = t.post("/api/classes", &gv, json!({ "name": "Lớp mới" })).await;
    assert_eq!((r.status, r.body["code"].as_str()), (StatusCode::FORBIDDEN, Some("pro_required")));
    assert_eq!(t.post(&format!("/api/classes/{id}/assignments"), &gv, json!({ "target": "acc.triad" })).await.status, StatusCode::CREATED);
}

#[tokio::test]
async fn deleting_accounts_removes_classes_and_memberships() {
    let t = setup();
    let gv = t.login_pro("gv.xoa@example.com").await;
    let hs = t.login("hs.xoa@example.com").await;
    let (id, code) = t.create_class(&gv, "Sẽ mất").await;
    t.post(&format!("/api/classes/{id}/assignments"), &gv, json!({ "target": "song:twinkle" })).await;
    t.post("/api/classes/join", &hs, json!({ "code": code })).await;
    let gv2 = t.login_pro("gv.khac@example.com").await;
    let (_, code2) = t.create_class(&gv2, "Còn lại").await;
    t.post("/api/classes/join", &hs, json!({ "code": code2 })).await;

    // Học trò xoá tài khoản → rời mọi lớp.
    assert_eq!(t.delete("/api/me", &hs).await.status, StatusCode::NO_CONTENT);
    assert_eq!(t.count("SELECT COUNT(*) FROM class_members").await, 0);
    assert_eq!(t.get("/api/classes", &gv2).await.body["teaching"][0]["members"], 0);

    // Giáo viên xoá tài khoản → lớp, bài giao mất; lớp của người khác còn.
    assert_eq!(t.delete("/api/me", &gv).await.status, StatusCode::NO_CONTENT);
    assert_eq!(t.count("SELECT COUNT(*) FROM classes").await, 1);
    assert_eq!(t.count("SELECT COUNT(*) FROM class_assignments").await, 0);
}
