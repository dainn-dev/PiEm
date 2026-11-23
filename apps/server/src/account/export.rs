//! Xuất toàn bộ dữ liệu người dùng (`GET /api/me/export`).

use axum::Json;
use axum::extract::State;
use rusqlite::OptionalExtension;
use serde::Serialize;
use serde_json::Value;

use super::AccountState;
use super::auth::{AuthUser, User, load_user};
use super::error::ApiResult;
use super::license::{LicenseInfo, info as license_info};
use super::util::gunzip;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportData {
    pub user: User,
    pub exported_at: i64,
    pub pieces: Vec<ExportPiece>,
    pub progress: Option<Value>,
    pub license: LicenseInfo,
    /// Lớp học: `{ teaching, joined }`, mỗi lớp kèm `assignments` (xem `classes::export_data`).
    pub classes: Value,
    /// Đơn mua gói Pro (mã đơn, gói, số tiền, trạng thái, thời điểm tạo / thanh toán).
    pub orders: Vec<Value>,
    /// Thông báo cá nhân đang giữ (tiếng Việt + tiếng Anh nếu có, đã đọc lúc nào) — xem `notify::export_data`.
    pub notifications: Vec<Value>,
    /// Cài đặt nhắc (lịch luyện tập, giờ nhắc giữ chuỗi); null = chưa lưu.
    pub notification_prefs: Option<Value>,
    /// Lịch học của các lớp mình dạy / học.
    pub class_sessions: Vec<Value>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportPiece {
    pub id: String,
    pub title: String,
    pub composer: Option<String>,
    pub rev: i64,
    pub modified: i64,
    pub data: Value,
    pub history: Vec<ExportHistory>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportHistory {
    pub rev: i64,
    pub modified: i64,
    pub author: Option<String>,
    pub data: Value,
}

pub async fn export(
    State(state): State<AccountState>,
    user: AuthUser,
) -> ApiResult<Json<ExportData>> {
    let now = state.now();
    let uid = user.id.clone();
    let st = state.clone();
    let data = state
        .db
        .call(move |c| {
            let u = load_user(c, &uid)?;
            let lic = license_info(c, &uid, now, &st)?;

            // Tiến độ học
            let prog_blob: Option<Vec<u8>> = c
                .query_row("SELECT data FROM progress WHERE user_id = ?1", [&uid], |r| r.get(0))
                .optional()?;
            let progress = match prog_blob {
                Some(b) => gunzip(&b, 16 * 1024 * 1024).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()),
                None => None,
            };

            // Bài sáng tác
            let mut stmt = c.prepare(
                "SELECT id, title, composer, rev, modified, data FROM pieces WHERE owner = ?1 AND deleted = 0",
            )?;
            let piece_rows = stmt.query_map([&uid], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, i64>(4)?,
                    r.get::<_, Vec<u8>>(5)?,
                ))
            })?;

            let mut pieces = Vec::new();
            for p in piece_rows {
                let (pid, title, composer, rev, modified, blob) = p?;
                let data_val = gunzip(&blob, 16 * 1024 * 1024)
                    .ok()
                    .and_then(|bytes| serde_json::from_slice(&bytes).ok())
                    .unwrap_or(Value::Null);

                // Lịch sử bài
                let mut hist_stmt = c.prepare(
                    "SELECT rev, modified, author, data FROM piece_history WHERE piece_id = ?1 ORDER BY rev ASC",
                )?;
                let hist_rows = hist_stmt.query_map([&pid], |r| {
                    Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, Option<String>>(2)?, r.get::<_, Vec<u8>>(3)?))
                })?;
                let mut history = Vec::new();
                for h in hist_rows {
                    let (hrev, hmod, hauthor, hblob) = h?;
                    let hdata = gunzip(&hblob, 16 * 1024 * 1024)
                        .ok()
                        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
                        .unwrap_or(Value::Null);
                    history.push(ExportHistory { rev: hrev, modified: hmod, author: hauthor, data: hdata });
                }

                pieces.push(ExportPiece { id: pid, title, composer, rev, modified, data: data_val, history });
            }

            let classes = super::classes::export_data(c, &uid)?;

            let mut ostmt = c.prepare(
                "SELECT order_code, plan, amount, currency, status, created, paid_at FROM orders
                 WHERE user_id = ?1 ORDER BY created ASC",
            )?;
            let orders = ostmt
                .query_map([&uid], |r| {
                    Ok(serde_json::json!({
                        "orderCode": r.get::<_, i64>(0)?,
                        "plan": r.get::<_, String>(1)?,
                        "amount": r.get::<_, i64>(2)?,
                        "currency": r.get::<_, String>(3)?,
                        "status": r.get::<_, String>(4)?,
                        "created": r.get::<_, i64>(5)?,
                        "paidAt": r.get::<_, Option<i64>>(6)?,
                    }))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;

            Ok(ExportData {
                user: u,
                exported_at: now,
                pieces,
                progress,
                license: lic,
                classes,
                orders,
                notifications: super::notify::export_data(c, &uid)?,
                notification_prefs: super::notify::export_prefs(c, &uid)?,
                class_sessions: super::schedule::export_data(c, &uid)?,
            })
        })
        .await?;

    Ok(Json(data))
}
