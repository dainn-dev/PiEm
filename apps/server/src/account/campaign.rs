//! Hệ thống Chiến dịch Khuyến mãi & Thông báo Popup (Campaign System).

use axum::Json;
use axum::extract::State;
use axum::http::HeaderMap;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::AccountState;
use super::error::ApiResult;
use super::license::active_plan;
use super::util::sha256;

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CampaignRow {
    pub id: String,
    pub title: String,
    pub badge: Option<String>,
    pub content: String,
    pub image_url: Option<String>,
    pub action_type: String, // "upgrade" | "link" | "info"
    pub action_label: String,
    pub action_url: Option<String>,
    pub promo_code: Option<String>,
    pub target_plan: String, // "all" | "free_only"
    pub priority: i64,
    pub start_at: i64,
    pub end_at: i64,
    pub active: bool,
    pub created_at: i64,
    pub created_by: String,
}

fn map_campaign_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<CampaignRow> {
    Ok(CampaignRow {
        id: row.get(0)?,
        title: row.get(1)?,
        badge: row.get(2)?,
        content: row.get(3)?,
        image_url: row.get(4)?,
        action_type: row.get(5)?,
        action_label: row.get(6)?,
        action_url: row.get(7)?,
        promo_code: row.get(8)?,
        target_plan: row.get(9)?,
        priority: row.get(10)?,
        start_at: row.get(11)?,
        end_at: row.get(12)?,
        active: row.get::<_, i64>(13)? != 0,
        created_at: row.get(14)?,
        created_by: row.get(15)?,
    })
}

// ---------------------------------------------------------------------------------------------------------------------
// 1. Client Endpoint: Lấy chiến dịch đang hoạt động (Public / Optional Auth)

pub async fn get_active_campaign(
    State(state): State<AccountState>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let now = state.now();

    // Kiểm tra token nếu client có gửi
    let token = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|h| h.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer ").or_else(|| s.strip_prefix("bearer ")))
        .map(|s| s.trim().to_string());

    let campaign = state
        .db
        .call(move |c| {
            // Xác định user_id và gói hiện tại nếu có token
            let mut is_pro = false;
            if let Some(tok) = token {
                let hash = sha256(tok.as_bytes());
                let user_id: Option<String> = c
                    .query_row(
                        "SELECT user_id FROM sessions WHERE token_hash = ?1 AND expires > ?2",
                        params![hash, now],
                        |r| r.get(0),
                    )
                    .optional()?;
                if let Some(uid) = user_id {
                    if active_plan(c, &uid, now)? == Some("pro") {
                        is_pro = true;
                    }
                }
            }

            let mut stmt = c.prepare(
                "SELECT id, title, badge, content, image_url, action_type, action_label, action_url, promo_code,
                        target_plan, priority, start_at, end_at, active, created_at, created_by
                 FROM campaigns
                 WHERE active = 1 AND start_at <= ?1 AND end_at >= ?1
                 ORDER BY priority DESC, created_at DESC",
            )?;

            let rows = stmt.query_map([now], map_campaign_row)?;
            for r in rows {
                let camp = r?;
                if camp.target_plan == "free_only" && is_pro {
                    continue; // Bỏ qua nếu chiến dịch chỉ dành cho tài khoản Free mà người này đã là Pro
                }
                return Ok(Some(camp));
            }
            Ok(None)
        })
        .await?;

    Ok(Json(json!({ "campaign": campaign })))
}
