//! Thông báo — bước N1 của "Kế hoạch: thông báo" (PLAN.md): hộp thư trong app + tin quản trị gửi từ CMS.
//!
//! Hai nguồn, gộp lại khi đọc hộp thư:
//! - **Tin cá nhân** (`notifications`, mã `n_…`): mỗi người một dòng, tạo bằng [`emit`] ở chỗ sự kiện xảy ra (giao bài,
//!   thanh toán… — N3), có `dedupe_key` để job chạy lại không gửi trùng. Người dùng xoá tin thì chỉ đặt `hidden_at`
//!   (giữ hàng để `dedupe_key` vẫn chặn tạo lại). Dọn sau [`KEEP_DAYS`] ngày.
//! - **Tin quản trị** (`broadcasts`, mã `b_…`): lưu **một** bản; đối tượng (gói, danh sách email) xét **lúc đọc**, nên
//!   người mới đăng ký / vừa lên Pro vẫn thấy tin còn hạn. Đã đọc / đã ẩn của từng người nằm ở `broadcast_reads`.
//!   Huỷ tin (`status = 'cancelled'`) là thu hồi: tin biến khỏi mọi hộp thư.
//!
//! Mỗi tin có tiêu đề / nội dung tiếng Việt (bắt buộc) và tiếng Anh (tuỳ chọn; thiếu thì dùng tiếng Việt); app gửi
//! `?lang=en|vi`.
//!
//! | | |
//! |---|---|
//! | `GET /api/notifications?lang=&before=&limit=` | `{ items: Item[], unread, more }` — mới → cũ; `before` = `created` của tin cuối trang trước |
//! | `POST /api/notifications/read` `{ ids?: string[], all?: bool }` | đánh dấu đã đọc → `{ unread }` |
//! | `DELETE /api/notifications/{id}` | ẩn khỏi hộp thư → 204 |
//! | `GET /api/admin/broadcasts` | `{ broadcasts: BroadcastRow[] }` (100 tin mới nhất, kèm số đã đọc) |
//! | `POST /api/admin/broadcasts` `BroadcastBody` | 201 `BroadcastRow`; không ai khớp đối tượng → 400 |
//! | `POST /api/admin/broadcasts/audience-count` `{ audience }` | `{ count }` |
//! | `POST /api/admin/broadcasts/test` `BroadcastBody` | gửi bản thử thành tin cá nhân cho chính người thao tác → `{ email }` |
//! | `POST /api/admin/broadcasts/{id}/cancel` | thu hồi → `BroadcastRow` |
//!
//! `Item = { id, kind, title, body, action?, imageUrl?, created, read }`. `kind` của tin quản trị: `news` · `update` ·
//! `maintenance` · `promo`. `action` (xem [`Action`]): `{ kind: "url", url }` · `{ kind: "upgrade", promoCode? }` ·
//! `{ kind: "course" | "lesson" | "song" | "class", id }` · `{ kind: "classes" }` · `{ kind: "settings" }`.

use std::collections::{HashMap, HashSet};

use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::AccountState;
use super::admin::{AdminUser, log_action};
use super::auth::{AuthUser, parse_json};
use super::error::{ApiError, ApiResult};
use super::license::active_plan;
use super::util::normalize_email;

/// Giữ tin cá nhân N ngày.
pub const KEEP_DAYS: i64 = 90;
/// Loại tin quản trị.
pub const BROADCAST_KINDS: [&str; 4] = ["news", "update", "maintenance", "promo"];
const PLANS: [&str; 3] = ["free", "trial", "pro"];
const DAY_MS: i64 = 86_400_000;
/// Tin quản trị mặc định hiện 30 ngày, tối đa 1 năm.
const DEFAULT_TTL_DAYS: i64 = 30;
const MAX_TTL_DAYS: i64 = 365;
const MAX_TITLE_CHARS: usize = 120;
const MAX_BODY_CHARS: usize = 2000;
const MAX_URL_LEN: usize = 500;
const MAX_ID_LEN: usize = 120;
const MAX_EMAILS: usize = 1000;
const MAX_PAGE: usize = 100;
const DEFAULT_PAGE: usize = 30;
const MAX_IDS: usize = 200;
/// Số tin quản trị còn hạn xét mỗi lần đọc hộp thư.
const MAX_LIVE_BROADCASTS: i64 = 500;

// --- Kiểu dữ liệu ----------------------------------------------------------------------------------------------------

/// Bấm vào tin thì làm gì (app tự điều hướng).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Action {
    Url {
        url: String,
    },
    Upgrade {
        #[serde(rename = "promoCode", default, skip_serializing_if = "Option::is_none")]
        promo_code: Option<String>,
    },
    Course {
        id: String,
    },
    Lesson {
        id: String,
    },
    Song {
        id: String,
    },
    Class {
        id: String,
    },
    Classes,
    Settings,
}

impl Action {
    pub(crate) fn validate(&self) -> ApiResult<()> {
        let id_ok = |id: &str| {
            !id.is_empty() && id.len() <= MAX_ID_LEN && id.chars().all(|c| c.is_ascii_alphanumeric() || "._:-".contains(c))
        };
        match self {
            Action::Url { url } => {
                if !url.starts_with("https://") || url.len() > MAX_URL_LEN || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
                    return Err(ApiError::bad_request("Link phải bắt đầu bằng https:// (tối đa 500 ký tự)"));
                }
            }
            Action::Upgrade { promo_code: Some(code) } if code.is_empty() || code.len() > 40 => {
                return Err(ApiError::bad_request("Mã khuyến mãi không hợp lệ"));
            }
            Action::Course { id } | Action::Lesson { id } | Action::Song { id } | Action::Class { id } if !id_ok(id) => {
                return Err(ApiError::bad_request("Mã bài học / bài hát / lớp không hợp lệ"));
            }
            _ => {}
        }
        Ok(())
    }
}

/// Tiêu đề + nội dung hai thứ tiếng.
#[derive(Clone, Debug, Default)]
pub struct Texts {
    pub title_vi: String,
    pub body_vi: String,
    pub title_en: Option<String>,
    pub body_en: Option<String>,
}

impl Texts {
    fn pick(&self, en: bool) -> (&str, &str) {
        match (&self.title_en, en) {
            (Some(t), true) => (t, self.body_en.as_deref().unwrap_or(&self.body_vi)),
            _ => (&self.title_vi, &self.body_vi),
        }
    }
}

/// Tin cá nhân mới (xem [`emit`]).
pub struct NewNotification {
    pub kind: String,
    pub texts: Texts,
    pub action: Option<Action>,
    pub image_url: Option<String>,
    /// Cùng người + cùng khoá → không tạo lần nữa (vd `"pro_expiry_3d:<expires>"`).
    pub dedupe_key: Option<String>,
    /// Gửi kèm email (tác vụ định kỳ gửi — xem [`send_pending_emails`]); chỉ gửi khi tin thật sự được tạo.
    pub email: bool,
}

/// Đối tượng nhận tin quản trị. Rỗng = mọi người; có cả hai thì phải khớp cả hai.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Audience {
    /// Gói đang có: `free` · `trial` · `pro`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub plans: Vec<String>,
    /// Chỉ những email này (đã chuẩn hoá).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub emails: Vec<String>,
}

impl Audience {
    fn normalized(mut self) -> ApiResult<Self> {
        let mut seen = HashSet::new();
        self.plans.retain(|p| seen.insert(p.clone()));
        if let Some(p) = self.plans.iter().find(|p| !PLANS.contains(&p.as_str())) {
            return Err(ApiError::bad_request(format!("Gói không hợp lệ: {p} (free / trial / pro)")));
        }
        if self.plans.len() == PLANS.len() {
            self.plans.clear();
        }
        if self.emails.len() > MAX_EMAILS {
            return Err(ApiError::bad_request(format!("Tối đa {MAX_EMAILS} email")));
        }
        let mut emails = Vec::with_capacity(self.emails.len());
        let mut seen = HashSet::new();
        for e in &self.emails {
            let n = normalize_email(e).ok_or_else(|| ApiError::bad_request(format!("Email không hợp lệ: {e}")))?;
            if seen.insert(n.clone()) {
                emails.push(n);
            }
        }
        self.emails = emails;
        Ok(self)
    }

    fn matches(&self, plan: &str, email: &str) -> bool {
        (self.plans.is_empty() || self.plans.iter().any(|p| p == plan)) && (self.emails.is_empty() || self.emails.iter().any(|e| e == email))
    }
}

/// Một tin trong hộp thư (đã chọn ngôn ngữ).
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub body: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action: Option<Action>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_url: Option<String>,
    pub created: i64,
    pub read: bool,
}

// --- Tạo tin cá nhân -------------------------------------------------------------------------------------------------

fn new_id(prefix: &str) -> String {
    format!("{prefix}_{}", uuid::Uuid::new_v4().simple())
}

fn action_json(a: &Option<Action>) -> Option<String> {
    a.as_ref().map(|a| serde_json::to_string(a).expect("Action luôn chuyển được sang JSON"))
}

fn parse_action(s: Option<String>) -> Option<Action> {
    s.and_then(|s| serde_json::from_str(&s).ok())
}

/// Thêm tin cá nhân cho `user_id`. Trả `false` nếu đã có tin cùng `dedupe_key` (không tạo lại).
pub fn emit(c: &Connection, user_id: &str, n: &NewNotification, now: i64) -> rusqlite::Result<bool> {
    let rows = c.execute(
        "INSERT OR IGNORE INTO notifications
             (id, user_id, kind, title_vi, body_vi, title_en, body_en, action, image_url, dedupe_key, created, email_state, push_state)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'pending')",
        params![
            new_id("n"),
            user_id,
            n.kind,
            n.texts.title_vi,
            n.texts.body_vi,
            n.texts.title_en,
            n.texts.body_en,
            action_json(&n.action),
            n.image_url,
            n.dedupe_key,
            now,
            n.email.then_some("pending")
        ],
    )?;
    Ok(rows > 0)
}

/// Tin cá nhân của một người cho `GET /api/me/export` (cũ → mới).
pub fn export_data(c: &Connection, uid: &str) -> rusqlite::Result<Vec<Value>> {
    let mut st = c.prepare(
        "SELECT kind, title_vi, body_vi, title_en, body_en, created, read_at, hidden_at FROM notifications
         WHERE user_id = ?1 ORDER BY created ASC",
    )?;
    st.query_map([uid], |r| {
        Ok(json!({
            "kind": r.get::<_, String>(0)?,
            "titleVi": r.get::<_, String>(1)?,
            "bodyVi": r.get::<_, String>(2)?,
            "titleEn": r.get::<_, Option<String>>(3)?,
            "bodyEn": r.get::<_, Option<String>>(4)?,
            "created": r.get::<_, i64>(5)?,
            "readAt": r.get::<_, Option<i64>>(6)?,
            "hiddenAt": r.get::<_, Option<i64>>(7)?,
        }))
    })?
    .collect()
}

/// Dọn tin cá nhân cũ (gọi từ `AccountState::purge`).
pub fn purge(c: &Connection, now: i64) -> rusqlite::Result<()> {
    c.execute("DELETE FROM notifications WHERE created < ?1", [now - KEEP_DAYS * DAY_MS])?;
    Ok(())
}

// --- Hộp thư ---------------------------------------------------------------------------------------------------------

fn plan_name(c: &Connection, uid: &str, now: i64) -> rusqlite::Result<&'static str> {
    Ok(active_plan(c, uid, now)?.unwrap_or("free"))
}

/// Tin quản trị còn hạn mà người này thuộc đối tượng và chưa ẩn: `(item_không_dịch, texts)`, mới → cũ.
fn live_broadcasts_for(c: &Connection, uid: &str, email: &str, now: i64) -> rusqlite::Result<Vec<(Item, Texts)>> {
    let plan = plan_name(c, uid, now)?;
    let mut st = c.prepare(
        "SELECT b.id, b.kind, b.title_vi, b.body_vi, b.title_en, b.body_en, b.action, b.image_url, b.audience, b.send_at,
                r.read_at
         FROM broadcasts b LEFT JOIN broadcast_reads r ON r.broadcast_id = b.id AND r.user_id = ?1
         WHERE b.status = 'active' AND b.send_at <= ?2 AND b.expires_at > ?2 AND COALESCE(r.hidden, 0) = 0
         ORDER BY b.send_at DESC, b.rowid DESC LIMIT ?3",
    )?;
    let rows = st.query_map(params![uid, now, MAX_LIVE_BROADCASTS], |r| {
        let audience: String = r.get(8)?;
        let texts = Texts { title_vi: r.get(2)?, body_vi: r.get(3)?, title_en: r.get(4)?, body_en: r.get(5)? };
        let item = Item {
            id: r.get(0)?,
            kind: r.get(1)?,
            title: String::new(),
            body: String::new(),
            action: parse_action(r.get(6)?),
            image_url: r.get(7)?,
            created: r.get(9)?,
            read: r.get::<_, Option<i64>>(10)?.is_some(),
        };
        Ok((item, texts, audience))
    })?;
    let mut out = Vec::new();
    for row in rows {
        let (item, texts, audience) = row?;
        let audience: Audience = serde_json::from_str(&audience).unwrap_or_default();
        if audience.matches(plan, email) {
            out.push((item, texts));
        }
    }
    Ok(out)
}

fn translate((mut item, texts): (Item, Texts), en: bool) -> Item {
    let (t, b) = texts.pick(en);
    item.title = t.to_string();
    item.body = b.to_string();
    item
}

fn personal_unread(c: &Connection, uid: &str) -> rusqlite::Result<i64> {
    c.query_row("SELECT COUNT(*) FROM notifications WHERE user_id = ?1 AND read_at IS NULL AND hidden_at IS NULL", [uid], |r| r.get(0))
}

fn unread_count(c: &Connection, uid: &str, email: &str, now: i64) -> rusqlite::Result<i64> {
    let b = live_broadcasts_for(c, uid, email, now)?.iter().filter(|(i, _)| !i.read).count() as i64;
    Ok(personal_unread(c, uid)? + b)
}

#[derive(Deserialize)]
pub struct ListQuery {
    lang: Option<String>,
    before: Option<i64>,
    limit: Option<usize>,
}

pub async fn list(State(state): State<AccountState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Json<Value>> {
    let now = state.now();
    let en = q.lang.as_deref() == Some("en");
    let before = q.before.unwrap_or(i64::MAX);
    let limit = q.limit.unwrap_or(DEFAULT_PAGE).clamp(1, MAX_PAGE);
    let res = state
        .db
        .call(move |c| {
            let mut st = c.prepare(
                "SELECT id, kind, title_vi, body_vi, title_en, body_en, action, image_url, created, read_at
                 FROM notifications WHERE user_id = ?1 AND hidden_at IS NULL AND created < ?2
                 ORDER BY created DESC, rowid DESC LIMIT ?3",
            )?;
            let mut items: Vec<Item> = st
                .query_map(params![user.id, before, (limit + 1) as i64], |r| {
                    let texts = Texts { title_vi: r.get(2)?, body_vi: r.get(3)?, title_en: r.get(4)?, body_en: r.get(5)? };
                    let item = Item {
                        id: r.get(0)?,
                        kind: r.get(1)?,
                        title: String::new(),
                        body: String::new(),
                        action: parse_action(r.get(6)?),
                        image_url: r.get(7)?,
                        created: r.get(8)?,
                        read: r.get::<_, Option<i64>>(9)?.is_some(),
                    };
                    Ok(translate((item, texts), en))
                })?
                .collect::<Result<_, _>>()?;
            let broadcasts = live_broadcasts_for(c, &user.id, &user.email, now)?;
            let unread = personal_unread(c, &user.id)? + broadcasts.iter().filter(|(i, _)| !i.read).count() as i64;
            items.extend(broadcasts.into_iter().filter(|(i, _)| i.created < before).map(|b| translate(b, en)));
            // Mới → cũ. Cùng mili giây: giữ thứ tự SQL (rowid giảm dần = ghi sau đứng trước; tin riêng trước tin chung) —
            // sort_by ổn định. Không phân xử bằng `id`: id ngẫu nhiên nên hai tin cùng lúc sẽ đảo thứ tự lung tung.
            items.sort_by_key(|i| std::cmp::Reverse(i.created));
            let more = items.len() > limit;
            items.truncate(limit);
            Ok(json!({ "items": items, "unread": unread, "more": more }))
        })
        .await?;
    Ok(Json(res))
}

#[derive(Deserialize)]
struct ReadBody {
    #[serde(default)]
    ids: Vec<String>,
    #[serde(default)]
    all: bool,
}

/// Đánh dấu đã đọc / ẩn một tin quản trị cho một người (giữ thời điểm đọc đầu tiên).
fn mark_broadcast(c: &Connection, bid: &str, uid: &str, now: i64, hide: bool) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO broadcast_reads (broadcast_id, user_id, read_at, hidden) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (broadcast_id, user_id) DO UPDATE SET read_at = COALESCE(read_at, ?3), hidden = MAX(hidden, ?4)",
        params![bid, uid, now, hide as i64],
    )?;
    Ok(())
}

fn broadcast_exists(c: &Connection, bid: &str) -> rusqlite::Result<bool> {
    Ok(c.query_row("SELECT 1 FROM broadcasts WHERE id = ?1", [bid], |_| Ok(())).optional()?.is_some())
}

pub async fn read(State(state): State<AccountState>, user: AuthUser, body: Bytes) -> ApiResult<Json<Value>> {
    let body: ReadBody = parse_json(&body)?;
    if body.ids.len() > MAX_IDS {
        return Err(ApiError::bad_request(format!("Tối đa {MAX_IDS} tin mỗi lần")));
    }
    let now = state.now();
    let unread = state
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            if body.all {
                tx.execute("UPDATE notifications SET read_at = ?1 WHERE user_id = ?2 AND read_at IS NULL", params![now, user.id])?;
                for (item, _) in live_broadcasts_for(&tx, &user.id, &user.email, now)? {
                    if !item.read {
                        mark_broadcast(&tx, &item.id, &user.id, now, false)?;
                    }
                }
            }
            for id in &body.ids {
                if id.starts_with("n_") {
                    tx.execute(
                        "UPDATE notifications SET read_at = ?1 WHERE id = ?2 AND user_id = ?3 AND read_at IS NULL",
                        params![now, id, user.id],
                    )?;
                } else if id.starts_with("b_") && broadcast_exists(&tx, id)? {
                    mark_broadcast(&tx, id, &user.id, now, false)?;
                }
            }
            let unread = unread_count(&tx, &user.id, &user.email, now)?;
            tx.commit()?;
            Ok(unread)
        })
        .await?;
    Ok(Json(json!({ "unread": unread })))
}

/// Ẩn tin cá nhân (`WHERE` thêm vào sau; `?1` = now). **Không xoá hàng** — còn hàng thì `dedupe_key` còn, tác vụ định kỳ
/// chạy lại không tạo lại tin người dùng đã xoá. Tin chưa kịp đẩy / gửi email thì thôi không gửi nữa.
fn hide_personal_sql(filter: &str) -> String {
    format!(
        "UPDATE notifications SET hidden_at = ?1, read_at = COALESCE(read_at, ?1),
             push_state = CASE push_state WHEN 'pending' THEN 'skipped' ELSE push_state END,
             email_state = CASE email_state WHEN 'pending' THEN 'skipped' ELSE email_state END
         WHERE hidden_at IS NULL AND {filter}"
    )
}

pub async fn remove(State(state): State<AccountState>, user: AuthUser, Path(id): Path<String>) -> ApiResult<Response> {
    let now = state.now();
    let found = state
        .db
        .call(move |c| {
            if id.starts_with("n_") {
                Ok(c.execute(&hide_personal_sql("id = ?2 AND user_id = ?3"), params![now, id, user.id])? > 0)
            } else if id.starts_with("b_") && broadcast_exists(c, &id)? {
                mark_broadcast(c, &id, &user.id, now, true)?;
                Ok(true)
            } else {
                Ok(false)
            }
        })
        .await?;
    if !found {
        return Err(ApiError::not_found("Không tìm thấy thông báo"));
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// `DELETE /api/notifications` — xoá mọi tin trong hộp thư của người dùng (ẩn chứ không xoá hàng, xem [`hide_personal_sql`];
/// tin quản trị chỉ ẩn với riêng người này) → 204.
pub async fn remove_all(State(state): State<AccountState>, user: AuthUser) -> ApiResult<Response> {
    let now = state.now();
    state
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            tx.execute(&hide_personal_sql("user_id = ?2"), params![now, user.id])?;
            for (item, _) in live_broadcasts_for(&tx, &user.id, &user.email, now)? {
                mark_broadcast(&tx, &item.id, &user.id, now, true)?;
            }
            tx.commit()?;
            Ok(())
        })
        .await?;
    Ok(StatusCode::NO_CONTENT.into_response())
}

// --- Quản trị: tin gửi từ CMS ----------------------------------------------------------------------------------------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BroadcastBody {
    kind: String,
    title_vi: String,
    body_vi: String,
    #[serde(default)]
    title_en: Option<String>,
    #[serde(default)]
    body_en: Option<String>,
    #[serde(default)]
    image_url: Option<String>,
    #[serde(default)]
    action: Option<Action>,
    #[serde(default)]
    audience: Audience,
    /// Hẹn giờ (ms); trống = gửi ngay.
    #[serde(default)]
    send_at: Option<i64>,
    /// Hết hiện (ms); trống = sau [`DEFAULT_TTL_DAYS`] ngày.
    #[serde(default)]
    expires_at: Option<i64>,
}

/// Bản đã kiểm tra của [`BroadcastBody`].
struct Draft {
    kind: String,
    texts: Texts,
    image_url: Option<String>,
    action: Option<Action>,
    audience: Audience,
    send_at: i64,
    expires_at: i64,
}

fn clean(s: Option<String>) -> Option<String> {
    s.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

fn check_len(label: &str, s: &str, max: usize) -> ApiResult<()> {
    if s.chars().count() > max {
        return Err(ApiError::bad_request(format!("{label} tối đa {max} ký tự")));
    }
    Ok(())
}

impl BroadcastBody {
    fn validate(self, now: i64) -> ApiResult<Draft> {
        if !BROADCAST_KINDS.contains(&self.kind.as_str()) {
            return Err(ApiError::bad_request("Loại tin phải là news / update / maintenance / promo"));
        }
        let title_vi = clean(Some(self.title_vi)).ok_or_else(|| ApiError::bad_request("Thiếu tiêu đề tiếng Việt"))?;
        let body_vi = clean(Some(self.body_vi)).ok_or_else(|| ApiError::bad_request("Thiếu nội dung tiếng Việt"))?;
        let title_en = clean(self.title_en);
        let body_en = clean(self.body_en);
        if body_en.is_some() && title_en.is_none() {
            return Err(ApiError::bad_request("Có nội dung tiếng Anh thì cần cả tiêu đề tiếng Anh"));
        }
        check_len("Tiêu đề", &title_vi, MAX_TITLE_CHARS)?;
        check_len("Nội dung", &body_vi, MAX_BODY_CHARS)?;
        if let Some(t) = &title_en {
            check_len("Tiêu đề", t, MAX_TITLE_CHARS)?;
        }
        if let Some(b) = &body_en {
            check_len("Nội dung", b, MAX_BODY_CHARS)?;
        }
        let image_url = clean(self.image_url);
        if let Some(u) = &image_url
            && (!u.starts_with("https://") || u.len() > MAX_URL_LEN)
        {
            return Err(ApiError::bad_request("Ảnh phải là link https:// (tối đa 500 ký tự)"));
        }
        if let Some(a) = &self.action {
            a.validate()?;
        }
        let send_at = self.send_at.unwrap_or(now);
        // Cho lệch đồng hồ một phút giữa CMS và máy chủ.
        if send_at < now - 60_000 {
            return Err(ApiError::bad_request("Giờ gửi đã qua"));
        }
        if send_at > now + MAX_TTL_DAYS * DAY_MS {
            return Err(ApiError::bad_request("Chỉ hẹn giờ gửi trong vòng một năm"));
        }
        let send_at = send_at.max(now);
        let expires_at = self.expires_at.unwrap_or(send_at + DEFAULT_TTL_DAYS * DAY_MS);
        if expires_at <= send_at || expires_at > send_at + MAX_TTL_DAYS * DAY_MS {
            return Err(ApiError::bad_request("Hạn hiện tin phải sau giờ gửi và không quá một năm"));
        }
        Ok(Draft {
            kind: self.kind,
            texts: Texts { title_vi, body_vi, title_en, body_en },
            image_url,
            action: self.action,
            audience: self.audience.normalized()?,
            send_at,
            expires_at,
        })
    }
}

/// Số tài khoản khớp đối tượng (tại `now`).
fn count_audience(c: &Connection, audience: &Audience, now: i64) -> rusqlite::Result<i64> {
    let mut st = c.prepare("SELECT u.id, u.email FROM users u")?;
    let users: Vec<(String, String)> = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
    let mut n = 0;
    for (id, email) in users {
        if audience.matches(plan_name(c, &id, now)?, &email) {
            n += 1;
        }
    }
    Ok(n)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BroadcastRow {
    id: String,
    kind: String,
    title_vi: String,
    body_vi: String,
    title_en: Option<String>,
    body_en: Option<String>,
    image_url: Option<String>,
    action: Option<Action>,
    audience: Audience,
    send_at: i64,
    expires_at: i64,
    /// `scheduled` · `live` · `expired` · `cancelled`.
    status: &'static str,
    /// Số người khớp đối tượng lúc tạo tin.
    recipients: i64,
    /// Số người đã đọc.
    reads: i64,
    created: i64,
    created_by: String,
    cancelled_at: Option<i64>,
    cancelled_by: Option<String>,
}

const BROADCAST_COLS: &str = "b.id, b.kind, b.title_vi, b.body_vi, b.title_en, b.body_en, b.image_url, b.action, b.audience,
    b.send_at, b.expires_at, b.status, b.recipients, b.created, b.created_by, b.cancelled_at, b.cancelled_by,
    (SELECT COUNT(*) FROM broadcast_reads r WHERE r.broadcast_id = b.id AND r.read_at IS NOT NULL)";

fn broadcast_row(r: &rusqlite::Row<'_>, now: i64) -> rusqlite::Result<BroadcastRow> {
    let send_at: i64 = r.get(9)?;
    let expires_at: i64 = r.get(10)?;
    let status: String = r.get(11)?;
    let audience: String = r.get(8)?;
    Ok(BroadcastRow {
        id: r.get(0)?,
        kind: r.get(1)?,
        title_vi: r.get(2)?,
        body_vi: r.get(3)?,
        title_en: r.get(4)?,
        body_en: r.get(5)?,
        image_url: r.get(6)?,
        action: parse_action(r.get(7)?),
        audience: serde_json::from_str(&audience).unwrap_or_default(),
        send_at,
        expires_at,
        status: if status == "cancelled" {
            "cancelled"
        } else if now < send_at {
            "scheduled"
        } else if now >= expires_at {
            "expired"
        } else {
            "live"
        },
        recipients: r.get(12)?,
        created: r.get(13)?,
        created_by: r.get(14)?,
        cancelled_at: r.get(15)?,
        cancelled_by: r.get(16)?,
        reads: r.get(17)?,
    })
}

fn load_broadcast(c: &Connection, id: &str, now: i64) -> rusqlite::Result<Option<BroadcastRow>> {
    c.query_row(&format!("SELECT {BROADCAST_COLS} FROM broadcasts b WHERE b.id = ?1"), [id], |r| broadcast_row(r, now)).optional()
}

pub async fn admin_list(State(state): State<AccountState>, _admin: AdminUser) -> ApiResult<Json<Value>> {
    let now = state.now();
    let rows = state
        .db
        .call(move |c| {
            let mut st = c.prepare(&format!("SELECT {BROADCAST_COLS} FROM broadcasts b ORDER BY b.created DESC LIMIT 100"))?;
            let rows: Vec<BroadcastRow> = st.query_map([], |r| broadcast_row(r, now))?.collect::<Result<_, _>>()?;
            Ok(rows)
        })
        .await?;
    Ok(Json(json!({ "broadcasts": rows })))
}

pub async fn admin_create(State(state): State<AccountState>, admin: AdminUser, body: Bytes) -> ApiResult<Response> {
    let now = state.now();
    let draft = parse_json::<BroadcastBody>(&body)?.validate(now)?;
    let row = state
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            let recipients = count_audience(&tx, &draft.audience, now)?;
            if recipients == 0 {
                return Err(ApiError::bad_request("Không có tài khoản nào khớp đối tượng đã chọn"));
            }
            let id = new_id("b");
            let audience = serde_json::to_string(&draft.audience).map_err(ApiError::internal)?;
            tx.execute(
                "INSERT INTO broadcasts (id, kind, title_vi, body_vi, title_en, body_en, action, image_url, audience, send_at,
                                         expires_at, status, recipients, created, created_by)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'active', ?12, ?13, ?14)",
                params![
                    id,
                    draft.kind,
                    draft.texts.title_vi,
                    draft.texts.body_vi,
                    draft.texts.title_en,
                    draft.texts.body_en,
                    action_json(&draft.action),
                    draft.image_url,
                    audience,
                    draft.send_at,
                    draft.expires_at,
                    recipients,
                    now,
                    admin.email
                ],
            )?;
            let detail = format!("{} · {} người nhận · {}", draft.kind, recipients, draft.texts.title_vi);
            log_action(&tx, &admin.email, "broadcast", Some(&id), Some(&detail), now)?;
            let row = load_broadcast(&tx, &id, now)?.ok_or_else(|| ApiError::internal("vừa tạo tin mà không đọc lại được"))?;
            tx.commit()?;
            Ok(row)
        })
        .await?;
    Ok((StatusCode::CREATED, Json(row)).into_response())
}

#[derive(Deserialize)]
struct AudienceBody {
    #[serde(default)]
    audience: Audience,
}

pub async fn admin_audience_count(State(state): State<AccountState>, _admin: AdminUser, body: Bytes) -> ApiResult<Json<Value>> {
    let audience = parse_json::<AudienceBody>(&body)?.audience.normalized()?;
    let now = state.now();
    let count = state.db.call(move |c| Ok(count_audience(c, &audience, now)?)).await?;
    Ok(Json(json!({ "count": count })))
}

/// Gửi bản thử cho chính người thao tác (email trong `X-PiEm-Actor`, hoặc admin đăng nhập app) — thành tin cá nhân.
pub async fn admin_test(State(state): State<AccountState>, admin: AdminUser, body: Bytes) -> ApiResult<Json<Value>> {
    let now = state.now();
    let draft = parse_json::<BroadcastBody>(&body)?.validate(now)?;
    let email = admin.email.strip_prefix("cms:").unwrap_or(&admin.email).to_string();
    if normalize_email(&email).is_none() {
        return Err(ApiError::bad_request("Không biết email của người thao tác để gửi bản thử"));
    }
    let res = state
        .db
        .call(move |c| {
            let uid: Option<String> = c.query_row("SELECT id FROM users WHERE email = ?1", [&email], |r| r.get(0)).optional()?;
            let Some(uid) = uid else {
                return Err(ApiError::not_found(format!(
                    "{email} chưa có tài khoản PiEm — đăng ký bằng email này trong app để nhận bản thử"
                )));
            };
            let mut texts = draft.texts;
            texts.title_vi = format!("[Thử] {}", texts.title_vi);
            texts.title_en = texts.title_en.map(|t| format!("[Test] {t}"));
            let n = NewNotification { kind: draft.kind, texts, action: draft.action, image_url: draft.image_url, dedupe_key: None, email: false };
            emit(c, &uid, &n, now)?;
            Ok(json!({ "email": email }))
        })
        .await?;
    Ok(Json(res))
}

pub async fn admin_cancel(State(state): State<AccountState>, admin: AdminUser, Path(id): Path<String>) -> ApiResult<Json<BroadcastRow>> {
    let now = state.now();
    let row = state
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            let n = tx.execute(
                "UPDATE broadcasts SET status = 'cancelled', cancelled_at = ?1, cancelled_by = ?2 WHERE id = ?3 AND status = 'active'",
                params![now, admin.email, id],
            )?;
            if n == 0 {
                return Err(match load_broadcast(&tx, &id, now)? {
                    Some(_) => ApiError::new(StatusCode::CONFLICT, "Tin này đã được thu hồi"),
                    None => ApiError::not_found("Không tìm thấy tin"),
                });
            }
            log_action(&tx, &admin.email, "broadcast_cancel", Some(&id), None, now)?;
            let row = load_broadcast(&tx, &id, now)?.ok_or_else(|| ApiError::internal("tin vừa thu hồi không đọc lại được"))?;
            tx.commit()?;
            Ok(row)
        })
        .await?;
    Ok(Json(row))
}

// --- Tin "nội dung mới" (N5) -----------------------------------------------------------------------------------------

/// Người tạo của tin tự động khi CMS phát hành bài mới (hiện trong tab Notifications của CMS, thu hồi được như tin khác).
pub const CONTENT_SENDER: &str = "system:content";
/// Tin "nội dung mới" hiện 14 ngày.
const CONTENT_TTL_DAYS: i64 = 14;
/// Tối đa một tin "nội dung mới" (còn hiệu lực) mỗi 24 giờ.
const CONTENT_COOLDOWN_MS: i64 = DAY_MS;

/// Kết quả của [`content_broadcast`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ContentNotice {
    Sent,
    /// Đã có tin "nội dung mới" chưa thu hồi trong 24 giờ qua.
    Cooldown,
    /// Phiên bản này đã báo rồi (phát hành lại cùng bản).
    Duplicate,
    NoUsers,
}

impl ContentNotice {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Sent => "sent",
            Self::Cooldown => "cooldown",
            Self::Duplicate => "duplicate",
            Self::NoUsers => "no_users",
        }
    }
}

/// Mã tin cố định theo phiên bản phát hành → phát hành lại cùng bản không tạo tin thứ hai.
fn content_broadcast_id(version: &str) -> String {
    use sha2::{Digest, Sha256};
    let hash = Sha256::digest(version.as_bytes());
    format!("b_content_{}", hash.iter().take(8).map(|b| format!("{b:02x}")).collect::<String>())
}

/// Tạo **một** tin quản trị chung (loại `update`, mọi người, 14 ngày) báo bài hát / bài học mới; tác vụ định kỳ đẩy push
/// một lần như tin soạn trong CMS. Không nhân bản theo người dùng.
pub fn content_broadcast(c: &mut Connection, version: &str, nc: &super::content::NewContent, now: i64) -> rusqlite::Result<ContentNotice> {
    let id = content_broadcast_id(version);
    let tx = c.transaction()?;
    if broadcast_exists(&tx, &id)? {
        return Ok(ContentNotice::Duplicate);
    }
    let recent: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM broadcasts WHERE created_by = ?1 AND status = 'active' AND created > ?2)",
        params![CONTENT_SENDER, now - CONTENT_COOLDOWN_MS],
        |r| r.get(0),
    )?;
    if recent {
        return Ok(ContentNotice::Cooldown);
    }
    let audience = Audience::default();
    let recipients = count_audience(&tx, &audience, now)?;
    if recipients == 0 {
        return Ok(ContentNotice::NoUsers);
    }
    let (texts, action) = super::events::content_new(nc);
    tx.execute(
        "INSERT INTO broadcasts (id, kind, title_vi, body_vi, title_en, body_en, action, image_url, audience, send_at,
                                 expires_at, status, recipients, created, created_by)
         VALUES (?1, 'update', ?2, ?3, ?4, ?5, ?6, NULL, '{}', ?7, ?8, 'active', ?9, ?7, ?10)",
        params![
            id,
            texts.title_vi,
            texts.body_vi,
            texts.title_en,
            texts.body_en,
            action_json(&action),
            now,
            now + CONTENT_TTL_DAYS * DAY_MS,
            recipients,
            CONTENT_SENDER
        ],
    )?;
    let detail = format!("update · {recipients} người nhận · {} bài hát, {} bài học mới (bản {version})", nc.songs.len(), nc.lessons.len());
    log_action(&tx, CONTENT_SENDER, "broadcast", Some(&id), Some(&detail), now)?;
    tx.commit()?;
    Ok(ContentNotice::Sent)
}

// --- Cài đặt nhắc (N2) -----------------------------------------------------------------------------------------------
//
// Lịch luyện tập + nhắc giữ chuỗi của tài khoản, đồng bộ giữa các máy (máy nào bật "nhắc trên thiết bị này" thì tự hẹn
// giờ — cờ đó chỉ nằm ở máy, không lên đây). Ghi đè cả cục (máy sửa sau thắng), app gửi kèm `updated` của bản nó có.

/// Lịch luyện tập: các thứ trong tuần (0 = Chủ nhật … 6 = Thứ bảy, như `Date.getDay()`) + giờ `HH:MM` (giờ máy).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct PracticePrefs {
    pub days: Vec<u8>,
    pub time: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct StreakPrefs {
    pub on: bool,
    pub time: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Prefs {
    /// null = không đặt lịch luyện tập.
    #[serde(default)]
    pub practice: Option<PracticePrefs>,
    #[serde(default = "default_streak")]
    pub streak: StreakPrefs,
    /// Email khi có bài giao mới / lịch học đổi (tin tài khoản, bảo mật luôn gửi).
    #[serde(default = "yes", rename = "emailClasses")]
    pub email_classes: bool,
}

fn yes() -> bool {
    true
}

fn default_streak() -> StreakPrefs {
    StreakPrefs { on: true, time: "20:00".into() }
}

impl Default for Prefs {
    fn default() -> Self {
        Prefs { practice: None, streak: default_streak(), email_classes: true }
    }
}

fn valid_time(t: &str) -> bool {
    let b = t.as_bytes();
    b.len() == 5
        && b[2] == b':'
        && t[..2].parse::<u8>().is_ok_and(|h| h < 24 && b[0].is_ascii_digit() && b[1].is_ascii_digit())
        && t[3..].parse::<u8>().is_ok_and(|m| m < 60 && b[3].is_ascii_digit() && b[4].is_ascii_digit())
}

impl Prefs {
    fn validated(mut self) -> ApiResult<Self> {
        if let Some(p) = &mut self.practice {
            p.days.sort_unstable();
            p.days.dedup();
            if p.days.is_empty() || p.days.iter().any(|d| *d > 6) {
                return Err(ApiError::bad_request("Lịch luyện tập cần ít nhất một ngày trong tuần (0–6)"));
            }
            if !valid_time(&p.time) {
                return Err(ApiError::bad_request("Giờ luyện tập phải dạng HH:MM"));
            }
        }
        if !valid_time(&self.streak.time) {
            return Err(ApiError::bad_request("Giờ nhắc giữ chuỗi phải dạng HH:MM"));
        }
        Ok(self)
    }
}

fn load_prefs(c: &Connection, uid: &str) -> rusqlite::Result<(Prefs, i64)> {
    let row: Option<(String, i64)> =
        c.query_row("SELECT data, updated FROM notification_prefs WHERE user_id = ?1", [uid], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
    Ok(match row {
        Some((data, updated)) => (serde_json::from_str(&data).unwrap_or_default(), updated),
        None => (Prefs::default(), 0),
    })
}

/// Người này muốn nhận email về lớp học (bài giao mới, lịch học đổi)?
pub fn wants_class_email(c: &Connection, uid: &str) -> rusqlite::Result<bool> {
    Ok(load_prefs(c, uid)?.0.email_classes)
}

/// `GET /api/me/notification-prefs` → `{ prefs, updated }` (`updated` = 0: chưa lưu lần nào, đang là mặc định).
pub async fn get_prefs(State(state): State<AccountState>, user: AuthUser) -> ApiResult<Json<Value>> {
    let (prefs, updated) = state.db.call(move |c| Ok(load_prefs(c, &user.id)?)).await?;
    Ok(Json(json!({ "prefs": prefs, "updated": updated })))
}

/// `PUT /api/me/notification-prefs` `Prefs` → `{ prefs, updated }`.
pub async fn put_prefs(State(state): State<AccountState>, user: AuthUser, body: Bytes) -> ApiResult<Json<Value>> {
    let prefs = parse_json::<Prefs>(&body)?.validated()?;
    let now = state.now();
    let data = serde_json::to_string(&prefs).map_err(ApiError::internal)?;
    state
        .db
        .call(move |c| {
            c.execute(
                "INSERT INTO notification_prefs (user_id, data, updated) VALUES (?1, ?2, ?3)
                 ON CONFLICT (user_id) DO UPDATE SET data = ?2, updated = ?3",
                params![user.id, data, now],
            )?;
            Ok(())
        })
        .await?;
    Ok(Json(json!({ "prefs": prefs, "updated": now })))
}

/// Cài đặt nhắc cho `GET /api/me/export` (null = chưa lưu).
pub fn export_prefs(c: &Connection, uid: &str) -> rusqlite::Result<Option<Value>> {
    let (prefs, updated) = load_prefs(c, uid)?;
    Ok((updated > 0).then(|| json!({ "prefs": prefs, "updated": updated })))
}

// --- Tác vụ định kỳ (N3) ------------------------------------------------------------------------------------------

/// Một lượt: nhắc buổi học sắp bắt đầu, bài giao sắp tới hạn, gói Pro / dùng thử sắp hết / vừa hết; rồi gửi email đang
/// chờ. Mọi tin có `dedupe_key` nên chạy lại không gửi trùng. Test gọi thẳng (kèm `advance_clock`).
pub async fn run_jobs(state: &AccountState) -> ApiResult<()> {
    let now = state.now();
    state
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            super::schedule::remind_soon(&tx, now)?;
            for (uid, class_id, class_name, aid, title, due) in super::classes::due_soon(&tx, now)? {
                emit(&tx, &uid, &super::events::assignment_due(&class_id, &class_name, &aid, title.as_deref(), due), now)?;
            }
            remind_expiry(&tx, now)?;
            remind_learning(&tx, now)?;
            tx.commit()?;
            Ok(())
        })
        .await?;
    send_pending_emails(state).await?;
    send_pending_push(state).await?;
    send_pending_broadcasts(state).await
}

#[derive(Clone)]
struct PushNotice {
    id: String,
    uid: String,
    payload: Value,
}

fn push_payload(id: String, title: String, body: String, title_en: Option<String>, body_en: Option<String>, action: Option<String>) -> Value {
    json!({
        "id": id,
        "title": title,
        "body": body,
        "titleEn": title_en,
        "bodyEn": body_en,
        "action": action.and_then(|s| serde_json::from_str::<Value>(&s).ok()),
    })
}

/// Đẩy những tin cá nhân mới tới các subscription đã đăng ký. Hộp thư vẫn là nguồn chính: lỗi push không xoá tin.
pub async fn send_pending_push(state: &AccountState) -> ApiResult<()> {
    let rows: Vec<PushNotice> = state.db.call(|c| {
        let mut st = c.prepare(
            "SELECT id, user_id, title_vi, body_vi, title_en, body_en, action
             FROM notifications WHERE push_state = 'pending' ORDER BY created LIMIT 50",
        )?;
        let rows = st.query_map([], |r| {
            let id: String = r.get(0)?;
            Ok(PushNotice {
                uid: r.get(1)?,
                payload: push_payload(id.clone(), r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?),
                id,
            })
        })?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }).await?;

    for notice in rows {
        let uid = notice.uid.clone();
        let subs = state.db.call(move |c| Ok(super::push::subscriptions(c, &uid)?)).await?;
        if subs.is_empty() {
            let id = notice.id.clone();
            state.db.call(move |c| { c.execute("UPDATE notifications SET push_state = 'skipped' WHERE id = ?1 AND push_state = 'pending'", [id])?; Ok(()) }).await?;
            continue;
        }
        let mut delivered = false;
        let mut retry = false;
        for sub in &subs {
            match super::push::send(state, sub, &notice.payload).await {
                Ok(()) => delivered = true,
                Err(e) if e.permanent => {
                    let sid = sub.id.clone();
                    state.db.call(move |c| { super::push::delete_subscription(c, &sid)?; Ok(()) }).await?;
                }
                Err(e) => {
                    retry = true;
                    eprintln!("push {} lỗi: {}", notice.id, e.message);
                }
            }
        }
        let status = if delivered { "sent" } else if retry { "pending" } else { "failed" };
        let id = notice.id;
        state.db.call(move |c| { c.execute("UPDATE notifications SET push_state = ?1 WHERE id = ?2 AND push_state = 'pending'", params![status, id])?; Ok(()) }).await?;
    }
    Ok(())
}

/// Đẩy broadcast một lần tới những người khớp đối tượng tại lúc tin được phát.
async fn send_pending_broadcasts(state: &AccountState) -> ApiResult<()> {
    let rows: Vec<(String, String, String, Option<String>, Option<String>, Option<String>, String)> = state.db.call({ let now = state.now(); move |c| {
        let mut st = c.prepare(
            "SELECT id, title_vi, body_vi, title_en, body_en, action, audience
             FROM broadcasts WHERE status = 'active' AND send_at <= ?1 AND expires_at > ?1 AND pushed_at IS NULL ORDER BY send_at LIMIT 10",
        )?;
        let rows = st.query_map([now], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }}).await?;
    for (bid, title, body, title_en, body_en, action, audience_json) in rows {
        let audience: Audience = serde_json::from_str(&audience_json).unwrap_or_default();
        let users: Vec<(String, String)> = state.db.call(|c| {
            let mut st = c.prepare("SELECT id, email FROM users")?;
            let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(rows)
        }).await?;
        let mut retry = false;
        for (uid, email) in users {
            let audience_for_user = audience.clone();
            let uid_for_plan = uid.clone();
            let now_for_plan = state.now();
            let matches = state.db.call(move |c| Ok(audience_for_user.matches(plan_name(c, &uid_for_plan, now_for_plan)?, &email))).await?;
            if !matches { continue; }
            let uid_for_subs = uid.clone();
            let subs = state.db.call(move |c| Ok(super::push::subscriptions(c, &uid_for_subs)?)).await?;
            let payload = push_payload(bid.clone(), title.clone(), body.clone(), title_en.clone(), body_en.clone(), action.clone());
            for sub in &subs {
                match super::push::send(state, sub, &payload).await {
                    Ok(()) => {}
                    Err(e) if e.permanent => { let sid = sub.id.clone(); state.db.call(move |c| { super::push::delete_subscription(c, &sid)?; Ok(()) }).await?; }
                    Err(e) => { retry = true; eprintln!("push broadcast {bid} lỗi: {}", e.message); }
                }
            }
        }
        if !retry {
            let now = state.now();
            state.db.call(move |c| { c.execute("UPDATE broadcasts SET pushed_at = ?1 WHERE id = ?2 AND pushed_at IS NULL", params![now, bid])?; Ok(()) }).await?;
        }
    }
    Ok(())
}

fn week_start(day: i64) -> i64 {
    day - (day + 3).rem_euclid(7) - 7
}

fn progress_doc(blob: Option<Vec<u8>>) -> Option<Value> {
    blob.and_then(|b| super::util::gunzip(&b, super::pieces::UNZIP_LIMIT).ok()).and_then(|b| serde_json::from_slice(&b).ok())
}

/// Nhắc quay lại và tổng kết tuần. Chạy trong cùng transaction với các job khác để dedupe an toàn.
fn remind_learning(c: &Connection, now: i64) -> rusqlite::Result<()> {
    let today = super::classes::vn_day(now);
    let previous_week = week_start(today);
    let mut st = c.prepare("SELECT u.id, p.data FROM users u LEFT JOIN progress p ON p.user_id = u.id")?;
    let users: Vec<(String, Option<Vec<u8>>)> = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
    for (uid, blob) in users {
        let Some(doc) = progress_doc(blob) else { continue };
        if let Some(last) = super::classes::latest_goal_day(&doc) {
            let inactive = today - last;
            if inactive >= 3 { emit(c, &uid, &super::events::return_reminder(3, last), now)?; }
            if inactive >= 7 { emit(c, &uid, &super::events::return_reminder(7, last), now)?; }
        }
        let stats = super::classes::practice_stats(&doc, previous_week, previous_week + 7);
        if stats.active_days > 0 {
            emit(c, &uid, &super::events::weekly_student_summary(stats.minutes, stats.active_days, stats.goal_days, stats.lessons_done, previous_week), now)?;
        }
    }

    // Tổng hợp giáo viên theo lớp đang mở; không đưa tên, email hay raw progress của học trò vào tin.
    #[derive(Default)]
    struct TeacherRollup { classes: HashSet<String>, students: HashSet<String>, active: HashSet<String>, minutes: i64 }
    let mut rollups: HashMap<String, TeacherRollup> = HashMap::new();
    let mut st = c.prepare(
        "SELECT c.owner_id, c.id, m.user_id, p.data FROM classes c
         LEFT JOIN class_members m ON m.class_id = c.id
         LEFT JOIN progress p ON p.user_id = m.user_id
         WHERE c.archived = 0",
    )?;
    let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?, r.get::<_, Option<Vec<u8>>>(3)?)))?;
    for row in rows {
        let (owner, class_id, student, blob) = row?;
        let roll = rollups.entry(owner).or_default();
        roll.classes.insert(class_id);
        if let Some(student) = student {
            roll.students.insert(student.clone());
            if let Some(doc) = progress_doc(blob) {
                let stats = super::classes::practice_stats(&doc, previous_week, previous_week + 7);
                roll.minutes += stats.minutes;
                if stats.active_days > 0 { roll.active.insert(student); }
            }
        }
    }
    for (uid, roll) in rollups {
        emit(c, &uid, &super::events::weekly_teacher_summary(roll.classes.len() as i64, roll.students.len() as i64, roll.active.len() as i64, roll.minutes, previous_week), now)?;
    }
    Ok(())
}

/// Gói có hạn còn ≤ 3 ngày (báo ở mốc 3 ngày và 1 ngày) hoặc vừa hết trong 24 giờ qua.
fn remind_expiry(c: &Connection, now: i64) -> rusqlite::Result<()> {
    let mut st = c.prepare(
        "SELECT user_id, plan, expires FROM entitlements
         WHERE plan IN ('pro', 'trial') AND expires IS NOT NULL AND expires > ?1 AND expires <= ?2",
    )?;
    let rows: Vec<(String, String, i64)> =
        st.query_map(params![now - DAY_MS, now + 3 * DAY_MS], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<Result<_, _>>()?;
    for (uid, plan, expires) in rows {
        let left = expires - now;
        let days = if left <= 0 { 0 } else if left <= DAY_MS { 1 } else { 3 };
        let n = super::events::plan_expiry(&plan, if days == 3 { (left + DAY_MS - 1) / DAY_MS } else { days }, expires);
        // Khóa chống trùng theo mốc (3 / 1 / 0), theo đúng hạn cụ thể của entitlement.
        // Cả ba mốc đều gửi email; người dùng có thể tắt email lớp học nhưng thư gói / tài khoản vẫn quan trọng.
        let n = NewNotification { dedupe_key: Some(format!("expiry:{days}:{expires}")), email: true, ..n };
        emit(c, &uid, &n, now)?;
    }
    Ok(())
}

/// Gửi email của các tin có `email_state = 'pending'` (50 thư mỗi lượt). Chưa cấu hình Resend / SMTP → `skipped`.
pub async fn send_pending_emails(state: &AccountState) -> ApiResult<()> {
    let rows: Vec<(String, String, Texts)> = state
        .db
        .call(|c| {
            let mut st = c.prepare(
                "SELECT n.id, u.email, n.title_vi, n.body_vi, n.title_en, n.body_en FROM notifications n JOIN users u ON u.id = n.user_id
                 WHERE n.email_state = 'pending' ORDER BY n.created LIMIT 50",
            )?;
            let rows = st
                .query_map([], |r| {
                    Ok((r.get(0)?, r.get(1)?, Texts { title_vi: r.get(2)?, body_vi: r.get(3)?, title_en: r.get(4)?, body_en: r.get(5)? }))
                })?
                .collect::<Result<_, _>>()?;
            Ok(rows)
        })
        .await?;
    for (id, to, t) in rows {
        let state_ = if !state.mailer.delivers() {
            "skipped"
        } else {
            let mail = super::mail_templates::notice(&t.title_vi, &t.body_vi, t.title_en.as_deref(), t.body_en.as_deref(), &state.cfg.public_url);
            match state.mailer.send_mail(&to, &mail).await {
                Ok(()) => "sent",
                Err(e) => {
                    eprintln!("gửi email thông báo {id} lỗi: {e}");
                    "failed"
                }
            }
        };
        state.db.call(move |c| Ok(c.execute("UPDATE notifications SET email_state = ?1 WHERE id = ?2", params![state_, id])?)).await?;
    }
    Ok(())
}

/// Chạy [`run_jobs`] mỗi phút.
pub fn spawn_jobs(state: AccountState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(60));
        loop {
            tick.tick().await;
            if let Err(e) = run_jobs(&state).await {
                eprintln!("tác vụ thông báo lỗi: {}", e.message());
            }
        }
    });
}

// --- Mốc chuỗi ngày --------------------------------------------------------------------------------------------------

/// Chuỗi ngày (đạt mục tiêu liên tiếp) được chúc mừng trong hộp thư.
pub const STREAK_MILESTONES: [i64; 4] = [7, 30, 100, 365];

/// Sau khi lưu tiến độ: hôm nay đạt mục tiêu và chuỗi vừa chạm một mốc → tin chúc mừng (mỗi chuỗi một lần mỗi mốc:
/// `dedupe_key` gồm ngày bắt đầu chuỗi). `streak` / `today_met` tính bằng `classes::current_streak`.
pub fn streak_milestone(c: &Connection, uid: &str, streak: i64, start_day: &str, now: i64) -> rusqlite::Result<bool> {
    if !STREAK_MILESTONES.contains(&streak) {
        return Ok(false);
    }
    let n = NewNotification {
        kind: "streak_milestone".into(),
        texts: Texts {
            title_vi: format!("🔥 Chuỗi {streak} ngày liên tiếp!"),
            body_vi: format!("Bạn đã tập đủ mục tiêu mỗi ngày suốt {streak} ngày liền. Giữ nhịp này nhé!"),
            title_en: Some(format!("🔥 {streak}-day streak!")),
            body_en: Some(format!("You've hit your daily goal {streak} days in a row. Keep the rhythm going!")),
        },
        action: None,
        image_url: None,
        dedupe_key: Some(format!("streak:{streak}:{start_day}")),
        email: false,
    };
    emit(c, uid, &n, now)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefs_validation() {
        let ok = |j: &str| serde_json::from_str::<Prefs>(j).map_err(|_| ()).and_then(|p| p.validated().map_err(|_| ()));
        let p = ok(r#"{"practice":{"days":[5,1,3,1],"time":"19:30"},"streak":{"on":false,"time":"21:05"}}"#).unwrap();
        assert_eq!(p.practice.unwrap().days, vec![1, 3, 5]);
        assert_eq!(ok("{}").unwrap(), Prefs::default());
        for bad in [
            r#"{"practice":{"days":[],"time":"19:30"}}"#,
            r#"{"practice":{"days":[7],"time":"19:30"}}"#,
            r#"{"practice":{"days":[1],"time":"24:00"}}"#,
            r#"{"practice":{"days":[1],"time":"7:30"}}"#,
            r#"{"streak":{"on":true,"time":"20:60"}}"#,
            r#"{"streak":{"on":true,"time":"+1:00"}}"#,
        ] {
            assert!(ok(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn audience_matching() {
        let all = Audience::default();
        assert!(all.matches("free", "a@x.vn"));
        let pro = Audience { plans: vec!["pro".into(), "trial".into()], emails: vec![] };
        assert!(pro.matches("trial", "a@x.vn"));
        assert!(!pro.matches("free", "a@x.vn"));
        let both = Audience { plans: vec!["free".into()], emails: vec!["a@x.vn".into()] };
        assert!(both.matches("free", "a@x.vn"));
        assert!(!both.matches("free", "b@x.vn"));
        assert!(!both.matches("pro", "a@x.vn"));
    }

    #[test]
    fn audience_normalization() {
        let a = Audience { plans: vec!["free".into(), "trial".into(), "pro".into(), "pro".into()], emails: vec![" A@X.vn ".into(), "a@x.vn".into()] }
            .normalized()
            .unwrap();
        assert!(a.plans.is_empty(), "đủ 3 gói = mọi người");
        assert_eq!(a.emails, vec!["a@x.vn"]);
        assert!(Audience { plans: vec!["vip".into()], emails: vec![] }.normalized().is_err());
        assert!(Audience { plans: vec![], emails: vec!["khong-phai-email".into()] }.normalized().is_err());
    }

    #[test]
    fn action_json_shape_and_validation() {
        let a: Action = serde_json::from_str(r#"{"kind":"upgrade","promoCode":"TET"}"#).unwrap();
        assert_eq!(a, Action::Upgrade { promo_code: Some("TET".into()) });
        assert_eq!(serde_json::to_string(&Action::Classes).unwrap(), r#"{"kind":"classes"}"#);
        assert_eq!(serde_json::to_string(&Action::Lesson { id: "solo.c1".into() }).unwrap(), r#"{"kind":"lesson","id":"solo.c1"}"#);
        assert!(Action::Url { url: "http://x.vn".into() }.validate().is_err());
        assert!(Action::Url { url: "https://x.vn/a".into() }.validate().is_ok());
        assert!(Action::Song { id: "bad id".into() }.validate().is_err());
    }

    #[test]
    fn texts_fall_back_to_vietnamese() {
        let t = Texts { title_vi: "Chào".into(), body_vi: "Nội dung".into(), title_en: None, body_en: None };
        assert_eq!(t.pick(true), ("Chào", "Nội dung"));
        let t = Texts { title_en: Some("Hi".into()), ..t };
        assert_eq!(t.pick(true), ("Hi", "Nội dung"));
        assert_eq!(t.pick(false), ("Chào", "Nội dung"));
    }
}
