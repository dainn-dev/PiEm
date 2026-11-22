//! Quản lý thông tin cá nhân (`PATCH /api/me`).

use axum::Json;
use axum::extract::State;
use rusqlite::params;
use serde::Deserialize;

use super::AccountState;
use super::auth::{AuthUser, User, load_user, parse_json};
use super::error::{ApiError, ApiResult};

#[derive(Deserialize)]
pub struct UpdateProfileBody {
    pub name: Option<String>,
}

pub async fn update(
    State(state): State<AccountState>,
    user: AuthUser,
    body: axum::body::Bytes,
) -> ApiResult<Json<User>> {
    let body: UpdateProfileBody = parse_json(&body)?;
    let name = body.name.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
    if let Some(n) = &name {
        if n.chars().count() > 100 {
            return Err(ApiError::bad_request("Tên không được vượt quá 100 ký tự"));
        }
    }
    let id = user.id.clone();
    let updated = state
        .db
        .call(move |c| {
            c.execute("UPDATE users SET name = ?1 WHERE id = ?2", params![name, id])?;
            Ok(load_user(c, &id)?)
        })
        .await?;
    Ok(Json(updated))
}
