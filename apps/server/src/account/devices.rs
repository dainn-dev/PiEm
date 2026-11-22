//! Quản lý phiên và thiết bị đăng nhập (`/api/me/sessions`).

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use rusqlite::params;
use serde::Serialize;
use sha2::{Digest, Sha256};

use super::AccountState;
use super::auth::AuthUser;
use super::error::{ApiError, ApiResult};

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub id: String,
    pub created: i64,
    pub last_used: i64,
    pub expires: i64,
    pub user_agent: Option<String>,
    pub ip: Option<String>,
    pub device_id: Option<String>,
    pub is_current: bool,
}

fn hash_to_id(hash: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(b"session-id:");
    h.update(hash);
    let out = h.finalize();
    out[..16].iter().map(|b| format!("{b:02x}")).collect()
}

pub async fn list(
    State(state): State<AccountState>,
    user: AuthUser,
) -> ApiResult<Json<Vec<SessionInfo>>> {
    let uid = user.id.clone();
    let current_token_hash = user.token_hash().to_vec();
    let now = state.now();
    let sessions = state
        .db
        .call(move |c| {
            let mut stmt = c.prepare(
                "SELECT token_hash, created, last_used, expires, user_agent, ip, device_id
                 FROM sessions WHERE user_id = ?1 AND expires > ?2 ORDER BY last_used DESC",
            )?;
            let rows = stmt.query_map(params![uid, now], |r| {
                let token_hash: Vec<u8> = r.get(0)?;
                let created: i64 = r.get(1)?;
                let last_used: i64 = r.get(2)?;
                let expires: i64 = r.get(3)?;
                let user_agent: Option<String> = r.get(4)?;
                let ip: Option<String> = r.get(5)?;
                let device_id: Option<String> = r.get(6)?;
                let is_current = token_hash == current_token_hash;
                let id = hash_to_id(&token_hash);
                Ok(SessionInfo {
                    id,
                    created,
                    last_used,
                    expires,
                    user_agent,
                    ip,
                    device_id,
                    is_current,
                })
            })?;
            let mut list = Vec::new();
            for r in rows {
                list.push(r?);
            }
            Ok(list)
        })
        .await?;
    Ok(Json(sessions))
}

pub async fn revoke(
    State(state): State<AccountState>,
    user: AuthUser,
    Path(session_id): Path<String>,
) -> ApiResult<Response> {
    let uid = user.id.clone();
    let deleted = state
        .db
        .call(move |c| {
            let mut stmt = c.prepare("SELECT token_hash FROM sessions WHERE user_id = ?1")?;
            let mut rows = stmt.query([&uid])?;
            let mut target_hash: Option<Vec<u8>> = None;
            while let Some(r) = rows.next()? {
                let h: Vec<u8> = r.get(0)?;
                if hash_to_id(&h) == session_id {
                    target_hash = Some(h);
                    break;
                }
            }
            if let Some(h) = target_hash {
                c.execute("DELETE FROM sessions WHERE token_hash = ?1", [&h])?;
                Ok(true)
            } else {
                Ok(false)
            }
        })
        .await?;
    if !deleted {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "Không tìm thấy phiên đăng nhập"));
    }
    Ok(StatusCode::NO_CONTENT.into_response())
}

pub async fn revoke_others(
    State(state): State<AccountState>,
    user: AuthUser,
) -> ApiResult<Response> {
    let uid = user.id.clone();
    let current_hash = user.token_hash().to_vec();
    state
        .db
        .call(move |c| {
            c.execute("DELETE FROM sessions WHERE user_id = ?1 AND token_hash != ?2", params![uid, current_hash])?;
            Ok(())
        })
        .await?;
    Ok(StatusCode::NO_CONTENT.into_response())
}
