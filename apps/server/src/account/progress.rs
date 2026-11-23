//! Tiến độ học (bài học, luyện ngón, lộ trình…): một tài liệu JSON tuỳ ý cho mỗi tài khoản, ghi theo `rev` như bài.

use axum::Json;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::json;
use serde_json::value::RawValue;

use super::AccountState;
use super::auth::{AuthUser, parse_json};
use super::error::{ApiError, ApiResult};
use super::pieces::raw_json;
use super::util::gzip;

#[derive(Serialize)]
struct ProgressDoc {
    /// 0 = chưa có gì trên máy chủ.
    rev: i64,
    modified: i64,
    data: Option<Box<RawValue>>,
}

pub async fn get(State(state): State<AccountState>, user: AuthUser) -> ApiResult<Response> {
    let doc = state
        .db
        .call(move |c| {
            let row: Option<(i64, i64, Vec<u8>)> = c
                .query_row("SELECT rev, modified, data FROM progress WHERE user_id = ?1", [&user.id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                .optional()?;
            Ok(match row {
                Some((rev, modified, blob)) => ProgressDoc { rev, modified, data: Some(raw_json(&blob)?) },
                None => ProgressDoc { rev: 0, modified: 0, data: None },
            })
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

/// `{ baseRev, data }` (data ≤ 1 MB) → 200 `{ rev, modified }`; lệch rev → 409 `{ error, rev, data }`.
pub async fn put(State(state): State<AccountState>, user: AuthUser, body: Bytes) -> ApiResult<Response> {
    let max = state.cfg.max_progress_bytes;
    if body.len() > max + 64 * 1024 {
        return Err(ApiError::too_large("Dữ liệu tiến độ quá lớn (tối đa 1 MB)"));
    }
    let body: PutBody = parse_json(&body)?;
    let raw = body.data.get();
    if raw.len() > max {
        return Err(ApiError::too_large("Dữ liệu tiến độ quá lớn (tối đa 1 MB)"));
    }
    let blob = gzip(raw.as_bytes());
    // Chuỗi ngày kết thúc hôm nay (nếu có) → tin chúc mừng khi chạm mốc 7 / 30 / 100 / 365 (xem notify::streak_milestone).
    let streak = serde_json::from_str::<serde_json::Value>(raw).ok().and_then(|doc| super::classes::current_streak(&doc, state.now()));
    let base_rev = body.base_rev;
    let now = state.now();
    let res = state
        .db
        .call(move |c| {
            let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            let cur: Option<(i64, Vec<u8>)> = tx
                .query_row("SELECT rev, data FROM progress WHERE user_id = ?1", [&user.id], |r| Ok((r.get(0)?, r.get(1)?)))
                .optional()?;
            let cur_rev = cur.as_ref().map_or(0, |c| c.0);
            if cur_rev != base_rev {
                return Ok(Err((cur_rev, cur.map(|c| c.1))));
            }
            let rev = cur_rev + 1;
            tx.execute(
                "INSERT INTO progress (user_id, rev, modified, data) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(user_id) DO UPDATE SET rev = ?2, modified = ?3, data = ?4",
                params![user.id, rev, now, blob],
            )?;
            if let Some((n, start)) = &streak {
                super::notify::streak_milestone(&tx, &user.id, *n, start, now)?;
            }
            tx.commit()?;
            Ok(Ok(rev))
        })
        .await?;
    match res {
        Ok(rev) => Ok(Json(json!({ "rev": rev, "modified": now })).into_response()),
        Err((rev, blob)) => {
            let data = match blob {
                Some(b) => serde_json::from_str(raw_json(&b)?.get()).map_err(ApiError::internal)?,
                None => serde_json::Value::Null,
            };
            Err(ApiError::new(StatusCode::CONFLICT, "Tiến độ đã được cập nhật từ máy khác, cần gộp lại")
                .with("rev", json!(rev))
                .with("data", data))
        }
    }
}
