//! Lịch học của lớp (bước N3 của "Kế hoạch: thông báo"): giáo viên đặt buổi học một lần hoặc lặp hằng tuần, cho nghỉ
//! từng buổi; học trò thấy lịch, được nhắc trước giờ học (máy chủ: tin trong hộp thư ~60 phút trước; app: thông báo
//! của máy theo `/api/me/schedule`).
//!
//! | | |
//! |---|---|
//! | `GET /api/classes/{id}/sessions` | `{ sessions: Session[] }` (giáo viên hoặc học trò) |
//! | `POST /api/classes/{id}/sessions` `SessionBody` | 201 `Session` (chỉ giáo viên); quá [`MAX_SESSIONS`] lịch → 409 |
//! | `PUT /api/classes/{id}/sessions/{sid}` `SessionBody` | `Session` (chỉ giáo viên; thay cả lịch) |
//! | `DELETE /api/classes/{id}/sessions/{sid}?at=` | 204 — có `at` (giờ bắt đầu một buổi sắp tới): nghỉ buổi đó; không có: bỏ cả lịch |
//! | `GET /api/me/schedule?from=&to=` | `{ occurrences: Occurrence[] }` — các buổi trong [from, to) (mặc định 14 ngày tới, tối đa 62 ngày) của mọi lớp đang mở mình dạy / học |
//!
//! `SessionBody = { startsAt, durationMin, title?, note?, weekly?, until? }` (ms; `until` chỉ khi `weekly`, ≤ 1 năm sau
//! buổi đầu). `Session = SessionBody & { id, skipped: number[] }`. `Occurrence = { classId, className, sessionId,
//! startsAt, durationMin, title, note, role: 'teacher' | 'student' }`.
//!
//! Lặp hằng tuần = cộng đúng 7 × 24 giờ (giờ Việt Nam không đổi mùa; nơi có giờ mùa hè lệch 1 giờ quanh lúc đổi giờ).
//! Thêm / sửa / bỏ lịch, nghỉ buổi → tin cho học trò (email theo cài đặt "email lớp học" của từng người).

use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::AccountState;
use super::auth::{AuthUser, parse_json};
use super::classes::{access, check_id, class_head, clean_opt, new_id, notify_members, owner_only};
use super::error::{ApiError, ApiResult};
use super::events;
use super::notify::{emit, wants_class_email};

/// Số lịch tối đa của một lớp.
pub const MAX_SESSIONS: i64 = 50;
const WEEK_MS: i64 = 7 * 86_400_000;
const DAY_MS: i64 = 86_400_000;
const MAX_SKIPPED: usize = 200;
/// Khoảng xem tối đa của `/api/me/schedule`.
const MAX_RANGE_MS: i64 = 62 * DAY_MS;
/// Nhắc trong hộp thư trước giờ học.
pub const SOON_MS: i64 = 60 * 60_000;
/// Học trò vào phòng học trực tiếp bằng mã lớp được sớm chừng này trước giờ học.
pub const EARLY_MS: i64 = 10 * 60_000;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub starts_at: i64,
    pub duration_min: i64,
    pub title: Option<String>,
    pub note: Option<String>,
    pub weekly: bool,
    pub until: Option<i64>,
    pub skipped: Vec<i64>,
}

impl Session {
    /// Giờ bắt đầu các buổi trong [from, to), trừ buổi nghỉ.
    pub fn occurrences(&self, from: i64, to: i64) -> Vec<i64> {
        if !self.weekly {
            return if self.starts_at >= from && self.starts_at < to && !self.skipped.contains(&self.starts_at) { vec![self.starts_at] } else { vec![] };
        }
        let mut k = if from > self.starts_at { (from - self.starts_at + WEEK_MS - 1) / WEEK_MS } else { 0 };
        let mut out = Vec::new();
        loop {
            let t = self.starts_at + k * WEEK_MS;
            if t >= to || self.until.is_some_and(|u| t > u) {
                break;
            }
            if !self.skipped.contains(&t) {
                out.push(t);
            }
            k += 1;
        }
        out
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionBody {
    starts_at: i64,
    duration_min: i64,
    title: Option<String>,
    note: Option<String>,
    #[serde(default)]
    weekly: bool,
    until: Option<i64>,
}

/// (startsAt, durationMin, title, note, weekly, until) đã kiểm tra.
type SessionDef = (i64, i64, Option<String>, Option<String>, bool, Option<i64>);

impl SessionBody {
    fn validated(self) -> ApiResult<SessionDef> {
        if self.starts_at <= 0 {
            return Err(ApiError::bad_request("Giờ học không hợp lệ"));
        }
        if !(10..=480).contains(&self.duration_min) {
            return Err(ApiError::bad_request("Buổi học dài 10 – 480 phút"));
        }
        let title = clean_opt(self.title, 80, "Tên buổi học")?;
        let note = clean_opt(self.note, 500, "Ghi chú")?;
        let until = if self.weekly { self.until } else { None };
        if let Some(u) = until
            && (u < self.starts_at || u > self.starts_at + 366 * DAY_MS)
        {
            return Err(ApiError::bad_request("Lặp hằng tuần tới ngày sau buổi đầu, tối đa một năm"));
        }
        Ok((self.starts_at, self.duration_min, title, note, self.weekly, until))
    }
}

fn session_from_row(r: &rusqlite::Row) -> rusqlite::Result<Session> {
    let skipped: String = r.get(7)?;
    Ok(Session {
        id: r.get(0)?,
        starts_at: r.get(1)?,
        duration_min: r.get(2)?,
        title: r.get(3)?,
        note: r.get(4)?,
        weekly: r.get(5)?,
        until: r.get(6)?,
        skipped: serde_json::from_str(&skipped).unwrap_or_default(),
    })
}

const COLS: &str = "id, starts_at, duration_min, title, note, weekly, until, skipped";

fn sessions_of(c: &Connection, class_id: &str) -> rusqlite::Result<Vec<Session>> {
    let mut st = c.prepare(&format!("SELECT {COLS} FROM class_sessions WHERE class_id = ?1 ORDER BY starts_at, id"))?;
    st.query_map([class_id], session_from_row)?.collect()
}

fn load(c: &Connection, class_id: &str, sid: &str) -> ApiResult<Session> {
    c.query_row(&format!("SELECT {COLS} FROM class_sessions WHERE id = ?1 AND class_id = ?2"), params![sid, class_id], session_from_row)
        .optional()?
        .ok_or_else(|| ApiError::not_found("Không tìm thấy lịch học"))
}

/// Lớp đang trong giờ học (tính cả [`EARLY_MS`] trước giờ bắt đầu): giờ kết thúc (ms) của buổi đang diễn ra — nhiều
/// buổi chồng nhau thì lấy buổi kết thúc muộn nhất; không có → None.
pub(crate) fn session_now(c: &Connection, class_id: &str, now: i64) -> rusqlite::Result<Option<i64>> {
    let mut ends: Option<i64> = None;
    for s in sessions_of(c, class_id)? {
        let dur = s.duration_min * 60_000;
        // Buổi bắt đầu trong (now − dur, now + EARLY_MS] đang diễn ra hoặc sắp bắt đầu.
        for start in s.occurrences(now - dur + 1, now + EARLY_MS + 1) {
            ends = Some(ends.map_or(start + dur, |e| e.max(start + dur)));
        }
    }
    Ok(ends)
}

/// Lịch còn buổi nào từ `now` trở đi không.
fn has_future(s: &Session, now: i64) -> bool {
    // Lặp mãi: luôn còn (không liệt kê tới vô cực). Còn lại: xét tới buổi cuối cùng.
    let last = match (s.weekly, s.until) {
        (true, None) => return true,
        (true, Some(u)) => u,
        (false, _) => s.starts_at,
    };
    !s.occurrences(now, last.max(now) + 1).is_empty()
}

pub async fn list(State(state): State<AccountState>, user: AuthUser, Path(id): Path<String>) -> ApiResult<Response> {
    check_id(&id)?;
    let list = state
        .db
        .call(move |c| {
            access(c, &id, &user.id)?;
            Ok(sessions_of(c, &id)?)
        })
        .await?;
    Ok(Json(json!({ "sessions": list })).into_response())
}

pub async fn create(State(state): State<AccountState>, user: AuthUser, Path(id): Path<String>, body: Bytes) -> ApiResult<Response> {
    check_id(&id)?;
    let (starts_at, duration_min, title, note, weekly, until) = parse_json::<SessionBody>(&body)?.validated()?;
    let now = state.now();
    let s = state
        .db
        .call(move |c| {
            let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            owner_only(&tx, &id, &user.id)?;
            let n: i64 = tx.query_row("SELECT COUNT(*) FROM class_sessions WHERE class_id = ?1", [&id], |r| r.get(0))?;
            if n >= MAX_SESSIONS {
                return Err(ApiError::new(StatusCode::CONFLICT, format!("Mỗi lớp tối đa {MAX_SESSIONS} lịch học, hãy bỏ bớt lịch cũ")));
            }
            let sid = new_id("ses");
            tx.execute(
                "INSERT INTO class_sessions (id, class_id, starts_at, duration_min, title, note, weekly, until, skipped, created, updated)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, '[]', ?9, ?9)",
                params![sid, id, starts_at, duration_min, title, note, weekly, until, now],
            )?;
            let s = load(&tx, &id, &sid)?;
            if has_future(&s, now) {
                let (class_name, _, _) = class_head(&tx, &id)?;
                notify_members(&tx, &id, now, |c, uid| {
                    let email = wants_class_email(c, uid)?;
                    Ok(events::session_set(&id, &class_name, s.title.as_deref(), s.starts_at, s.duration_min, s.weekly, s.until, false, email))
                })?;
            }
            tx.commit()?;
            Ok(s)
        })
        .await?;
    Ok((StatusCode::CREATED, Json(s)).into_response())
}

pub async fn update(State(state): State<AccountState>, user: AuthUser, Path((id, sid)): Path<(String, String)>, body: Bytes) -> ApiResult<Response> {
    check_id(&id)?;
    let (starts_at, duration_min, title, note, weekly, until) = parse_json::<SessionBody>(&body)?.validated()?;
    let now = state.now();
    let s = state
        .db
        .call(move |c| {
            let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            owner_only(&tx, &id, &user.id)?;
            let old = load(&tx, &id, &sid)?;
            // Đổi giờ bắt đầu / lặp thì danh sách buổi nghỉ cũ không còn khớp → bỏ.
            let skipped = if old.starts_at == starts_at && old.weekly == weekly { serde_json::to_string(&old.skipped).unwrap_or_else(|_| "[]".into()) } else { "[]".into() };
            tx.execute(
                "UPDATE class_sessions SET starts_at = ?1, duration_min = ?2, title = ?3, note = ?4, weekly = ?5, until = ?6, skipped = ?7, updated = ?8
                 WHERE id = ?9 AND class_id = ?10",
                params![starts_at, duration_min, title, note, weekly, until, skipped, now, sid, id],
            )?;
            let s = load(&tx, &id, &sid)?;
            let time_changed = (old.starts_at, old.duration_min, old.weekly, old.until) != (s.starts_at, s.duration_min, s.weekly, s.until);
            if time_changed && (has_future(&s, now) || has_future(&old, now)) {
                let (class_name, _, _) = class_head(&tx, &id)?;
                notify_members(&tx, &id, now, |c, uid| {
                    let email = wants_class_email(c, uid)?;
                    Ok(events::session_set(&id, &class_name, s.title.as_deref(), s.starts_at, s.duration_min, s.weekly, s.until, true, email))
                })?;
            }
            tx.commit()?;
            Ok(s)
        })
        .await?;
    Ok(Json(s).into_response())
}

#[derive(Deserialize)]
pub struct DeleteQuery {
    at: Option<i64>,
}

pub async fn remove(
    State(state): State<AccountState>,
    user: AuthUser,
    Path((id, sid)): Path<(String, String)>,
    Query(q): Query<DeleteQuery>,
) -> ApiResult<Response> {
    check_id(&id)?;
    let now = state.now();
    state
        .db
        .call(move |c| {
            let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            owner_only(&tx, &id, &user.id)?;
            let s = load(&tx, &id, &sid)?;
            let (class_name, _, _) = class_head(&tx, &id)?;
            match q.at {
                Some(at) => {
                    if at < now || s.occurrences(at, at + 1).is_empty() {
                        return Err(ApiError::bad_request("Không có buổi học sắp tới nào vào giờ này"));
                    }
                    let mut skipped = s.skipped.clone();
                    skipped.retain(|t| *t >= now);
                    skipped.push(at);
                    skipped.truncate(MAX_SKIPPED);
                    let json = serde_json::to_string(&skipped).map_err(ApiError::internal)?;
                    tx.execute("UPDATE class_sessions SET skipped = ?1, updated = ?2 WHERE id = ?3", params![json, now, sid])?;
                    notify_members(&tx, &id, now, |c, uid| Ok(events::session_skipped(&id, &class_name, at, wants_class_email(c, uid)?)))?;
                }
                None => {
                    tx.execute("DELETE FROM class_sessions WHERE id = ?1", [&sid])?;
                    if has_future(&s, now) {
                        notify_members(&tx, &id, now, |c, uid| {
                            Ok(events::session_removed(&id, &class_name, s.starts_at, s.weekly, wants_class_email(c, uid)?))
                        })?;
                    }
                }
            }
            tx.commit()?;
            Ok(())
        })
        .await?;
    Ok(StatusCode::NO_CONTENT.into_response())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Occurrence {
    pub class_id: String,
    pub class_name: String,
    pub session_id: String,
    pub starts_at: i64,
    pub duration_min: i64,
    pub title: Option<String>,
    pub note: Option<String>,
    pub role: &'static str,
}

/// Lịch của mọi lớp đang mở mà `uid` dạy hoặc học → (lớp, tên lớp, vai trò, lịch).
fn my_sessions(c: &Connection, uid: &str) -> rusqlite::Result<Vec<(String, String, &'static str, Session)>> {
    let mut st = c.prepare(
        "SELECT c.id, c.name, CASE WHEN c.owner_id = ?1 THEN 1 ELSE 0 END, s.id, s.starts_at, s.duration_min, s.title, s.note, s.weekly, s.until, s.skipped
         FROM class_sessions s JOIN classes c ON c.id = s.class_id
         WHERE c.archived = 0 AND (c.owner_id = ?1 OR EXISTS (SELECT 1 FROM class_members m WHERE m.class_id = c.id AND m.user_id = ?1))",
    )?;
    st.query_map([uid], |r| {
        let skipped: String = r.get(10)?;
        Ok((
            r.get(0)?,
            r.get(1)?,
            if r.get::<_, i64>(2)? == 1 { "teacher" } else { "student" },
            Session {
                id: r.get(3)?,
                starts_at: r.get(4)?,
                duration_min: r.get(5)?,
                title: r.get(6)?,
                note: r.get(7)?,
                weekly: r.get(8)?,
                until: r.get(9)?,
                skipped: serde_json::from_str(&skipped).unwrap_or_default(),
            },
        ))
    })?
    .collect()
}

#[derive(Deserialize)]
pub struct RangeQuery {
    from: Option<i64>,
    to: Option<i64>,
}

pub async fn my_schedule(State(state): State<AccountState>, user: AuthUser, Query(q): Query<RangeQuery>) -> ApiResult<Response> {
    let now = state.now();
    let from = q.from.unwrap_or(now);
    let to = q.to.unwrap_or(from + 14 * DAY_MS);
    if to <= from || to - from > MAX_RANGE_MS {
        return Err(ApiError::bad_request("Khoảng thời gian tối đa 62 ngày"));
    }
    let list = state
        .db
        .call(move |c| {
            let mut out: Vec<Occurrence> = Vec::new();
            for (class_id, class_name, role, s) in my_sessions(c, &user.id)? {
                for at in s.occurrences(from, to) {
                    out.push(Occurrence {
                        class_id: class_id.clone(),
                        class_name: class_name.clone(),
                        session_id: s.id.clone(),
                        starts_at: at,
                        duration_min: s.duration_min,
                        title: s.title.clone(),
                        note: s.note.clone(),
                        role,
                    });
                }
            }
            out.sort_by(|a, b| a.starts_at.cmp(&b.starts_at).then_with(|| a.class_id.cmp(&b.class_id)));
            Ok(out)
        })
        .await?;
    Ok(Json(json!({ "occurrences": list })).into_response())
}

/// Tác vụ định kỳ: buổi học bắt đầu trong (now, now + [`SOON_MS`]] → tin "sắp tới giờ học" cho học trò và giáo viên
/// (mỗi buổi một lần).
pub(crate) fn remind_soon(c: &Connection, now: i64) -> rusqlite::Result<()> {
    let mut st = c.prepare(&format!(
        "SELECT c.id, c.name, c.owner_id, {} FROM class_sessions s JOIN classes c ON c.id = s.class_id WHERE c.archived = 0",
        COLS.split(", ").map(|k| format!("s.{k}")).collect::<Vec<_>>().join(", ")
    ))?;
    let rows: Vec<(String, String, String, Session)> = st
        .query_map([], |r| {
            let skipped: String = r.get(10)?;
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                Session {
                    id: r.get(3)?,
                    starts_at: r.get(4)?,
                    duration_min: r.get(5)?,
                    title: r.get(6)?,
                    note: r.get(7)?,
                    weekly: r.get(8)?,
                    until: r.get(9)?,
                    skipped: serde_json::from_str(&skipped).unwrap_or_default(),
                },
            ))
        })?
        .collect::<rusqlite::Result<_>>()?;
    for (class_id, class_name, owner, s) in rows {
        for at in s.occurrences(now + 1, now + SOON_MS + 1) {
            let n = events::session_soon(&class_id, &class_name, &s.id, at, s.title.as_deref());
            emit(c, &owner, &n, now)?;
            notify_members(c, &class_id, now, |_, _| Ok(events::session_soon(&class_id, &class_name, &s.id, at, s.title.as_deref())))?;
        }
    }
    Ok(())
}

/// Dữ liệu cho `GET /api/me/export`: lịch các lớp mình dạy / học.
pub fn export_data(c: &Connection, uid: &str) -> rusqlite::Result<Vec<serde_json::Value>> {
    Ok(my_sessions(c, uid)?
        .into_iter()
        .map(|(class_id, class_name, role, s)| json!({ "classId": class_id, "className": class_name, "role": role, "session": s }))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(starts_at: i64, weekly: bool, until: Option<i64>, skipped: Vec<i64>) -> Session {
        Session { id: "x".into(), starts_at, duration_min: 60, title: None, note: None, weekly, until, skipped }
    }

    #[test]
    fn occurrences_one_off_and_weekly() {
        let t0 = 1_000 * WEEK_MS;
        assert_eq!(s(t0, false, None, vec![]).occurrences(t0, t0 + 1), vec![t0]);
        assert!(s(t0, false, None, vec![]).occurrences(t0 + 1, t0 + WEEK_MS).is_empty());
        let w = s(t0, true, Some(t0 + 3 * WEEK_MS), vec![t0 + WEEK_MS]);
        assert_eq!(w.occurrences(t0 - 5, t0 + 10 * WEEK_MS), vec![t0, t0 + 2 * WEEK_MS, t0 + 3 * WEEK_MS]);
        // Bắt đầu giữa chừng: buổi kế tiếp sau `from`.
        assert_eq!(w.occurrences(t0 + 2 * WEEK_MS - 1, t0 + 2 * WEEK_MS + 1), vec![t0 + 2 * WEEK_MS]);
        let forever = s(t0, true, None, vec![]);
        assert_eq!(forever.occurrences(t0 + 100 * WEEK_MS, t0 + 102 * WEEK_MS).len(), 2);
        assert!(has_future(&forever, t0 + 1000 * WEEK_MS));
        assert!(!has_future(&w, t0 + 4 * WEEK_MS));
    }
}
