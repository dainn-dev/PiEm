//! Bài sáng tác: danh sách, đọc, ghi theo `rev` (409 khi lệch → client tự gộp 3 chiều rồi ghi lại), xoá mềm, lịch sử.
//! Nội dung = JSON `Composition` (web/src/compose/types.ts), nén gzip trong DB.
//!
//! Gói (PLAN.md, Phần 2; chỉ khi `license::enforced`, tức `PIEM_CONTENT_OPEN` tắt): Sáng tác chỉ dành cho Pro / dùng
//! thử → `PUT` (tạo / sửa / khôi phục bài) của tài khoản Free trả 403 `{ error, code: "pro_required" }`. Luật đơn giản:
//! xét gói của **người ghi** — chủ bài hay người được mời sửa đều phải Pro (người được mời gói Free vẫn xem được bài).
//! Đọc / danh sách / lịch sử / xoá vẫn mở cho mọi gói, để người hết Pro vẫn tải về hoặc xoá được dữ liệu của mình.

use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use rusqlite::{Connection, OptionalExtension, params};
use serde::de::IgnoredAny;
use serde::{Deserialize, Serialize};
use serde_json::json;
use serde_json::value::RawValue;

use super::AccountState;
use super::auth::{AuthUser, parse_json};
use super::error::{ApiError, ApiResult};
use super::license::require_pro;
use super::util::{gunzip, gzip};

/// Lần lưu liên tiếp của cùng một người trong cùng khung 10 phút chỉ giữ bản cuối trong lịch sử.
const HISTORY_BUCKET_MS: i64 = 10 * 60 * 1000;
/// Trần giải nén (dữ liệu trong DB luôn ≤ giới hạn bài, đây chỉ là chốt an toàn).
pub const UNZIP_LIMIT: usize = 16 * 1024 * 1024;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Role {
    Owner,
    Edit,
}

impl Role {
    pub fn as_str(self) -> &'static str {
        match self {
            Role::Owner => "owner",
            Role::Edit => "edit",
        }
    }
}

pub struct Access {
    pub role: Role,
    pub rev: i64,
    pub deleted: bool,
}

pub enum Lookup {
    Missing,
    NoAccess,
    Found(Access),
}

/// Quyền của `user` với bài `id`: chủ bài, hoặc được mời sửa (theo email).
pub fn lookup(c: &Connection, id: &str, user: &AuthUser) -> rusqlite::Result<Lookup> {
    let row: Option<(String, i64, bool)> = c
        .query_row("SELECT owner, rev, deleted FROM pieces WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional()?;
    let Some((owner, rev, deleted)) = row else { return Ok(Lookup::Missing) };
    let role = if owner == user.id {
        Role::Owner
    } else if c
        .query_row("SELECT 1 FROM collaborators WHERE piece_id = ?1 AND email = ?2", params![id, user.email], |_| Ok(()))
        .optional()?
        .is_some()
    {
        Role::Edit
    } else {
        return Ok(Lookup::NoAccess);
    };
    Ok(Lookup::Found(Access { role, rev, deleted }))
}

pub fn not_found() -> ApiError {
    ApiError::not_found("Không tìm thấy bài (hoặc bạn không có quyền)")
}

/// Bài phải tồn tại và người dùng có quyền (không phân biệt "không có" với "không có quyền").
pub fn require(c: &Connection, id: &str, user: &AuthUser) -> ApiResult<Access> {
    match lookup(c, id, user)? {
        Lookup::Found(a) => Ok(a),
        _ => Err(not_found()),
    }
}

pub fn check_id(id: &str) -> ApiResult<()> {
    if id.is_empty() || id.len() > 100 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return Err(ApiError::bad_request("Mã bài không hợp lệ"));
    }
    Ok(())
}

pub fn raw_json(blob: &[u8]) -> ApiResult<Box<RawValue>> {
    let bytes = gunzip(blob, UNZIP_LIMIT).map_err(ApiError::internal)?;
    let s = String::from_utf8(bytes).map_err(ApiError::internal)?;
    RawValue::from_string(s).map_err(ApiError::internal)
}

/// Hạn mức lịch sử của một bài: giữ bản mới nhất, rồi thêm dần bản cũ hơn khi còn trong `max_rows` dòng và
/// `max_bytes` byte; các bản cũ hơn nữa bị xoá. Gọi trong giao dịch của [`put`] sau khi chèn bản mới.
fn prune_history(tx: &Connection, id: &str, max_rows: i64, max_bytes: i64) -> rusqlite::Result<()> {
    let mut st = tx.prepare("SELECT rev, size FROM piece_history WHERE piece_id = ?1 ORDER BY rev DESC")?;
    let rows: Vec<(i64, i64)> = st.query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
    let mut keep_from: Option<i64> = None;
    let mut total: i64 = 0;
    for (k, (rev, size)) in rows.iter().enumerate() {
        if k > 0 && (k as i64 >= max_rows.max(1) || total.saturating_add(*size) > max_bytes) {
            break;
        }
        total = total.saturating_add(*size);
        keep_from = Some(*rev);
    }
    if let Some(min) = keep_from {
        tx.execute("DELETE FROM piece_history WHERE piece_id = ?1 AND rev < ?2", params![id, min])?;
    }
    Ok(())
}

/// Phần đầu của `Composition` cần kiểm (các trường còn lại client tự lo).
#[derive(Deserialize)]
struct CompositionHead {
    version: i64,
    id: String,
    title: String,
    #[serde(default)]
    composer: Option<String>,
    parts: Vec<IgnoredAny>,
    #[serde(default)]
    meters: Option<Vec<IgnoredAny>>,
    #[serde(default)]
    tempos: Option<Vec<IgnoredAny>>,
    #[serde(default)]
    keys: Option<Vec<IgnoredAny>>,
    #[serde(default)]
    marks: Option<Vec<IgnoredAny>>,
}

pub struct Head {
    pub title: String,
    pub composer: Option<String>,
}

/// Kiểm hình dạng tối thiểu của JSON Composition và lấy tiêu đề / tác giả.
pub fn check_composition(raw: &str, id: &str) -> ApiResult<Head> {
    let bad = |m: &str| ApiError::bad_request(format!("Dữ liệu bài không hợp lệ: {m}"));
    if !raw.trim_start().starts_with('{') {
        return Err(bad("phải là một object JSON"));
    }
    let h: CompositionHead = serde_json::from_str(raw).map_err(|e| bad(&e.to_string()))?;
    if !(1..=1000).contains(&h.version) {
        return Err(bad("version"));
    }
    if h.id != id {
        return Err(bad("id không khớp đường dẫn"));
    }
    if h.parts.len() > 64 {
        return Err(bad("quá nhiều bè (tối đa 64)"));
    }
    let _ = (&h.meters, &h.tempos, &h.keys, &h.marks);
    let clip = |s: String| s.chars().take(300).collect::<String>();
    Ok(Head { title: clip(h.title), composer: h.composer.map(clip).filter(|s| !s.is_empty()) })
}

// ---------------------------------------------------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PieceMeta {
    id: String,
    title: String,
    rev: i64,
    modified: i64,
    deleted: bool,
    /// Email chủ bài.
    owner: String,
    role: &'static str,
    size: i64,
}

#[derive(Deserialize)]
pub struct ListQuery {
    since: Option<i64>,
}

/// Bài của mình + bài được mời sửa (kể cả đã xoá mềm, để máy khác biết mà xoá). `?since=` chỉ lấy bài có
/// `modified >= since`. Danh sách đầy đủ (không `since`) là chuẩn: bài vắng mặt = đã mất quyền / bị xoá hẳn.
pub async fn list(State(state): State<AccountState>, user: AuthUser, Query(q): Query<ListQuery>) -> ApiResult<Response> {
    let since = q.since.unwrap_or(i64::MIN);
    let pieces = state
        .db
        .call(move |c| {
            let mut st = c.prepare(
                "SELECT p.id, p.title, p.rev, p.modified, p.deleted, u.email, p.owner = ?1, p.size
                 FROM pieces p JOIN users u ON u.id = p.owner
                 WHERE (p.owner = ?1 OR p.id IN (SELECT piece_id FROM collaborators WHERE email = ?2)) AND p.modified >= ?3
                 ORDER BY p.modified DESC",
            )?;
            let rows = st
                .query_map(params![user.id, user.email, since], |r| {
                    Ok(PieceMeta {
                        id: r.get(0)?,
                        title: r.get(1)?,
                        rev: r.get(2)?,
                        modified: r.get(3)?,
                        deleted: r.get(4)?,
                        owner: r.get(5)?,
                        role: if r.get::<_, bool>(6)? { "owner" } else { "edit" },
                        size: r.get(7)?,
                    })
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(rows)
        })
        .await?;
    Ok(Json(json!({ "pieces": pieces })).into_response())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PieceDoc {
    id: String,
    rev: i64,
    data: Box<RawValue>,
    title: String,
    modified: i64,
    deleted: bool,
    role: &'static str,
}

pub async fn get(State(state): State<AccountState>, user: AuthUser, Path(id): Path<String>) -> ApiResult<Response> {
    check_id(&id)?;
    let doc = state
        .db
        .call(move |c| {
            let a = require(c, &id, &user)?;
            let (title, modified, blob): (String, i64, Vec<u8>) =
                c.query_row("SELECT title, modified, data FROM pieces WHERE id = ?1", [&id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
            Ok(PieceDoc { id, rev: a.rev, data: raw_json(&blob)?, title, modified, deleted: a.deleted, role: a.role.as_str() })
        })
        .await?;
    Ok(Json(doc).into_response())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PutBody {
    base_rev: i64,
    data: Box<RawValue>,
}

enum PutOutcome {
    Saved { rev: i64, modified: i64 },
    Conflict { rev: i64, data: Option<Vec<u8>>, deleted: bool },
}

/// Ghi bài. `baseRev` phải bằng `rev` hiện tại (bài mới: 0) → 200 `{ rev, modified }`; lệch → 409
/// `{ error, rev, data, deleted }` (data = bản trên máy chủ, `null` nếu chưa có).
pub async fn put(State(state): State<AccountState>, user: AuthUser, Path(id): Path<String>, body: Bytes) -> ApiResult<Response> {
    check_id(&id)?;
    let max = state.cfg.max_piece_bytes;
    if body.len() > max + 64 * 1024 {
        return Err(ApiError::too_large(format!("Bài quá lớn (tối đa {} MB)", max / 1024 / 1024)));
    }
    let body: PutBody = parse_json(&body)?;
    let raw = body.data.get();
    if raw.len() > max {
        return Err(ApiError::too_large(format!("Bài quá lớn (tối đa {} MB)", max / 1024 / 1024)));
    }
    let head = check_composition(raw, &id)?;
    let size = raw.len() as i64;
    let blob = gzip(raw.as_bytes());
    let base_rev = body.base_rev;
    let now = state.now();
    let max_pieces = state.cfg.max_pieces_per_user;
    let (max_hist_rows, max_hist_bytes) = (state.cfg.max_history_per_piece, state.cfg.max_history_bytes_per_piece);
    let st = state.clone();

    let outcome = state
        .db
        .call(move |c| {
            let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            require_pro(&tx, &st, &user.id, now, "Sáng tác là tính năng của gói Pro. Nâng cấp Pro để lưu bài lên tài khoản.")?;
            let out = match lookup(&tx, &id, &user)? {
                Lookup::NoAccess => return Err(ApiError::forbidden("Mã bài này đã thuộc về người khác")),
                Lookup::Missing if base_rev != 0 => PutOutcome::Conflict { rev: 0, data: None, deleted: false },
                Lookup::Missing => {
                    let count: i64 = tx.query_row("SELECT COUNT(*) FROM pieces WHERE owner = ?1", [&user.id], |r| r.get(0))?;
                    if count >= max_pieces {
                        return Err(ApiError::forbidden(format!("Đã đạt giới hạn {max_pieces} bài, hãy xoá bớt bài cũ")));
                    }
                    tx.execute(
                        "INSERT INTO pieces (id, owner, title, composer, rev, modified, deleted, size, data)
                         VALUES (?1, ?2, ?3, ?4, 1, ?5, 0, ?6, ?7)",
                        params![id, user.id, head.title, head.composer, now, size, blob],
                    )?;
                    PutOutcome::Saved { rev: 1, modified: now }
                }
                Lookup::Found(a) if a.rev != base_rev => {
                    let data: Vec<u8> = tx.query_row("SELECT data FROM pieces WHERE id = ?1", [&id], |r| r.get(0))?;
                    PutOutcome::Conflict { rev: a.rev, data: Some(data), deleted: a.deleted }
                }
                Lookup::Found(a) => {
                    let rev = a.rev + 1;
                    tx.execute(
                        "UPDATE pieces SET title = ?2, composer = ?3, rev = ?4, modified = ?5, deleted = 0, deleted_at = NULL,
                                size = ?6, data = ?7
                         WHERE id = ?1",
                        params![id, head.title, head.composer, rev, now, size, blob],
                    )?;
                    PutOutcome::Saved { rev, modified: now }
                }
            };
            if let PutOutcome::Saved { rev, .. } = out {
                // Gộp lịch sử: bản trước của cùng người trong cùng khung 10 phút được thay bằng bản này.
                tx.execute(
                    "DELETE FROM piece_history WHERE piece_id = ?1 AND rev = ?2 AND author = ?3 AND modified / ?4 = ?5 / ?4",
                    params![id, rev - 1, user.id, HISTORY_BUCKET_MS, now],
                )?;
                tx.execute(
                    "INSERT INTO piece_history (piece_id, rev, modified, author, size, data) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![id, rev, now, user.id, size, blob],
                )?;
                // Lịch sử không được phình vô hạn (mỗi dòng là cả bài): giữ N bản mới nhất, tổng kích thước có trần.
                prune_history(&tx, &id, max_hist_rows, max_hist_bytes)?;
            }
            tx.commit()?;
            Ok(out)
        })
        .await?;

    match outcome {
        PutOutcome::Saved { rev, modified } => Ok(Json(json!({ "rev": rev, "modified": modified })).into_response()),
        PutOutcome::Conflict { rev, data, deleted } => {
            let data = match data {
                Some(blob) => serde_json::from_str(raw_json(&blob)?.get()).map_err(ApiError::internal)?,
                None => serde_json::Value::Null,
            };
            Err(ApiError::new(StatusCode::CONFLICT, "Bài đã được sửa ở nơi khác, cần gộp lại")
                .with("rev", json!(rev))
                .with("data", data)
                .with("deleted", json!(deleted)))
        }
    }
}

/// Xoá mềm (chỉ chủ bài): bài vào thùng rác, giữ `history_days` ngày; PUT với `baseRev` = rev hiện tại khôi phục lại.
/// Người được mời gọi lệnh này → 403 (muốn rời bài thì xoá mình khỏi danh sách cộng tác).
pub async fn delete(State(state): State<AccountState>, user: AuthUser, Path(id): Path<String>) -> ApiResult<Response> {
    check_id(&id)?;
    let now = state.now();
    state
        .db
        .call(move |c| {
            let a = require(c, &id, &user)?;
            if a.role != Role::Owner {
                return Err(ApiError::forbidden("Chỉ chủ bài mới xoá được bài"));
            }
            if !a.deleted {
                c.execute("UPDATE pieces SET deleted = 1, deleted_at = ?2, modified = ?2 WHERE id = ?1", params![id, now])?;
            }
            Ok(())
        })
        .await?;
    Ok(StatusCode::NO_CONTENT.into_response())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HistoryEntry {
    rev: i64,
    modified: i64,
    size: i64,
    /// Email người ghi bản này (null nếu tài khoản đó đã xoá).
    author: Option<String>,
}

pub async fn history(State(state): State<AccountState>, user: AuthUser, Path(id): Path<String>) -> ApiResult<Response> {
    check_id(&id)?;
    let entries = state
        .db
        .call(move |c| {
            require(c, &id, &user)?;
            let mut st = c.prepare(
                "SELECT h.rev, h.modified, h.size, u.email FROM piece_history h LEFT JOIN users u ON u.id = h.author
                 WHERE h.piece_id = ?1 ORDER BY h.rev DESC",
            )?;
            let rows = st
                .query_map([&id], |r| Ok(HistoryEntry { rev: r.get(0)?, modified: r.get(1)?, size: r.get(2)?, author: r.get(3)? }))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(rows)
        })
        .await?;
    Ok(Json(json!({ "history": entries })).into_response())
}

#[derive(Serialize)]
struct HistoryDoc {
    rev: i64,
    modified: i64,
    data: Box<RawValue>,
}

pub async fn history_rev(
    State(state): State<AccountState>,
    user: AuthUser,
    Path((id, rev)): Path<(String, i64)>,
) -> ApiResult<Response> {
    check_id(&id)?;
    let doc = state
        .db
        .call(move |c| {
            require(c, &id, &user)?;
            let row: Option<(i64, Vec<u8>)> = c
                .query_row("SELECT modified, data FROM piece_history WHERE piece_id = ?1 AND rev = ?2", params![id, rev], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })
                .optional()?;
            let (modified, blob) = row.ok_or_else(|| ApiError::not_found("Không còn phiên bản này trong lịch sử"))?;
            Ok(HistoryDoc { rev, modified, data: raw_json(&blob)? })
        })
        .await?;
    Ok(Json(doc).into_response())
}
