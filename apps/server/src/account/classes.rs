//! Lớp học: giáo viên mở lớp, học trò vào lớp bằng mã 6 ký tự, giáo viên giao bài và xem tóm tắt tiến độ của học trò.
//!
//! | | |
//! |---|---|
//! | `POST /api/classes` `{name}` | 201 `ClassInfo`; chỉ Pro / dùng thử khi áp gói → Free 403 `code: "pro_required"`; quá [`MAX_CLASSES`] lớp đang mở → 409 |
//! | `GET /api/classes` | `{ teaching: ClassInfo[], joined: JoinedClass[] }` |
//! | `PATCH /api/classes/{id}` `{name?, archived?}` | `ClassInfo` (chỉ giáo viên) |
//! | `DELETE /api/classes/{id}` | 204 (chỉ giáo viên; xoá cả học trò, bài giao) |
//! | `POST /api/classes/{id}/code` | `ClassInfo` với mã mới (mã cũ hết dùng được) |
//! | `POST /api/classes/join` `{code}` | `JoinedClass` (mọi gói; vào lại lần nữa không sao); mã sai / lớp đã lưu trữ → 404; đủ [`MAX_MEMBERS`] → 409. Đang trong giờ học theo lịch → có `sessionEnds`, app vào thẳng phòng học trực tiếp |
//! | `DELETE /api/classes/{id}/membership` | 204 (học trò rời lớp) |
//! | `GET /api/classes/{id}/members` | `{ members: MemberSummary[] }` (chỉ giáo viên) |
//! | `DELETE /api/classes/{id}/members/{userId}` | 204 (chỉ giáo viên) |
//! | `GET /api/classes/{id}/assignments` | `{ assignments: Assignment[] }` (giáo viên hoặc học trò) |
//! | `POST /api/classes/{id}/assignments` `{target, title?, note?, due?}` | 201 `Assignment` (chỉ giáo viên) |
//! | `DELETE /api/classes/{id}/assignments/{aid}` | 204 (chỉ giáo viên) |
//! | `GET /api/me/assignments` | `{ assignments: (Assignment & { classId, className })[] }` — bài giao của các lớp đang mở mình đã vào, mới trước |
//!
//! `ClassInfo = { id, name, code, created, archived, members }`, `JoinedClass = { id, name, teacher: { name }, joined,
//! archived, sessionEnds? }` (`sessionEnds`: giờ kết thúc buổi học đang diễn ra, tính cả 10 phút vào sớm), `Assignment = { id, target, title, note, due, created }` (`due`, `title`, `note` có thể null).
//!
//! Quyền: người không ở trong lớp nhận 404 (không lộ lớp có tồn tại); học trò làm việc của giáo viên → 403.
//! Gói: chỉ **tạo lớp** cần Pro / dùng thử (khi [`super::license::enforced`]); hết Pro thì lớp cũ vẫn dùng bình thường.
//! Vào lớp mở cho mọi tài khoản (kể cả Free).
//!
//! Riêng tư: giáo viên chỉ thấy **tóm tắt** tiến độ của học trò (tính từ tài liệu `/api/progress`), không bao giờ thấy
//! tài liệu gốc; tên học trò = tên hiển thị, chưa đặt tên thì phần trước `@` của email (không lộ cả email).
//! Tóm tắt: `lastActive` (ngày gần nhất có tập), `minutes7d` (phút tập 7 ngày gần nhất tính cả hôm nay, giờ VN),
//! `streak` (chuỗi ngày đạt mục tiêu như `Trainer.today()` của web: ≥ 10 phút hoặc xong buổi tập), `lessonsDone`,
//! và mỗi bài giao `{ done, best }`: xong khi `lessons[target]` có, hoặc `best[target].accuracy ≥ 0.8`.

use std::collections::BTreeMap;
use std::time::Duration;

use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use super::AccountState;
use super::auth::{AuthUser, parse_json};
use super::events;
use super::error::{ApiError, ApiResult};
use super::license::require_pro;
use super::limit::Rate;
use super::pieces::UNZIP_LIMIT;
use super::quota::{DAY_MS, TZ_OFFSET_MS, civil_from_days};
use super::util::{gunzip, random_bytes};

/// Số lớp đang mở (chưa lưu trữ) tối đa của một giáo viên.
pub const MAX_CLASSES: i64 = 10;
/// Số học trò tối đa của một lớp.
pub const MAX_MEMBERS: i64 = 60;
/// Số bài giao tối đa của một lớp.
pub const MAX_ASSIGNMENTS: i64 = 200;
const MAX_NAME_CHARS: usize = 80;
const MAX_TITLE_CHARS: usize = 120;
const MAX_NOTE_CHARS: usize = 1000;
const MAX_TARGET_LEN: usize = 120;
/// Chữ cái của mã lớp: chữ hoa và số, bỏ 0 / O / 1 / I cho khỏi nhầm (32 ký tự → chia đều một byte).
const CODE_ALPHABET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LEN: usize = 6;
/// Thử mã vào lớp, theo tài khoản (chặn dò mã).
const JOIN_RATE: Rate = Rate::new(20, Duration::from_secs(30));
/// Mục tiêu một ngày (như `DAILY_GOAL_MS` của web).
const DAILY_GOAL_MS: f64 = 10.0 * 60_000.0;
/// Độ chính xác coi là xong một bước (như `PASS_ACCURACY` của web).
const PASS_ACCURACY: f64 = 0.8;

// --- Kiểu trả về ------------------------------------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClassInfo {
    id: String,
    name: String,
    code: String,
    created: i64,
    archived: bool,
    /// Số học trò.
    members: i64,
}

#[derive(Serialize)]
struct Teacher {
    name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JoinedClass {
    id: String,
    name: String,
    teacher: Teacher,
    joined: i64,
    archived: bool,
    /// Đang trong giờ học theo lịch (kể cả sớm [`super::schedule::EARLY_MS`]): giờ kết thúc buổi (ms). Nhập mã lớp lúc
    /// này → app vào thẳng phòng học trực tiếp.
    #[serde(skip_serializing_if = "Option::is_none")]
    session_ends: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Assignment {
    id: String,
    target: String,
    title: Option<String>,
    note: Option<String>,
    due: Option<i64>,
    created: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MyAssignment {
    #[serde(flatten)]
    assignment: Assignment,
    class_id: String,
    class_name: String,
}

#[derive(Serialize, Debug, PartialEq)]
struct AssignmentStatus {
    done: bool,
    /// Độ chính xác tốt nhất (0..1), chưa chơi → null.
    best: Option<f64>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Summary {
    /// Ngày gần nhất có tập (`YYYY-MM-DD`), chưa tập → null.
    last_active: Option<String>,
    minutes7d: i64,
    streak: i64,
    lessons_done: i64,
    assignments: BTreeMap<String, AssignmentStatus>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MemberSummary {
    user_id: String,
    name: String,
    joined: i64,
    #[serde(flatten)]
    summary: Summary,
}

// --- Tiện ích ---------------------------------------------------------------------------------------------------------

pub(crate) fn not_found() -> ApiError {
    ApiError::not_found("Không tìm thấy lớp (hoặc bạn không ở trong lớp này)")
}

fn code_not_found() -> ApiError {
    ApiError::not_found("Không tìm thấy lớp với mã này")
}

/// Id trong đường dẫn: chỉ chữ / số / `_` (id do máy chủ sinh); sai dạng → 404 như không có.
pub(crate) fn check_id(id: &str) -> ApiResult<()> {
    if id.is_empty() || id.len() > 64 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
        return Err(not_found());
    }
    Ok(())
}

pub(crate) fn new_id(prefix: &str) -> String {
    format!("{prefix}_{}", uuid::Uuid::new_v4().simple())
}

fn random_join_code() -> String {
    random_bytes::<CODE_LEN>().iter().map(|b| CODE_ALPHABET[(*b as usize) % CODE_ALPHABET.len()] as char).collect()
}

/// Mã lớp chưa ai dùng.
fn unique_code(c: &Connection) -> ApiResult<String> {
    for _ in 0..20 {
        let code = random_join_code();
        if c.query_row("SELECT 1 FROM classes WHERE join_code = ?1", [&code], |_| Ok(())).optional()?.is_none() {
            return Ok(code);
        }
    }
    Err(ApiError::internal("không sinh được mã lớp chưa dùng"))
}

/// Mã người dùng gõ: bỏ khoảng trắng / gạch nối, không phân biệt hoa thường.
fn normalize_code(s: &str) -> Option<String> {
    let code: String = s.chars().filter(|c| !c.is_whitespace() && *c != '-').collect::<String>().to_ascii_uppercase();
    (code.len() == CODE_LEN && code.bytes().all(|b| CODE_ALPHABET.contains(&b))).then_some(code)
}

fn clean_name(s: &str) -> ApiResult<String> {
    let name = s.trim();
    if name.is_empty() {
        return Err(ApiError::bad_request("Tên lớp không được để trống"));
    }
    if name.chars().count() > MAX_NAME_CHARS {
        return Err(ApiError::bad_request(format!("Tên lớp tối đa {MAX_NAME_CHARS} ký tự")));
    }
    Ok(name.to_string())
}

/// Chuỗi tuỳ chọn: cắt khoảng trắng, rỗng → None, dài quá → 400.
pub(crate) fn clean_opt(s: Option<String>, max: usize, what: &str) -> ApiResult<Option<String>> {
    let s = s.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    if s.as_ref().is_some_and(|s| s.chars().count() > max) {
        return Err(ApiError::bad_request(format!("{what} tối đa {max} ký tự")));
    }
    Ok(s)
}

/// Đích của bài giao: id bài học (`solo.rhythm-quarter`) hoặc id bước (`song:twinkle~block`, `finger-five-right`).
fn check_target(s: &str) -> ApiResult<String> {
    let t = s.trim();
    if t.is_empty() || t.len() > MAX_TARGET_LEN || !t.bytes().all(|b| b.is_ascii_alphanumeric() || b"._:~#-".contains(&b)) {
        return Err(ApiError::bad_request("Bài giao không hợp lệ"));
    }
    Ok(t.to_string())
}

/// Tên hiển thị cho người khác thấy: tên đã đặt, không có thì phần trước `@` của email.
pub(crate) fn display_name(name: Option<String>, email: &str) -> String {
    name.map(|n| n.trim().to_string())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| email.split('@').next().unwrap_or_default().to_string())
}

pub(crate) enum Access {
    Owner,
    Member,
}

/// Quyền của `user` với lớp `id`; không có lớp / không ở trong lớp → 404.
pub(crate) fn access(c: &Connection, id: &str, user: &str) -> ApiResult<Access> {
    let owner: Option<String> = c.query_row("SELECT owner_id FROM classes WHERE id = ?1", [id], |r| r.get(0)).optional()?;
    match owner {
        Some(o) if o == user => Ok(Access::Owner),
        Some(_) if is_member(c, id, user)? => Ok(Access::Member),
        _ => Err(not_found()),
    }
}

/// Chỉ giáo viên: học trò → 403, người ngoài → 404.
pub(crate) fn owner_only(c: &Connection, id: &str, user: &str) -> ApiResult<()> {
    match access(c, id, user)? {
        Access::Owner => Ok(()),
        Access::Member => Err(ApiError::forbidden("Chỉ giáo viên của lớp mới làm được việc này")),
    }
}

fn is_member(c: &Connection, id: &str, user: &str) -> rusqlite::Result<bool> {
    Ok(c.query_row("SELECT 1 FROM class_members WHERE class_id = ?1 AND user_id = ?2", params![id, user], |_| Ok(()))
        .optional()?
        .is_some())
}

/// Học trò của lớp (mã tài khoản).
pub(crate) fn member_ids(c: &Connection, class_id: &str) -> rusqlite::Result<Vec<String>> {
    let mut st = c.prepare("SELECT user_id FROM class_members WHERE class_id = ?1")?;
    st.query_map([class_id], |r| r.get(0))?.collect()
}

/// (tên lớp, mã giáo viên, tên hiển thị của giáo viên).
pub(crate) fn class_head(c: &Connection, class_id: &str) -> rusqlite::Result<(String, String, String)> {
    c.query_row(
        "SELECT c.name, c.owner_id, u.name, u.email FROM classes c JOIN users u ON u.id = c.owner_id WHERE c.id = ?1",
        [class_id],
        |r| Ok((r.get(0)?, r.get(1)?, display_name(r.get(2)?, &r.get::<_, String>(3)?))),
    )
}

/// Gửi một tin cho mọi học trò của lớp (`make(conn, uid)` dựng tin cho từng người, vd theo cài đặt email của họ).
pub(crate) fn notify_members(
    c: &Connection,
    class_id: &str,
    now: i64,
    make: impl Fn(&Connection, &str) -> rusqlite::Result<super::notify::NewNotification>,
) -> rusqlite::Result<()> {
    for uid in member_ids(c, class_id)? {
        let n = make(c, &uid)?;
        super::notify::emit(c, &uid, &n, now)?;
    }
    Ok(())
}

fn active_classes(c: &Connection, user: &str) -> rusqlite::Result<i64> {
    c.query_row("SELECT COUNT(*) FROM classes WHERE owner_id = ?1 AND archived = 0", [user], |r| r.get(0))
}

fn too_many_classes() -> ApiError {
    ApiError::new(StatusCode::CONFLICT, format!("Bạn đã có {MAX_CLASSES} lớp đang mở, hãy lưu trữ bớt lớp cũ"))
}

const CLASS_COLS: &str =
    "c.id, c.name, c.join_code, c.created, c.archived, (SELECT COUNT(*) FROM class_members m WHERE m.class_id = c.id)";

fn class_from_row(r: &rusqlite::Row) -> rusqlite::Result<ClassInfo> {
    Ok(ClassInfo { id: r.get(0)?, name: r.get(1)?, code: r.get(2)?, created: r.get(3)?, archived: r.get(4)?, members: r.get(5)? })
}

fn load_class(c: &Connection, id: &str) -> rusqlite::Result<ClassInfo> {
    c.query_row(&format!("SELECT {CLASS_COLS} FROM classes c WHERE c.id = ?1"), [id], class_from_row)
}

fn teaching(c: &Connection, user: &str) -> rusqlite::Result<Vec<ClassInfo>> {
    let mut st = c.prepare(&format!("SELECT {CLASS_COLS} FROM classes c WHERE c.owner_id = ?1 ORDER BY c.archived, c.created DESC"))?;
    st.query_map([user], class_from_row)?.collect()
}

const JOINED_SQL: &str = "SELECT c.id, c.name, m.joined, c.archived, u.name, u.email
     FROM class_members m JOIN classes c ON c.id = m.class_id JOIN users u ON u.id = c.owner_id";

fn joined_from_row(r: &rusqlite::Row) -> rusqlite::Result<JoinedClass> {
    let email: String = r.get(5)?;
    Ok(JoinedClass {
        id: r.get(0)?,
        name: r.get(1)?,
        joined: r.get(2)?,
        archived: r.get(3)?,
        teacher: Teacher { name: display_name(r.get(4)?, &email) },
        session_ends: None,
    })
}

/// Điền giờ kết thúc buổi học đang diễn ra (lớp đang mở).
fn with_session(c: &Connection, mut j: JoinedClass, now: i64) -> rusqlite::Result<JoinedClass> {
    if !j.archived {
        j.session_ends = super::schedule::session_now(c, &j.id, now)?;
    }
    Ok(j)
}

fn joined(c: &Connection, user: &str) -> rusqlite::Result<Vec<JoinedClass>> {
    let mut st = c.prepare(&format!("{JOINED_SQL} WHERE m.user_id = ?1 ORDER BY c.archived, m.joined DESC"))?;
    st.query_map([user], joined_from_row)?.collect()
}

fn assignment_from_row(r: &rusqlite::Row) -> rusqlite::Result<Assignment> {
    Ok(Assignment { id: r.get(0)?, target: r.get(1)?, title: r.get(2)?, note: r.get(3)?, due: r.get(4)?, created: r.get(5)? })
}

fn assignments(c: &Connection, class_id: &str) -> rusqlite::Result<Vec<Assignment>> {
    let mut st = c.prepare(
        "SELECT id, target, title, note, due, created FROM class_assignments WHERE class_id = ?1 ORDER BY created DESC, id",
    )?;
    st.query_map([class_id], assignment_from_row)?.collect()
}

// --- Giáo viên: lớp ---------------------------------------------------------------------------------------------------

#[derive(Deserialize)]
struct CreateBody {
    name: String,
}

/// Mở lớp (Pro / dùng thử khi áp gói) → 201 `ClassInfo`.
pub async fn create(State(state): State<AccountState>, user: AuthUser, body: Bytes) -> ApiResult<Response> {
    let body: CreateBody = parse_json(&body)?;
    let name = clean_name(&body.name)?;
    let now = state.now();
    let st = state.clone();
    let info = state
        .db
        .call(move |c| {
            let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            require_pro(&tx, &st, &user.id, now, "Mở lớp học là tính năng của gói Pro. Nâng cấp Pro để mở lớp cho học trò.")?;
            if active_classes(&tx, &user.id)? >= MAX_CLASSES {
                return Err(too_many_classes());
            }
            let id = new_id("cls");
            let code = unique_code(&tx)?;
            tx.execute(
                "INSERT INTO classes (id, owner_id, name, join_code, created, archived) VALUES (?1, ?2, ?3, ?4, ?5, 0)",
                params![id, user.id, name, code, now],
            )?;
            let info = load_class(&tx, &id)?;
            tx.commit()?;
            Ok(info)
        })
        .await?;
    Ok((StatusCode::CREATED, Json(info)).into_response())
}

/// Lớp mình dạy và lớp mình học → `{ teaching, joined }` (lớp đang mở trước).
pub async fn list(State(state): State<AccountState>, user: AuthUser) -> ApiResult<Response> {
    let now = state.now();
    let (t, j) = state
        .db
        .call(move |c| {
            let j = joined(c, &user.id)?.into_iter().map(|x| with_session(c, x, now)).collect::<rusqlite::Result<Vec<_>>>()?;
            Ok((teaching(c, &user.id)?, j))
        })
        .await?;
    Ok(Json(json!({ "teaching": t, "joined": j })).into_response())
}

#[derive(Deserialize)]
struct UpdateBody {
    name: Option<String>,
    archived: Option<bool>,
}

/// Đổi tên / lưu trữ / mở lại lớp (chỉ giáo viên) → `ClassInfo`. Mở lại khi đã đủ [`MAX_CLASSES`] lớp đang mở → 409.
pub async fn update(State(state): State<AccountState>, user: AuthUser, Path(id): Path<String>, body: Bytes) -> ApiResult<Response> {
    check_id(&id)?;
    let body: UpdateBody = parse_json(&body)?;
    let name = body.name.as_deref().map(clean_name).transpose()?;
    let now = state.now();
    let info = state
        .db
        .call(move |c| {
            let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            owner_only(&tx, &id, &user.id)?;
            if let Some(name) = name {
                tx.execute("UPDATE classes SET name = ?1 WHERE id = ?2", params![name, id])?;
            }
            if let Some(archived) = body.archived {
                let was: bool = tx.query_row("SELECT archived FROM classes WHERE id = ?1", [&id], |r| r.get(0))?;
                if was && !archived && active_classes(&tx, &user.id)? >= MAX_CLASSES {
                    return Err(too_many_classes());
                }
                tx.execute("UPDATE classes SET archived = ?1 WHERE id = ?2", params![archived, id])?;
                if archived && !was {
                    let (name, _, _) = class_head(&tx, &id)?;
                    notify_members(&tx, &id, now, |_, _| Ok(events::class_archived(&id, &name)))?;
                }
            }
            let info = load_class(&tx, &id)?;
            tx.commit()?;
            Ok(info)
        })
        .await?;
    Ok(Json(info).into_response())
}

/// Xoá lớp (chỉ giáo viên; xoá cả danh sách học trò và bài giao) → 204.
pub async fn delete(State(state): State<AccountState>, user: AuthUser, Path(id): Path<String>) -> ApiResult<Response> {
    check_id(&id)?;
    let now = state.now();
    state
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            owner_only(&tx, &id, &user.id)?;
            let (name, _, _) = class_head(&tx, &id)?;
            notify_members(&tx, &id, now, |_, _| Ok(events::class_deleted(&name)))?;
            tx.execute("DELETE FROM classes WHERE id = ?1", [&id])?;
            tx.commit()?;
            Ok(())
        })
        .await?;
    Ok(StatusCode::NO_CONTENT.into_response())
}

/// Đổi mã vào lớp (chỉ giáo viên; mã cũ hết dùng được, học trò đã vào vẫn ở lại) → `ClassInfo`.
pub async fn regenerate_code(State(state): State<AccountState>, user: AuthUser, Path(id): Path<String>) -> ApiResult<Response> {
    check_id(&id)?;
    let info = state
        .db
        .call(move |c| {
            let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            owner_only(&tx, &id, &user.id)?;
            let code = unique_code(&tx)?;
            tx.execute("UPDATE classes SET join_code = ?1 WHERE id = ?2", params![code, id])?;
            let info = load_class(&tx, &id)?;
            tx.commit()?;
            Ok(info)
        })
        .await?;
    Ok(Json(info).into_response())
}

// --- Học trò ----------------------------------------------------------------------------------------------------------

#[derive(Deserialize)]
struct JoinBody {
    code: String,
}

/// Vào lớp bằng mã (mọi gói) → `JoinedClass`; đã ở trong lớp thì trả như cũ. Mã sai / lớp đã lưu trữ → 404,
/// giáo viên tự vào lớp mình → 400, lớp đủ [`MAX_MEMBERS`] học trò → 409.
pub async fn join(State(state): State<AccountState>, user: AuthUser, body: Bytes) -> ApiResult<Response> {
    let body: JoinBody = parse_json(&body)?;
    state.limiter.check_api(&format!("class-join:{}", user.id), JOIN_RATE)?;
    let code = normalize_code(&body.code).ok_or_else(code_not_found)?;
    let now = state.now();
    let info = state
        .db
        .call(move |c| {
            let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            let row: Option<(String, String)> = tx
                .query_row("SELECT id, owner_id FROM classes WHERE join_code = ?1 AND archived = 0", [&code], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })
                .optional()?;
            let (id, owner) = row.ok_or_else(code_not_found)?;
            if owner == user.id {
                return Err(ApiError::bad_request("Bạn là giáo viên của lớp này"));
            }
            if !is_member(&tx, &id, &user.id)? {
                let n: i64 = tx.query_row("SELECT COUNT(*) FROM class_members WHERE class_id = ?1", [&id], |r| r.get(0))?;
                if n >= MAX_MEMBERS {
                    return Err(ApiError::new(StatusCode::CONFLICT, format!("Lớp đã đủ {MAX_MEMBERS} học trò, hãy báo giáo viên")));
                }
                tx.execute("INSERT INTO class_members (class_id, user_id, joined) VALUES (?1, ?2, ?3)", params![id, user.id, now])?;
                let (class_name, _, _) = class_head(&tx, &id)?;
                let student: (Option<String>, String) =
                    tx.query_row("SELECT name, email FROM users WHERE id = ?1", [&user.id], |r| Ok((r.get(0)?, r.get(1)?)))?;
                let n = events::class_joined(&id, &class_name, &display_name(student.0, &student.1));
                super::notify::emit(&tx, &owner, &n, now)?;
            }
            let info = tx.query_row(&format!("{JOINED_SQL} WHERE m.class_id = ?1 AND m.user_id = ?2"), params![id, user.id], joined_from_row)?;
            let info = with_session(&tx, info, now)?;
            tx.commit()?;
            Ok(info)
        })
        .await?;
    Ok(Json(info).into_response())
}

/// Học trò rời lớp → 204; không ở trong lớp → 404.
pub async fn leave(State(state): State<AccountState>, user: AuthUser, Path(id): Path<String>) -> ApiResult<Response> {
    check_id(&id)?;
    let n = state
        .db
        .call(move |c| Ok(c.execute("DELETE FROM class_members WHERE class_id = ?1 AND user_id = ?2", params![id, user.id])?))
        .await?;
    if n == 0 {
        return Err(not_found());
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

// --- Giáo viên: học trò -----------------------------------------------------------------------------------------------

/// Học trò của lớp kèm tóm tắt tiến độ (chỉ giáo viên) → `{ members: [{ userId, name, joined, lastActive, minutes7d,
/// streak, lessonsDone, assignments: { [assignmentId]: { done, best } } }] }`.
pub async fn members(State(state): State<AccountState>, user: AuthUser, Path(id): Path<String>) -> ApiResult<Response> {
    check_id(&id)?;
    let today = vn_day(state.now());
    let list = state
        .db
        .call(move |c| {
            owner_only(c, &id, &user.id)?;
            let targets: Vec<(String, String)> = assignments(c, &id)?.into_iter().map(|a| (a.id, a.target)).collect();
            let mut st = c.prepare(
                "SELECT u.id, u.name, u.email, m.joined, p.data
                 FROM class_members m JOIN users u ON u.id = m.user_id LEFT JOIN progress p ON p.user_id = m.user_id
                 WHERE m.class_id = ?1 ORDER BY m.joined, u.id",
            )?;
            let rows = st
                .query_map([&id], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?, r.get::<_, Option<Vec<u8>>>(4)?))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            let members: Vec<MemberSummary> = rows
                .into_iter()
                .map(|(uid, name, email, joined, blob)| {
                    let doc = blob.and_then(|b| gunzip(&b, UNZIP_LIMIT).ok()).and_then(|b| serde_json::from_slice::<Value>(&b).ok());
                    MemberSummary { user_id: uid, name: display_name(name, &email), joined, summary: summarize(doc.as_ref(), today, &targets) }
                })
                .collect();
            Ok(members)
        })
        .await?;
    Ok(Json(json!({ "members": list })).into_response())
}

/// Giáo viên mời học trò ra khỏi lớp → 204; không có trong lớp → 404.
pub async fn remove_member(
    State(state): State<AccountState>,
    user: AuthUser,
    Path((id, member)): Path<(String, String)>,
) -> ApiResult<Response> {
    check_id(&id)?;
    let now = state.now();
    let n = state
        .db
        .call(move |c| {
            let tx = c.transaction()?;
            owner_only(&tx, &id, &user.id)?;
            let n = tx.execute("DELETE FROM class_members WHERE class_id = ?1 AND user_id = ?2", params![id, member])?;
            if n > 0 {
                let (name, _, _) = class_head(&tx, &id)?;
                super::notify::emit(&tx, &member, &events::class_removed(&name), now)?;
            }
            tx.commit()?;
            Ok(n)
        })
        .await?;
    if n == 0 {
        return Err(ApiError::not_found("Học trò này không có trong lớp"));
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

// --- Bài giao ---------------------------------------------------------------------------------------------------------

/// Bài giao của lớp (giáo viên hoặc học trò) → `{ assignments }`, mới trước.
pub async fn list_assignments(State(state): State<AccountState>, user: AuthUser, Path(id): Path<String>) -> ApiResult<Response> {
    check_id(&id)?;
    let list = state
        .db
        .call(move |c| {
            access(c, &id, &user.id)?;
            Ok(assignments(c, &id)?)
        })
        .await?;
    Ok(Json(json!({ "assignments": list })).into_response())
}

#[derive(Deserialize)]
struct AssignmentBody {
    target: String,
    title: Option<String>,
    note: Option<String>,
    due: Option<i64>,
}

/// Giao bài (chỉ giáo viên) → 201 `Assignment`; quá [`MAX_ASSIGNMENTS`] bài → 409.
pub async fn add_assignment(State(state): State<AccountState>, user: AuthUser, Path(id): Path<String>, body: Bytes) -> ApiResult<Response> {
    check_id(&id)?;
    let body: AssignmentBody = parse_json(&body)?;
    let target = check_target(&body.target)?;
    let title = clean_opt(body.title, MAX_TITLE_CHARS, "Tiêu đề")?;
    let note = clean_opt(body.note, MAX_NOTE_CHARS, "Lời dặn")?;
    if body.due.is_some_and(|d| d <= 0) {
        return Err(ApiError::bad_request("Hạn nộp không hợp lệ"));
    }
    let a = Assignment { id: new_id("asg"), target, title, note, due: body.due, created: state.now() };
    let a = state
        .db
        .call(move |c| {
            let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            owner_only(&tx, &id, &user.id)?;
            let n: i64 = tx.query_row("SELECT COUNT(*) FROM class_assignments WHERE class_id = ?1", [&id], |r| r.get(0))?;
            if n >= MAX_ASSIGNMENTS {
                return Err(ApiError::new(StatusCode::CONFLICT, format!("Mỗi lớp giao tối đa {MAX_ASSIGNMENTS} bài, hãy xoá bớt bài cũ")));
            }
            tx.execute(
                "INSERT INTO class_assignments (id, class_id, target, title, note, due, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![a.id, id, a.target, a.title, a.note, a.due, a.created],
            )?;
            let (class_name, _, teacher) = class_head(&tx, &id)?;
            notify_members(&tx, &id, a.created, |c, uid| {
                let email = super::notify::wants_class_email(c, uid)?;
                Ok(events::assignment_new(&id, &class_name, &teacher, &a.id, a.title.as_deref(), a.due, a.note.as_deref(), email))
            })?;
            tx.commit()?;
            Ok(a)
        })
        .await?;
    Ok((StatusCode::CREATED, Json(a)).into_response())
}

/// Xoá bài giao (chỉ giáo viên) → 204.
pub async fn delete_assignment(
    State(state): State<AccountState>,
    user: AuthUser,
    Path((id, aid)): Path<(String, String)>,
) -> ApiResult<Response> {
    check_id(&id)?;
    let n = state
        .db
        .call(move |c| {
            owner_only(c, &id, &user.id)?;
            Ok(c.execute("DELETE FROM class_assignments WHERE id = ?1 AND class_id = ?2", params![aid, id])?)
        })
        .await?;
    if n == 0 {
        return Err(ApiError::not_found("Không tìm thấy bài giao"));
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

fn my_assignments_of(c: &Connection, user: &str) -> rusqlite::Result<Vec<MyAssignment>> {
    let mut st = c.prepare(
        "SELECT a.id, a.target, a.title, a.note, a.due, a.created, c.id, c.name
         FROM class_members m JOIN classes c ON c.id = m.class_id JOIN class_assignments a ON a.class_id = c.id
         WHERE m.user_id = ?1 AND c.archived = 0 ORDER BY a.created DESC, a.id",
    )?;
    st.query_map([user], |r| Ok(MyAssignment { assignment: assignment_from_row(r)?, class_id: r.get(6)?, class_name: r.get(7)? }))?
        .collect()
}

/// Bài giao của mọi lớp đang mở mình đã vào → `{ assignments: [Assignment & { classId, className }] }`, mới trước.
pub async fn my_assignments(State(state): State<AccountState>, user: AuthUser) -> ApiResult<Response> {
    let list = state.db.call(move |c| Ok(my_assignments_of(c, &user.id)?)).await?;
    Ok(Json(json!({ "assignments": list })).into_response())
}

/// Dữ liệu lớp học cho `GET /api/me/export`: `{ teaching: [ClassInfo & { assignments }], joined: [JoinedClass &
/// { assignments }] }` (không gồm danh sách / tiến độ học trò của người khác).
pub fn export_data(c: &Connection, user: &str) -> rusqlite::Result<Value> {
    // Mỗi lớp (đã chuyển thành JSON) kèm danh sách bài giao.
    let with_assignments = |id: &str, mut v: Value| -> rusqlite::Result<Value> {
        if let Value::Object(m) = &mut v {
            m.insert("assignments".into(), json!(assignments(c, id)?));
        }
        Ok(v)
    };
    let mut t = Vec::new();
    for x in teaching(c, user)? {
        t.push(with_assignments(&x.id, json!(x))?);
    }
    let mut j = Vec::new();
    for x in joined(c, user)? {
        j.push(with_assignments(&x.id, json!(x))?);
    }
    Ok(json!({ "teaching": t, "joined": j }))
}

// --- Tóm tắt tiến độ --------------------------------------------------------------------------------------------------

/// Số ngày từ 1970-01-01 theo giờ Việt Nam của thời điểm `ms`.
pub(crate) fn vn_day(ms: i64) -> i64 {
    (ms + TZ_OFFSET_MS).div_euclid(DAY_MS)
}

/// Khoá ngày `YYYY-MM-DD` như `dayKey()` của web.
fn day_key(day: i64) -> String {
    let (y, m, d) = civil_from_days(day);
    format!("{y:04}-{m:02}-{d:02}")
}

fn is_day_key(k: &str) -> bool {
    let b = k.as_bytes();
    b.len() == 10 && b[4] == b'-' && b[7] == b'-' && b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

/// Bài giao còn hạn: (user_id, class_id, class_name, assignment_id, title, due).
pub(crate) type DueRow = (String, String, String, String, Option<String>, i64);

/// Bài giao của các lớp đang mở có hạn trong (now, now + 24 h], giao trước đó ít nhất 6 giờ (vừa giao thì đã có tin
/// "bài mới"), mà học trò chưa xong — cho nhắc "sắp tới hạn" (`notify::run_jobs`).
pub(crate) fn due_soon(c: &Connection, now: i64) -> rusqlite::Result<Vec<DueRow>> {
    let mut st = c.prepare(
        "SELECT a.id, a.class_id, c.name, a.target, a.title, a.due FROM class_assignments a JOIN classes c ON c.id = a.class_id
         WHERE c.archived = 0 AND a.due > ?1 AND a.due <= ?2 AND a.created <= ?3",
    )?;
    let rows: Vec<(String, String, String, String, Option<String>, i64)> = st
        .query_map(params![now, now + DAY_MS, now - 6 * 3_600_000], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?))
        })?
        .collect::<rusqlite::Result<_>>()?;
    let today = vn_day(now);
    let mut out = Vec::new();
    for (aid, class_id, class_name, target, title, due) in rows {
        let mut m = c.prepare(
            "SELECT m.user_id, p.data FROM class_members m LEFT JOIN progress p ON p.user_id = m.user_id WHERE m.class_id = ?1",
        )?;
        let members: Vec<(String, Option<Vec<u8>>)> =
            m.query_map([&class_id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
        let targets = [(aid.clone(), target.clone())];
        for (uid, blob) in members {
            let doc = blob.and_then(|b| gunzip(&b, UNZIP_LIMIT).ok()).and_then(|b| serde_json::from_slice::<Value>(&b).ok());
            let done = summarize(doc.as_ref(), today, &targets).assignments.get(&aid).is_some_and(|s| s.done);
            if !done {
                out.push((uid, class_id.clone(), class_name.clone(), aid.clone(), title.clone(), due));
            }
        }
    }
    Ok(out)
}

/// Chuỗi ngày **kết thúc hôm nay** (giờ VN) của tài liệu tiến độ: `Some((số ngày, ngày bắt đầu YYYY-MM-DD))`; hôm nay
/// chưa đạt mục tiêu → None. Dùng cho tin chúc mừng mốc chuỗi (`notify::streak_milestone`).
pub(crate) fn current_streak(doc: &Value, now_ms: i64) -> Option<(i64, String)> {
    let today = vn_day(now_ms);
    // Tính như thể đang là ngày mai (chưa có dữ liệu → chưa đạt): chuỗi đếm từ hôm nay, nên > 0 chỉ khi hôm nay đã đạt.
    let streak = summarize(Some(doc), today + 1, &[]).streak;
    (streak > 0).then(|| (streak, day_key(today - streak + 1)))
}

/// Các số liệu gọn cho tổng kết tuần / nhắc quay lại. Không trả raw progress ra ngoài module.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct PracticeStats {
    pub minutes: i64,
    pub active_days: i64,
    pub goal_days: i64,
    pub lessons_done: i64,
}

/// Thống kê các ngày `[start, end)` theo đúng định nghĩa mục tiêu hằng ngày của Trainer.
pub(crate) fn practice_stats(doc: &Value, start: i64, end: i64) -> PracticeStats {
    let empty = Map::new();
    let store = doc.get("learn").unwrap_or(doc);
    let days = store.get("days").and_then(Value::as_object).unwrap_or(&empty);
    let lessons = store.get("lessons").and_then(Value::as_object).unwrap_or(&empty);
    let mut out = PracticeStats { lessons_done: lessons.len() as i64, ..PracticeStats::default() };
    for day in start..end {
        let key = day_key(day);
        let Some(entry) = days.get(&key) else { continue };
        let ms = entry.get("ms").and_then(Value::as_f64).filter(|v| v.is_finite() && *v > 0.0).unwrap_or(0.0);
        if ms > 0.0 { out.active_days += 1; }
        out.minutes += (ms / 60_000.0).floor() as i64;
        if ms >= DAILY_GOAL_MS || entry.get("session").and_then(Value::as_bool) == Some(true) { out.goal_days += 1; }
    }
    out
}

/// Ngày gần nhất hoàn thành mục tiêu (giờ Việt Nam), dùng làm mốc chu kỳ quay lại.
pub(crate) fn latest_goal_day(doc: &Value) -> Option<i64> {
    let empty = Map::new();
    let store = doc.get("learn").unwrap_or(doc);
    let days = store.get("days").and_then(Value::as_object).unwrap_or(&empty);
    days.iter().filter_map(|(key, entry)| {
        if !is_day_key(key) { return None; }
        let ms = entry.get("ms").and_then(Value::as_f64).filter(|v| v.is_finite() && *v > 0.0).unwrap_or(0.0);
        if ms < DAILY_GOAL_MS && entry.get("session").and_then(Value::as_bool) != Some(true) { return None; }
        let y = key[0..4].parse::<i32>().ok()?;
        let m = key[5..7].parse::<u32>().ok()?;
        let d = key[8..10].parse::<u32>().ok()?;
        Some(days_from_civil(y, m, d))
    }).max()
}

/// Số ngày từ 1970-01-01 cho một ngày YYYY-MM-DD.
fn days_from_civil(year: i32, month: u32, day: u32) -> i64 {
    let y = year as i64 - i64::from(month <= 2);
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = month as i64 + if month > 2 { -3 } else { 9 };
    let doy = (153 * mp + 2) / 5 + day as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

/// Tóm tắt tài liệu tiến độ `{ v: 1, learn: Store }` (đọc lỏng: thiếu / sai kiểu coi như chưa có). `today`: ngày hôm
/// nay (giờ VN, xem [`vn_day`]); `targets`: (id bài giao, đích).
fn summarize(doc: Option<&Value>, today: i64, targets: &[(String, String)]) -> Summary {
    let empty = Map::new();
    let store = doc.map(|d| d.get("learn").unwrap_or(d));
    let obj = |key: &str| store.and_then(|s| s.get(key)).and_then(Value::as_object).unwrap_or(&empty);
    let (days, lessons, best) = (obj("days"), obj("lessons"), obj("best"));

    let ms = |k: &str| days.get(k).and_then(|d| d.get("ms")).and_then(Value::as_f64).filter(|m| m.is_finite() && *m > 0.0).unwrap_or(0.0);
    let met = |k: &str| {
        days.get(k).is_some_and(|d| ms(k) >= DAILY_GOAL_MS || d.get("session").and_then(Value::as_bool) == Some(true))
    };

    let last_active = days.keys().filter(|k| is_day_key(k) && ms(k) > 0.0).max().cloned();
    let minutes7d = ((0..7).map(|i| ms(&day_key(today - i))).sum::<f64>() / 60_000.0).floor() as i64;
    let mut day = if met(&day_key(today)) { today } else { today - 1 };
    let mut streak = 0;
    while met(&day_key(day)) {
        streak += 1;
        day -= 1;
    }

    let assignments = targets
        .iter()
        .map(|(aid, target)| {
            let acc = best.get(target).and_then(|b| b.get("accuracy")).and_then(Value::as_f64).filter(|a| a.is_finite());
            let done = lessons.get(target).is_some_and(|v| !v.is_null()) || acc.is_some_and(|a| a >= PASS_ACCURACY);
            (aid.clone(), AssignmentStatus { done, best: acc })
        })
        .collect();

    Summary { last_active, minutes7d, streak, lessons_done: lessons.len() as i64, assignments }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn join_codes() {
        for _ in 0..50 {
            let c = random_join_code();
            assert_eq!(c.len(), CODE_LEN);
            assert!(c.bytes().all(|b| CODE_ALPHABET.contains(&b)));
            assert!(!c.contains(['0', 'O', '1', 'I']));
        }
        assert_eq!(normalize_code(" abc-def ").as_deref(), Some("ABCDEF"));
        assert_eq!(normalize_code("ABCDE"), None);
        assert_eq!(normalize_code("ABCDE0"), None);
    }

    #[test]
    fn targets() {
        for ok in ["solo.rhythm-quarter", "acc.triad", "skill.find-c", "song:twinkle", "song:twinkle~block", "finger-five-right", "a#b"] {
            assert_eq!(check_target(ok).unwrap(), ok);
        }
        for bad in ["", "có dấu", "a/b", "a b", &"x".repeat(121)] {
            assert!(check_target(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn day_keys_in_vietnam_time() {
        // 2026-11-21 17:00 UTC = 0 h 22/11 giờ VN.
        let ms = 1_795_280_400_000;
        assert_eq!(day_key(vn_day(ms)), "2026-11-22");
        assert_eq!(day_key(vn_day(ms - 1)), "2026-11-21");
        assert!(is_day_key("2026-01-02"));
        assert!(!is_day_key("2026-1-02"));
    }

    #[test]
    fn summary_from_progress() {
        let today = vn_day(1_795_280_400_000); // 2026-11-22
        let doc = json!({ "v": 1, "learn": {
            "best": { "song:twinkle": { "accuracy": 0.85, "avgMs": 0 }, "finger-five-right": { "accuracy": 0.5 } },
            "lessons": { "solo.rhythm-quarter": 1_795_000_000_000_i64 },
            "days": {
                "2026-11-22": { "ms": 120_000 },
                "2026-11-21": { "ms": 600_000 },
                "2026-11-20": { "ms": 0, "session": true },
                "2026-11-19": { "ms": 59_999 },
                "2026-11-15": { "ms": 6_000_000 },
                "2026-12-01": { "ms": 0 },
                "rác": { "ms": 5 }
            }
        }});
        let targets: Vec<(String, String)> = ["song:twinkle", "finger-five-right", "solo.rhythm-quarter", "acc.triad"]
            .iter()
            .enumerate()
            .map(|(i, t)| (format!("a{i}"), t.to_string()))
            .collect();
        let s = summarize(Some(&doc), today, &targets);
        assert_eq!(s.last_active.as_deref(), Some("2026-11-22"));
        // 120 000 + 600 000 + 59 999 ms (2026-11-15 nằm ngoài 7 ngày) = 12,99… phút.
        assert_eq!(s.minutes7d, 12);
        // Hôm nay chưa đủ 10 phút → đếm từ hôm qua: 21 (≥ 10 phút), 20 (xong buổi tập), 19 thì không.
        assert_eq!(s.streak, 2);
        assert_eq!(s.lessons_done, 1);
        assert_eq!(s.assignments["a0"], AssignmentStatus { done: true, best: Some(0.85) });
        assert_eq!(s.assignments["a1"], AssignmentStatus { done: false, best: Some(0.5) });
        assert_eq!(s.assignments["a2"], AssignmentStatus { done: true, best: None });
        assert_eq!(s.assignments["a3"], AssignmentStatus { done: false, best: None });

        let none = summarize(None, today, &targets);
        assert_eq!((none.last_active, none.minutes7d, none.streak, none.lessons_done), (None, 0, 0, 0));
        assert!(!none.assignments["a0"].done);
        // Tài liệu không có `learn` / sai kiểu: đọc thẳng gốc, không lỗi.
        assert_eq!(summarize(Some(&json!({ "days": 3, "lessons": { "x": 1 } })), today, &[]).lessons_done, 1);
    }
}
